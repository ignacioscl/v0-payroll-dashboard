/**
 * Qué ve cada usuario en las WO de cada dealer (plans/plan-wo-v0-e1-lista, §7.3, §15 «Qué ve quien no lleva mapa» y §16;
 * regla `.cursor/rules/wo-view-by-dealer.mdc`).
 *
 * PAREJA en legacy (un cambio en una va en la otra):
 * - el mapa por dealer: `Usuario::hasWoViewByDealer`, `woViewByDealer`, `rolRelViewFor`, `getRolesRelConfig` y
 *   `seesWoMultiDealerCombo` (`public/php/pojos/Usuario.php:569-791`), `UsuarioRolRel::idDealerFila`
 *   (`public/php/pojos/UsuarioRolRel.php:233-238`) y `DealerRelDao::loadViewFlags` (`public/php/dao/DealerRelDao.php:195-218`);
 * - cómo se lee cada casilla (y qué vale sin fila): `public/js/app.intway-permissions.js:207-399`;
 * - la fila del login de quien no lleva mapa: `TemplateManager::applyRolRelView` (`public/php/utils/TemplateManager.php:176-186, 253-262`).
 * La integración `work-orders-view-by-dealer-integration.spec.ts` compara el mapa de acá con el de PHP, casilla por casilla.
 *
 * Tres usos, los tres con el mismo `WoView`:
 * 1. `/config` lo manda al navegador, que decide qué columnas dibuja (alguna de los dealers elegidos la permite).
 * 2. `applyViewByDealer` vacía en cada fila lo que el usuario no ve en el dealer de esa WO.
 * 3. `woListScopeOf` arma el alcance de la lista: los filtros atados a una columna (§15, §16 M7) y el total del resumen.
 *
 * La llave del auto no va (§16): `hasKeyIcon` se lee de la base para comparar con PHP y no viaja. `viewStatus` tampoco:
 * ninguna pantalla la lee.
 */
import type { SqlRunner } from '../shared/mysql-result'
import { sqlMarks } from '../shared/mysql-result'
import { ROL_ADMIN_COMPANY, ROL_ADMIN_GENERAL } from '../auth/srs-external-session'
import type { WorkOrderRow } from './work-orders-list-row'
import type { WoListScope, WoScopedField } from './work-orders-list-sql'
import type { WoViewer } from './work-orders-viewer'

/** Las 22 casillas del mapa de legacy, en su orden (`Usuario.php:780-782`). */
export const WO_VIEW_RAW_FIELDS = [
  'viewPo',
  'viewRo',
  'viewSalesman',
  'viewPrice',
  'viewTotal',
  'viewAge',
  'viewTag',
  'viewStock',
  'viewStatus',
  'hasQtyOwnColumn',
  'viewFiltersTvScreen',
  'viewIconsColumn',
  'hasStatusIcon',
  'hasPrintIcon',
  'hasPromiseDateIcon',
  'hasObsIcon',
  'hasViewEditIcon',
  'hasTrashIcon',
  'hasDamageIcon',
  'hasKeyIcon',
  'hasMapIcon',
  'hasSurveyIcon',
] as const
export type WoViewRawField = (typeof WO_VIEW_RAW_FIELDS)[number]

/** Una fila del mapa como la guarda legacy: el valor de la base (0, 1) o nulo. */
export type WoViewRaw = Record<WoViewRawField, number | null>

/** Las casillas que viajan a la pantalla (`ViewFlags` del contrato de `/config`). */
export const WO_VIEW_FLAG_NAMES = [
  'viewPo',
  'viewRo',
  'viewSalesman',
  'viewPrice',
  'viewTotal',
  'viewAge',
  'viewTag',
  'viewStock',
  'hasQtyOwnColumn',
  'viewFiltersTvScreen',
  'viewIconsColumn',
  'hasStatusIcon',
  'hasPrintIcon',
  'hasPromiseDateIcon',
  'hasObsIcon',
  'hasViewEditIcon',
  'hasTrashIcon',
  'hasDamageIcon',
  'hasMapIcon',
  'hasSurveyIcon',
] as const
export type WoViewFlagName = (typeof WO_VIEW_FLAG_NAMES)[number]
export type WoViewFlags = Record<WoViewFlagName, boolean>

