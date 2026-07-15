import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import Big from 'big.js';
import { DataSource, EntityManager } from 'typeorm';
import { LedgerEntryType } from '../ledger/ledger-entry.entity';
import { LedgerWriter } from '../ledger/ledger.writer';
import { Program } from '../programs/program.entity';
import { TreasuryCapacityUpdatedMessage, TreasuryReconciliationMessage } from './messages';

export type ApplyOutcome = 'applied' | 'duplicate' | 'stale' | 'unknown-program';

/**
 * Applies treasury events transactionally. Idempotency and ordering rules:
 *  - `processed_messages` is inserted in the same transaction as the state
 *    change, so an at-least-once redelivery is a clean no-op ('duplicate');
 *  - a message is applied only if its version is greater than the program's
 *    `treasury_version`, so late/out-of-order deliveries are dropped ('stale');
 *  - the treasury is the system of record: a reconciliation snapshot
 *    overwrites both counters even if that leaves reserved > total_limit
 *    (availability then floors at 0 and the ledger records the discrepancy).
 */
@Injectable()
export class TreasuryService {
  private readonly logger = new Logger(TreasuryService.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly ledger: LedgerWriter,
  ) {}

  async applyCapacityUpdated(
    message: TreasuryCapacityUpdatedMessage,
    messageId: string,
    topic: string,
  ): Promise<ApplyOutcome> {
    return this.applyVersioned(message.programId, message.version, messageId, topic, {
      totalLimit: message.totalLimit,
      entryType: LedgerEntryType.TREASURY_ADJUST,
    });
  }

  async applyReconciliation(
    message: TreasuryReconciliationMessage,
    messageId: string,
    topic: string,
  ): Promise<ApplyOutcome> {
    return this.applyVersioned(message.programId, message.version, messageId, topic, {
      totalLimit: message.totalLimit,
      reserved: message.reserved,
      entryType: LedgerEntryType.RECONCILE,
    });
  }

  private async applyVersioned(
    programId: string,
    version: number,
    messageId: string,
    topic: string,
    change: { totalLimit: string; reserved?: string; entryType: LedgerEntryType },
  ): Promise<ApplyOutcome> {
    return this.dataSource.transaction(async (manager) => {
      if (!(await this.markProcessed(manager, messageId, topic))) return 'duplicate';

      const program = await manager
        .createQueryBuilder(Program, 'p')
        .setLock('pessimistic_write')
        .where('p.id = :programId', { programId })
        .getOne();

      if (!program) {
        // Treasury knows programs we don't manage; skip but keep the message
        // marked processed so it is not retried forever.
        this.logger.warn(`Treasury message ${messageId} references unknown program ${programId}`);
        return 'unknown-program';
      }

      if (BigInt(version) <= BigInt(program.treasuryVersion)) {
        this.logger.warn(
          `Stale treasury message ${messageId} for program ${programId}: ` +
            `version ${version} <= current ${program.treasuryVersion}`,
        );
        return 'stale';
      }

      const newReserved = change.reserved ?? program.reserved;
      await manager.query(
        `UPDATE programs
         SET total_limit = $1, reserved = $2, treasury_version = $3, updated_at = now()
         WHERE id = $4`,
        [change.totalLimit, newReserved, version, programId],
      );

      // `amount` is always a delta to `reserved` (the counter every other
      // ledger entry type — RESERVE/RELEASE — also deltas), so summing it per
      // program reconstructs the reserved balance. TREASURY_ADJUST only
      // changes total_limit, so its reserved delta is 0; the limit change
      // itself is visible via totalLimitAfter on this and the prior row.
      const delta =
        change.entryType === LedgerEntryType.RECONCILE
          ? new Big(newReserved).minus(program.reserved)
          : new Big(0);
      await this.ledger.append(manager, {
        programId,
        entryType: change.entryType,
        amount: delta.toFixed(2),
        totalLimitAfter: change.totalLimit,
        reservedAfter: newReserved,
        reference: `kafka:${messageId}`,
      });

      if (new Big(newReserved).gt(change.totalLimit)) {
        this.logger.warn(
          `Program ${programId} is over-allocated after ${change.entryType}: ` +
            `reserved ${newReserved} > limit ${change.totalLimit}; availability floors at 0`,
        );
      }
      return 'applied';
    });
  }

  /** Returns false when the message was already processed (dedup hit). */
  private async markProcessed(
    manager: EntityManager,
    messageId: string,
    topic: string,
  ): Promise<boolean> {
    const result: unknown[] = await manager.query(
      `INSERT INTO processed_messages (message_id, topic)
       VALUES ($1, $2)
       ON CONFLICT (message_id) DO NOTHING
       RETURNING message_id`,
      [messageId, topic],
    );
    return result.length > 0;
  }
}
