import { ApiProperty } from '@nestjs/swagger';
import { Reservation, ReservationStatus } from '../reservation.entity';

export class ReservationResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'uuid' })
  programId!: string;

  @ApiProperty({ example: 'INV-2026-0001' })
  invoiceId!: string;

  @ApiProperty({ example: '250000.00', description: 'Decimal string in invoice currency' })
  invoiceAmount!: string;

  @ApiProperty({ example: 'EUR' })
  invoiceCurrency!: string;

  @ApiProperty({ example: '1.08000000', description: 'Rate frozen at reservation time' })
  fxRate!: string;

  @ApiProperty({
    example: '270000.00',
    description: 'Amount deducted from program capacity, in program currency',
  })
  reservedAmount!: string;

  @ApiProperty({ enum: ReservationStatus })
  status!: ReservationStatus;

  @ApiProperty()
  createdAt!: Date;

  @ApiProperty({ nullable: true, type: Date })
  releasedAt!: Date | null;

  static from(reservation: Reservation): ReservationResponseDto {
    const dto = new ReservationResponseDto();
    dto.id = reservation.id;
    dto.programId = reservation.programId;
    dto.invoiceId = reservation.invoiceId;
    dto.invoiceAmount = reservation.invoiceAmount;
    dto.invoiceCurrency = reservation.invoiceCurrency;
    dto.fxRate = reservation.fxRate;
    dto.reservedAmount = reservation.reservedAmount;
    dto.status = reservation.status;
    dto.createdAt = reservation.createdAt;
    dto.releasedAt = reservation.releasedAt;
    return dto;
  }
}
