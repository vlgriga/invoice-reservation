import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

/**
 * A financing program with a total credit limit in its base currency.
 * `reserved` is a materialized counter maintained transactionally alongside
 * an append-only ledger; `treasuryVersion` orders treasury events so stale
 * Kafka messages are never applied.
 *
 * NUMERIC columns are mapped as strings — money never touches JS floats.
 */
@Entity('programs')
export class Program {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column('text')
  name!: string;

  @Column('char', { length: 3 })
  currency!: string;

  @Column('numeric', { name: 'total_limit', precision: 18, scale: 2 })
  totalLimit!: string;

  @Column('numeric', { precision: 18, scale: 2, default: 0 })
  reserved!: string;

  @Column('bigint', { name: 'treasury_version', default: 0 })
  treasuryVersion!: string;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt!: Date;
}
