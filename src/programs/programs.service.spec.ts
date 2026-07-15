import Big from 'big.js';
import { UnsupportedCurrencyException } from '../common/domain.exceptions';
import { FxRateProvider } from '../fx/fx-rate.provider';
import { ProgramsService } from './programs.service';

describe('ProgramsService.create', () => {
  const fx: FxRateProvider = {
    getRate: (from, to) => (from === 'XXX' || to === 'XXX' ? null : new Big(1)),
  };

  function setup() {
    const saved = {
      id: 'prog-1',
      name: 'Test',
      currency: 'USD',
      totalLimit: '1000.00',
      reserved: '0.00',
    };
    const manager = {
      create: jest.fn().mockReturnValue(saved),
      save: jest.fn().mockResolvedValue(saved),
    };
    const dataSource = {
      transaction: jest.fn((fn: (m: unknown) => Promise<unknown>) => fn(manager)),
    };
    const ledger = { append: jest.fn() };
    const service = new ProgramsService(
      dataSource as never,
      {} as never,
      fx,
      ledger,
    );
    return { saved, manager, ledger, service };
  }

  it('creates a program and appends a PROGRAM_CREATED ledger entry', async () => {
    const { manager, ledger, service } = setup();

    const result = await service.create({ name: 'Test', currency: 'USD', totalLimit: '1000.00' });

    expect(manager.create).toHaveBeenCalledWith(expect.anything(), {
      name: 'Test',
      currency: 'USD',
      totalLimit: '1000.00',
    });
    expect(ledger.append).toHaveBeenCalledWith(
      manager,
      expect.objectContaining({
        entryType: 'PROGRAM_CREATED',
        amount: '0.00',
        totalLimitAfter: '1000.00',
        reservedAfter: '0.00',
      }),
    );
    expect(result.id).toBe('prog-1');
    expect(result.available).toBe('1000.00');
  });

  it('rejects an unsupported currency before touching the database', async () => {
    const { manager, service } = setup();

    await expect(
      service.create({ name: 'Test', currency: 'XXX', totalLimit: '1000.00' }),
    ).rejects.toThrow(UnsupportedCurrencyException);
    expect(manager.save).not.toHaveBeenCalled();
  });
});
