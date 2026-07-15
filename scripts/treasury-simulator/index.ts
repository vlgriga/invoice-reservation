/**
 * Simulates the external treasury system by producing Kafka messages the
 * service consumes. Usage (brokers default to localhost:9092):
 *
 *   npm run simulate -- update    --program <uuid> --limit 12000000.00 --version 2
 *   npm run simulate -- reconcile --program <uuid> --limit 8000000.00 --reserved 1500000.00 --version 3
 *
 * Omitting --program targets the seeded USD demo program. Re-sending the same
 * --message-id demonstrates consumer dedup; a lower --version demonstrates
 * stale-message handling.
 */
import { randomUUID } from 'crypto';
import { Kafka, logLevel } from 'kafkajs';

const SEEDED_USD_PROGRAM = '0be7e00d-8b13-4e78-9e33-3c1c1a3f8f01';

const TOPICS = {
  update: process.env.KAFKA_TOPIC_CAPACITY_UPDATED ?? 'treasury.capacity.updated',
  reconcile: process.env.KAFKA_TOPIC_RECONCILIATION ?? 'treasury.capacity.reconciliation',
};

function argValue(name: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

async function main(): Promise<void> {
  const command = process.argv[2];
  if (command !== 'update' && command !== 'reconcile') {
    console.error('Usage: simulate <update|reconcile> [--program id] [--limit n] ' +
      '[--reserved n] [--version n] [--message-id id]');
    process.exit(1);
  }

  const programId = argValue('program') ?? SEEDED_USD_PROGRAM;
  const version = parseInt(argValue('version') ?? '1', 10);
  const messageId = argValue('message-id') ?? randomUUID();
  const limit = argValue('limit') ?? '10000000.00';

  const payload =
    command === 'update'
      ? { programId, totalLimit: limit, version, occurredAt: new Date().toISOString() }
      : {
          programId,
          totalLimit: limit,
          reserved: argValue('reserved') ?? '0.00',
          version,
          snapshotAt: new Date().toISOString(),
        };
  const topic = TOPICS[command];

  const kafka = new Kafka({
    clientId: 'treasury-simulator',
    brokers: (process.env.KAFKA_BROKERS ?? 'localhost:9092').split(','),
    logLevel: logLevel.NOTHING,
  });
  const producer = kafka.producer();
  await producer.connect();
  await producer.send({
    topic,
    messages: [
      {
        key: programId,
        value: JSON.stringify(payload),
        headers: { messageId },
      },
    ],
  });
  await producer.disconnect();
  console.log(`Sent to ${topic} (messageId=${messageId}):`);
  console.log(JSON.stringify(payload, null, 2));
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
