import type { SqlRunner } from '../shared/mysql-result'
import type { SrsContext } from '../auth/srs-auth-context.service'
import { ROL_ACCION_WO_VIEW_SURVEY_RESPONSE, SrsPermissionRepository } from '../auth/srs-permission.repository'
import type { WoListView } from './service/work-orders-list.core'
import { WoView, loadWoView, woListScopeOf } from './work-orders-view-by-dealer'
import { WoViewer, loadWoViewer } from './work-orders-viewer'

/**
 * Lo que cada service de pantalla de Work Orders arma **después de la puerta** (plans/plan-wo-v0-e1-lista, §7.1 y §7.3):
 * quién mira (`WoViewer`), qué ve en cada dealer (`WoView`) y si puede usar los filtros de encuesta. Un solo lugar: la
 * lista, el resumen, el detalle y `/config` salen de lo mismo. `idCompany` es la empresa que devolvió
 * `WorkOrdersAccessService.assertScreenAccess`; esta función no abre la puerta.
 */
export interface WoOpened {
  viewer: WoViewer
  view: WoView
  /** «Work Orders > View Survey Response» (§15): los filtros de encuesta se piden también en el servidor. */
  surveyFilters: boolean
}

export async function openWoViewer(
  db: SqlRunner,
  permissions: Pick<SrsPermissionRepository, 'userHasRolAccion'>,
  ctx: SrsContext,
  idCompany: number,
): Promise<WoOpened> {
  const viewer = await loadWoViewer(db, ctx, idCompany)
  const view = await loadWoView(db, viewer, ctx.idUsuarioRolrel)
  const surveyFilters = await permissions.userHasRolAccion(ctx, ROL_ACCION_WO_VIEW_SURVEY_RESPONSE)
  return { viewer, view, surveyFilters }
}

/** Lo que la lista y el resumen aplican para los dealers elegidos: el alcance de los filtros y del total, y el recorte de celdas. */
export function woListViewOf(opened: Pick<WoOpened, 'view' | 'surveyFilters'>, dealerIds: readonly number[]): WoListView {
  return { scope: woListScopeOf(opened.view, dealerIds, opened.surveyFilters), byDealer: opened.view }
}
