import { plainToInstance } from 'class-transformer';
import { IsISO8601, IsInt, IsString, IsUUID, Matches, Min, validateSync } from 'class-validator';
import { NON_NEGATIVE_MONEY_PATTERN } from '../common/money';

/**
 * Contracts for the (simulated) treasury system. Messages are keyed by
 * programId so a single partition serializes all events per program, and carry
 * a monotonic `version` so consumers can drop stale/out-of-order deliveries.
 */
export class TreasuryCapacityUpdatedMessage {
  @IsUUID()
  programId!: string;

  @IsString()
  @Matches(NON_NEGATIVE_MONEY_PATTERN)
  totalLimit!: string;

  @IsInt()
  @Min(1)
  version!: number;

  @IsISO8601()
  occurredAt!: string;
}

export class TreasuryReconciliationMessage {
  @IsUUID()
  programId!: string;

  @IsString()
  @Matches(NON_NEGATIVE_MONEY_PATTERN)
  totalLimit!: string;

  /** Total reserved capacity as the treasury sees it (program currency). */
  @IsString()
  @Matches(NON_NEGATIVE_MONEY_PATTERN)
  reserved!: string;

  @IsInt()
  @Min(1)
  version!: number;

  @IsISO8601()
  snapshotAt!: string;
}

export class MessageValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MessageValidationError';
  }
}

export function parseMessage<T extends object>(
  cls: new () => T,
  raw: Buffer | string | null,
): T {
  if (raw === null) throw new MessageValidationError('Empty message payload');
  let plain: unknown;
  try {
    plain = JSON.parse(raw.toString());
  } catch {
    throw new MessageValidationError('Message payload is not valid JSON');
  }
  const instance = plainToInstance(cls, plain);
  const errors = validateSync(instance, { whitelist: true, forbidUnknownValues: false });
  if (errors.length > 0) {
    throw new MessageValidationError(
      `Invalid ${cls.name}: ${errors.map((e) => Object.values(e.constraints ?? {}).join('; ')).join('; ')}`,
    );
  }
  return instance;
}
