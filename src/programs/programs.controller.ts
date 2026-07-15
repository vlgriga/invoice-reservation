import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Paginated, PaginationQueryDto } from '../common/dto/pagination.dto';
import { CreateProgramDto } from './dto/create-program.dto';
import { ProgramResponseDto } from './dto/program-response.dto';
import { ProgramsService } from './programs.service';

@ApiTags('programs')
@ApiBearerAuth()
@Controller('programs')
export class ProgramsController {
  constructor(private readonly programsService: ProgramsService) {}

  @Post()
  @ApiOperation({ summary: 'Create a financing program' })
  @ApiResponse({ status: 201, type: ProgramResponseDto })
  @ApiResponse({ status: 422, description: 'Unsupported currency' })
  create(@Body() dto: CreateProgramDto): Promise<ProgramResponseDto> {
    return this.programsService.create(dto);
  }

  @Get()
  @ApiOperation({ summary: 'List programs with current availability' })
  list(@Query() query: PaginationQueryDto): Promise<Paginated<ProgramResponseDto>> {
    return this.programsService.list(query);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get a program with current availability' })
  getById(@Param('id', ParseUUIDPipe) id: string): Promise<ProgramResponseDto> {
    return this.programsService.getById(id);
  }
}
