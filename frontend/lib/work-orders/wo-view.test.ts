import { describe, expect, it } from 'vitest'

import type { WorkOrdersConfig, WoViewFlags } from '@/lib/srs-work-orders-api'

import { NO_FILTER_VISIBILITY, NO_VIEW_FLAGS, WO_VIEW_FLAG_KEYS, filterVisibility, flagsForDealer, flagsForDealers } from './wo-view'

/**
 * Qué ve el usuario en cada dealer (plans/plan-wo-v0-e1-lista, §7.3 y §15): una columna se dibuja si alguno de los
 * dealers elegidos la permite; la celda, con el dealer de esa WO; un dealer que no está en el mapa, todo en falso.
 */

const flags = (on: Partial<WoViewFlags>): WoViewFlags => ({ ...NO_VIEW_FLAGS, ...on })
const ALL_ON = Object.fromEntries(WO_VIEW_FLAG_KEYS.map((key) => [key, true])) as unknown as WoViewFlags

const config = (view: WorkOrdersConfig['view'], over: Partial<Pick<WorkOrdersConfig, 'company' | 'permissions'>> = {}): WorkOrdersConfig => ({
  refreshSeconds: 300,
  company: { hasFinalInspect: false, hasInternalInspect: false, hasNotify: false, altStatusNames: false, promiseRowHighlight: false },
  permissions: { districtFilter: false, surveyFilters: false },
  ...over,
  view,
})

/** El Admin General (sin mapa): todo menos TAG# y la columna Qty propia (§15). */
const ADMIN_GENERAL = { ...ALL_ON, viewTag: false, hasQtyOwnColumn: false }
const noMap: WorkOrdersConfig['view'] = { hasMap: false, fallback: ADMIN_GENERAL, byDealer: null }
const withMap: WorkOrdersConfig['view'] = {
  hasMap: true,
  fallback: NO_VIEW_FLAGS,
  byDealer: {
    '874': flags({ viewPrice: true, viewRo: true, viewIconsColumn: true, hasPrintIcon: true }),
    '921': flags({ viewTag: true, viewStock: true, hasStatusIcon: true }),
  },
}

describe('sin mapa por dealer', () => {
  it('valen las casillas del rol para cualquier dealer', () => {
    expect(flagsForDealer(noMap, 874)).toBe(ADMIN_GENERAL)
    expect(flagsForDealer(noMap, 123456)).toBe(ADMIN_GENERAL)
    expect(flagsForDealers(noMap, [874, 921])).toBe(ADMIN_GENERAL)
  })

  it('el Admin General no ve TAG# ni la columna Qty', () => {
    const table = flagsForDealers(noMap, [874])
    expect(table.viewTag).toBe(false)
    expect(table.hasQtyOwnColumn).toBe(false)
    expect(table.viewPrice).toBe(true)
  })
})

describe('con mapa por dealer', () => {
  it('la celda se decide con el dealer de esa WO', () => {
    expect(flagsForDealer(withMap, 874).viewPrice).toBe(true)
    expect(flagsForDealer(withMap, 921).viewPrice).toBe(false)
    expect(flagsForDealer(withMap, 921).viewTag).toBe(true)
  })

  it('un dealer que no está en el mapa tiene todo en falso (no vale el `fallback`)', () => {
    expect(flagsForDealer({ ...withMap, fallback: ALL_ON }, 555)).toEqual(NO_VIEW_FLAGS)
  })

  it('una columna se dibuja si alguno de los dealers elegidos la permite', () => {
    const both = flagsForDealers(withMap, [874, 921])
    expect(both).toMatchObject({ viewPrice: true, viewRo: true, viewTag: true, viewStock: true, hasStatusIcon: true, viewIconsColumn: true })
    expect(both.viewPo).toBe(false)
    expect(both.viewAge).toBe(false)
  })

  it('con un solo dealer elegido, solo lo de ese dealer', () => {
    expect(flagsForDealers(withMap, [921])).toMatchObject({ viewPrice: false, viewTag: true })
    expect(flagsForDealers(withMap, [555])).toEqual(NO_VIEW_FLAGS)
    expect(flagsForDealers(withMap, [])).toEqual(NO_VIEW_FLAGS)
  })
})

describe('sin `/config` todavía', () => {
  it('nada se ve y ningún filtro atado a una columna se ofrece', () => {
    expect(flagsForDealer(undefined, 874)).toBe(NO_VIEW_FLAGS)
    expect(flagsForDealers(null, [874])).toBe(NO_VIEW_FLAGS)
    expect(filterVisibility(undefined, [874])).toBe(NO_FILTER_VISIBILITY)
  })
})

describe('los filtros atados a su columna (§15)', () => {
  it('Stock #, Status, SP/SA/Tech, Price, RO#, PO# y TAG# se ofrecen solo si algún dealer elegido permite la columna', () => {
    expect(filterVisibility(config(withMap), [874])).toMatchObject({ price: true, ro: true, po: false, tag: false, stock: false, status: false, contacts: false })
    expect(filterVisibility(config(withMap), [874, 921])).toMatchObject({ price: true, ro: true, tag: true, stock: true, status: true })
  })

  it('los de encuesta, con el permiso; las opciones de inspección, con la inspección final de la empresa', () => {
    expect(filterVisibility(config(noMap), [874])).toMatchObject({ surveys: false, inspection: false })
    const open = config(noMap, {
      permissions: { districtFilter: false, surveyFilters: true },
      company: { hasFinalInspect: true, hasInternalInspect: false, hasNotify: false, altStatusNames: false, promiseRowHighlight: false },
    })
    expect(filterVisibility(open, [874])).toMatchObject({ surveys: true, inspection: true })
  })

  it('la inspección interna sola no ofrece las opciones de inspección de Approved', () => {
    const internal = config(noMap, {
      company: { hasFinalInspect: false, hasInternalInspect: true, hasNotify: false, altStatusNames: false, promiseRowHighlight: false },
    })
    expect(filterVisibility(internal, [874]).inspection).toBe(false)
  })
})

describe('las casillas', () => {
  it('son las veinte del contrato, sin la de la llave', () => {
    expect(WO_VIEW_FLAG_KEYS).toHaveLength(20)
    expect((WO_VIEW_FLAG_KEYS as readonly string[]).some((key) => /key/i.test(key))).toBe(false)
  })
})
