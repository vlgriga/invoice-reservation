import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString, Matches, MaxLength } from 'class-validator';
import { CURRENCY_CODE_PATTERN, NON_NEGATIVE_MONEY_PATTERN } from '../../common/money';

export class CreateProgramDto {
  @ApiProperty({ example: 'Acme Supply Chain Finance' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  name!: string;

  @ApiProperty({ example: 'USD', description: 'ISO 4217 currency the program is denominated in' })
  @IsString()
  @Matches(CURRENCY_CODE_PATTERN, { message: 'currency must be a 3-letter ISO 4217 code' })
  currency!: string;

  @ApiProperty({
    example: '10000000.00',
    description: 'Total credit limit, decimal string with at most 2 decimals (zero allowed for an unfunded program)',
  })
  @IsString()
  @Matches(NON_NEGATIVE_MONEY_PATTERN, {
    message: 'totalLimit must be a non-negative decimal string with at most 2 decimals',
  })
  totalLimit!: string;
}