/** Lo que el usuario ve, ya resuelto. */
export interface WoView {
  /** ¿Lleva mapa por dealer? Sin mapa vale `fallback` para todos los dealers. */
  hasMap: boolean
  /** Lo que vale sin mapa (la fila del login; para el Admin General, que no tiene fila, la tabla de §15). Con mapa: todo en falso. */
  fallback: WoViewFlags
  /** Con mapa: dealer → casillas. Un dealer que no está: todo en falso (`WO_VIEW_NONE`), nunca `fallback`. */
  byDealer: Record<number, WoViewFlags> | null
}

const allFlags = (value: boolean): WoViewFlags => Object.fromEntries(WO_VIEW_FLAG_NAMES.map((name) => [name, value])) as WoViewFlags

/** Una WO de un dealer que no está entre los del usuario: nada (`WO_VIEW_NONE`, `app.intway-permissions.js:3-5`). */
export const WO_VIEW_NONE: WoViewFlags = Object.freeze(allFlags(false))

/** Las casillas del dealer de una WO. */
export function woViewFlagsFor(view: WoView, idDealer: number): WoViewFlags {
  if (view.byDealer === null) return view.fallback
  return view.byDealer[idDealer] ?? WO_VIEW_NONE
}

/** Una fila vigente de `USUARIO_ROL_REL` con lo que hace falta de su rol. */
export interface WoRolRelRow extends WoViewRaw {
  id: number
  idRol: number
  /** `ROL.tipo`: 1 = interno. */
  rolTipo: number | null
  /** `ROL.id_dealer`: el dealer de un rol externo. */
  rolDealer: number | null
  idDealerAsigned: number | null
}

/** `DEALER_REL` vigente de un dealer con el proveedor: lo que el dealer deja ver. */
export interface WoDealerRelFlags {
  isPoVisible: number | null
  isRoVisible: number | null
  isSalespersonVisible: number | null
}

const num = (v: unknown): number | null => {
  if (v === null || v === undefined || v === '') return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}
const one = (v: number | null): boolean => v === 1
/** `UsuarioRolRel::hasViewPo()` y hermanas: nulo si la fila no dice nada; si dice, 1 o 0. */
const said = (v: number | null): number | null => (v === null ? null : v === 1 ? 1 : 0)

/** `UsuarioRolRel::idDealerFila`: el dealer asignado si el rol es interno (tipo 1); si no, el del rol. */
export function woRolRelDealer(row: Pick<WoRolRelRow, 'rolTipo' | 'rolDealer' | 'idDealerAsigned'>): number | null {
  return row.rolTipo === 1 ? row.idDealerAsigned : row.rolDealer
}

/**
 * `Usuario::rolRelViewFor`: la fila tal cual, con PO, RO, Salesperson y Price combinados con la configuración del dealer.
 * PO y RO se completan con lo del dealer solo si la fila no dice nada; Salesperson y Price salen de
 * `getRolesRelConfig`, que recorre `rows` (las filas del usuario) buscando la del dealer:
 * - usuario interno: las filas cuyo dealer asignado es ese (gana la última);
 * - usuario de dealer: las filas de rol interno (cualquiera; gana la última) y, si no hay ninguna, las del rol de ese dealer.
 * Si ninguna fila corresponde, Salesperson sale del dealer (o 0) y Price queda sin dato (que la pantalla lee como «sí»).
 */
