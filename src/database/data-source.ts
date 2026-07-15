import 'reflect-metadata';
import { DataSource } from 'typeorm';
import { PostgresConnectionOptions } from 'typeorm/driver/postgres/PostgresConnectionOptions';
import { Program } from '../programs/program.entity';
import { Reservation } from '../reservations/reservation.entity';
import { LedgerEntry } from '../ledger/ledger-entry.entity';
import { ProcessedMessage } from '../treasury/processed-message.entity';
import { InitialSchema1752300000000 } from './migrations/1752300000000-InitialSchema';

export const entities = [Program, Reservation, LedgerEntry, ProcessedMessage];
export const migrations = [InitialSchema1752300000000];

/** Shared between the Nest app (TypeOrmModule) and the TypeORM CLI. */
export function buildDataSourceOptions(
  env: NodeJS.ProcessEnv = process.env,
): PostgresConnectionOptions {
  return {
    type: 'postgres',
    host: env.DB_HOST ?? 'localhost',
    port: parseInt(env.DB_PORT ?? '5432', 10),
    username: env.DB_USER ?? 'capacity',
    password: env.DB_PASSWORD ?? 'capacity',
    database: env.DB_NAME ?? 'capacity',
    entities,
    migrations,
    // Schema is owned by migrations, never by synchronize.
    synchronize: false,
    migrationsRun: (env.DB_MIGRATIONS_RUN ?? 'true') === 'true',
  };
}

export default new DataSource(buildDataSourceOptions());
