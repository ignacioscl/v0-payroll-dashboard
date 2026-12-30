import { ApiPropertyOptional } from '@nestjs/swagger'
import { Transform } from 'class-transformer'
import { IsInt, IsOptional, IsString, Max, Min } from 'class-validator'

import { parseCsvPositiveInts, parseFlag01, parseOptionalTrimmed } from '../../billing/dto/invoice-filter-parsers'
import { LOOKUP_MAX_ROWS } from '../../billing/dto/invoice-lookup.dto'

const toOptionalInt = ({ value }: { value: unknown }) => {
  if (value === undefined || value === null || value === '') return undefined
  const n = Number(value)
  return Number.isFinite(n) ? Math.trunc(n) : undefined
}

/** Lo que piden los combos de filtros de Work Orders (plans/plan-wo-v0-e0-preparacion, T5). */
export class WorkOrderLookupQueryDto {
  @ApiPropertyOptional({ description: 'Dealer ids (comma-separated). Required for departments and services', example: '12,34' })
  @IsOptional()
  @IsString()
  idDealer?: string

  @ApiPropertyOptional({ description: 'Filter by name', example: 'Body' })
  @IsOptional()
  @IsString()
  search?: string

  @ApiPropertyOptional({ description: 'Services only: department ids (comma-separated)' })
  @IsOptional()
  @IsString()
  idDepartment?: string

  @ApiPropertyOptional({ description: 'Departments and services: 1 = also the deleted ones («Show deleted»). Default 0.' })
  @IsOptional()
  @Transform(({ value }) => parseFlag01(value))
  showDeleted?: boolean

  @ApiPropertyOptional({ default: LOOKUP_MAX_ROWS })
  @IsOptional()
  @Transform(toOptionalInt)
  @IsInt()
  @Min(1)
  @Max(LOOKUP_MAX_ROWS)
  limit?: number
}

export function buildWorkOrderLookupFilter(query: WorkOrderLookupQueryDto) {
  return {
    dealerIds: parseCsvPositiveInts(query.idDealer ?? ''),
    departmentIds: parseCsvPositiveInts(query.idDepartment),
    showDeleted: query.showDeleted === true,
    search: parseOptionalTrimmed(query.search),
    limit: query.limit && query.limit > 0 ? Math.min(query.limit, LOOKUP_MAX_ROWS) : LOOKUP_MAX_ROWS,
  }
}