export function woRolRelViewFor(
  fila: WoRolRelRow,
  idDealer: number | null,
  dealerRel: WoDealerRelFlags | null,
  rows: readonly WoRolRelRow[],
  isUserDealer: boolean,
): WoViewRaw {
  // `getRolesRelConfig`: lo del dealer si la relación lo dice (`isset`), si no 0.
  let isPoVisible: number = dealerRel?.isPoVisible ?? 0
  let isRoVisible: number = dealerRel?.isRoVisible ?? 0
  let isSalespersonVisible: number = dealerRel?.isSalespersonVisible ?? 0
  let viewPrice: number | null = null

  let matching: readonly WoRolRelRow[] = []
  if (idDealer !== null && idDealer > 0) {
    if (!isUserDealer) {
      matching = rows.filter((r) => r.idDealerAsigned === idDealer)
    } else {
      const internal = rows.filter((r) => r.rolTipo === 1)
      matching = internal.length > 0 ? internal : rows.filter((r) => r.rolDealer === idDealer)
    }
  }
  for (const r of matching) {
    viewPrice = r.viewPrice
    isPoVisible = said(r.viewPo) ?? isPoVisible
    isRoVisible = said(r.viewRo) ?? isRoVisible
    isSalespersonVisible = said(r.viewSalesman) ?? isSalespersonVisible
  }

  const raw = Object.fromEntries(WO_VIEW_RAW_FIELDS.map((name) => [name, fila[name]])) as WoViewRaw
  if (raw.viewPo === null) raw.viewPo = isPoVisible
  if (raw.viewRo === null) raw.viewRo = isRoVisible
  raw.viewSalesman = isSalespersonVisible
  raw.viewPrice = viewPrice
  return raw
}

/**
 * `Usuario::hasWoViewByDealer` + `seesWoMultiDealerCombo`: llevan mapa los no administradores de una empresa dueña que no
 * es de tipo dealer, con más de una fila de rol y filas en dos o más dealers distintos.
 */
export function woCarriesViewMap(viewer: Pick<WoViewer, 'idRol' | 'ownerCompanyIsDealerType'>, rows: readonly WoRolRelRow[]): boolean {
  if (viewer.idRol === ROL_ADMIN_GENERAL || viewer.idRol === ROL_ADMIN_COMPANY) return false
  if (rows.some((r) => r.idRol === ROL_ADMIN_COMPANY)) return false
  if (viewer.ownerCompanyIsDealerType) return false
  if (rows.length <= 1) return false
  const dealers = new Set(rows.map(woRolRelDealer).filter((id): id is number => id !== null && id > 0))
  return dealers.size >= 2
}

/**
 * `Usuario::woViewByDealer`: dealer → las 22 casillas como las guarda legacy. Con varias filas en un mismo dealer gana la
 * de mayor id, y `getRolesRelConfig` mira solo esas filas (una por dealer).
 */
export function woViewRawMap(
  rows: readonly WoRolRelRow[],
  dealerRels: ReadonlyMap<number, WoDealerRelFlags>,
  isUserDealer: boolean,
): Record<number, WoViewRaw> {
  const byDealer = new Map<number, WoRolRelRow>()
  for (const row of rows) {
    const idDealer = woRolRelDealer(row)
    if (idDealer === null || idDealer <= 0) continue
    const current = byDealer.get(idDealer)
    if (!current || row.id > current.id) byDealer.set(idDealer, row)
  }
  const reduced = [...byDealer.values()]
  const map: Record<number, WoViewRaw> = {}
  for (const [idDealer, fila] of byDealer) {
    map[idDealer] = woRolRelViewFor(fila, idDealer, dealerRels.get(idDealer) ?? null, reduced, isUserDealer)
  }
  return map
}

/**
 * Cómo lee la pantalla cada casilla (`app.intway-permissions.js:251-399`). `raw` nulo = el usuario no tiene fila (el
 * Admin General): todo «sí» salvo Tag y la cantidad en columna propia.
 */
export function woViewFlagsOf(raw: WoViewRaw | null, idRol: number): WoViewFlags {
  if (raw === null) return { ...allFlags(true), viewTag: false, hasQtyOwnColumn: false }
  const general = idRol === ROL_ADMIN_GENERAL
  const admin = general || idRol === ROL_ADMIN_COMPANY
  return {
    viewPo: one(raw.viewPo) || admin,
    viewRo: one(raw.viewRo) || admin,
    viewSalesman: one(raw.viewSalesman) || general,
    // Sin dato de Price, «sí» (`rel.viewPrice==undefined`).
    viewPrice: raw.viewPrice === null ? true : one(raw.viewPrice) || general,
    viewTotal: one(raw.viewTotal) || admin,
    viewAge: one(raw.viewAge) || admin,
    viewTag: one(raw.viewTag),
    // Stock sin dato cuenta como «sí».
    viewStock: raw.viewStock === null ? true : one(raw.viewStock),
    hasQtyOwnColumn: one(raw.hasQtyOwnColumn),
    viewFiltersTvScreen: one(raw.viewFiltersTvScreen),
    viewIconsColumn: one(raw.viewIconsColumn),
    hasStatusIcon: one(raw.hasStatusIcon) || general,
    hasPrintIcon: one(raw.hasPrintIcon) || general,
    hasPromiseDateIcon: one(raw.hasPromiseDateIcon) || general,
    hasObsIcon: one(raw.hasObsIcon) || general,
    hasViewEditIcon: one(raw.hasViewEditIcon) || general,
    hasTrashIcon: one(raw.hasTrashIcon) || general,
    hasDamageIcon: one(raw.hasDamageIcon) || general,
    hasMapIcon: one(raw.hasMapIcon) || general,
    hasSurveyIcon: one(raw.hasSurveyIcon) || general,
  }
}

