import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Response } from 'express';
import { Paginated } from '../common/dto/pagination.dto';
import { CreateReservationDto } from './dto/create-reservation.dto';
import { ListReservationsQueryDto } from './dto/list-reservations.dto';
import { ReservationResponseDto } from './dto/reservation-response.dto';
import { ReservationsService } from './reservations.service';

@ApiTags('reservations')
@ApiBearerAuth()
@Controller()
export class ReservationsController {
  constructor(private readonly reservationsService: ReservationsService) {}

  @Post('programs/:programId/reservations')
  @ApiOperation({ summary: 'Reserve program capacity for an invoice' })
  @ApiResponse({ status: 201, description: 'Reservation created', type: ReservationResponseDto })
  @ApiResponse({ status: 200, description: 'Idempotent replay: invoice already reserved' })
  @ApiResponse({ status: 409, description: 'Insufficient capacity or idempotency conflict' })
  @ApiResponse({ status: 422, description: 'Unsupported currency' })
  async reserve(
    @Param('programId', ParseUUIDPipe) programId: string,
    @Body() dto: CreateReservationDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<ReservationResponseDto> {
    const { reservation, created } = await this.reservationsService.reserve(programId, dto);
    res.status(created ? HttpStatus.CREATED : HttpStatus.OK);
    return ReservationResponseDto.from(reservation);
  }

  @Post('reservations/:id/release')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Release a reservation back to program capacity (idempotent)' })
  async release(@Param('id', ParseUUIDPipe) id: string): Promise<ReservationResponseDto> {
    const { reservation } = await this.reservationsService.release(id);
    return ReservationResponseDto.from(reservation);
  }

  @Get('programs/:programId/reservations')
  @ApiOperation({ summary: 'List reservations for a program' })
  async listForProgram(
    @Param('programId', ParseUUIDPipe) programId: string,
    @Query() query: ListReservationsQueryDto,
  ): Promise<Paginated<ReservationResponseDto>> {
    const page = await this.reservationsService.listForProgram(programId, query);
    return { ...page, items: page.items.map((item) => ReservationResponseDto.from(item)) };
  }
}
