import Big from 'big.js';
import { EntityManager } from 'typeorm';
import {
  IdempotencyConflictException,
  InsufficientCapacityException,
  ProgramNotFoundException,
  UnsupportedCurrencyException,
} from '../common/domain.exceptions';
import { FxRateProvider } from '../fx/fx-rate.provider';
import { Program } from '../programs/program.entity';
import { ReservationStatus } from './reservation.entity';
import { ReservationsService } from './reservations.service';

/**
 * Unit tests cover the service's decision logic against a scripted
 * EntityManager; real SQL semantics (row locking, ON CONFLICT, constraint
 * races) are exercised by the e2e suite against a real Postgres.
 */
describe('ReservationsService', () => {
  const PROGRAM_ID = '0be7e00d-8b13-4e78-9e33-3c1c1a3f8f01';

  const program: Partial<Program> = {
    id: PROGRAM_ID,
    currency: 'USD',
    totalLimit: '1000.00',
    reserved: '900.00',
  };

  const insertedRow = {
    id: 'res-1',
    program_id: PROGRAM_ID,
    invoice_id: 'INV-1',
    invoice_amount: '100.00',
    invoice_currency: 'USD',
    fx_rate: '1.00000000',
    reserved_amount: '100.00',
    status: 'ACTIVE',
    created_at: new Date(),
    released_at: null,
  };

  let manager: jest.Mocked<Pick<EntityManager, 'query' | 'findOneBy'>>;
  let programsRepo: { findOneBy: jest.Mock; existsBy: jest.Mock };
  let ledger: { append: jest.Mock };
  let service: ReservationsService;

  beforeEach(() => {
    manager = { query: jest.fn(), findOneBy: jest.fn() } as never;
    programsRepo = { findOneBy: jest.fn().mockResolvedValue(program), existsBy: jest.fn() };
    ledger = { append: jest.fn() };

    const dataSource = {
      transaction: jest.fn((fn: (m: unknown) => Promise<unknown>) => fn(manager)),
    };
    const fx: FxRateProvider = {
      getRate: (from, to) => (from === 'XXX' || to === 'XXX' ? null : new Big(1)),
    };
    service = new ReservationsService(
      dataSource as never,
      {} as never,
      programsRepo as never,
      fx,
      ledger,
    );
  });

  describe('reserve', () => {
    it('creates a reservation and appends a ledger entry', async () => {
      manager.query
        .mockResolvedValueOnce([insertedRow]) // INSERT ... RETURNING -> rows directly
        // UPDATE ... RETURNING -> TypeORM's pg driver returns a [rows, rowCount] tuple
        .mockResolvedValueOnce([[{ total_limit: '1000.00', reserved: '1000.00' }], 1]);

      const result = await service.reserve(PROGRAM_ID, {
        invoiceId: 'INV-1',
        amount: '100.00',
        currency: 'USD',
      });

      expect(result.created).toBe(true);
      expect(result.reservation.reservedAmount).toBe('100.00');
      expect(ledger.append).toHaveBeenCalledWith(
        manager,
        expect.objectContaining({ entryType: 'RESERVE', amount: '100.00' }),
      );
    });

    it('throws 409 and rolls back when capacity is insufficient', async () => {
      manager.query
        .mockResolvedValueOnce([insertedRow]) // INSERT succeeds
        .mockResolvedValueOnce([[], 0]) // guarded UPDATE matches no row
        .mockResolvedValueOnce([{ total_limit: '1000.00', reserved: '900.00' }]); // fresh SELECT for error message

      await expect(
        service.reserve(PROGRAM_ID, { invoiceId: 'INV-1', amount: '100.00', currency: 'USD' }),
      ).rejects.toThrow(InsufficientCapacityException);
      expect(ledger.append).not.toHaveBeenCalled();
    });

    it('replays idempotently when the invoice is already reserved with same terms', async () => {
      manager.query.mockResolvedValueOnce([]); // ON CONFLICT DO NOTHING -> no row
      manager.findOneBy.mockResolvedValueOnce({
        ...insertedRow,
        invoiceAmount: '100.00',
        invoiceCurrency: 'USD',
      });

      const result = await service.reserve(PROGRAM_ID, {
        invoiceId: 'INV-1',
        amount: '100.00',
        currency: 'USD',
      });

      expect(result.created).toBe(false);
      expect(ledger.append).not.toHaveBeenCalled();
    });

    it('throws 409 when the invoice was reserved with different terms', async () => {
      manager.query.mockResolvedValueOnce([]);
      manager.findOneBy.mockResolvedValueOnce({
        invoiceAmount: '999.00',
        invoiceCurrency: 'USD',
      });

      await expect(
        service.reserve(PROGRAM_ID, { invoiceId: 'INV-1', amount: '100.00', currency: 'USD' }),
      ).rejects.toThrow(IdempotencyConflictException);
    });

    it('throws 404 for an unknown program', async () => {
      programsRepo.findOneBy.mockResolvedValueOnce(null);
      await expect(
        service.reserve(PROGRAM_ID, { invoiceId: 'INV-1', amount: '100.00', currency: 'USD' }),
      ).rejects.toThrow(ProgramNotFoundException);
    });

    it('throws 422 for an unsupported currency', async () => {
      await expect(
        service.reserve(PROGRAM_ID, { invoiceId: 'INV-1', amount: '100.00', currency: 'XXX' }),
      ).rejects.toThrow(UnsupportedCurrencyException);
    });
  });

  describe('release', () => {
    it('releases an active reservation and returns capacity', async () => {
      manager.query
        // UPDATE ... RETURNING -> [rows, rowCount] tuple
        .mockResolvedValueOnce([
          [{ ...insertedRow, status: 'RELEASED', released_at: new Date() }],
          1,
        ])
        .mockResolvedValueOnce([[{ total_limit: '1000.00', reserved: '800.00' }], 1]);

      const result = await service.release('res-1');

      expect(result.released).toBe(true);
      expect(result.reservation.status).toBe(ReservationStatus.RELEASED);
      expect(ledger.append).toHaveBeenCalledWith(
        manager,
        expect.objectContaining({ entryType: 'RELEASE', amount: '-100.00' }),
      );
    });

    it('is a no-op for an already-released reservation', async () => {
      manager.query.mockResolvedValueOnce([[], 0]); // guarded UPDATE matches no row
      manager.findOneBy.mockResolvedValueOnce({
        id: 'res-1',
        status: ReservationStatus.RELEASED,
      });

      const result = await service.release('res-1');

      expect(result.released).toBe(false);
      expect(ledger.append).not.toHaveBeenCalled();
    });
  });
});
