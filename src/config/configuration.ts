export interface AppConfig {
  port: number;
  logLevel: string;
  db: {
    host: string;
    port: number;
    user: string;
    password: string;
    name: string;
    migrationsRun: boolean;
    seed: boolean;
  };
  kafka: {
    brokers: string[];
    clientId: string;
    groupId: string;
    topics: {
      capacityUpdated: string;
      reconciliation: string;
    };
    dlqSuffix: string;
    handlerRetries: number;
  };
  auth: {
    jwtSecret: string;
    jwtExpiresIn: string;
    demoUser: string;
    demoPassword: string;
  };
}

export default (): AppConfig => ({
  port: parseInt(process.env.PORT ?? '3000', 10),
  logLevel: process.env.LOG_LEVEL ?? 'info',
  db: {
    host: process.env.DB_HOST ?? 'localhost',
    port: parseInt(process.env.DB_PORT ?? '5432', 10),
    user: process.env.DB_USER ?? 'capacity',
    password: process.env.DB_PASSWORD ?? 'capacity',
    name: process.env.DB_NAME ?? 'capacity',
    migrationsRun: (process.env.DB_MIGRATIONS_RUN ?? 'true') === 'true',
    seed: (process.env.DB_SEED ?? 'true') === 'true',
  },
  kafka: {
    brokers: (process.env.KAFKA_BROKERS ?? 'localhost:9092').split(','),
    clientId: process.env.KAFKA_CLIENT_ID ?? 'capacity-service',
    groupId: process.env.KAFKA_GROUP_ID ?? 'capacity-service',
    topics: {
      capacityUpdated: process.env.KAFKA_TOPIC_CAPACITY_UPDATED ?? 'treasury.capacity.updated',
      reconciliation:
        process.env.KAFKA_TOPIC_RECONCILIATION ?? 'treasury.capacity.reconciliation',
    },
    dlqSuffix: process.env.KAFKA_DLQ_SUFFIX ?? '.dlq',
    handlerRetries: parseInt(process.env.KAFKA_HANDLER_RETRIES ?? '3', 10),
  },
  auth: {
    jwtSecret: requireInProduction('JWT_SECRET', 'dev-only-secret'),
    jwtExpiresIn: process.env.JWT_EXPIRES_IN ?? '1h',
    demoUser: process.env.DEMO_USER ?? 'demo',
    demoPassword: requireInProduction('DEMO_PASSWORD', 'demo-password'),
  },
});

function requireInProduction(name: string, devFallback: string): string {
  const value = process.env[name];
  if (value) return value;
  if (process.env.NODE_ENV === 'production') {
    throw new Error(`Missing required environment variable ${name}`);
  }
  return devFallback;
}
