import { Inject, Injectable, Logger } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import Big from 'big.js';
import { DataSource, EntityManager, Repository } from 'typeorm';
import {
  IdempotencyConflictException,
  InsufficientCapacityException,
  ProgramNotFoundException,
  ReservationNotFoundException,
  UnsupportedCurrencyException,
} from '../common/domain.exceptions';
import { Paginated, paginated } from '../common/dto/pagination.dto';
import { availability, convert, toMoneyString } from '../common/money';
import { FX_RATE_PROVIDER, FxRateProvider } from '../fx/fx-rate.provider';
import { LedgerEntryType } from '../ledger/ledger-entry.entity';
import { LedgerWriter } from '../ledger/ledger.writer';
import { Program } from '../programs/program.entity';
import { ListReservationsQueryDto } from './dto/list-reservations.dto';
import { Reservation, ReservationStatus } from './reservation.entity';

export interface ReserveResult {
  reservation: Reservation;
  /** false when the invoice was already reserved (idempotent replay). */
  created: boolean;
}

export interface ReleaseResult {
  reservation: Reservation;
  /** false when the reservation was already released (idempotent replay). */
  released: boolean;
}

@Injectable()
export class ReservationsService {
  private readonly logger = new Logger(ReservationsService.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @InjectRepository(Reservation) private readonly reservations: Repository<Reservation>,
    @InjectRepository(Program) private readonly programs: Repository<Program>,
    @Inject(FX_RATE_PROVIDER) private readonly fxRates: FxRateProvider,
    private readonly ledger: LedgerWriter,
  ) {}

  /**
   * Reserve program capacity for an invoice.
   *
   * Concurrency safety relies on a single conditional UPDATE: the row lock it
   * takes re-evaluates `reserved + amount <= total_limit` against the latest
   * committed value, so parallel requests can never oversubscribe — no
   * SELECT ... FOR UPDATE and no serializable isolation needed.
   *
   * Idempotency relies on UNIQUE(program_id, invoice_id): a replay returns the
   * existing reservation (or 409 if the replay carries different terms).
   */
  async reserve(
    programId: string,
    input: { invoiceId: string; amount: string; currency: string },
  ): Promise<ReserveResult> {
    const program = await this.programs.findOneBy({ id: programId });
    if (!program) throw new ProgramNotFoundException(programId);

    const rate = this.fxRates.getRate(input.currency, program.currency);
    if (!rate) throw new UnsupportedCurrencyException(input.currency, program.currency);

    const invoiceAmount = toMoneyString(input.amount);
    const reservedAmount = convert(invoiceAmount, rate);

    return this.dataSource.transaction(async (manager) => {
      const inserted: ReservationRow[] = await manager.query(
        `INSERT INTO reservations
           (program_id, invoice_id, invoice_amount, invoice_currency, fx_rate, reserved_amount, status)
         VALUES ($1, $2, $3, $4, $5, $6, 'ACTIVE')
         ON CONFLICT (program_id, invoice_id) DO NOTHING
         RETURNING *`,
        [programId, input.invoiceId, invoiceAmount, input.currency, rate.toFixed(8), reservedAmount],
      );

      if (inserted.length === 0) {
        return { reservation: await this.replayExisting(manager, programId, input), created: false };
      }

      // TypeORM's Postgres driver returns raw UPDATE/DELETE query() results as
      // a [rows, rowCount] tuple (unlike INSERT/SELECT, which return rows
      // directly) — destructure explicitly or `updated[0]` silently reads the
      // rows array itself instead of the first row.
      const [updated]: [{ total_limit: string; reserved: string }[], number] = await manager.query(
        `UPDATE programs
         SET reserved = reserved + $1, updated_at = now()
         WHERE id = $2 AND reserved + $1 <= total_limit
         RETURNING total_limit, reserved`,
        [reservedAmount, programId],
      );

      if (updated.length === 0) {
        // The guard failed against the *current* row, not the pre-transaction
        // snapshot in `program` (which may be stale under concurrent writers) —
        // read it fresh so the error message reports real availability. A
        // plain SELECT (unlike UPDATE/DELETE) returns rows directly.
        const [current]: { total_limit: string; reserved: string }[] = await manager.query(
          `SELECT total_limit, reserved FROM programs WHERE id = $1`,
          [programId],
        );
        // Rolls back the reservation insert as well.
        throw new InsufficientCapacityException(
          programId,
          reservedAmount,
          availability(current.total_limit, current.reserved),
        );
      }

      const reservation = rowToReservation(inserted[0]);
      await this.ledger.append(manager, {
        programId,
        entryType: LedgerEntryType.RESERVE,
        amount: reservedAmount,
        totalLimitAfter: updated[0].total_limit,
        reservedAfter: updated[0].reserved,
        reference: `reservation:${reservation.id}`,
      });
      return { reservation, created: true };
    });
  }

