import Big from 'big.js';
import { StaticFxRateProvider } from './static-fx-rate.provider';

describe('StaticFxRateProvider', () => {
  const provider = new StaticFxRateProvider();

  it('returns 1 for same-currency pairs', () => {
    expect(provider.getRate('USD', 'USD')!.eq(1)).toBe(true);
  });

  it('quotes direct rates against USD', () => {
    expect(provider.getRate('EUR', 'USD')!.eq('1.08')).toBe(true);
  });

  it('derives cross rates through USD', () => {
    const eurGbp = provider.getRate('EUR', 'GBP')!;
    expect(eurGbp.eq(new Big('1.08').div('1.27').toFixed(8))).toBe(true);
  });

  it('rate round-trips are consistent within rounding tolerance', () => {
    const there = provider.getRate('EUR', 'GBP')!;
    const back = provider.getRate('GBP', 'EUR')!;
    const roundTrip = new Big('1000').times(there).times(back);
    expect(roundTrip.minus('1000').abs().lt('0.01')).toBe(true);
  });

  it('returns null for unsupported currencies', () => {
    expect(provider.getRate('JPY', 'USD')).toBeNull();
    expect(provider.getRate('USD', 'XXX')).toBeNull();
  });
});
