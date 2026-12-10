import { ApiPropertyOptional } from '@nestjs/swagger'
import { IsInt, IsOptional, IsString } from 'class-validator'

export class ScheduleBillingRunQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  id?: number

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  idSchedule?: number

  @ApiPropertyOptional({ example: '2026-12-03' })
  @IsOptional()
  @IsString()
  runDate?: string
}