/**
 * El `WoView` de un usuario a partir de sus filas (sin base: para probar casilla por casilla).
 * - Con mapa: una entrada por dealer; `fallback` en falso.
 * - Admin General: no tiene fila (`UsuarioService.php:150-166`).
 * - Admin Company: su fila, sin combinar con el dealer (`TemplateManager.php:180-186` no la combina para un rol admin).
 * - Interno sin mapa: la fila del login combinada con su dealer.
 */
export function resolveWoView(
  viewer: Pick<WoViewer, 'idRol' | 'isUserDealer' | 'ownerCompanyIsDealerType'>,
  rows: readonly WoRolRelRow[],
  dealerRels: ReadonlyMap<number, WoDealerRelFlags>,
  idUsuarioRolrel: number | null,
): WoView {
  if (woCarriesViewMap(viewer, rows)) {
    const raw = woViewRawMap(rows, dealerRels, viewer.isUserDealer)
    const byDealer: Record<number, WoViewFlags> = {}
    for (const [idDealer, value] of Object.entries(raw)) byDealer[Number(idDealer)] = woViewFlagsOf(value, viewer.idRol)
    return { hasMap: true, fallback: WO_VIEW_NONE, byDealer }
  }
  return { hasMap: false, fallback: woViewFlagsOf(woLoginRowView(viewer, rows, dealerRels, idUsuarioRolrel), viewer.idRol), byDealer: null }
}

/** La fila del login de quien no lleva mapa, como llega a la pantalla de legacy (`usuarioRolRelJson`). `null` = sin fila. */
export function woLoginRowView(
  viewer: Pick<WoViewer, 'idRol' | 'isUserDealer'>,
  rows: readonly WoRolRelRow[],
  dealerRels: ReadonlyMap<number, WoDealerRelFlags>,
  idUsuarioRolrel: number | null,
): WoViewRaw | null {
  if (viewer.idRol === ROL_ADMIN_GENERAL) return null
  if (viewer.idRol === ROL_ADMIN_COMPANY) {
    const fila = rows.find((r) => r.idRol === ROL_ADMIN_COMPANY) ?? rows[0]
    return fila ? (Object.fromEntries(WO_VIEW_RAW_FIELDS.map((name) => [name, fila[name]])) as WoViewRaw) : null
  }
  const fila = rows.find((r) => r.id === idUsuarioRolrel) ?? rows[0]
  if (!fila) return null
  const idDealer = fila.idDealerAsigned
  return woRolRelViewFor(fila, idDealer, idDealer !== null ? (dealerRels.get(idDealer) ?? null) : null, rows, viewer.isUserDealer)
}

const ROL_REL_COLUMNS: Array<[WoViewRawField, string]> = [
  ['viewPo', 'view_po'],
  ['viewRo', 'view_ro'],
  ['viewSalesman', 'view_salesman'],
  ['viewPrice', 'view_price'],
  ['viewTotal', 'view_total'],
  ['viewAge', 'view_age'],
  ['viewTag', 'view_tag'],
  ['viewStock', 'view_stock'],
  ['viewStatus', 'view_status'],
  ['hasQtyOwnColumn', 'has_qty_own_column'],
  ['viewFiltersTvScreen', 'view_filters_tv_screen'],
  ['viewIconsColumn', 'view_icons_column'],
  ['hasStatusIcon', 'has_status_icon'],
  ['hasPrintIcon', 'has_print_icon'],
  ['hasPromiseDateIcon', 'has_promise_date_icon'],
  ['hasObsIcon', 'has_obs_icon'],
  ['hasViewEditIcon', 'has_view_edit_icon'],
  ['hasTrashIcon', 'has_trash_icon'],
  ['hasDamageIcon', 'has_damage_icon'],
  ['hasKeyIcon', 'has_key_icon'],
  ['hasMapIcon', 'has_map_icon'],
  ['hasSurveyIcon', 'has_survey_icon'],
]

