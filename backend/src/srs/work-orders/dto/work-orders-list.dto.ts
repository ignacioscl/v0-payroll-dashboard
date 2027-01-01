import { BadRequestException } from '@nestjs/common'
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import { Transform } from 'class-transformer'
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsNumber, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator'

import { IsCalendarDate } from '../../shared/dto/is-calendar-date'
import { EMPTY_WORK_ORDERS_FILTER, WO_STATUSES, WorkOrdersFilter } from '../work-orders-list-sql'
import type { WorkOrderRow } from '../work-orders-list-row'

/**
 * El filtro de la lista de Work Orders (plans/plan-wo-v0-e1-lista, §7.1 y §7.2). **Lista cerrada**: el `ValidationPipe`
 * global borra en silencio lo que esta clase no declara, así que un filtro nuevo se agrega acá o no llega. Una sola
 * clase para la lista y el resumen: los dos filtran igual. Contrato para el front:
 * `plans/plan-wo-v0-e1-lista/hechos/04-contrato-api.md`.
 */

export const WO_LIST_PAGE_SIZES: readonly number[] = [25, 50, 100]
export const WO_LIST_DEFAULT_PAGE_SIZE = 25
export const WO_LIST_MAX_DEALERS = 5000
export const WO_LIST_MAX_DEPARTMENTS = 5000
export const WO_LIST_MAX_SERVICES = 5000
/** Ancho de `CAR.vin`, `INVOICE.stock_number` y `INVOICE.full_nro`. */
export const WO_VIN_MAX = 32
export const WO_STOCK_MAX = 32
export const WO_NUMBER_MAX = 64
/** Ancho de `INVOICE.ro`, `po` y `tag`. */
export const WO_RO_PO_TAG_MAX = 16
/** `EQUAL_INVOICE_PRICE(…, valor DECIMAL(8,2))`. */
export const WO_PRICE_MAX = 999999.99

export const SELECT_DEALER_MESSAGE = 'Select at least one dealer'

/** Lista de enteros desde un arreglo (cuerpo JSON) o un texto `1,2,3`. Otra cosa queda tal cual y la rechaza el validador. */
function toIntList({ value }: { value: unknown }): unknown {
  if (value === undefined || value === null || value === '') return undefined
  const parts = Array.isArray(value) ? value : typeof value === 'string' ? value.split(',') : null
  if (!parts) return value
  return parts
    .map((part) => (typeof part === 'string' ? part.trim() : part))
    .filter((part) => part !== '')
    .map((part) => (typeof part === 'number' || typeof part === 'string' ? Number(part) : part))
}

function toOptionalNumber({ value }: { value: unknown }): unknown {
  if (value === undefined || value === null || value === '') return undefined
  if (typeof value !== 'number' && typeof value !== 'string') return value
  const n = Number(value)
  return Number.isFinite(n) ? n : value
}

function toFlag({ value }: { value: unknown }): unknown {
  if (value === undefined || value === null || value === '') return undefined
  if (value === true || value === 'true' || value === '1' || value === 1) return true
  if (value === false || value === 'false' || value === '0' || value === 0) return false
  return value
}

function trimmedOrUndefined({ value }: { value: unknown }): unknown {
  if (value === undefined || value === null) return undefined
  if (typeof value !== 'string') return value
  const v = value.trim()
  return v === '' ? undefined : v
}

function lowerOrUndefined({ value }: { value: unknown }): unknown {
  if (value === undefined || value === null || value === '') return undefined
  return typeof value === 'string' ? value.trim().toLowerCase() : value
}

export class WorkOrdersFilterDto {
  @ApiProperty({ description: 'Dealers elegidos en la barra. Sin ninguno: 400.', type: [Number] })
  @IsOptional()
  @Transform(toIntList)
  @IsArray()
  @ArrayMaxSize(WO_LIST_MAX_DEALERS)
  @IsInt({ each: true })
  @Min(1, { each: true })
  dealerIds?: number[]

  @ApiPropertyOptional({ description: 'YYYY-MM-DD. Va junto con dateTo.' })
  @IsOptional()
  @Transform(trimmedOrUndefined)
  @IsCalendarDate()
  dateFrom?: string

  @ApiPropertyOptional({ description: 'YYYY-MM-DD. Va junto con dateFrom.' })
  @IsOptional()
  @Transform(trimmedOrUndefined)
  @IsCalendarDate()
  dateTo?: string

  @ApiPropertyOptional({ description: 'VIN: contiene' })
  @IsOptional()
  @Transform(trimmedOrUndefined)
  @IsString()
  @MaxLength(WO_VIN_MAX)
  vin?: string

  @ApiPropertyOptional({ description: 'Stock #: contiene' })
  @IsOptional()
  @Transform(trimmedOrUndefined)
  @IsString()
  @MaxLength(WO_STOCK_MAX)
  stock?: string

  @ApiPropertyOptional({ description: 'WO #: contiene' })
  @IsOptional()
  @Transform(trimmedOrUndefined)
  @IsString()
  @MaxLength(WO_NUMBER_MAX)
  wo?: string

