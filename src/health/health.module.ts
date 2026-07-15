import { Module } from '@nestjs/common';
import { TerminusModule } from '@nestjs/terminus';
import { TreasuryModule } from '../treasury/treasury.module';
import { HealthController } from './health.controller';

@Module({
  imports: [TerminusModule, TreasuryModule],
  controllers: [HealthController],
})
export class HealthModule {}
