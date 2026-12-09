import { ApiPropertyOptional } from '@nestjs/swagger'
import { IsInt, IsOptional, IsString } from 'class-validator'

export class ScheduleBillingNightQueryDto {
  /** Sin uso: la clave es `runDate` (lo pide el servicio base). */
  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  id?: number

  @ApiPropertyOptional({ example: '2026-12-03' })
  @IsOptional()
  @IsString()
  runDate?: string
}
