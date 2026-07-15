import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

export enum LedgerEntryType {
  PROGRAM_CREATED = 'PROGRAM_CREATED',
  RESERVE = 'RESERVE',
  RELEASE = 'RELEASE',
  TREASURY_ADJUST = 'TREASURY_ADJUST',
  RECONCILE = 'RECONCILE',
}

/**
 * Append-only audit trail of every capacity movement. `amount` is always the
 * signed delta to `reserved` (0 for TREASURY_ADJUST, which only moves
 * total_limit) — one consistent meaning regardless of entry type, so summing
 * `amount` per program reconstructs the reserved balance. The *_after columns
 * snapshot both counters so a limit-only change is still visible via
 * `totalLimitAfter`, and any historical state can be reconstructed.
 */
@Entity('capacity_ledger')
@Index('ix_ledger_program_created', ['programId', 'createdAt'])
export class LedgerEntry {
  @PrimaryGeneratedColumn('increment', { type: 'bigint' })
  id!: string;

  @Column('uuid', { name: 'program_id' })
  programId!: string;

  @Column('text', { name: 'entry_type' })
  entryType!: LedgerEntryType;

  @Column('numeric', { precision: 18, scale: 2 })
  amount!: string;

  @Column('numeric', { name: 'total_limit_after', precision: 18, scale: 2 })
  totalLimitAfter!: string;

  @Column('numeric', { name: 'reserved_after', precision: 18, scale: 2 })
  reservedAfter!: string;

  /** reservation id, kafka message id, ... — what caused the movement. */
  @Column('text', { nullable: true })
  reference!: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;
}
