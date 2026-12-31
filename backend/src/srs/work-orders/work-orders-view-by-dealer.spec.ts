import type { WorkOrderRow } from './work-orders-list-row'
import { toWorkOrderRow } from './work-orders-list-row'
import {
  WO_VIEW_FLAG_NAMES,
  WO_VIEW_NONE,
  WO_VIEW_RAW_FIELDS,
  WoDealerRelFlags,
  WoRolRelRow,
  WoView,
  WoViewFlagName,
  WoViewFlags,
  WoViewRaw,
  applyViewByDealer,
  loadWoView,
  resolveWoView,
  woCarriesViewMap,
  woListScopeOf,
  woRolRelDealer,
  woRolRelViewFor,
  woViewFlagsFor,
  woViewFlagsOf,
  woViewRawMap,
} from './work-orders-view-by-dealer'
import type { WoViewer } from './work-orders-viewer'

/**
 * El mapa «qué ve cada usuario en cada dealer» sin base (plans/plan-wo-v0-e1-lista, §7.3, §15 y §16 M7). Contra PHP, con
 * usuarios reales, lo compara `work-orders-view-by-dealer-integration.spec.ts`.
 */

const ROL_INTERNO = 1
/** Una fila con todo en su valor de fábrica (`USUARIO_ROL_REL`): PO, RO, Salesperson y Stock sin dato. */
const fila = (over: Partial<WoRolRelRow> = {}): WoRolRelRow => ({
  id: 10,
  idRol: 50,
  rolTipo: ROL_INTERNO,
  rolDealer: null,
  idDealerAsigned: 874,
  viewPo: null,
  viewRo: null,
  viewSalesman: null,
  viewPrice: 1,
  viewTotal: 1,
  viewAge: 1,
  viewTag: 0,
  viewStock: null,
  viewStatus: 1,
  hasQtyOwnColumn: 0,
  viewFiltersTvScreen: 1,
  viewIconsColumn: 1,
  hasStatusIcon: 1,
  hasPrintIcon: 1,
  hasPromiseDateIcon: 1,
  hasObsIcon: 1,
  hasViewEditIcon: 1,
  hasTrashIcon: 1,
  hasDamageIcon: 1,
  hasKeyIcon: 1,
  hasMapIcon: 1,
  hasSurveyIcon: 1,
  ...over,
})
/** Una fila con todas las casillas apagadas. */
const filaOff = (over: Partial<WoRolRelRow> = {}): WoRolRelRow =>
  fila({ ...(Object.fromEntries(WO_VIEW_RAW_FIELDS.map((name) => [name, 0])) as WoViewRaw), ...over })

const rel = (po: number | null, ro: number | null, sales: number | null): WoDealerRelFlags => ({ isPoVisible: po, isRoVisible: ro, isSalespersonVisible: sales })
const rels = (entries: Array<[number, WoDealerRelFlags]> = []) => new Map(entries)

const interno = { idRol: 0, isUserDealer: false, ownerCompanyIsDealerType: false }
const adminCompany = { idRol: 2, isUserDealer: false, ownerCompanyIsDealerType: false }
const adminGeneral = { idRol: 1, isUserDealer: false, ownerCompanyIsDealerType: false }

const ICONS: WoViewFlagName[] = ['hasStatusIcon', 'hasPrintIcon', 'hasPromiseDateIcon', 'hasObsIcon', 'hasViewEditIcon', 'hasTrashIcon', 'hasDamageIcon', 'hasMapIcon', 'hasSurveyIcon']
const on = (flags: WoViewFlags) => WO_VIEW_FLAG_NAMES.filter((name) => flags[name])

