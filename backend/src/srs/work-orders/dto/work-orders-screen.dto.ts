import { BadRequestException } from '@nestjs/common'
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import { Transform } from 'class-transformer'
import { IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator'

import { parseCsvPositiveInts, parseOptionalTrimmed } from '../../billing/dto/invoice-filter-parsers'
import { WO_CONTACT_TYPES, WoContactType } from '../work-orders-read-sql'
import type { WoViewFlags } from '../work-orders-view-by-dealer'

// Las respuestas de las lecturas (las arma el núcleo): el controller las toma de acá, no del núcleo.
export type {
  WorkOrderContactsResponse,
  WorkOrderDetail,
  WorkOrderFilesAccess,
  WorkOrderLog,
  WorkOrderNotices,
} from '../service/work-orders-read.core'
import { SELECT_DEALER_MESSAGE, WO_LIST_MAX_DEALERS } from './work-orders-list.dto'

/**
 * Lo que piden las lecturas de la pantalla Work Orders además de la lista (plans/plan-wo-v0-e1-lista, T2 y T3). Listas
 * cerradas: el `ValidationPipe` global borra lo que la clase no declara. Contrato para el front:
 * `plans/plan-wo-v0-e1-lista/hechos/04-contrato-api.md`.
 */

/** Tope de opciones del combo de contactos (se avisa con `truncated`). */
export const WO_CONTACTS_MAX_ROWS = 200
export const WO_CONTACTS_SEARCH_MAX = 64

const toOptionalInt = ({ value }: { value: unknown }) => {
  if (value === undefined || value === null || value === '') return undefined
  const n = Number(value)
  return Number.isFinite(n) ? Math.trunc(n) : value
}

/** `?dealerIds=874,921`: los dealers elegidos en la barra. */
export class WorkOrdersDealersQueryDto {
  @ApiPropertyOptional({ description: 'Dealer ids (comma-separated)', example: '874,921' })
  @IsOptional()
  @IsString()
  dealerIds?: string
}

export class WorkOrdersContactsQueryDto extends WorkOrdersDealersQueryDto {
  @ApiProperty({ enum: Object.keys(WO_CONTACT_TYPES) })
  @IsIn(Object.keys(WO_CONTACT_TYPES))
  type!: WoContactType

  @ApiPropertyOptional({ description: 'Texto: busca en el nombre y en el teléfono' })
  @IsOptional()
  @IsString()
  @MaxLength(WO_CONTACTS_SEARCH_MAX)
  search?: string

  @ApiPropertyOptional({ default: WO_CONTACTS_MAX_ROWS })
  @IsOptional()
  @Transform(toOptionalInt)
  @IsInt()
  @Min(1)
  @Max(WO_CONTACTS_MAX_ROWS)
  limit?: number
}

/** Los dealers del pedido, ya enteros. 400 si pasan del tope. */
export function parseDealerIds(query: WorkOrdersDealersQueryDto): number[] {
  const ids = parseCsvPositiveInts(query.dealerIds ?? '')
  if (ids.length > WO_LIST_MAX_DEALERS) throw new BadRequestException(`dealerIds must contain no more than ${WO_LIST_MAX_DEALERS} elements`)
  return ids
}

/** Como la lista: sin dealer elegido no hay datos (400). */
export function requireDealerIds(query: WorkOrdersDealersQueryDto): number[] {
  const ids = parseDealerIds(query)
  if (ids.length === 0) throw new BadRequestException(SELECT_DEALER_MESSAGE)
  return ids
}

export function buildContactsFilter(query: WorkOrdersContactsQueryDto) {
  return {
    dealerIds: requireDealerIds(query),
    type: query.type,
    search: parseOptionalTrimmed(query.search) ?? null,
    limit: query.limit && query.limit > 0 ? Math.min(query.limit, WO_CONTACTS_MAX_ROWS) : WO_CONTACTS_MAX_ROWS,
  }
}

/** Respuesta de `GET /config`: lo que la pantalla necesita para dibujarse. */
export interface WorkOrdersConfigResponse {
  /** Cada cuántos segundos se refresca sola la lista (`WO_LIST_REFRESH_SECONDS`). */
  refreshSeconds: number
  company: {
    hasFinalInspect: boolean
    hasInternalInspect: boolean
    hasNotify: boolean
    /** Nombres de estado alternativos (`WO_STATUS_ALT_NAMES_COMPANIES`). */
    altStatusNames: boolean
    /** Fila pintada según la promesa (`WO_PROMISE_ROW_HIGHLIGHT_COMPANIES`). */
    promiseRowHighlight: boolean
  }
  permissions: {
    /** «District > Show Filter». */
    districtFilter: boolean
    /** «Work Orders > View Survey Response». */
    surveyFilters: boolean
  }
  view: {
    hasMap: boolean
    fallback: WoViewFlags
    byDealer: Record<string, WoViewFlags> | null
  }
}
