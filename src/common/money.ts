import Big from 'big.js';

/**
 * All supported currencies use 2 minor-unit decimals. Currencies with other
 * exponents (JPY, BHD, ...) are out of scope — documented in the README.
 */
export const MONEY_SCALE = 2;

// Round half-up, the conventional rounding for monetary amounts.
Big.RM = Big.roundHalfUp;

export type MoneyString = string;

export const CURRENCY_CODE_PATTERN = /^[A-Z]{3}$/;
/** Decimal string, at most 2 decimals, strictly greater than zero. */
export const POSITIVE_MONEY_PATTERN = /^(?!0+(\.0{1,2})?$)\d{1,16}(\.\d{1,2})?$/;
/** Decimal string, at most 2 decimals, zero allowed (e.g. an unfunded program). */
export const NON_NEGATIVE_MONEY_PATTERN = /^\d{1,16}(\.\d{1,2})?$/;

export function money(value: string | number | Big): Big {
  return new Big(value);
}

/** Normalize to a fixed 2-decimal string, e.g. "1000.5" -> "1000.50". */
export function toMoneyString(value: Big | string): MoneyString {
  return new Big(value).toFixed(MONEY_SCALE);
}

/** Convert an amount with the given rate, rounding half-up to 2 decimals. */
export function convert(amount: string | Big, rate: string | Big): MoneyString {
  return new Big(amount).times(rate).toFixed(MONEY_SCALE);
}

/** available = max(0, limit - reserved); reserved may exceed limit after reconciliation. */
export function availability(totalLimit: string, reserved: string): MoneyString {
  const available = new Big(totalLimit).minus(reserved);
  return available.lt(0) ? toMoneyString('0') : toMoneyString(available);
}
