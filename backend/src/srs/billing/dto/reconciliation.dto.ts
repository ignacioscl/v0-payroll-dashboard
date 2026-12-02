import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import { Transform } from 'class-transformer'
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsNumber, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator'

import { IsCalendarDate } from '../../shared/dto/is-calendar-date'
import { parseIncludeZero } from '../../shared/kpi/srs-kpi-dealer-filter'

/**
 * Billing › Reconciliations, la lectura (plans/plan-reconciliations-v0, T4). **Una sola clase de filtro** para la lista y
 * las tarjetas: el `ValidationPipe` global descarta en silencio un campo que no esté acá, y si la pantalla mandara un
 * filtro con otro nombre las tarjetas sumarían otra cosa que la lista. Lo controla el spec de contrato.
 */

export const RECON_DEFAULT_PAGE_SIZE = 25
export const RECON_MAX_PAGE_SIZE = 200
export const RECON_SEARCH_MAX = 64
export const RECON_NOTES_SEARCH_MAX = 200
/** WO del filtro de varias WO (la lista de Invoices acepta lo mismo). */
export const RECON_WOS_MAX = 500

function toOptionalNumber({ value }: { value: unknown }): unknown {
  if (value === undefined || value === null || value === '') return undefined
  const v = Number(value)
  return Number.isFinite(v) ? v : value
}

function trimmedOrUndefined({ value }: { value: unknown }): unknown {
  if (value === undefined || value === null) return undefined
  if (typeof value !== 'string') return value
  const v = value.trim()
  return v === '' ? undefined : v
}