  /**
   * Release a reservation back to program capacity. Idempotent: the guarded
   * UPDATE flips ACTIVE -> RELEASED exactly once even under concurrent calls;
   * replays return the already-released reservation unchanged.
   */
  async release(reservationId: string): Promise<ReleaseResult> {
    return this.dataSource.transaction(async (manager) => {
      const [releasedRows]: [ReservationRow[], number] = await manager.query(
        `UPDATE reservations
         SET status = 'RELEASED', released_at = now()
         WHERE id = $1 AND status = 'ACTIVE'
         RETURNING *`,
        [reservationId],
      );

      if (releasedRows.length === 0) {
        const existing = await manager.findOneBy(Reservation, { id: reservationId });
        if (!existing) throw new ReservationNotFoundException(reservationId);
        return { reservation: existing, released: false };
      }

      const reservation = rowToReservation(releasedRows[0]);

      // GREATEST guards the case where a treasury reconciliation has already
      // overwritten `reserved` below the sum of active reservations; releasing
      // must never drive the counter negative.
      const [updated]: [{ total_limit: string; reserved: string }[], number] = await manager.query(
        `UPDATE programs
         SET reserved = GREATEST(reserved - $1, 0), updated_at = now()
         WHERE id = $2
         RETURNING total_limit, reserved`,
        [reservation.reservedAmount, reservation.programId],
      );
      if (new Big(updated[0].reserved).eq(0)) {
        this.logger.warn(
          `Release of ${reservation.reservedAmount} floored program ${reservation.programId} at 0 ` +
            '(counter was below reservation total, likely after a treasury reconciliation)',
        );
      }

      await this.ledger.append(manager, {
        programId: reservation.programId,
        entryType: LedgerEntryType.RELEASE,
        amount: new Big(reservation.reservedAmount).neg().toFixed(2),
        totalLimitAfter: updated[0].total_limit,
        reservedAfter: updated[0].reserved,
        reference: `reservation:${reservation.id}`,
      });
      return { reservation, released: true };
    });
  }

  async listForProgram(
    programId: string,
    query: ListReservationsQueryDto,
  ): Promise<Paginated<Reservation>> {
    const programExists = await this.programs.existsBy({ id: programId });
    if (!programExists) throw new ProgramNotFoundException(programId);

    const [items, total] = await this.reservations.findAndCount({
      where: { programId, ...(query.status ? { status: query.status } : {}) },
      order: { createdAt: 'DESC' },
      skip: query.skip,
      take: query.pageSize,
    });
    return paginated(items, total, query);
  }

  /** Idempotent replay: same invoice + same terms -> existing row; different terms -> 409. */
  private async replayExisting(
    manager: EntityManager,
    programId: string,
    input: { invoiceId: string; amount: string; currency: string },
  ): Promise<Reservation> {
    const existing = await manager.findOneBy(Reservation, {
      programId,
      invoiceId: input.invoiceId,
    });
    if (!existing) {
      // Unreachable outside of a concurrent delete; surface as not found.
      throw new ReservationNotFoundException(input.invoiceId);
    }
    const sameTerms =
      new Big(existing.invoiceAmount).eq(input.amount) &&
      existing.invoiceCurrency === input.currency;
    if (!sameTerms) throw new IdempotencyConflictException(input.invoiceId);
    return existing;
  }
}

interface ReservationRow {
  id: string;
  program_id: string;
  invoice_id: string;
  invoice_amount: string;
  invoice_currency: string;
  fx_rate: string;
  reserved_amount: string;
  status: string;
  created_at: Date;
  released_at: Date | null;
}

function rowToReservation(row: ReservationRow): Reservation {
  const reservation = new Reservation();
  reservation.id = row.id;
  reservation.programId = row.program_id;
  reservation.invoiceId = row.invoice_id;
  reservation.invoiceAmount = row.invoice_amount;
  reservation.invoiceCurrency = row.invoice_currency;
  reservation.fxRate = row.fx_rate;
  reservation.reservedAmount = row.reserved_amount;
  reservation.status = row.status as ReservationStatus;
  reservation.createdAt = row.created_at;
  reservation.releasedAt = row.released_at;
  return reservation;
}
