import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, Unique } from 'typeorm';

export enum ReservationStatus {
  ACTIVE = 'ACTIVE',
  RELEASED = 'RELEASED',
}

/**
 * Capacity reserved by one invoice. UNIQUE(program_id, invoice_id) is the
 * idempotency key: retrying a reservation for the same invoice returns the
 * existing row instead of double-reserving.
 *
 * The FX rate and the converted `reservedAmount` (program currency) are frozen
 * at reservation time; release returns exactly `reservedAmount`, so later rate
 * changes can never corrupt the program balance.
 */
@Entity('reservations')
@Unique('uq_reservations_program_invoice', ['programId', 'invoiceId'])
@Index('ix_reservations_program_status', ['programId', 'status'])
export class Reservation {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column('uuid', { name: 'program_id' })
  programId!: string;

  @Column('text', { name: 'invoice_id' })
  invoiceId!: string;

  @Column('numeric', { name: 'invoice_amount', precision: 18, scale: 2 })
  invoiceAmount!: string;

  @Column('char', { name: 'invoice_currency', length: 3 })
  invoiceCurrency!: string;

  @Column('numeric', { name: 'fx_rate', precision: 18, scale: 8 })
  fxRate!: string;

  @Column('numeric', { name: 'reserved_amount', precision: 18, scale: 2 })
  reservedAmount!: string;

  @Column('text', { default: ReservationStatus.ACTIVE })
  status!: ReservationStatus;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;

  @Column('timestamptz', { name: 'released_at', nullable: true })
  releasedAt!: Date | null;
}