/** Lista de WO desde un arreglo o un texto `A1, A2` (query); sin `'"$#`, como Invoices (`parseWoNumbers`). */
function toWoList({ value }: { value: unknown }): unknown {
  if (value === undefined || value === null || value === '') return undefined
  const parts = Array.isArray(value) ? value : typeof value === 'string' ? value.split(/[,\s\n]+/) : null
  if (!parts) return value
  const set = new Set<string>()
  for (const part of parts) {
    const cleaned = String(part).trim().replace(/['"$#]/g, '')
    if (cleaned) set.add(cleaned)
  }
  return [...set]
}

/** El filtro de la lista de cheques: un dealer a la vez (P7), como el historial de legacy. */
export class ReconciliationFilterDto {
  @ApiProperty({ description: 'Un solo dealer', example: 340 })
  @Transform(toOptionalNumber)
  @IsInt()
  @Min(1)
  idDealer!: number

  @ApiPropertyOptional({ description: 'Check Date desde', example: '2026-10-01' })
  @IsOptional()
  @Transform(trimmedOrUndefined)
  @IsCalendarDate()
  dateFrom?: string

  @ApiPropertyOptional({ description: 'Check Date hasta (incluido)', example: '2026-10-31' })
  @IsOptional()
  @Transform(trimmedOrUndefined)
  @IsCalendarDate()
  dateTo?: string

  @ApiPropertyOptional({ description: 'Check # (contiene), como el historial de legacy' })
  @IsOptional()
  @Transform(trimmedOrUndefined)
  @IsString()
  @MaxLength(RECON_SEARCH_MAX)
  checkNumber?: string

  @ApiPropertyOptional({ description: 'Amount (igual)' })
  @IsOptional()
  @Transform(toOptionalNumber)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(-99999999.99)
  @Max(99999999.99)
  amount?: number

  @ApiPropertyOptional({ description: 'Total aplicado (igual)' })
  @IsOptional()
  @Transform(toOptionalNumber)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(-999999999.99)
  @Max(999999999.99)
  total?: number

  @ApiPropertyOptional({ description: "Status: '0' Pending, '1' Reconciled, '' todos", example: '0' })
  @IsOptional()
  @Transform(({ value }) => (value === undefined || value === null ? undefined : String(value)))
  @IsIn(['', '0', '1'])
  status?: '' | '0' | '1'

  @ApiPropertyOptional({ description: 'Notes (contiene)' })
  @IsOptional()
  @Transform(trimmedOrUndefined)
  @IsString()
  @MaxLength(RECON_NOTES_SEARCH_MAX)
  notes?: string
}

export class ReconciliationListQueryDto extends ReconciliationFilterDto {
  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @Transform(toOptionalNumber)
  @IsInt()
  @Min(1)
  page?: number

  @ApiPropertyOptional({ default: RECON_DEFAULT_PAGE_SIZE })
  @IsOptional()
  @Transform(toOptionalNumber)
  @IsInt()
  @Min(1)
  @Max(RECON_MAX_PAGE_SIZE)
  pageSize?: number
}

export class ReconciliationPageQueryDto {
  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @Transform(toOptionalNumber)
  @IsInt()
  @Min(1)
  page?: number

  @ApiPropertyOptional({ default: RECON_DEFAULT_PAGE_SIZE })
  @IsOptional()
  @Transform(toOptionalNumber)
  @IsInt()
  @Min(1)
  @Max(RECON_MAX_PAGE_SIZE)
  pageSize?: number
}

/** «Open invoices» del modal: las invoices del dealer con algo por conciliar (D21). */
export class OpenInvoicesQueryDto extends ReconciliationPageQueryDto {
  @ApiProperty({ example: 340 })
  @Transform(toOptionalNumber)
  @IsInt()
  @Min(1)
  idDealer!: number

  @ApiPropertyOptional({ description: 'Período de la invoice desde (Date From ≥), como Invoices', example: '2026-10-01' })
  @IsOptional()
  @Transform(trimmedOrUndefined)
  @IsCalendarDate()
  dateFrom?: string

  @ApiPropertyOptional({ description: 'Período de la invoice hasta (Date To ≤), como Invoices', example: '2026-10-31' })
  @IsOptional()
  @Transform(trimmedOrUndefined)
  @IsCalendarDate()
  dateTo?: string

  @ApiPropertyOptional({ description: 'El cheque abierto: lo que ya tiene sigue en la lista, tildado (mock §2)' })
  @IsOptional()
  @Transform(toOptionalNumber)
  @IsInt()
  @Min(1)
  idBilling?: number

  @ApiPropertyOptional({ description: 'Invoice #, VIN / Stock #, PO / RO' })
  @IsOptional()
  @Transform(trimmedOrUndefined)
  @IsString()
  @MaxLength(RECON_SEARCH_MAX)
  q?: string

  @ApiPropertyOptional({ description: 'Varias WO (como el filtro WO # de Invoices)', example: 'AWX1,AWX2' })
  @IsOptional()
  @Transform(toWoList)
  @IsArray()
  @ArrayMaxSize(RECON_WOS_MAX)
  @IsString({ each: true })
  @MaxLength(RECON_SEARCH_MAX, { each: true })
  wos?: string[]

  @ApiPropertyOptional({
    description: 'Switch «Hide $0 invoices» apagado: 1 incluye las de Total $0.00. Sin el parámetro, se ocultan',
    example: '1',
  })
  @IsOptional()
  // Solo un valor suelto pasa por el helper: con la clave repetida llega un arreglo, que tiene que dar 400 en
  // `@IsBoolean()` y no 500 dentro del helper.
  @Transform(({ value }) =>
    typeof value === 'string' || typeof value === 'boolean' ? parseIncludeZero(value) : value,
  )
  @IsBoolean()
  includeZero?: boolean
}

/** Las líneas de una invoice abierta: el mismo filtro de WO y búsqueda, para mostrar solo las que coinciden. */
export class OpenInvoiceLinesQueryDto {
  @ApiProperty({ example: 340 })
  @Transform(toOptionalNumber)
  @IsInt()
  @Min(1)
  idDealer!: number

  @ApiPropertyOptional({ description: 'El cheque abierto: sus líneas salen como «in this check»' })
  @IsOptional()
  @Transform(toOptionalNumber)
  @IsInt()
  @Min(1)
  idBilling?: number

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trimmedOrUndefined)
  @IsString()
  @MaxLength(RECON_SEARCH_MAX)
  q?: string

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(toWoList)
  @IsArray()
  @ArrayMaxSize(RECON_WOS_MAX)
  @IsString({ each: true })
  @MaxLength(RECON_SEARCH_MAX, { each: true })
  wos?: string[]
}

export const RECON_STATUS_PENDING = 0
export const RECON_STATUS_RECONCILED = 1

/** Una fila de la lista (y la cabecera del cheque). Amount, Total y Balance salen del servidor (D10). */
export class ReconciliationRowDto {
  id!: number
  idDealer!: number
  dealer!: string
  checkNumber!: string | null
  checkDate!: string
  amount!: number
  /** Lo aplicado: cada invoice y cada línea una sola vez; la línea a precio × cantidad (D18). */
  total!: number
  balance!: number
  /** 0 Pending, 1 Reconciled. */
  status!: number
  notes!: string | null
  idAuthor!: number
  author!: string
  createdOn!: string
  /** D17: el usuario puede seguir este cheque (su Pending, o con «Edit/Delete Reconciliation»). */
  canEdit!: boolean
  canDelete!: boolean
}

export class ReconciliationListResponseDto {
  results!: ReconciliationRowDto[]
  page!: number
  pageSize!: number
  hasMore!: boolean
}

export class ReconciliationSummaryDto {
  checks!: number
  pending!: number
  /** Cheques con Balance distinto de 0. */
  withBalance!: number
  amount!: number
  total!: number
  balance!: number
}

export class ReconciliationConfigDto {
  /** Tiene «Reconciliation > Edit/Delete Reconciliation» (31): Edit y Delete de cualquier cheque. */
  canEditAny!: boolean
  /** Crear no pide permiso (como legacy): todo interno con Billing. */
  canCreate!: boolean
  /** La lista de «Open invoices» lee la tabla de estado (`PAY_STATUS_READERS_ENABLED`). */
  payStatusReaders!: boolean
}

export class ReconciliationDetailDto extends ReconciliationRowDto {
  items!: number
}

/** Una fila de «In this check»: una invoice entera o una línea. */
export class ReconciliationItemDto {
  /** `BILLING_WO_REL.id`: lo que se manda para quitarla. */
  id!: number
  kind!: 'invoice' | 'line'
  idStatement!: number
  idStatementInvRel!: number | null
  invoiceNumber!: string
  statementType!: number
  woNumber!: string | null
  dateFrom!: string | null
  dateTo!: string | null
  services!: string | null
  subtotal!: number
  /** Informativo, como legacy (`setDiscountInformativo`): no se suma. */
  discount!: number | null
  total!: number
  nroBilled!: number
  /** La invoice es de un dealer fuera del alcance del usuario: se ve sin número ni detalle (review de código R3). */
  outOfScope?: boolean
}

export class ReconciliationItemsResponseDto {
  results!: ReconciliationItemDto[]
  page!: number
  pageSize!: number
  hasMore!: boolean
  count!: number
  total!: number
}

export class OpenInvoiceRowDto {
  idStatement!: number
  invoiceNumber!: string
  statementType!: number
  dateFrom!: string | null
  dateTo!: string | null
  total!: number
  alreadyPaid!: number
  open!: number
  /** Ya tiene una línea cobrada: la casilla de la invoice entera queda apagada (§2 fila 12). */
  hasPaidLines!: boolean
  /** TTK, o Generic con ponchadas: solo entera (P10, D19). */
  wholeOnly!: boolean
  /** Con WO, Stock, PO o RO buscados, la fila muestra solo las líneas que coinciden y la casilla entera se apaga. */
  linesOnly!: boolean
  /** Lo que el cheque abierto ya tiene de esta invoice: entera (casilla tildada), algunas líneas (a medias) o nada. */
  inThisCheck!: 'whole' | 'lines' | null
  /** La fila de `BILLING_WO_REL` de la invoice entera en este cheque: destildarla la quita. */
  idBillingWoRel!: number | null
}

export class OpenInvoicesResponseDto {
  results!: OpenInvoiceRowDto[]
  page!: number
  pageSize!: number
  hasMore!: boolean
  count!: number
  /** WO del filtro que no están en las invoices abiertas (§2 fila 11). */
  missingWos!: string[]
}

export class OpenInvoiceLineDto {
  idStatementInvRel!: number
  woNumber!: string | null
  vin!: string | null
  stockNumber!: string | null
  department!: string | null
  service!: string | null
  amount!: number
  /** `open` sin cobrar; `this_check` en este cheque (se puede destildar); `other_check` cobrada en otro. */
  state!: 'open' | 'this_check' | 'other_check'
  checkNumber!: string | null
  idBillingWoRel!: number | null
}

export class OpenInvoiceLinesResponseDto {
  idStatement!: number
  results!: OpenInvoiceLineDto[]
}
