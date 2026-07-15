# Program Capacity & Invoice Reservation Service

Tracks financing-program credit capacity in real time. Approving an invoice for early
payment **reserves** part of a program's credit limit; repayment **releases** it.
Availability is exposed over an authenticated REST API, and an external treasury system
feeds capacity changes and bulk reconciliation snapshots over **Kafka**.

Built with NestJS + TypeScript, PostgreSQL (TypeORM), and kafkajs.

## Quickstart

```bash
docker compose up --build
```

That starts Postgres, Kafka (KRaft, single node), and the service on
`http://localhost:3000`. Migrations and demo seeds run automatically on boot.
Swagger UI: **http://localhost:3000/docs** · Health: `GET /health`.

### Try it

```bash
# 1. Get a token (demo credentials are compose-provided env vars)
TOKEN=$(curl -s -X POST localhost:3000/auth/token \
  -H 'Content-Type: application/json' \
  -d '{"username":"demo","password":"demo-password"}' | jq -r .accessToken)

# 2. Seeded USD program ($10M limit) — or create your own:
PROGRAM=0be7e00d-8b13-4e78-9e33-3c1c1a3f8f01
curl -s localhost:3000/programs/$PROGRAM -H "Authorization: Bearer $TOKEN" | jq

curl -s -X POST localhost:3000/programs \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"name":"New Trade Program","currency":"GBP","totalLimit":"2500000.00"}' | jq

# 3. Reserve capacity for a EUR invoice against the USD program
curl -s -X POST localhost:3000/programs/$PROGRAM/reservations \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"invoiceId":"INV-2026-0001","amount":"250000.00","currency":"EUR"}' | jq
# -> 201 with fxRate and reservedAmount (in USD); repeat the call -> 200, same reservation

# 4. Availability dropped
curl -s localhost:3000/programs/$PROGRAM -H "Authorization: Bearer $TOKEN" | jq .available

# 5. Release it (idempotent)
RES_ID=<id from step 3>
curl -s -X POST localhost:3000/reservations/$RES_ID/release \
  -H "Authorization: Bearer $TOKEN" | jq
```

### Simulate the treasury system

The simulator produces Kafka messages the service consumes (run on the host,
brokers default to `localhost:9092` which compose exposes):

```bash
# Raise the program limit (incremental update, version must increase)
npm run simulate -- update --limit 12000000.00 --version 1

# Bulk reconciliation snapshot: overwrite limit + reserved
npm run simulate -- reconcile --limit 8000000.00 --reserved 1500000.00 --version 2

# Stale version -> logged and dropped
npm run simulate -- reconcile --limit 999.00 --reserved 0.00 --version 1

# Redelivery of the same messageId -> deduplicated
npm run simulate -- update --limit 42.00 --version 99 --message-id fixed-id-1
npm run simulate -- update --limit 43.00 --version 100 --message-id fixed-id-1
```

## Tests

```bash
npm test          # unit tests (no infrastructure needed)
npm run test:e2e  # full-stack e2e via testcontainers (needs Docker; pulls postgres + kafka)
```

The e2e suite proves the properties that matter for money handling: no
oversubscription under 20 parallel reservations, idempotent replays (API and
Kafka), FX conversion, reconciliation versioning, and the over-allocation edge
case.

## API

| Method | Path | Description |
|---|---|---|
| POST | `/auth/token` | Issue JWT (demo user, rate-limited 5/min/IP) — public |
| POST | `/programs` | Create a financing program — 201; 422 unsupported currency |
| GET | `/programs` | List programs with `available` (paginated) |
| GET | `/programs/:id` | One program with `available` |
| POST | `/programs/:id/reservations` | Reserve capacity for an invoice — 201; replay 200; 409 insufficient/conflict; 422 unsupported currency |
| POST | `/reservations/:id/release` | Release a reservation (idempotent) — 200 |
| GET | `/programs/:id/reservations` | List reservations (paginated, `?status=` filter) |
| GET | `/health` | DB + Kafka consumer health — public |

Errors use a uniform envelope with a stable machine-readable `code`
(`INSUFFICIENT_CAPACITY`, `IDEMPOTENCY_CONFLICT`, `UNSUPPORTED_CURRENCY`, ...).

## Design

### Concurrency: why reservations can't oversubscribe