/** Las filas de rol vigentes del usuario (`RolDao::loadRolRel`: `ROL.estado = 1`), leídas en el pedido, no de la sesión. */
export async function loadWoRolRelRows(db: SqlRunner, idUsuario: number): Promise<WoRolRelRow[]> {
  const rows: Array<Record<string, unknown>> = await db.query(
    `SELECT rr.id AS id, rr.id_rol AS id_rol, rr.id_dealer_asigned AS id_dealer_asigned, r.tipo AS rol_tipo, r.id_dealer AS rol_dealer,
            ${ROL_REL_COLUMNS.map(([, column]) => `rr.${column} AS ${column}`).join(', ')}
       FROM USUARIO_ROL_REL rr
       INNER JOIN ROL r ON r.id_rol = rr.id_rol
      WHERE rr.id_usuario = ?
        AND r.estado = 1
      ORDER BY r.tipo, rr.id`,
    [idUsuario],
  )
  return rows.map((r) => ({
    id: Number(r.id),
    idRol: Number(r.id_rol),
    rolTipo: num(r.rol_tipo),
    rolDealer: num(r.rol_dealer),
    idDealerAsigned: num(r.id_dealer_asigned),
    ...(Object.fromEntries(ROL_REL_COLUMNS.map(([name, column]) => [name, num(r[column])])) as WoViewRaw),
  }))
}

/** `DealerRelDao::loadViewFlags`: la relación vigente de cada dealer con el proveedor; con varias, la primera por fecha. */
export async function loadWoDealerRelFlags(db: SqlRunner, idCompany: number, dealerIds: readonly number[]): Promise<Map<number, WoDealerRelFlags>> {
  const ids = [...new Set(dealerIds.filter((id) => Number.isInteger(id) && id > 0))]
  const out = new Map<number, WoDealerRelFlags>()
  if (ids.length === 0) return out
  const rows: Array<Record<string, unknown>> = await db.query(
    `SELECT id_dealer_customer, is_po_visible, is_ro_visible, is_salesperson_visible
       FROM DEALER_REL
      WHERE id_dealer_provider = ? AND fecha_end IS NULL AND estado = 1
        AND id_dealer_customer IN (${sqlMarks(ids)})
      ORDER BY fecha_ini`,
    [idCompany, ...ids],
  )
  for (const r of rows) {
    const idDealer = Number(r.id_dealer_customer)
    if (out.has(idDealer)) continue
    out.set(idDealer, { isPoVisible: num(r.is_po_visible), isRoVisible: num(r.is_ro_visible), isSalespersonVisible: num(r.is_salesperson_visible) })
  }
  return out
}

/** Las filas del usuario y las relaciones de sus dealers con la empresa de la sesión: lo que hace falta para el `WoView`. */
export async function loadWoViewSources(
  db: SqlRunner,
  viewer: Pick<WoViewer, 'idUsuario' | 'idRol' | 'idCompany'>,
): Promise<{ rows: WoRolRelRow[]; dealerRels: Map<number, WoDealerRelFlags> }> {
  // El Admin General no tiene fila: no hay nada que leer.
  if (viewer.idRol === ROL_ADMIN_GENERAL) return { rows: [], dealerRels: new Map() }
  const rows = await loadWoRolRelRows(db, viewer.idUsuario)
  const dealers = rows.flatMap((r) => [woRolRelDealer(r), r.idDealerAsigned]).filter((id): id is number => id !== null && id > 0)
  return { rows, dealerRels: await loadWoDealerRelFlags(db, viewer.idCompany, dealers) }
}

