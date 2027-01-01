import { Injectable } from '@nestjs/common'
import { InjectDataSource } from '@nestjs/typeorm'
import { DataSource } from 'typeorm'

import { SRS_CONNECTION } from '../../srs.datasource'
import { woPromiseRowHighlightCompanies } from '../work-orders-env'
import { WorkOrderRow, toWorkOrderRow } from '../work-orders-list-row'
import {
  WoListScope,
  WorkOrdersFilter,
  buildWorkOrdersWhere,
  workOrdersPageIdsQuery,
  workOrdersRowsQuery,
  workOrdersSummaryQuery,
} from '../work-orders-list-sql'
import { WoNow, woNow } from '../work-orders-time'
import { WoView, applyViewByDealer } from '../work-orders-view-by-dealer'
import type { WoViewer } from '../work-orders-viewer'

/** Lo que el usuario ve por dealer, para una consulta de la lista (§7.3 del plan). Sin dato (`{}`): ve todo. Lo arma `woListViewOf`. */
export interface WoListView {
  scope?: WoListScope
  byDealer?: WoView | null
}

/**
 * El **núcleo** de la lista de Work Orders (plans/plan-wo-v0-e1-lista, §7.1 y D-L): recibe quién mira (`WoViewer`) y el
 * filtro, y aplica todas las reglas de qué WO ve cada usuario (L-046, L-047, L-048). **No conoce el pedido HTTP ni la
 * puerta de la pantalla**: quien lo llama ya revisó el permiso y de qué empresa es `viewer.idCompany`
 * (`WorkOrdersListService`, o la integración de paridad, que lo llama con usuarios reales no administradores).
 *
 * Tres consultas, como legacy (regla `wo-lista-ids-first`): el resumen; los ids de la tanda; los datos de esos ids.
 */
@Injectable()
export class WorkOrdersListCore {
  constructor(@InjectDataSource(SRS_CONNECTION) private readonly srs: DataSource) {}

  /** Una tanda: `limit` filas desde `offset`, y si hay más. */
  async list(
    viewer: WoViewer,
    filter: WorkOrdersFilter,
    page: { offset: number; limit: number },
    view: WoListView = {},
    now: WoNow = woNow(),
  ): Promise<{ rows: WorkOrderRow[]; hasMore: boolean }> {
    const where = buildWorkOrdersWhere(viewer, filter, now, view.scope)
    const idsQuery = workOrdersPageIdsQuery(where, filter.vinOrder, page.offset, page.limit)
    const found: Array<{ id: unknown }> = await this.srs.query(idsQuery.sql, idsQuery.params)
    const hasMore = found.length > page.limit
    const ids = found.slice(0, page.limit).map((r) => Number(r.id))
    if (ids.length === 0) return { rows: [], hasMore: false }

    const rowsQuery = workOrdersRowsQuery(ids, viewer.idCompany)
    const raw: Array<Record<string, unknown>> = await this.srs.query(rowsQuery.sql, rowsQuery.params)
    const companyHighlights = woPromiseRowHighlightCompanies().includes(viewer.idCompany)
    const rows = raw.map((r) => toWorkOrderRow(r, { now, companyHighlights }))
    return { rows: applyViewByDealer(rows, view.byDealer ?? null), hasMore }
  }

  /** Cantidad y total de **todo** el filtro. `total` es `null` si el usuario no ve el total en ningún dealer elegido. */
  async summary(
    viewer: WoViewer,
    filter: WorkOrdersFilter,
    view: WoListView = {},
    now: WoNow = woNow(),
  ): Promise<{ count: number; total: number | null }> {
    const where = buildWorkOrdersWhere(viewer, filter, now, view.scope)
    const query = workOrdersSummaryQuery(where, view.scope)
    const rows: Array<{ count: unknown; total: unknown }> = await this.srs.query(query.sql, query.params)
    const total = rows[0]?.total
    return { count: Number(rows[0]?.count ?? 0), total: total == null ? null : Number(total) }
  }
}
