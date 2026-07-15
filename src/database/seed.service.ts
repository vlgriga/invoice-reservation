import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';

/**
 * Idempotent demo seed (fixed UUIDs, ON CONFLICT DO NOTHING) so the service is
 * usable straight after `docker compose up`. Disabled with DB_SEED=false.
 */
@Injectable()
export class SeedService implements OnApplicationBootstrap {
  private readonly logger = new Logger(SeedService.name);

  static readonly PROGRAM_USD = '0be7e00d-8b13-4e78-9e33-3c1c1a3f8f01';
  static readonly PROGRAM_EUR = '9f2b3a71-52aa-4a5c-9d10-6f5e2b7c9d02';

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly config: ConfigService,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    if (!this.config.get<boolean>('db.seed')) return;
    await this.seed();
  }

  async seed(): Promise<void> {
    await this.dataSource.query(
      `INSERT INTO programs (id, name, currency, total_limit)
       VALUES
         ($1, 'Acme Supply Chain Finance', 'USD', 10000000.00),
         ($2, 'EuroTrade Receivables', 'EUR', 5000000.00)
       ON CONFLICT (id) DO NOTHING`,
      [SeedService.PROGRAM_USD, SeedService.PROGRAM_EUR],
    );
    this.logger.log('Demo programs seeded (idempotent)');
  }
}