Each reservation runs in one transaction: insert the reservation row, then

```sql
UPDATE programs SET reserved = reserved + $amount
WHERE id = $id AND reserved + $amount <= total_limit
```

The conditional UPDATE takes the row lock and re-evaluates the guard against the
latest committed value, so parallel requests serialize on the program row and the
limit can never be exceeded — no `SELECT ... FOR UPDATE`, no serializable
isolation, no lock window between check and write. Zero rows affected → the
transaction rolls back (removing the reservation row) → `409`.

### Idempotency

- **API**: `UNIQUE(program_id, invoice_id)` — an invoice reserves once. A replay
  with the same terms returns the existing reservation (200); different terms →
  `409 IDEMPOTENCY_CONFLICT`. Release flips `ACTIVE → RELEASED` with a guarded
  UPDATE, so double-release is a no-op.
- **Kafka**: messages carry a `messageId` header recorded in `processed_messages`
  *inside the same transaction* as the state change; offsets are committed only
  after the DB commit. At-least-once delivery therefore becomes exactly-once
  application. The dedup key is always `topic:messageId` — a bare producer
  header isn't assumed unique *across* topics, only within one.

### Multi-currency

Invoices are converted to the program currency **once, at reservation time**; the
rate and converted amount are frozen on the reservation row. Release returns
exactly the frozen amount — re-converting at release with a moved rate would
corrupt the program balance. Money is `NUMERIC` in Postgres, decimal strings in
the API, and big.js in code; JS floats never touch amounts.

### Treasury feed & reconciliation

Two topics, keyed by `programId` (per-program ordering within a partition):

- `treasury.capacity.updated` — incremental limit change
  `{programId, totalLimit, version, occurredAt}`
- `treasury.capacity.reconciliation` — full-state snapshot
  `{programId, totalLimit, reserved, version, snapshotAt}`

`version` is monotonic per program and stored on the program row; a message is
applied only if its version is greater, so late or out-of-order deliveries are
dropped as stale. Malformed messages go straight to a `<topic>.dlq`; transient
failures retry with backoff before DLQ-ing, so one poison message can't stall the
partition.

Every capacity movement (program creation, reserve, release, treasury adjust,
reconcile) appends to the `capacity_ledger` audit table with the counters after
the change. `amount` is always a delta to `reserved` — the counter every entry
type but TREASURY_ADJUST moves — so summing it per program reconstructs the
reserved balance; a limit-only change (TREASURY_ADJUST, and the initial limit on
PROGRAM_CREATED) records `amount: 0` and the limit is read from
`total_limit_after` instead, keeping one consistent column semantics rather than
overloading `amount` with two different meanings depending on entry type.

### Data model

```
programs            id, currency, total_limit, reserved (counter), treasury_version
reservations        UNIQUE(program_id, invoice_id), fx_rate, reserved_amount, status
capacity_ledger     append-only audit trail of every movement
processed_messages  Kafka consumer dedup
```

### Security

- **Authn/authz**: every route requires a JWT bearer token by default (global
  guard, `@Public()` opt-out for `/auth/token` and `/health`); the JWT strategy
  pins `algorithms: ['HS256']` explicitly rather than trusting the library
  default, as defense-in-depth against algorithm-confusion forgeries.
- **Rate limiting**: `/auth/token` is capped at 5 requests/min per IP
  (`@nestjs/throttler`), scoped to that route only — a blanket API-wide limit
  would risk throttling legitimate bursts (e.g. many concurrent reservation
  calls) rather than the brute-force risk that actually matters here.
- **HTTP hardening**: `helmet()` sets standard security headers (frame-options,
  no-sniff, HSTS, ...). Content-Security-Policy is disabled: its default
  script-src blocks Swagger UI's inline bootstrap at `/docs`, and Swagger is the
  only HTML this API serves — every other response is JSON, so CSP's XSS
  protection isn't load-bearing here.
- **Injection**: every raw SQL call site is parameterized (`$1, $2, ...`); none
  interpolate request-derived values into a query string.
- **Input validation**: global `ValidationPipe({whitelist, forbidNonWhitelisted})`
  rejects unknown fields (no mass-assignment); Kafka message payloads are
  validated with the same class-validator decorators before being applied.
