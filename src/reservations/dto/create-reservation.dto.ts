import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString, Matches, MaxLength } from 'class-validator';
import { CURRENCY_CODE_PATTERN, POSITIVE_MONEY_PATTERN } from '../../common/money';

export class CreateReservationDto {
  @ApiProperty({
    example: 'INV-2026-0001',
    description: 'Idempotency key: retrying with the same invoiceId returns the existing reservation',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(128)
  invoiceId!: string;

  @ApiProperty({
    example: '250000.00',
    description: 'Positive decimal string in the invoice currency, max 2 decimals',
  })
  @IsString()
  @Matches(POSITIVE_MONEY_PATTERN, {
    message: 'amount must be a positive decimal string with at most 2 decimals',
  })
  amount!: string;

  @ApiProperty({ example: 'EUR', description: 'ISO 4217 currency of the invoice' })
  @IsString()
  @Matches(CURRENCY_CODE_PATTERN, { message: 'currency must be a 3-letter ISO 4217 code' })
  currency!: string;
}
