import { Inject, Injectable } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { ProgramNotFoundException, UnsupportedCurrencyException } from '../common/domain.exceptions';
import { Paginated, paginated, PaginationQueryDto } from '../common/dto/pagination.dto';
import { toMoneyString } from '../common/money';
import { FX_RATE_PROVIDER, FxRateProvider } from '../fx/fx-rate.provider';
import { LedgerEntryType } from '../ledger/ledger-entry.entity';
import { LedgerWriter } from '../ledger/ledger.writer';
import { CreateProgramDto } from './dto/create-program.dto';
import { Program } from './program.entity';
import { ProgramResponseDto } from './dto/program-response.dto';

@Injectable()
export class ProgramsService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @InjectRepository(Program) private readonly programs: Repository<Program>,
    @Inject(FX_RATE_PROVIDER) private readonly fxRates: FxRateProvider,
    private readonly ledger: LedgerWriter,
  ) {}

  /**
   * Reject a currency the FX provider can't quote at all — otherwise every
   * reservation against this program (even same-currency ones, which still
   * call getRate) would fail later with a confusing error at reservation time
   * instead of a clear one at program setup time.
   */
  async create(dto: CreateProgramDto): Promise<ProgramResponseDto> {
    if (!this.fxRates.getRate(dto.currency, dto.currency)) {
      throw new UnsupportedCurrencyException(dto.currency, dto.currency);
    }
    const totalLimit = toMoneyString(dto.totalLimit);
    return this.dataSource.transaction(async (manager) => {
      const program = await manager.save(
        manager.create(Program, { name: dto.name, currency: dto.currency, totalLimit }),
      );
      await this.ledger.append(manager, {
        programId: program.id,
        entryType: LedgerEntryType.PROGRAM_CREATED,
        amount: '0.00',
        totalLimitAfter: program.totalLimit,
        reservedAfter: program.reserved,
        reference: `program:${program.id}`,
      });
      return ProgramResponseDto.from(program);
    });
  }

  async list(query: PaginationQueryDto): Promise<Paginated<ProgramResponseDto>> {
    const [items, total] = await this.programs.findAndCount({
      order: { name: 'ASC' },
      skip: query.skip,
      take: query.pageSize,
    });
    return paginated(
      items.map((item) => ProgramResponseDto.from(item)),
      total,
      query,
    );
  }

  async getById(id: string): Promise<ProgramResponseDto> {
    const program = await this.programs.findOneBy({ id });
    if (!program) throw new ProgramNotFoundException(id);
    return ProgramResponseDto.from(program);
  }
}
