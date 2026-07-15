import { Injectable } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { LedgerEntry, LedgerEntryType } from './ledger-entry.entity';

export interface LedgerRecord {
  programId: string;
  entryType: LedgerEntryType;
  /** Signed delta applied to the affected counter. */
  amount: string;
  totalLimitAfter: string;
  reservedAfter: string;
  reference?: string;
}

/**
 * Appends audit entries. Takes the caller's EntityManager so the ledger row
 * commits (or rolls back) atomically with the capacity movement it records.
 */
@Injectable()
export class LedgerWriter {
  async append(manager: EntityManager, record: LedgerRecord): Promise<void> {
    await manager.insert(LedgerEntry, {
      programId: record.programId,
      entryType: record.entryType,
      amount: record.amount,
      totalLimitAfter: record.totalLimitAfter,
      reservedAfter: record.reservedAfter,
      reference: record.reference ?? null,
    });
  }
}
