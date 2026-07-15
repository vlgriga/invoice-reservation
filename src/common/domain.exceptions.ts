import { ConflictException, NotFoundException, UnprocessableEntityException } from '@nestjs/common';

export class InsufficientCapacityException extends ConflictException {
  constructor(programId: string, requested: string, available: string) {
    super({
      code: 'INSUFFICIENT_CAPACITY',
      message: `Program ${programId} has insufficient capacity: requested ${requested}, available ${available}`,
    });
  }
}

export class IdempotencyConflictException extends ConflictException {
  constructor(invoiceId: string) {
    super({
      code: 'IDEMPOTENCY_CONFLICT',
      message: `Invoice ${invoiceId} was already reserved with a different amount or currency`,
    });
  }
}

export class UnsupportedCurrencyException extends UnprocessableEntityException {
  constructor(from: string, to: string) {
    // Same-currency callers (e.g. program creation checking a currency is
    // known at all) get a message about that currency, not a confusing
    // same-to-same "no rate" pair.
    const message =
      from === to
        ? `${from} is not a supported currency`
        : `No FX rate available for ${from} -> ${to}`;
    super({ code: 'UNSUPPORTED_CURRENCY', message });
  }
}

export class ProgramNotFoundException extends NotFoundException {
  constructor(programId: string) {
    super({ code: 'PROGRAM_NOT_FOUND', message: `Program ${programId} not found` });
  }
}

export class ReservationNotFoundException extends NotFoundException {
  constructor(reservationId: string) {
    super({ code: 'RESERVATION_NOT_FOUND', message: `Reservation ${reservationId} not found` });
  }
}
