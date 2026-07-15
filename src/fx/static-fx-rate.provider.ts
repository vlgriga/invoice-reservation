import { Injectable } from '@nestjs/common';
import Big from 'big.js';
import { FxRateProvider } from './fx-rate.provider';

/**
 * Static rate table quoted against USD; cross rates are derived through USD
 * (from -> USD -> to). Assumption documented in the README: real deployments
 * would source rates from a market data feed with validity windows.
 */
@Injectable()
export class StaticFxRateProvider implements FxRateProvider {
  private readonly usdPerUnit: Record<string, string> = {
    USD: '1',
    EUR: '1.08',
    GBP: '1.27',
  };

  getRate(from: string, to: string): Big | null {
    const fromUsd = this.usdPerUnit[from];
    const toUsd = this.usdPerUnit[to];
    if (!fromUsd || !toUsd) return null;
    if (from === to) return new Big(1);
    // 8 dp matches the fx_rate column scale.
    return new Big(new Big(fromUsd).div(toUsd).toFixed(8));
  }
}
