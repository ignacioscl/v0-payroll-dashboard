import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import { Transform, Type } from 'class-transformer'
import {
  ArrayMaxSize,
  IsArray,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator'

import { CHECK_NOTES_MAX, CHECK_NUMBER_MAX } from 'src/srs/billing/reconciliation-check-rules'

/**
 * Las escrituras de Billing › Reconciliations (plans/plan-reconciliations-v0, T3 y §9.2). La forma del pedido; las
 * reglas de cada dato (D16) van en `reconciliation-check-rules.ts`, porque en un cheque existente se valida solo lo que
 * cambia y eso el DTO no lo sabe.
 */

/** Ítems por pedido (D5): el cheque más grande de 2026 tiene 337 filas; la pantalla avisa antes. */
export const RECON_ITEMS_MAX = 2000

/** Filas del cheque en un «Remove selected» (Delete borra el cheque entero, sin tope). */
export const RECON_REMOVE_MAX = 2000

function trimmedOrNull({ value }: { value: unknown }): unknown {
  if (value === undefined) return undefined
  if (value === null) return null
  if (typeof value !== 'string') return value
  return value.trim()
}

function toNumberOrValue({ value }: { value: unknown }): unknown {
  if (value === undefined || value === null || value === '') return value === '' ? null : value
  const n = Number(value)
  return Number.isFinite(n) ? n : value
}

/** Los datos del cheque, iguales en el alta y en «Save check». */
export class CheckFieldsDto {
  @ApiProperty({ example: '123789' })
  @Transform(trimmedOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(CHECK_NUMBER_MAX + 16)
  checkNumber!: string | null

  @ApiProperty({ example: '2026-11-28' })
  @Transform(trimmedOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(10)
  checkDate!: string | null

  @ApiProperty({ example: 1250.5 })
  @Transform(toNumberOrValue)
  @IsOptional()
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(-1_000_000_000)
  @Max(1_000_000_000)
  amount!: number | null

  @ApiPropertyOptional({ example: 'Paid by ACH' })
  @Transform(trimmedOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(CHECK_NOTES_MAX + 16)
  notes?: string | null
}

/** `POST /srs/billing/reconciliations`: «Start» graba el cheque (como legacy). */
export class StartCheckDto extends CheckFieldsDto {
  @ApiProperty({ example: 340 })
  @Transform(toNumberOrValue)
  @IsInt()
  @Min(1)
  idDealer!: number
}

/** Un ítem que entra: una invoice entera (`idStatement`) o una línea (`idStatementInvRel`), nunca las dos. */
export class CheckItemRefDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  idStatement?: number

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  idStatementInvRel?: number
}

/** `POST /srs/billing/reconciliations/:id/items` (D20): las altas y las bajas juntas, en una transacción. */
export class CheckItemsDto {
  @ApiPropertyOptional({ type: [CheckItemRefDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(RECON_ITEMS_MAX)
  @ValidateNested({ each: true })
  @Type(() => CheckItemRefDto)
  add?: CheckItemRefDto[]

  @ApiPropertyOptional({ description: 'Ids de BILLING_WO_REL del cheque', type: [Number] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(RECON_REMOVE_MAX)
  @IsInt({ each: true })
  @Min(1, { each: true })
  remove?: number[]
}

/** `POST /srs/billing/reconciliations/:id/complete` (D22): lo que vio el usuario al confirmar. */
export class CompleteCheckDto {
  @ApiProperty({ example: 1250.5 })
  @Transform(toNumberOrValue)
  @IsNumber({ maxDecimalPlaces: 2 })
  amount!: number

  @ApiProperty({ example: 1250.5 })
  @Transform(toNumberOrValue)
  @IsNumber({ maxDecimalPlaces: 2 })
  total!: number
}

/** `POST /srs/billing/reconciliations/:id/delete`. */
export class DeletedCheckDto {
  id!: number
  checkNumber!: string | null
  items!: number
}