describe('quién no lleva mapa por dealer (§15): casilla por casilla', () => {
  it('las casillas que viajan son 20: las 22 de legacy menos la llave (§16) y viewStatus (nadie la lee)', () => {
    expect(WO_VIEW_FLAG_NAMES).toHaveLength(20)
    expect(WO_VIEW_RAW_FIELDS).toHaveLength(22)
    expect(WO_VIEW_RAW_FIELDS.filter((name) => !(WO_VIEW_FLAG_NAMES as readonly string[]).includes(name))).toEqual(['viewStatus', 'hasKeyIcon'])
  })

  it('Admin General (sin fila): todo «sí» salvo Tag y Qty en columna propia', () => {
    const view = resolveWoView(adminGeneral, [], rels(), 79)
    expect(view.hasMap).toBe(false)
    expect(view.byDealer).toBeNull()
    expect(view.fallback).toEqual({
      viewPo: true,
      viewRo: true,
      viewSalesman: true,
      viewPrice: true,
      viewTotal: true,
      viewAge: true,
      viewTag: false,
      viewStock: true,
      hasQtyOwnColumn: false,
      viewFiltersTvScreen: true,
      viewIconsColumn: true,
      hasStatusIcon: true,
      hasPrintIcon: true,
      hasPromiseDateIcon: true,
      hasObsIcon: true,
      hasViewEditIcon: true,
      hasTrashIcon: true,
      hasDamageIcon: true,
      hasMapIcon: true,
      hasSurveyIcon: true,
    })
    // Cualquier dealer vale lo mismo: no hay mapa.
    expect(woViewFlagsFor(view, 874)).toBe(view.fallback)
  })

  it('Admin General: aunque tuviera una fila apagada, sus excepciones mandan (y Tag y Qty siguen a la fila)', () => {
    expect(on(woViewFlagsOf(filaOff(), 1)).sort()).toEqual(['viewPo', 'viewRo', 'viewSalesman', 'viewPrice', 'viewTotal', 'viewAge', ...ICONS].sort())
  })

  it('Admin Company con la fila apagada: RO, PO, Total y Age siempre; lo demás, su fila', () => {
    const view = resolveWoView(adminCompany, [filaOff({ idRol: 2 })], rels(), 79)
    expect(view.hasMap).toBe(false)
    expect(on(view.fallback).sort()).toEqual(['viewAge', 'viewPo', 'viewRo', 'viewTotal'])
  })

  it('Admin Company con la fila de fábrica: Salesperson sin dato es «no» (no se combina con el dealer), Stock sin dato es «sí»', () => {
    const view = resolveWoView(adminCompany, [fila({ idRol: 2 })], rels([[874, rel(1, 1, 1)]]), 79)
    expect(view.fallback).toMatchObject({ viewPo: true, viewRo: true, viewSalesman: false, viewPrice: true, viewTag: false, viewStock: true, hasQtyOwnColumn: false })
    for (const icon of ICONS) expect({ icon, value: view.fallback[icon] }).toEqual({ icon, value: true })
  })

  it('Admin Company: cada casilla de «su fila» sigue a la fila', () => {
    for (const [name, column] of [
      ['viewSalesman', 'viewSalesman'],
      ['viewPrice', 'viewPrice'],
      ['viewTag', 'viewTag'],
      ['viewStock', 'viewStock'],
      ['hasQtyOwnColumn', 'hasQtyOwnColumn'],
      ['viewFiltersTvScreen', 'viewFiltersTvScreen'],
      ['viewIconsColumn', 'viewIconsColumn'],
      ...ICONS.map((icon) => [icon, icon]),
    ] as Array<[WoViewFlagName, keyof WoViewRaw]>) {
      expect({ name, value: woViewFlagsOf(filaOff({ [column]: 1 }), 2)[name] }).toEqual({ name, value: true })
      expect({ name, value: woViewFlagsOf(filaOff(), 2)[name] }).toEqual({ name, value: false })
    }
  })

  it('interno sin mapa (un solo dealer): su fila; RO, PO y Salesperson sin dato salen del dealer', () => {
    const rows = [fila({ id: 31 })]
    const yes = resolveWoView(interno, rows, rels([[874, rel(1, 1, 1)]]), 31)
    expect(yes.hasMap).toBe(false)
    expect(yes.fallback).toMatchObject({ viewPo: true, viewRo: true, viewSalesman: true, viewPrice: true, viewTotal: true, viewAge: true, viewTag: false, viewStock: true })
    const no = resolveWoView(interno, rows, rels([[874, rel(0, 0, 0)]]), 31)
    expect(no.fallback).toMatchObject({ viewPo: false, viewRo: false, viewSalesman: false })
    // Sin relación vigente con el dealer: 0.
    expect(resolveWoView(interno, rows, rels(), 31).fallback).toMatchObject({ viewPo: false, viewRo: false, viewSalesman: false })
  })

  it('interno sin mapa: lo que la fila dice le gana al dealer, y ninguna casilla tiene excepción', () => {
    const rows = [filaOff({ id: 31 })]
    const view = resolveWoView(interno, rows, rels([[874, rel(1, 1, 1)]]), 31)
    expect(on(view.fallback)).toEqual([])
    const all = resolveWoView(interno, [fila({ id: 31, viewPo: 1, viewRo: 1, viewSalesman: 1, viewTag: 1, viewStock: 1, hasQtyOwnColumn: 1 })], rels([[874, rel(0, 0, 0)]]), 31)
    expect(on(all.fallback)).toHaveLength(20)
  })

  it('interno sin mapa: vale la fila del login, no la primera', () => {
    // Dos filas en el mismo dealer: no lleva mapa (un solo dealer); la del login es la 32.
    const rows = [fila({ id: 31, viewTag: 0 }), fila({ id: 32, viewTag: 1 })]
    expect(woCarriesViewMap(interno, rows)).toBe(false)
    expect(resolveWoView(interno, rows, rels(), 32).fallback.viewTag).toBe(true)
    expect(resolveWoView(interno, rows, rels(), 31).fallback.viewTag).toBe(false)
  })
})