- **Dependency hygiene**: `npm audit --omit=dev` is clean. Advisories exist only
  in `testcontainers` and its transitive deps (`dockerode`/`undici`/`uuid`) — a
  dev-only e2e dependency, pruned from the production image by the Dockerfile's
  `npm prune --omit=dev` before the runtime stage, so it never ships.

## Assumptions & trade-offs

1. **FX rates are static** (USD/EUR/GBP, quoted through USD) behind an
   `FxRateProvider` interface — the seam where a real rates service would plug in.
   All supported currencies use 2 decimals; zero-decimal currencies (JPY) are out
   of scope.
2. **The treasury message contract is defined here** since the external system is
   simulated. Reconciliation snapshots carry counters (limit + reserved), not the
   full reservation list — the treasury is authoritative for totals, this service
   remains the detail record for invoice reservations.
3. **A snapshot may set `total_limit` below `reserved`** (over-allocation). It is
   accepted — the treasury is the system of record — availability floors at `0`,
   the discrepancy lands in the ledger, and a warning is logged. Rejecting the
   snapshot would silently diverge from the source of truth.
4. **Auth is a stand-in**: one demo user from env config and locally-issued JWTs.
   Production would use a real identity provider (OIDC); the guard, token format,
   and default-deny setup (`@Public` opt-out) would not change.
5. **Reservations are also releasable only via API**, not via treasury messages;
   a reconciliation that disagrees with local reservations adjusts counters, not
   reservation rows (they stay for audit).
6. **Single service, single consumer instance** locally. Partitioning by
   `programId` means consumer groups scale horizontally without reordering a
   program's events.
7. **Non-goals**: Redis (Postgres row locking is the bottleneck-appropriate tool
   at this scale), GraphQL/gRPC, real OIDC, multi-region.
8. **Demo secrets live in docker-compose env** for one-command local runs; a real
   deployment injects them from a secret store.
9. **Kafka topics are provisioned explicitly** by a one-shot `kafka-init`
   service (`kafka-topics.sh --create`) that `app` waits on, rather than relying
   on broker auto-create. On a brand-new broker the consumer's first subscribe
   can race auto-create and crash on `UNKNOWN_TOPIC_OR_PARTITION`; explicit
   provisioning is also closer to how a real cluster is usually run (auto-create
   disabled, topics managed deliberately).
10. **Postgres is exposed on host port 5433**, not 5432, purely to avoid
    clashing with a Postgres another project may already have bound locally;
    the app always talks to Postgres over the internal Docker network on 5432
    regardless, so this only affects host tools connecting from outside compose.
11. **Program names are not unique.** Two `POST /programs` calls with the same
    `name` create two distinct programs — there's no natural idempotency key
    for program setup the way `invoiceId` is one for reservations, and the
    task doesn't specify one. A real onboarding flow would likely enforce
    uniqueness at the product level (e.g. one program per treasury account id).
12. **`POST /programs` isn't rate-limited** the way `/auth/token` is. It's
    already behind the JWT guard (unlike the public token endpoint, where the
    threat is credential brute force), so the risk profile is different — a
    compromised/leaked token, not an anonymous attacker. Scoping throttling
    here was deferred rather than risking a global limit that could interact
    with legitimate concurrent-reservation bursts elsewhere in the API.
13. **No authorization tiers (RBAC).** Every valid token has identical access —
    there's no user/admin split, and no distinction between operational actions
    (reserve, release, read) and higher-privilege ones (creating a program /
    setting its credit limit). A real deployment would add a `RolesGuard` +
    `@Roles()` decorator (NestJS's standard pattern) and gate `POST /programs`
    behind an admin/underwriting role at minimum; deferred here since the task
    only requires authentication, not authorization.

## Project layout

```
src/
  auth/          JWT strategy, global guard (default-deny), /auth/token
  programs/      program entity + availability endpoints
  reservations/  the transactional reserve/release write path
  treasury/      Kafka consumer, versioned apply, dedup, DLQ
  fx/            FxRateProvider interface + static implementation
  ledger/        append-only capacity audit trail
  common/        money utils (big.js), error envelope filter, pagination
  database/      data-source, migrations, idempotent seeds
scripts/treasury-simulator/   Kafka producer CLI
test/            e2e suite (testcontainers: real Postgres + Kafka)
```