  @ApiPropertyOptional({ description: '15 In Transit, 5 Arrived, 6 In Process, 7 Completed, 16 Pause', type: [Number] })
  @IsOptional()
  @Transform(toIntList)
  @IsArray()
  @ArrayMaxSize(WO_STATUSES.length)
  @IsIn(WO_STATUSES as number[], { each: true })
  statusIds?: number[]

  @ApiPropertyOptional({ type: [Number] })
  @IsOptional()
  @Transform(toIntList)
  @IsArray()
  @ArrayMaxSize(WO_LIST_MAX_DEPARTMENTS)
  @IsInt({ each: true })
  @Min(1, { each: true })
  departmentIds?: number[]

  @ApiPropertyOptional({ type: [Number] })
  @IsOptional()
  @Transform(toIntList)
  @IsArray()
  @ArrayMaxSize(WO_LIST_MAX_SERVICES)
  @IsInt({ each: true })
  @Min(1, { each: true })
  serviceIds?: number[]

  @ApiPropertyOptional({ description: '«Filtering Out services»: WO con algún servicio fuera de serviceIds' })
  @IsOptional()
  @Transform(toFlag)
  @IsBoolean()
  servicesOut?: boolean

  @ApiPropertyOptional({ description: 'PHONE.id del Salesperson' })
  @IsOptional()
  @Transform(toOptionalNumber)
  @IsInt()
  @Min(1)
  salespersonId?: number

  @ApiPropertyOptional({ description: 'PHONE.id del Service Advisor' })
  @IsOptional()
  @Transform(toOptionalNumber)
  @IsInt()
  @Min(1)
  advisorId?: number

  @ApiPropertyOptional({ description: 'PHONE.id del Technician' })
  @IsOptional()
  @Transform(toOptionalNumber)
  @IsInt()
  @Min(1)
  technicianId?: number

  @ApiPropertyOptional({ description: 'Price: suma de precios de los servicios, sin cantidad (como legacy)' })
  @IsOptional()
  @Transform(toOptionalNumber)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(WO_PRICE_MAX)
  price?: number

  @ApiPropertyOptional({ description: 'RO #: texto exacto' })
  @IsOptional()
  @Transform(trimmedOrUndefined)
  @IsString()
  @MaxLength(WO_RO_PO_TAG_MAX)
  ro?: string

  @ApiPropertyOptional({ description: 'PO #: texto exacto' })
  @IsOptional()
  @Transform(trimmedOrUndefined)
  @IsString()
  @MaxLength(WO_RO_PO_TAG_MAX)
  po?: string

  @ApiPropertyOptional({ description: 'TAG #: texto exacto' })
  @IsOptional()
  @Transform(trimmedOrUndefined)
  @IsString()
  @MaxLength(WO_RO_PO_TAG_MAX)
  tag?: string

  @ApiPropertyOptional({ description: 'true Approved, false Unapproved' })
  @IsOptional()
  @Transform(toFlag)
  @IsBoolean()
  approved?: boolean

  @ApiPropertyOptional({ description: 'true Inspected Approved, false Inspected Unapproved' })
  @IsOptional()
  @Transform(toFlag)
  @IsBoolean()
  inspected?: boolean

  @ApiPropertyOptional({ description: 'Own WO: solo las que creó el usuario' })
  @IsOptional()
  @Transform(toFlag)
  @IsBoolean()
  ownWo?: boolean

  @ApiPropertyOptional({ description: 'Fotos (cámara): true con fotos, false sin fotos; sin el campo, todas' })
  @IsOptional()
  @Transform(toFlag)
  @IsBoolean()
  photo?: boolean

  @ApiPropertyOptional({ description: 'Adjuntos (clip): true con adjuntos, false sin adjuntos; sin el campo, todas' })
  @IsOptional()
  @Transform(toFlag)
  @IsBoolean()
  attachments?: boolean

  @ApiPropertyOptional({ description: 'Unapproved WO' })
  @IsOptional()
  @Transform(toFlag)
  @IsBoolean()
  unapproved?: boolean

  @ApiPropertyOptional({ description: 'Deleted WO: las eliminadas en vez de las activas' })
  @IsOptional()
  @Transform(toFlag)
  @IsBoolean()
  deleted?: boolean

  @ApiPropertyOptional({ description: 'Filter Date by Completed' })
  @IsOptional()
  @Transform(toFlag)
  @IsBoolean()
  dateByCompleted?: boolean

  @ApiPropertyOptional({ description: 'WO without PO #' })
  @IsOptional()
  @Transform(toFlag)
  @IsBoolean()
  withoutPo?: boolean

  @ApiPropertyOptional({ description: 'WO without RO #' })
  @IsOptional()
  @Transform(toFlag)
  @IsBoolean()
  withoutRo?: boolean

  @ApiPropertyOptional({ description: 'WO without Stock #' })
  @IsOptional()
  @Transform(toFlag)
  @IsBoolean()
  withoutStock?: boolean

  @ApiPropertyOptional({ description: 'Con encuesta contestada o ignorada' })
  @IsOptional()
  @Transform(toFlag)
  @IsBoolean()
  survey?: boolean