describe('quién lleva mapa (`Usuario::hasWoViewByDealer`)', () => {
  const two = [fila({ id: 1, idDealerAsigned: 874 }), fila({ id: 2, idDealerAsigned: 921 })]

  it('interno con filas en dos dealers distintos: sí', () => {
    expect(woCarriesViewMap(interno, two)).toBe(true)
  })

  it('no: administradores, quien tiene una fila de Admin Company, empresa dueña de tipo dealer, una sola fila o un solo dealer', () => {
    expect(woCarriesViewMap(adminGeneral, two)).toBe(false)
    expect(woCarriesViewMap(adminCompany, two)).toBe(false)
    expect(woCarriesViewMap(interno, [...two, fila({ id: 3, idRol: 2 })])).toBe(false)
    expect(woCarriesViewMap({ ...interno, ownerCompanyIsDealerType: true }, two)).toBe(false)
    expect(woCarriesViewMap(interno, [two[0]])).toBe(false)
    expect(woCarriesViewMap(interno, [fila({ id: 1 }), fila({ id: 2 })])).toBe(false)
  })

  it('el dealer de una fila: el asignado si el rol es interno; si no, el del rol', () => {
    expect(woRolRelDealer(fila({ rolTipo: 1, idDealerAsigned: 874, rolDealer: 5 }))).toBe(874)
    expect(woRolRelDealer(fila({ rolTipo: 2, idDealerAsigned: null, rolDealer: 5 }))).toBe(5)
    expect(woRolRelDealer(fila({ rolTipo: null, idDealerAsigned: 874, rolDealer: null }))).toBeNull()
  })
})

