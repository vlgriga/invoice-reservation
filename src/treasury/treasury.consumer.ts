import {
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnApplicationShutdown,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Consumer, EachMessagePayload, Kafka, Producer, logLevel } from 'kafkajs';
import {
  MessageValidationError,
  parseMessage,
  TreasuryCapacityUpdatedMessage,
  TreasuryReconciliationMessage,
} from './messages';
import { TreasuryService } from './treasury.service';

/**
 * kafkajs consumer with manual offset commits: the offset is committed only
 * after the message's database transaction has committed, so a crash between
 * the two causes a redelivery that the dedup table turns into a no-op —
 * effectively exactly-once application.
 *
 * Failure policy: validation errors go straight to the DLQ (retrying cannot
 * fix a malformed message); transient errors are retried with backoff, then
 * DLQ'd so one poison message cannot stall the partition.
 */
@Injectable()
export class TreasuryConsumer implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(TreasuryConsumer.name);
  private readonly kafka: Kafka;
  private readonly consumer: Consumer;
  private readonly producer: Producer;
  private readonly topics: { capacityUpdated: string; reconciliation: string };
  private readonly dlqSuffix: string;
  private readonly handlerRetries: number;
  private connected = false;

  constructor(
    private readonly treasuryService: TreasuryService,
    config: ConfigService,
  ) {
    this.kafka = new Kafka({
      clientId: config.get<string>('kafka.clientId'),
      brokers: config.get<string[]>('kafka.brokers')!,
      logLevel: logLevel.WARN,
      retry: { retries: 10 },
    });
    this.consumer = this.kafka.consumer({ groupId: config.get<string>('kafka.groupId')! });
    this.producer = this.kafka.producer();
    this.topics = config.get('kafka.topics')!;
    this.dlqSuffix = config.get<string>('kafka.dlqSuffix')!;
    this.handlerRetries = config.get<number>('kafka.handlerRetries')!;
  }

  isConnected(): boolean {
    return this.connected;
  }

  async onApplicationBootstrap(): Promise<void> {
    await this.producer.connect();
    await this.consumer.connect();
    this.connected = true;
    this.consumer.on(this.consumer.events.CRASH, (event) => {
      this.connected = false;
      this.logger.error(`Kafka consumer crashed: ${event.payload.error.message}`);
    });

    await this.consumer.subscribe({
      topics: [this.topics.capacityUpdated, this.topics.reconciliation],
      fromBeginning: true,
    });

    await this.consumer.run({
      autoCommit: false,
      eachMessage: async (payload) => {
        await this.handleWithRetryAndDlq(payload);
        await this.consumer.commitOffsets([
          {
            topic: payload.topic,
            partition: payload.partition,
            offset: (BigInt(payload.message.offset) + 1n).toString(),
          },
        ]);
      },
    });
    this.logger.log(
      `Consuming from ${this.topics.capacityUpdated}, ${this.topics.reconciliation}`,
    );
  }

  async onApplicationShutdown(): Promise<void> {
    this.connected = false;
    await this.consumer.disconnect().catch(() => undefined);
    await this.producer.disconnect().catch(() => undefined);
  }

  private async handleWithRetryAndDlq(payload: EachMessagePayload): Promise<void> {
    const messageId = this.messageIdOf(payload);
    let attempt = 0;
    for (;;) {
      try {
        await this.dispatch(payload, messageId);
        return;
      } catch (error) {
        const retryable = !(error instanceof MessageValidationError);
        attempt += 1;
        if (retryable && attempt <= this.handlerRetries) {
          this.logger.warn(
            `Retry ${attempt}/${this.handlerRetries} for message ${messageId}: ${errorMessage(error)}`,
          );
          await sleep(200 * attempt);
          continue;
        }
        await this.sendToDlq(payload, messageId, error);
        return;
      }
    }
  }

  private async dispatch(payload: EachMessagePayload, messageId: string): Promise<void> {
    const { topic, message } = payload;
    if (topic === this.topics.capacityUpdated) {
      const parsed = parseMessage(TreasuryCapacityUpdatedMessage, message.value);
      const outcome = await this.treasuryService.applyCapacityUpdated(parsed, messageId, topic);
      this.logOutcome(topic, messageId, parsed.programId, outcome);
    } else if (topic === this.topics.reconciliation) {
      const parsed = parseMessage(TreasuryReconciliationMessage, message.value);
      const outcome = await this.treasuryService.applyReconciliation(parsed, messageId, topic);
      this.logOutcome(topic, messageId, parsed.programId, outcome);
    } else {
      throw new MessageValidationError(`No handler for topic ${topic}`);
    }
  }

  private logOutcome(topic: string, messageId: string, programId: string, outcome: string): void {
    const line = `${topic} message ${messageId} for program ${programId}: ${outcome}`;
    if (outcome === 'applied') this.logger.log(line);
    else this.logger.warn(line);
  }

  private async sendToDlq(
    payload: EachMessagePayload,
    messageId: string,
    error: unknown,
  ): Promise<void> {
    const dlqTopic = `${payload.topic}${this.dlqSuffix}`;
    this.logger.error(`Sending message ${messageId} to ${dlqTopic}: ${errorMessage(error)}`);
    await this.producer.send({
      topic: dlqTopic,
      messages: [
        {
          key: payload.message.key,
          value: payload.message.value,
          headers: {
            ...payload.message.headers,
            'dlq-reason': errorMessage(error),
            'dlq-source-topic': payload.topic,
            'dlq-source-offset': payload.message.offset,
          },
        },
      ],
    });
  }

  /**
   * Always topic-qualified: a bare producer-set header is not guaranteed
   * unique *across* topics (e.g. a per-event sequence number reused by both
   * capacity-updated and reconciliation streams), and dedup keys on message_id
   * alone — an unqualified collision would silently drop an unrelated message.
   */
  private messageIdOf(payload: EachMessagePayload): string {
    const header = payload.message.headers?.messageId;
    const id = header ? header.toString() : `${payload.partition}:${payload.message.offset}`;
    return `${payload.topic}:${id}`;
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
