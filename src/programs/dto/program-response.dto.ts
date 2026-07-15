import { ApiProperty } from '@nestjs/swagger';
import { availability } from '../../common/money';
import { Program } from '../program.entity';

export class ProgramResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ example: 'Acme Supply Chain Finance' })
  name!: string;

  @ApiProperty({ example: 'USD' })
  currency!: string;

  @ApiProperty({ example: '10000000.00', description: 'Decimal string in program currency' })
  totalLimit!: string;

  @ApiProperty({ example: '250000.00', description: 'Decimal string in program currency' })
  reserved!: string;

  @ApiProperty({
    example: '9750000.00',
    description: 'max(0, totalLimit - reserved); floors at 0 when over-allocated',
  })
  available!: string;

  @ApiProperty()
  updatedAt!: Date;

  static from(program: Program): ProgramResponseDto {
    const dto = new ProgramResponseDto();
    dto.id = program.id;
    dto.name = program.name;
    dto.currency = program.currency;
    dto.totalLimit = program.totalLimit;
    dto.reserved = program.reserved;
    dto.available = availability(program.totalLimit, program.reserved);
    dto.updatedAt = program.updatedAt;
    return dto;
  }
}