describe('el mapa por dealer (`woViewByDealer` + `rolRelViewFor`)', () => {
  it('una entrada por dealer; con dos filas en un dealer gana la de mayor id', () => {
    const rows = [fila({ id: 1, idDealerAsigned: 874, viewTag: 1 }), fila({ id: 7, idDealerAsigned: 874, viewTag: 0 }), fila({ id: 2, idDealerAsigned: 921, viewTag: 1 })]
    const map = woViewRawMap(rows, rels(), false)
    expect(Object.keys(map).sort()).toEqual(['874', '921'])
    expect(map[874].viewTag).toBe(0)
    expect(map[921].viewTag).toBe(1)
  })

  it('PO y RO: la fila si dice algo; si no, el dealer; sin relación, 0', () => {
    const view = (over: Partial<WoRolRelRow>, dealerRel: WoDealerRelFlags | null) => {
      const row = fila(over)
      return woRolRelViewFor(row, 874, dealerRel, [row], false)
    }
    expect(view({ viewPo: 1 }, rel(0, 0, 0)).viewPo).toBe(1)
    expect(view({ viewPo: 0 }, rel(1, 1, 1)).viewPo).toBe(0)
    expect(view({ viewPo: null }, rel(1, 0, 0)).viewPo).toBe(1)
    expect(view({ viewPo: null }, rel(0, 1, 0)).viewPo).toBe(0)
    expect(view({ viewPo: null }, null).viewPo).toBe(0)
    expect(view({ viewRo: null }, rel(0, 1, 0)).viewRo).toBe(1)
    expect(view({ viewRo: 0 }, rel(0, 1, 0)).viewRo).toBe(0)
  })

  it('Salesperson y Price salen de la fila del dealer (`getRolesRelConfig`)', () => {
    const row = fila({ viewSalesman: null, viewPrice: 0 })
    expect(woRolRelViewFor(row, 874, rel(0, 0, 1), [row], false)).toMatchObject({ viewSalesman: 1, viewPrice: 0 })
    const says = fila({ viewSalesman: 0, viewPrice: 1 })
    expect(woRolRelViewFor(says, 874, rel(0, 0, 1), [says], false)).toMatchObject({ viewSalesman: 0, viewPrice: 1 })
  })

  it('si ninguna fila es de ese dealer: Salesperson del dealer y Price sin dato, que la pantalla lee como «sí»', () => {
    // Fila de un rol externo: su dealer es el del rol (5), y el asignado es otro.
    const row = fila({ rolTipo: 2, rolDealer: 5, idDealerAsigned: 874, viewPrice: 0, viewSalesman: 1 })
    const raw = woRolRelViewFor(row, 5, rel(0, 0, 0), [row], false)
    expect(raw).toMatchObject({ viewSalesman: 0, viewPrice: null })
    expect(woViewFlagsOf(raw, 0)).toMatchObject({ viewSalesman: false, viewPrice: true })
  })

  it('usuario de dealer: manda cualquier fila de rol interno; si no hay, la del rol de ese dealer', () => {
    const internal = fila({ id: 1, rolTipo: 1, idDealerAsigned: 921, viewPrice: 0 })
    const external = fila({ id: 2, rolTipo: 2, rolDealer: 5, idDealerAsigned: null, viewPrice: 1 })
    expect(woRolRelViewFor(external, 5, null, [internal, external], true).viewPrice).toBe(0)
    expect(woRolRelViewFor(external, 5, null, [external], true).viewPrice).toBe(1)
  })

  it('con mapa: cada dealer con sus casillas, `fallback` en falso y un dealer que no está, todo en falso', () => {
    const rows = [fila({ id: 1, idDealerAsigned: 874 }), filaOff({ id: 2, idDealerAsigned: 921 })]
    const view = resolveWoView(interno, rows, rels([[874, rel(1, 1, 1)]]), 1)
    expect(view.hasMap).toBe(true)
    expect(view.fallback).toEqual(WO_VIEW_NONE)
    expect(woViewFlagsFor(view, 874)).toMatchObject({ viewPo: true, viewRo: true, viewSalesman: true, viewPrice: true, viewTag: false })
    expect(on(woViewFlagsFor(view, 921))).toEqual([])
    expect(woViewFlagsFor(view, 999)).toBe(WO_VIEW_NONE)
  })

  it('loadWoView: el Admin General no lee filas; un interno, sus filas vigentes y las relaciones de sus dealers con la empresa', async () => {
    const viewer: WoViewer = { idUsuario: 7, idRol: 0, idCompany: 79, isUserDealer: false, sessionCompanyIsDealerType: false, ownerCompanyIsDealerType: false, quickWoDealerIds: [] }
    const calls: Array<{ sql: string; params: unknown[] }> = []
    const db = {
      async query(sql: string, params: unknown[] = []) {
        calls.push({ sql, params })
        if (sql.includes('FROM USUARIO_ROL_REL rr')) {
          return [
            { id: 1, id_rol: 50, id_dealer_asigned: 874, rol_tipo: 1, rol_dealer: null, view_po: null, view_price: '1', view_tag: '1', view_total: 1 },
            { id: 2, id_rol: 50, id_dealer_asigned: 921, rol_tipo: 1, rol_dealer: null, view_po: '0', view_price: 0, view_tag: 0, view_total: 0 },
          ]
        }
        return [{ id_dealer_customer: 874, is_po_visible: 1, is_ro_visible: 0, is_salesperson_visible: 1 }]
      },
    }
    const view = await loadWoView(db, viewer, 1)
    expect(calls).toHaveLength(2)
    expect(calls[0].sql).toContain('r.estado = 1')
    expect(calls[0].params).toEqual([7])
    // La empresa es la de la sesión, y los dealers van uno por parámetro.
    expect(calls[1].sql).toContain('id_dealer_provider = ? AND fecha_end IS NULL AND estado = 1')
    expect(calls[1].params).toEqual([79, 874, 921])
    expect(view.hasMap).toBe(true)
    expect(woViewFlagsFor(view, 874)).toMatchObject({ viewPo: true, viewRo: false, viewSalesman: true, viewPrice: true, viewTag: true, viewTotal: true })
    expect(woViewFlagsFor(view, 921)).toMatchObject({ viewPo: false, viewPrice: false, viewTag: false, viewTotal: false })

    calls.length = 0
    const general = await loadWoView(db, { ...viewer, idRol: 1 }, 79)
    expect(calls).toHaveLength(0)
    expect(general.hasMap).toBe(false)
  })
})

