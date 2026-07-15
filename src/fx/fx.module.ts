import { Module } from '@nestjs/common';
import { FX_RATE_PROVIDER } from './fx-rate.provider';
import { StaticFxRateProvider } from './static-fx-rate.provider';

@Module({
  providers: [{ provide: FX_RATE_PROVIDER, useClass: StaticFxRateProvider }],
  exports: [FX_RATE_PROVIDER],
})
export class FxModule {}
