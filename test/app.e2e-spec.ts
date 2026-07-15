import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { getDataSourceToken } from '@nestjs/typeorm';
import { KafkaContainer, StartedKafkaContainer } from '@testcontainers/kafka';
import { PostgreSqlContainer, StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { randomUUID } from 'crypto';
import { Kafka, Producer } from 'kafkajs';
import request from 'supertest';
import { DataSource } from 'typeorm';

const TOPIC_UPDATED = 'treasury.capacity.updated';
const TOPIC_RECONCILIATION = 'treasury.capacity.reconciliation';

/**
 * Full-stack e2e against real Postgres and Kafka (testcontainers). Covers the
 * paths that matter for money-handling: auth default-deny, oversubscription
 * under concurrency, idempotent replays, FX conversion, and treasury
 * reconciliation semantics (versioning, dedup, over-allocation).
 */
describe('Program capacity service (e2e)', () => {
  let pg: StartedPostgreSqlContainer;
  let kafka: StartedKafkaContainer;
  let app: INestApplication;
  let dataSource: DataSource;
  let producer: Producer;
  let token: string;

  const SEEDED_USD_PROGRAM = '0be7e00d-8b13-4e78-9e33-3c1c1a3f8f01';

  beforeAll(async () => {
    [pg, kafka] = await Promise.all([
      new PostgreSqlContainer('postgres:16-alpine').start(),
      new KafkaContainer('confluentinc/cp-kafka:7.5.0').withKraft().start(),
    ]);

    const brokers = [`${kafka.getHost()}:${kafka.getMappedPort(9093)}`];
    process.env.DB_HOST = pg.getHost();
    process.env.DB_PORT = String(pg.getPort());
    process.env.DB_USER = pg.getUsername();
    process.env.DB_PASSWORD = pg.getPassword();
    process.env.DB_NAME = pg.getDatabase();
    process.env.DB_MIGRATIONS_RUN = 'true';
    process.env.DB_SEED = 'true';
    process.env.KAFKA_BROKERS = brokers.join(',');
    process.env.KAFKA_GROUP_ID = `capacity-e2e-${randomUUID()}`;

    const kafkaClient = new Kafka({ clientId: 'e2e', brokers });
    const admin = kafkaClient.admin();
    await admin.connect();
    await admin.createTopics({
      topics: [
        { topic: TOPIC_UPDATED, numPartitions: 1 },
        { topic: TOPIC_RECONCILIATION, numPartitions: 1 },
      ],
    });
    await admin.disconnect();
    producer = kafkaClient.producer();
    await producer.connect();

    // Import AppModule only after env is in place: config is read at load time.
    const { AppModule } = await import('../src/app.module');
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    );
    await app.init();
    // Bind a real port before any test fires concurrent requests: supertest
    // lazily calls .listen(0) on first use, and racing that lazy bind across
    // many simultaneous request() calls can reset some connections.
    await app.listen(0);
    dataSource = app.get<DataSource>(getDataSourceToken());

    const tokenResponse = await request(app.getHttpServer())
      .post('/auth/token')
      .send({ username: 'demo', password: 'demo-password' })
      .expect(200);
    token = tokenResponse.body.accessToken;
  }, 240000);

  afterAll(async () => {
    await producer?.disconnect();
    await app?.close();
    await Promise.all([pg?.stop(), kafka?.stop()]);
  });

  const authed = () => ({ Authorization: `Bearer ${token}` });

  /** Test-scoped program so concurrency/kafka tests don't share seeded state. */
  async function createProgram(limit: string, currency = 'USD'): Promise<string> {
    const id = randomUUID();
    await dataSource.query(
      `INSERT INTO programs (id, name, currency, total_limit) VALUES ($1, $2, $3, $4)`,
      [id, `e2e ${id}`, currency, limit],
    );
    return id;
  }

  async function getProgram(id: string): Promise<{ available: string; reserved: string; totalLimit: string }> {
    const res = await request(app.getHttpServer())
      .get(`/programs/${id}`)
      .set(authed())
      .expect(200);
    return res.body;
  }

  async function pollUntil<T>(fn: () => Promise<T>, predicate: (v: T) => boolean, timeoutMs = 30000): Promise<T> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const value = await fn();
      if (predicate(value)) return value;
      if (Date.now() > deadline) throw new Error(`Condition not met within ${timeoutMs}ms`);
      await new Promise((r) => setTimeout(r, 500));
    }
  }

  describe('authentication', () => {
    it('rejects unauthenticated requests', async () => {
      await request(app.getHttpServer()).get('/programs').expect(401);
    });

    it('rejects invalid credentials', async () => {
      await request(app.getHttpServer())
        .post('/auth/token')
        .send({ username: 'demo', password: 'wrong' })
        .expect(401);
    });

    it('serves health without auth', async () => {
      await request(app.getHttpServer()).get('/health').expect(200);
    });
  });

  describe('programs', () => {
    it('lists seeded programs with availability', async () => {
      const res = await request(app.getHttpServer()).get('/programs').set(authed()).expect(200);
      expect(res.body.total).toBeGreaterThanOrEqual(2);
      const usd = res.body.items.find((p: { id: string }) => p.id === SEEDED_USD_PROGRAM);
      expect(usd.totalLimit).toBe('10000000.00');
      expect(usd.available).toBeDefined();
    });

    it('creates a program and immediately exposes it via GET', async () => {
      const created = await request(app.getHttpServer())
        .post('/programs')
        .set(authed())
        .send({ name: 'New Trade Program', currency: 'GBP', totalLimit: '2500000.00' })
        .expect(201);
      expect(created.body.reserved).toBe('0.00');
      expect(created.body.available).toBe('2500000.00');

      const fetched = await getProgram(created.body.id);
      expect(fetched.totalLimit).toBe('2500000.00');

      const entries = await dataSource.query(
        `SELECT entry_type, amount::text, total_limit_after::text FROM capacity_ledger WHERE program_id = $1`,
        [created.body.id],
      );
      expect(entries).toEqual([
        { entry_type: 'PROGRAM_CREATED', amount: '0.00', total_limit_after: '2500000.00' },
      ]);
    });

    it('allows a zero total limit (unfunded program)', async () => {
      const res = await request(app.getHttpServer())
        .post('/programs')
        .set(authed())
        .send({ name: 'Unfunded Program', currency: 'USD', totalLimit: '0.00' })
        .expect(201);
      expect(res.body.available).toBe('0.00');
    });

    it('rejects program creation with an unsupported currency (422)', async () => {
      const res = await request(app.getHttpServer())
        .post('/programs')
        .set(authed())
        .send({ name: 'Bad Currency Program', currency: 'JPY', totalLimit: '1000.00' })
        .expect(422);
      expect(res.body.code).toBe('UNSUPPORTED_CURRENCY');
    });

    it('rejects program creation without auth (401)', async () => {
      await request(app.getHttpServer())
        .post('/programs')
        .send({ name: 'No Auth', currency: 'USD', totalLimit: '1000.00' })
        .expect(401);
    });
  });

  describe('reservations', () => {
    it('reserves capacity and reduces availability', async () => {
      const programId = await createProgram('1000.00');
      const res = await request(app.getHttpServer())
        .post(`/programs/${programId}/reservations`)
        .set(authed())
        .send({ invoiceId: 'INV-1', amount: '250.00', currency: 'USD' })
        .expect(201);
      expect(res.body.reservedAmount).toBe('250.00');
      expect((await getProgram(programId)).available).toBe('750.00');
    });

    it('replays the same invoice idempotently (200, no double reservation)', async () => {
      const programId = await createProgram('1000.00');
      const first = await request(app.getHttpServer())
        .post(`/programs/${programId}/reservations`)
        .set(authed())
        .send({ invoiceId: 'INV-RETRY', amount: '100.00', currency: 'USD' })
        .expect(201);
      const replay = await request(app.getHttpServer())
        .post(`/programs/${programId}/reservations`)
        .set(authed())
        .send({ invoiceId: 'INV-RETRY', amount: '100.00', currency: 'USD' })
        .expect(200);
      expect(replay.body.id).toBe(first.body.id);
      expect((await getProgram(programId)).available).toBe('900.00');
    });

    it('rejects a replay with different terms (409)', async () => {
      const programId = await createProgram('1000.00');
      await request(app.getHttpServer())
        .post(`/programs/${programId}/reservations`)
        .set(authed())
        .send({ invoiceId: 'INV-X', amount: '100.00', currency: 'USD' })
        .expect(201);
      const res = await request(app.getHttpServer())
        .post(`/programs/${programId}/reservations`)
        .set(authed())
        .send({ invoiceId: 'INV-X', amount: '200.00', currency: 'USD' })
        .expect(409);
      expect(res.body.code).toBe('IDEMPOTENCY_CONFLICT');
    });

    it('converts invoice currency at reservation time', async () => {
      const programId = await createProgram('100000.00', 'USD');
      const res = await request(app.getHttpServer())
        .post(`/programs/${programId}/reservations`)
        .set(authed())
        .send({ invoiceId: 'INV-EUR', amount: '1000.00', currency: 'EUR' })
        .expect(201);
      expect(res.body.fxRate).toBe('1.08000000');
      expect(res.body.reservedAmount).toBe('1080.00'); // 1000 EUR * 1.08
      expect((await getProgram(programId)).reserved).toBe('1080.00');
    });

    it('rejects unsupported currencies (422)', async () => {
      const programId = await createProgram('1000.00');
      const res = await request(app.getHttpServer())
        .post(`/programs/${programId}/reservations`)
        .set(authed())
        .send({ invoiceId: 'INV-JPY', amount: '100.00', currency: 'JPY' })
        .expect(422);
      expect(res.body.code).toBe('UNSUPPORTED_CURRENCY');
    });

    it('rejects reservations exceeding capacity (409)', async () => {
      const programId = await createProgram('1000.00');
      const res = await request(app.getHttpServer())
        .post(`/programs/${programId}/reservations`)
        .set(authed())
        .send({ invoiceId: 'INV-BIG', amount: '1000.01', currency: 'USD' })
        .expect(409);
      expect(res.body.code).toBe('INSUFFICIENT_CAPACITY');
    });

    it('never oversubscribes under concurrent reservations', async () => {
      const programId = await createProgram('1000.00');
      const attempts = 20; // 20 x 100.00 attempted against a 1000.00 limit

      const results = await Promise.all(
        Array.from({ length: attempts }, (_, i) =>
          request(app.getHttpServer())
            .post(`/programs/${programId}/reservations`)
            .set(authed())
            .send({ invoiceId: `INV-C-${i}`, amount: '100.00', currency: 'USD' }),
        ),
      );

      const succeeded = results.filter((r) => r.status === 201);
      const rejected = results.filter((r) => r.status === 409);
      expect(succeeded).toHaveLength(10);
      expect(rejected).toHaveLength(10);

      const program = await getProgram(programId);
      expect(program.reserved).toBe('1000.00');
      expect(program.available).toBe('0.00');

      // DB-level invariant: sum of ACTIVE reservations equals the counter.
      const [{ sum }] = await dataSource.query(
        `SELECT COALESCE(SUM(reserved_amount), 0)::text AS sum
         FROM reservations WHERE program_id = $1 AND status = 'ACTIVE'`,
        [programId],
      );
      expect(sum).toBe('1000.00');
    });

    it('releases capacity idempotently', async () => {
      const programId = await createProgram('1000.00');
      const reservation = await request(app.getHttpServer())
        .post(`/programs/${programId}/reservations`)
        .set(authed())
        .send({ invoiceId: 'INV-REL', amount: '400.00', currency: 'USD' })
        .expect(201);

      await request(app.getHttpServer())
        .post(`/reservations/${reservation.body.id}/release`)
        .set(authed())
        .expect(200);
      expect((await getProgram(programId)).available).toBe('1000.00');

      // Releasing again is a no-op, not an error, and does not double-credit.
      const replay = await request(app.getHttpServer())
        .post(`/reservations/${reservation.body.id}/release`)
        .set(authed())
        .expect(200);
      expect(replay.body.status).toBe('RELEASED');
      expect((await getProgram(programId)).available).toBe('1000.00');
    });
  });

  describe('treasury via Kafka', () => {
    async function send(topic: string, payload: object, messageId = randomUUID()): Promise<string> {
      await producer.send({
        topic,
        messages: [
          {
            key: (payload as { programId: string }).programId,
            value: JSON.stringify(payload),
            headers: { messageId },
          },
        ],
      });
      return messageId;
    }

    it('applies a capacity update from the treasury', async () => {
      const programId = await createProgram('1000.00');
      await send(TOPIC_UPDATED, {
        programId,
        totalLimit: '2500.00',
        version: 1,
        occurredAt: new Date().toISOString(),
      });
      const program = await pollUntil(
        () => getProgram(programId),
        (p) => p.totalLimit === '2500.00',
      );
      expect(program.available).toBe('2500.00');
    });

    it('applies a reconciliation snapshot and ignores stale versions', async () => {
      const programId = await createProgram('1000.00');
      await send(TOPIC_RECONCILIATION, {
        programId,
        totalLimit: '5000.00',
        reserved: '1200.00',
        version: 10,
        snapshotAt: new Date().toISOString(),
      });
      await pollUntil(
        () => getProgram(programId),
        (p) => p.totalLimit === '5000.00' && p.reserved === '1200.00',
      );

      // Older version must be dropped even though it arrives later.
      await send(TOPIC_RECONCILIATION, {
        programId,
        totalLimit: '9999.00',
        reserved: '0.00',
        version: 5,
        snapshotAt: new Date().toISOString(),
      });
      await pollUntil(
        () => dataSource.query(`SELECT count(*)::int AS c FROM processed_messages`),
        () => true, // just give the consumer a beat; assertion below is the check
      );
      await new Promise((r) => setTimeout(r, 2000));
      const program = await getProgram(programId);
      expect(program.totalLimit).toBe('5000.00');
      expect(program.reserved).toBe('1200.00');
    });

    it('deduplicates redelivered messages by messageId', async () => {
      const programId = await createProgram('1000.00');
      const messageId = randomUUID();
      await send(
        TOPIC_UPDATED,
        { programId, totalLimit: '2000.00', version: 1, occurredAt: new Date().toISOString() },
        messageId,
      );
      await pollUntil(() => getProgram(programId), (p) => p.totalLimit === '2000.00');

      // Same messageId, higher version: must be dropped by dedup, not applied.
      await send(
        TOPIC_UPDATED,
        { programId, totalLimit: '7777.00', version: 2, occurredAt: new Date().toISOString() },
        messageId,
      );
      await new Promise((r) => setTimeout(r, 2000));
      expect((await getProgram(programId)).totalLimit).toBe('2000.00');
    });

    it('accepts over-allocating snapshots and floors availability at 0', async () => {
      const programId = await createProgram('1000.00');
      await send(TOPIC_RECONCILIATION, {
        programId,
        totalLimit: '500.00',
        reserved: '800.00',
        version: 1,
        snapshotAt: new Date().toISOString(),
      });
      const program = await pollUntil(
        () => getProgram(programId),
        (p) => p.totalLimit === '500.00',
      );
      expect(program.reserved).toBe('800.00');
      expect(program.available).toBe('0.00');
    });

    it('records treasury changes in the audit ledger', async () => {
      const programId = await createProgram('1000.00');
      await send(TOPIC_UPDATED, {
        programId,
        totalLimit: '3000.00',
        version: 1,
        occurredAt: new Date().toISOString(),
      });
      await pollUntil(() => getProgram(programId), (p) => p.totalLimit === '3000.00');

      const entries = await dataSource.query(
        `SELECT entry_type, amount::text, total_limit_after::text FROM capacity_ledger WHERE program_id = $1`,
        [programId],
      );
      // amount is always a delta to `reserved`; TREASURY_ADJUST doesn't touch
      // it, so amount is 0 and the limit change is visible in total_limit_after.
      expect(entries).toEqual([
        { entry_type: 'TREASURY_ADJUST', amount: '0.00', total_limit_after: '3000.00' },
      ]);
    });
  });
});