describe('applyViewByDealer: celdas vacías por el dealer de la WO (§7.3)', () => {
  const NOW = { today: '2026-12-04', now: '2026-12-04 10:00:00' }
  const row = (over: Record<string, unknown> = {}): WorkOrderRow =>
    toWorkOrderRow(
      {
        id: 1,
        id_car: 9,
        estado: 1,
        fecha_alta: '2026-12-04 09:00:00',
        full_nro: 'LPB1',
        wo_nro: 1,
        inv_stock_number: 'S1',
        ro: 'R1',
        po: 'P1',
        tag: 'T1',
        ro_semi_req: 0,
        po_semi_req: 0,
        stock_semi_req: 0,
        id_workflow: 6,
        promise_datetime: '2026-12-04 10:20:00',
        salesman: 'John',
        has_spot: 1,
        id_phone: 5,
        phone_name: 'Ann',
        id_technician: 6,
        tech_name: 'Tom',
        id_advisor: 7,
        advisor_name: 'Sue',
        total: 150.5,
        time_worked: '01:30',
        dealer_id: 874,
        ...over,
      },
      { now: NOW, companyHighlights: true },
    )
  const all: WoViewFlags = Object.fromEntries(WO_VIEW_FLAG_NAMES.map((name) => [name, true])) as WoViewFlags
  const mapOf = (flags: Partial<WoViewFlags>, idDealer = 874): WoView => ({ hasMap: true, fallback: WO_VIEW_NONE, byDealer: { [idDealer]: { ...all, ...flags } } })
  const apply = (view: WoView, over: Record<string, unknown> = {}) => applyViewByDealer([row(over)], view)[0]

  it('con todas las casillas, la fila queda igual', () => {
    const original = row()
    expect(apply(mapOf({}))).toEqual(original)
    expect(original).toMatchObject({ total: 150.5, ro: 'R1', po: 'P1', tag: 'T1', stockNumber: 'S1', workedTime: '1H 30M', hasSpot: true, promiseLevel: 'red', rowHighlight: 'orange' })
  })

  it.each([
    ['viewPrice', { total: null }],
    ['viewRo', { ro: null }],
    ['viewPo', { po: null }],
    ['viewSalesman', { salesperson: null, salesman: null, technician: null, advisor: null }],
    ['viewTag', { tag: null }],
    ['viewStock', { stockNumber: null }],
    ['viewAge', { workedTime: '', workedMinutes: 0, hasSpot: false }],
    ['hasPromiseDateIcon', { promiseLevel: null, rowHighlight: null }],
  ] as Array<[WoViewFlagName, Partial<WorkOrderRow>]>)('sin %s se vacía solo lo suyo', (flag, emptied) => {
    const original = row()
    const out = apply(mapOf({ [flag]: false }))
    expect(out).toMatchObject(emptied)
    // Todo lo demás, intacto.
    for (const key of Object.keys(original) as Array<keyof WorkOrderRow>) {
      if (key in emptied) continue
      expect({ key, value: out[key] }).toEqual({ key, value: original[key] })
    }
  })

  it('la fecha de la promesa viaja siempre: el detalle la muestra sin mirar casillas', () => {
    expect(apply(mapOf({ viewAge: false, hasPromiseDateIcon: false })).promiseAt).toBe('2026-12-04 10:20:00')
  })

  it('las casillas que valen son las del dealer de la WO, no las de otro dealer elegido', () => {
    const view: WoView = { hasMap: true, fallback: WO_VIEW_NONE, byDealer: { 874: { ...all, viewPrice: false }, 921: all } }
    const [a, b] = applyViewByDealer([row({ dealer_id: 874 }), row({ dealer_id: 921 })], view)
    expect(a.total).toBeNull()
    expect(b.total).toBe(150.5)
  })

  it('una WO de un dealer que no está en el mapa viaja sin nada de eso', () => {
    const out = apply(mapOf({}, 921))
    expect(out).toMatchObject({ total: null, ro: null, po: null, tag: null, stockNumber: null, salesperson: null, salesman: null, technician: null, advisor: null, workedTime: '', hasSpot: false, promiseLevel: null, rowHighlight: null })
    // Lo que no depende de una casilla sigue: número, estado, VIN.
    expect(out).toMatchObject({ id: 1, fullNro: 'LPB1', statusId: 6, idDealer: 874 })
  })

  it('sin mapa valen las casillas de la fila del login para todos los dealers (Admin General: sin TAG)', () => {
    const general = resolveWoView(adminGeneral, [], rels(), 79)
    const out = apply(general)
    expect(out).toMatchObject({ tag: null, total: 150.5, ro: 'R1', po: 'P1', stockNumber: 'S1', workedTime: '1H 30M' })
  })

  describe('RO y PO semi obligatorios (§15)', () => {
    it('sin ver el RO, vacío y en un dealer suyo: la marca viaja (y cuenta para el aviso)', () => {
      const out = apply(mapOf({ viewRo: false }), { ro: null, ro_semi_req: 1 })
      expect(out).toMatchObject({ ro: null, roSemiReq: true, hasSemiReq: true })
    })

    it('sin ver el RO y con valor: el valor no viaja y la marca se apaga (no hay nada que completar)', () => {
      const out = apply(mapOf({ viewRo: false }), { ro: 'R1', ro_semi_req: 1 })
      expect(out).toMatchObject({ ro: null, roSemiReq: false, hasSemiReq: false })
    })

    it('en un dealer que no es suyo no hay marca aunque esté vacío', () => {
      const out = apply(mapOf({}, 921), { ro: null, po: null, ro_semi_req: 1, po_semi_req: 1 })
      expect(out).toMatchObject({ roSemiReq: false, poSemiReq: false, hasSemiReq: false })
    })

    it('viendo el RO, la marca queda como está, con o sin valor', () => {
      expect(apply(mapOf({}), { ro: 'R1', ro_semi_req: 1 })).toMatchObject({ ro: 'R1', roSemiReq: true, hasSemiReq: false })
      expect(apply(mapOf({}), { ro: '', ro_semi_req: 1 })).toMatchObject({ roSemiReq: true, hasSemiReq: true })
    })

    it('PO igual que RO', () => {
      expect(apply(mapOf({ viewPo: false }), { po: null, po_semi_req: 1 })).toMatchObject({ po: null, poSemiReq: true, hasSemiReq: true })
      expect(apply(mapOf({ viewPo: false }), { po: 'P1', po_semi_req: 1 })).toMatchObject({ po: null, poSemiReq: false, hasSemiReq: false })
    })

    it('Stock semi obligatorio vacío cuenta para el aviso solo donde ve el Stock; el fondo (la marca) viaja igual', () => {
      expect(apply(mapOf({}), { inv_stock_number: null, stock_semi_req: 1 })).toMatchObject({ stockSemiReq: true, hasSemiReq: true })
      expect(apply(mapOf({ viewStock: false }), { inv_stock_number: null, stock_semi_req: 1 })).toMatchObject({ stockSemiReq: true, hasSemiReq: false })
    })
  })
})