/** El `WoView` del usuario, resuelto una vez por pedido (regla `usuario-carga-por-pedido`). */
export async function loadWoView(db: SqlRunner, viewer: WoViewer, idUsuarioRolrel: number | null): Promise<WoView> {
  const { rows, dealerRels } = await loadWoViewSources(db, viewer)
  return resolveWoView(viewer, rows, dealerRels, idUsuarioRolrel)
}

/**
 * Vacía en cada fila lo que el usuario no ve en **el dealer de esa WO** (§7.3): Price, RO, PO, Salesperson (con Service
 * Advisor y Technician: es una sola columna), Tag, Stock y Age (tiempo trabajado y «Spot»); y, sin la casilla de la
 * promesa, el reloj y la fila pintada. Sin `view` (`null`), las filas viajan enteras.
 *
 * RO y PO semi obligatorios (§15; `app.invoice_global.js:84-107`): si el usuario no ve el valor, la marca viaja solo cuando
 * el campo está vacío y el dealer es uno suyo (para poder avisarlo); con valor, la marca se apaga, porque el valor no viaja.
 * `hasSemiReq` queda como lo cuenta el aviso de legacy (`hasWoSemiReqInView`): RO o PO vacíos en un dealer suyo, o Stock
 * vacío donde ve el Stock. La fecha de la promesa viaja siempre: el detalle la muestra sin mirar ninguna casilla.
 */
export function applyViewByDealer(rows: WorkOrderRow[], view: WoView | null): WorkOrderRow[] {
  if (view === null) return rows
  return rows.map((row) => {
    const flags = woViewFlagsFor(view, row.idDealer)
    const dealerInView = view.byDealer === null || view.byDealer[row.idDealer] !== undefined
    const empty = (v: string | null) => v === null || v === ''
    const roMark = row.roSemiReq && empty(row.ro) && dealerInView
    const poMark = row.poSemiReq && empty(row.po) && dealerInView
    const stockMark = row.stockSemiReq && empty(row.stockNumber) && flags.viewStock
    const out: WorkOrderRow = { ...row, hasSemiReq: roMark || poMark || stockMark }
    if (!flags.viewPrice) out.total = null
    if (!flags.viewRo) {
      out.ro = null
      out.roSemiReq = roMark
    }
    if (!flags.viewPo) {
      out.po = null
      out.poSemiReq = poMark
    }
    if (!flags.viewSalesman) {
      out.salesperson = null
      out.salesman = null
      out.technician = null
      out.advisor = null
    }
    if (!flags.viewTag) out.tag = null
    if (!flags.viewStock) out.stockNumber = null
    if (!flags.viewAge) {
      out.workedTime = ''
      out.workedMinutes = 0
      out.hasSpot = false
    }
    if (!flags.hasPromiseDateIcon) {
      out.promiseLevel = null
      out.rowHighlight = null
    }
    return out
  })
}

/** Qué casilla abre cada filtro atado a una columna (§15 «Filtros atados a su columna»). */
const SCOPED_FIELD_FLAG: Record<WoScopedField, WoViewFlagName> = {
  stock: 'viewStock',
  status: 'hasStatusIcon',
  contacts: 'viewSalesman',
  price: 'viewPrice',
  ro: 'viewRo',
  po: 'viewPo',
  tag: 'viewTag',
}

/**
 * El alcance de la lista para los dealers elegidos (§15, §16 M7): por cada filtro atado a una columna, los dealers donde
 * el usuario la ve (sin la clave si la ve en todos); los dealers donde ve Price, para el total; y si ve el total en alguno.
 */
export function woListScopeOf(view: WoView, dealerIds: readonly number[], surveyFilters: boolean): WoListScope {
  const where = (flag: WoViewFlagName) => dealerIds.filter((id) => woViewFlagsFor(view, id)[flag])
  const fieldDealers: Partial<Record<WoScopedField, readonly number[]>> = {}
  for (const field of Object.keys(SCOPED_FIELD_FLAG) as WoScopedField[]) {
    const visible = where(SCOPED_FIELD_FLAG[field])
    if (visible.length !== dealerIds.length) fieldDealers[field] = visible
  }
  const price = where('viewPrice')
  return {
    fieldDealers,
    surveyFilters,
    ...(price.length !== dealerIds.length ? { priceDealers: price } : {}),
    seesTotal: where('viewTotal').length > 0,
  }
}
