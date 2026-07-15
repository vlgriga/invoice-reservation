import { Column, CreateDateColumn, Entity, PrimaryColumn } from 'typeorm';

/**
 * Consumer-side dedup for at-least-once Kafka delivery. The row is inserted in
 * the same transaction that applies the message, so "processed" and "applied"
 * can never diverge.
 */
@Entity('processed_messages')
export class ProcessedMessage {
  @PrimaryColumn('text', { name: 'message_id' })
  messageId!: string;

  @Column('text')
  topic!: string;

  @CreateDateColumn({ name: 'processed_at', type: 'timestamptz' })
  processedAt!: Date;
}