describe('woListScopeOf: filtros atados a una columna y el total (§15, §16 M7)', () => {
  const all: WoViewFlags = Object.fromEntries(WO_VIEW_FLAG_NAMES.map((name) => [name, true])) as WoViewFlags
  const view = (byDealer: Record<number, Partial<WoViewFlags>>): WoView => ({
    hasMap: true,
    fallback: WO_VIEW_NONE,
    byDealer: Object.fromEntries(Object.entries(byDealer).map(([id, flags]) => [id, { ...all, ...flags }])),
  })

  it('si ve todo en todos los dealers elegidos, no restringe nada', () => {
    expect(woListScopeOf(view({ 874: {}, 921: {} }), [874, 921], true)).toEqual({ fieldDealers: {}, surveyFilters: true, seesTotal: true })
  })

  it('Price en un dealer y en otro no: el filtro Price deja afuera el otro, y el total suma solo donde ve Price', () => {
    const scope = woListScopeOf(view({ 874: {}, 921: { viewPrice: false } }), [874, 921], true)
    expect(scope.fieldDealers).toEqual({ price: [874] })
    expect(scope.priceDealers).toEqual([874])
    expect(scope.seesTotal).toBe(true)
  })

  it('una columna que no ve en ningún dealer elegido: lista vacía (el filtro se ignora)', () => {
    const scope = woListScopeOf(view({ 874: { viewRo: false, viewPo: false, viewTag: false, viewStock: false, viewSalesman: false, hasStatusIcon: false, viewPrice: false } }), [874], true)
    expect(scope.fieldDealers).toEqual({ stock: [], status: [], contacts: [], price: [], ro: [], po: [], tag: [] })
    expect(scope.priceDealers).toEqual([])
  })

  it('el total: nulo si no ve el total en ningún dealer elegido; alcanza con uno', () => {
    expect(woListScopeOf(view({ 874: { viewTotal: false }, 921: { viewTotal: false } }), [874, 921], true).seesTotal).toBe(false)
    expect(woListScopeOf(view({ 874: { viewTotal: false }, 921: {} }), [874, 921], true).seesTotal).toBe(true)
  })

  it('un dealer elegido que no está en el mapa cuenta como «no ve nada»', () => {
    const scope = woListScopeOf(view({ 874: {} }), [874, 999], false)
    expect(scope.fieldDealers).toEqual({ stock: [874], status: [874], contacts: [874], price: [874], ro: [874], po: [874], tag: [874] })
    expect(scope.priceDealers).toEqual([874])
    expect(scope.surveyFilters).toBe(false)
  })

  it('Admin General: solo TAG queda sin columna', () => {
    expect(woListScopeOf(resolveWoView(adminGeneral, [], rels(), 79), [874, 921], true)).toEqual({ fieldDealers: { tag: [] }, surveyFilters: true, seesTotal: true })
  })
})