  @ApiPropertyOptional({ description: 'Con encuesta contestada' })
  @IsOptional()
  @Transform(toFlag)
  @IsBoolean()
  surveyResponse?: boolean

  @ApiPropertyOptional({ description: 'Con encuesta ignorada' })
  @IsOptional()
  @Transform(toFlag)
  @IsBoolean()
  surveyIgnored?: boolean

  @ApiPropertyOptional({ description: 'Con encuesta contestada que tiene una pregunta de texto' })
  @IsOptional()
  @Transform(toFlag)
  @IsBoolean()
  surveyTextResponse?: boolean

  @ApiPropertyOptional({ description: 'Paid options: true pagas, false impagas; sin el campo, todas' })
  @IsOptional()
  @Transform(toFlag)
  @IsBoolean()
  paid?: boolean

  @ApiPropertyOptional({ description: 'Solo las WO con servicios agregados sin leer (reemplaza casi todos los demás filtros)' })
  @IsOptional()
  @Transform(toFlag)
  @IsBoolean()
  onlyServicesAdded?: boolean

  @ApiPropertyOptional({ enum: ['asc', 'desc'], description: 'Orden por VIN, adelante del orden fijo' })
  @IsOptional()
  @Transform(lowerOrUndefined)
  @IsIn(['asc', 'desc'])
  vinOrder?: 'asc' | 'desc'

  @ApiPropertyOptional({ description: 'Clic en el VIN de una fila: todas las WO de ese auto; no rige ningún otro filtro del panel ni las fechas' })
  @IsOptional()
  @Transform(toOptionalNumber)
  @IsInt()
  @Min(1)
  idCar?: number
}

export class WorkOrdersListBodyDto extends WorkOrdersFilterDto {
  @ApiPropertyOptional({ default: 0, description: 'Cuántas filas saltear (la tanda siguiente empieza donde terminó la anterior)' })
  @IsOptional()
  @Transform(toOptionalNumber)
  @IsInt()
  @Min(0)
  offset?: number

  @ApiPropertyOptional({ default: WO_LIST_DEFAULT_PAGE_SIZE, enum: WO_LIST_PAGE_SIZES })
  @IsOptional()
  @Transform(toOptionalNumber)
  @IsIn(WO_LIST_PAGE_SIZES as number[])
  limit?: number
}

export interface WorkOrdersListResponse {
  rows: WorkOrderRow[]
  hasMore: boolean
}

export interface WorkOrdersSummaryResponse {
  /** Cantidad de WO de todo el filtro. */
  count: number
  /** Total de todo el filtro; `null` si el usuario no ve el total en ningún dealer elegido. */
  total: number | null
}

const unique = (ids: number[] | undefined): number[] => [...new Set(ids ?? [])]

/**
 * El DTO ya validado → el filtro del SQL. 400 si falta el dealer (como los combos de la etapa 0) o si el rango viene a
 * medias o al revés.
 */
export function toWorkOrdersFilter(dto: WorkOrdersFilterDto): WorkOrdersFilter {
  const dealerIds = unique(dto.dealerIds)
  if (dealerIds.length === 0) throw new BadRequestException(SELECT_DEALER_MESSAGE)
  const dateFrom = dto.dateFrom ?? null
  const dateTo = dto.dateTo ?? null
  if ((dateFrom === null) !== (dateTo === null)) throw new BadRequestException('dateFrom and dateTo go together')
  if (dateFrom !== null && dateTo !== null && dateTo < dateFrom) throw new BadRequestException('dateTo must not be before dateFrom')
  return {
    ...EMPTY_WORK_ORDERS_FILTER,
    dealerIds,
    dateFrom,
    dateTo,
    vin: dto.vin ?? null,
    stock: dto.stock ?? null,
    wo: dto.wo ?? null,
    statusIds: unique(dto.statusIds),
    departmentIds: unique(dto.departmentIds),
    serviceIds: unique(dto.serviceIds),
    servicesOut: dto.servicesOut === true,
    salespersonId: dto.salespersonId ?? null,
    advisorId: dto.advisorId ?? null,
    technicianId: dto.technicianId ?? null,
    price: dto.price ?? null,
    ro: dto.ro ?? null,
    po: dto.po ?? null,
    tag: dto.tag ?? null,
    approved: dto.approved ?? null,
    inspected: dto.inspected ?? null,
    ownWo: dto.ownWo === true,
    photo: dto.photo ?? null,
    attachments: dto.attachments ?? null,
    unapproved: dto.unapproved === true,
    deleted: dto.deleted === true,
    dateByCompleted: dto.dateByCompleted === true,
    withoutPo: dto.withoutPo === true,
    withoutRo: dto.withoutRo === true,
    withoutStock: dto.withoutStock === true,
    survey: dto.survey === true,
    surveyResponse: dto.surveyResponse === true,
    surveyIgnored: dto.surveyIgnored === true,
    surveyTextResponse: dto.surveyTextResponse === true,
    paid: dto.paid ?? null,
    onlyServicesAdded: dto.onlyServicesAdded === true,
    vinOrder: dto.vinOrder ?? null,
    idCar: dto.idCar ?? null,
  }
}
