import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { LedgerModule } from '../ledger/ledger.module';
import { Program } from '../programs/program.entity';
import { ProcessedMessage } from './processed-message.entity';
import { TreasuryConsumer } from './treasury.consumer';
import { TreasuryService } from './treasury.service';

@Module({
  imports: [TypeOrmModule.forFeature([Program, ProcessedMessage]), LedgerModule],
  providers: [TreasuryService, TreasuryConsumer],
  exports: [TreasuryConsumer],
})
export class TreasuryModule {}
