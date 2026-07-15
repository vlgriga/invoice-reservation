import { availability, convert, toMoneyString } from './money';

describe('money utils', () => {
  describe('convert', () => {
    it('multiplies and rounds half-up to 2 decimals', () => {
      expect(convert('100.00', '1.08')).toBe('108.00');
      expect(convert('33.33', '1.08')).toBe('36.00'); // 35.9964 -> 36.00
      expect(convert('0.01', '0.5')).toBe('0.01'); // 0.005 rounds up
      expect(convert('0.01', '0.4')).toBe('0.00'); // 0.004 rounds down
    });

    it('never loses precision on large amounts', () => {
      expect(convert('9999999999999.99', '1')).toBe('9999999999999.99');
    });
  });

  describe('toMoneyString', () => {
    it('normalizes to 2 decimals', () => {
      expect(toMoneyString('1000.5')).toBe('1000.50');
      expect(toMoneyString('1000')).toBe('1000.00');
    });
  });

  describe('availability', () => {
    it('is limit minus reserved', () => {
      expect(availability('10000000.00', '250000.00')).toBe('9750000.00');
    });

    it('floors at zero when over-allocated (post-reconciliation state)', () => {
      expect(availability('1000.00', '1500.00')).toBe('0.00');
    });
  });
});
