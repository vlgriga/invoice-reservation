import Big from 'big.js';

export const FX_RATE_PROVIDER = Symbol('FX_RATE_PROVIDER');

/**
 * Seam for FX rates. The static implementation below is a documented stand-in
 * for a real rates service (e.g. a treasury rates feed) — swapping providers
 * requires no change to the reservation flow.
 */
export interface FxRateProvider {
  /** Rate such that amount(from) * rate = amount(to). Null when unsupported. */
  getRate(from: string, to: string): Big | null;
}
