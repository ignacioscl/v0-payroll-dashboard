import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

import {
  EMPTY_WO_FILTERS,
  EMPTY_WO_SCREEN_FILTERS,
  NO_WO_RANGE,
  applyWoCarFilter,
  buildWorkOrdersRequest,
  changeWoDepartments,
  clearWoCarFilter,
  departmentsChangeNeedsServices,
  keepWoAvailable,
  mapWoFilters,
  normalizeWoText,
  resetWoFilters,
  resetWoScreenFilters,
  setWoContact,
  setWoFlag,
  setWoTexts,
  woSearchSuspends,
  type WoFiltersState,
  type WoScreenFilters,
} from './wo-filters-state'
import { ALL_FILTERS_VISIBLE, NO_FILTER_VISIBILITY } from './wo-view'

/**
 * Las reglas del panel de filtros de Work Orders (plans/plan-wo-v0-e1-lista, T7): L-013, L-019, L-027, L-028, L-043 y el
 * clic en el VIN (§16 M1), más el contrato del pedido.
 */

/** Los filtros vacíos con lo que se nombra encima (los grupos `text`, `contact` y `flags` se completan). */
const filters = (over: {
  text?: Partial<WoFiltersState['text']>
  contact?: Partial<WoFiltersState['contact']>
  flags?: Partial<WoFiltersState['flags']>
  status?: number[]
  departments?: number[]
  services?: number[]
  approved?: WoFiltersState['approved']
  paid?: WoFiltersState['paid']
  has?: Partial<WoFiltersState['has']>
  vinOrder?: WoFiltersState['vinOrder']
} = {}): WoFiltersState => ({
  ...EMPTY_WO_FILTERS,
  ...over,
  text: { ...EMPTY_WO_FILTERS.text, ...over.text },
  contact: { ...EMPTY_WO_FILTERS.contact, ...over.contact },
  flags: { ...EMPTY_WO_FILTERS.flags, ...over.flags },
  has: { ...EMPTY_WO_FILTERS.has, ...over.has },
})

const karen = { id: 1, label: 'Karen Holloway' }
const luis = { id: 2, label: 'Luis Benavente' }
const peter = { id: 3, label: 'Peter Vance' }

/** Todo puesto: para ver qué limpia Reset y qué guarda el clic en el VIN. */
const FULL = filters({
  text: { vin: '4T1G', stock: 'B20', wo: 'BFM', price: '85.50', ro: 'R1', po: 'P1', tag: '118' },
  contact: { advisor: luis, technician: peter },
  flags: {
    ownWo: true,
    deleted: true,
    byCompleted: true,
    withoutPo: true,
    withoutRo: true,
    withoutStock: true,
    survey: true,
    surveyResponse: true,
    surveyIgnored: true,
    surveyText: true,
    servicesOut: true,
  },
  status: [15, 7],
  departments: [10, 20],
  services: [100, 200],
  approved: 'approvedYes',
  paid: 'paidNo',
  has: { photo: 'with', attachments: 'without' },
  vinOrder: 'desc',
})

describe('Reset (L-043)', () => {
  const reset = resetWoFilters(FULL)

  it('limpia VIN, Stock, WO, Price, RO y PO; el estado, Approved, los departamentos y con ellos los servicios; y SP/SA/Tech', () => {
    expect(reset.text).toMatchObject({ vin: '', stock: '', wo: '', price: '', ro: '', po: '' })
    expect(reset.status).toEqual([])
    expect(reset.approved).toBe('')
    expect(reset.departments).toEqual([])
    expect(reset.services).toEqual([])
    expect(reset.contact).toEqual({ salesperson: null, advisor: null, technician: null })
  })

  it('limpia Own WO, fotos y adjuntos, sin PO / RO / Stock y las encuestas', () => {
    for (const key of ['ownWo', 'withoutPo', 'withoutRo', 'withoutStock', 'survey', 'surveyResponse', 'surveyIgnored', 'surveyText'] as const) {
      expect(reset.flags[key], key).toBe(false)
    }
    expect(reset.has).toEqual({ photo: 'all', attachments: 'all' })
  })

  it('NO limpia TAG, Deleted WO, Filter Date by Completed, Paid, «Filtering Out» ni el orden por VIN', () => {
    expect(reset.text.tag).toBe('118')
    expect(reset.flags.deleted).toBe(true)
    expect(reset.flags.byCompleted).toBe(true)
    expect(reset.flags.servicesOut).toBe(true)
    expect(reset.paid).toBe('paidNo')
    expect(reset.vinOrder).toBe('desc')
  })

  it('no cambia los filtros que recibe', () => {
    expect(FULL.text.vin).toBe('4T1G')
    expect(EMPTY_WO_FILTERS.text.vin).toBe('')
  })

  it('el Reset de la pantalla vacía además el rango de la barra y quita el chip del VIN, conservando lo que Reset no limpia', () => {
    const withCar = applyWoCarFilter({ filters: FULL, car: null }, { idCar: 7, vin: 'WBA53FJ07RCP48312' }, { from: '2026-12-01', to: '2026-12-30' })
    const out = resetWoScreenFilters(withCar)
    expect(out.range).toEqual(NO_WO_RANGE)
    expect(out.screen.car).toBeNull()
    expect(out.screen.filters).toEqual(resetWoFilters(FULL))
    expect(resetWoScreenFilters({ filters: FULL, car: null })).toEqual({ screen: { filters: resetWoFilters(FULL), car: null }, range: NO_WO_RANGE })
  })
})

describe('SP/SA/Tech (L-028)', () => {
  it('elegir Salesperson limpia Service Advisor y Technician', () => {
    const f = setWoContact(filters({ contact: { advisor: luis, technician: peter } }), 'salesperson', karen)
    expect(f.contact).toEqual({ salesperson: karen, advisor: null, technician: null })
  })

  it('elegir Service Advisor o Technician limpia Salesperson, y los dos se pueden combinar', () => {
    const withAdvisor = setWoContact(filters({ contact: { salesperson: karen } }), 'advisor', luis)
    expect(withAdvisor.contact).toEqual({ salesperson: null, advisor: luis, technician: null })
    const withBoth = setWoContact(withAdvisor, 'technician', peter)
    expect(withBoth.contact).toEqual({ salesperson: null, advisor: luis, technician: peter })
  })

  it('quitar uno no toca a los demás', () => {
    const f = setWoContact(filters({ contact: { advisor: luis, technician: peter } }), 'advisor', null)
    expect(f.contact).toEqual({ salesperson: null, advisor: null, technician: peter })
  })
})

describe('al sacar un departamento se sacan sus servicios (L-027)', () => {
  const base = filters({ departments: [10, 20], services: [100, 200, 300] })

  it('quedan solo los servicios de los departamentos que siguen en el filtro', () => {
    // Del departamento 10 son el 100 y el 300; el 200 era del 20, que se saca.
    expect(changeWoDepartments(base, [10], [100, 300, 999])).toMatchObject({ departments: [10], services: [100, 300] })
  })

  it('si no queda ningún departamento se vacían todos los servicios', () => {
    expect(changeWoDepartments(base, [], [100, 200, 300])).toMatchObject({ departments: [], services: [] })
    expect(changeWoDepartments(base, [], null)).toMatchObject({ departments: [], services: [] })
  })

  it('agregar un departamento no toca los servicios', () => {
    expect(changeWoDepartments(base, [10, 20, 30], null)).toMatchObject({ departments: [10, 20, 30], services: [100, 200, 300] })
  })

  it('si no se pudo saber de qué departamento es cada servicio, se vacían (nunca queda uno de un departamento sacado)', () => {
    expect(changeWoDepartments(base, [10], null)).toMatchObject({ departments: [10], services: [] })
  })

  it('solo hace falta preguntar los servicios cuando se saca un departamento, quedan otros y hay servicios elegidos', () => {
    expect(departmentsChangeNeedsServices(base, [10])).toBe(true)
    expect(departmentsChangeNeedsServices(base, [])).toBe(false)
    expect(departmentsChangeNeedsServices(base, [10, 20, 30])).toBe(false)
    expect(departmentsChangeNeedsServices(filters({ departments: [10, 20] }), [10])).toBe(false)
  })
})

describe('al sacar un dealer de la barra se sacan sus departamentos y servicios (L-013)', () => {
  const base = filters({ departments: [10, 20], services: [100, 200], text: { vin: 'ABC' }, status: [7] })

  it('quedan los departamentos y servicios que siguen existiendo para los dealers elegidos', () => {
    const out = keepWoAvailable(base, { departments: [10, 11], services: [100, 101] })
    expect(out.departments).toEqual([10])
    expect(out.services).toEqual([100])
  })

  it('no toca ningún otro filtro', () => {
    const out = keepWoAvailable(base, { departments: [10], services: [100] })
    expect(out.text.vin).toBe('ABC')
    expect(out.status).toEqual([7])
  })

  it('si había departamentos y no queda ninguno, se vacían los servicios (L-027)', () => {
    expect(keepWoAvailable(base, { departments: [], services: [100, 200] })).toMatchObject({ departments: [], services: [] })
  })

  it('sin departamentos elegidos, los servicios se revisan solos', () => {
    expect(keepWoAvailable(filters({ services: [100, 200] }), { departments: [], services: [200] }).services).toEqual([200])
  })

  it('si no hay nada que sacar devuelve los mismos filtros (nada se vuelve a pedir)', () => {
    expect(keepWoAvailable(base, { departments: [10, 20, 30], services: [100, 200] })).toBe(base)
  })

  it('vale también para lo guardado detrás del chip del VIN', () => {
    const screen = applyWoCarFilter({ filters: base, car: null }, { idCar: 7, vin: 'X' }, NO_WO_RANGE)
    const out = mapWoFilters(screen, (f) => keepWoAvailable(f, { departments: [10], services: [100] }))
    expect(out.car?.saved.filters.departments).toEqual([10])
    expect(out.filters).toBe(EMPTY_WO_FILTERS)
    expect(mapWoFilters(screen, (f) => f)).toBe(screen)
  })
})

describe('buscar por VIN o por WO # (L-019; informativo: lo aplica el servidor)', () => {
  it('con VIN o WO # no cuentan el rango, «sin PO / RO / Stock» ni las encuestas', () => {
    expect(woSearchSuspends(filters({ text: { vin: '4T1G' } }))).toEqual({ dates: true, without: true, surveys: true })
    expect(woSearchSuspends(filters({ text: { wo: 'BFM1' } }))).toEqual({ dates: true, without: true, surveys: true })
  })

  it('Stock # no apaga nada', () => {
    expect(woSearchSuspends(filters({ text: { stock: 'B20' } }))).toEqual({ dates: false, without: false, surveys: false })
  })

  it('con «Filter Date by Completed» el rango sí cuenta (§16 M1)', () => {
    expect(woSearchSuspends(filters({ text: { vin: '4T1G' }, flags: { byCompleted: true } })).dates).toBe(false)
  })

  it('unos espacios no son una búsqueda', () => {
    expect(woSearchSuspends(filters({ text: { vin: '   ' } }))).toEqual({ dates: false, without: false, surveys: false })
  })

  it('el pedido lleva igual el rango y las casillas: quien los deja de lado es el servidor', () => {
    const request = buildWorkOrdersRequest({
      dealerIds: [874],
      range: { from: '2026-12-01', to: '2026-12-30' },
      screen: { filters: filters({ text: { vin: '4T1G' }, flags: { withoutPo: true, surveyResponse: true } }), car: null },
      visible: ALL_FILTERS_VISIBLE,
    })
    expect(request).toEqual({ dealerIds: [874], dateFrom: '2026-12-01', dateTo: '2026-12-30', vin: '4T1G', withoutPo: true, surveyResponse: true })
  })
})

describe('clic en el VIN de una fila (§15 y §16 M1)', () => {
  const range = { from: '2026-12-01', to: '2026-12-30' }
  const before: WoScreenFilters = { filters: FULL, car: null }
  const car = { idCar: 3310442, vin: '4T1G11AK8RU284617' }
  const clicked = applyWoCarFilter(before, car, range)

  it('guarda el estado entero (panel y rango) y deja solo el auto', () => {
    expect(clicked.filters).toEqual(EMPTY_WO_FILTERS)
    expect(clicked.car).toEqual({ ...car, saved: { filters: FULL, range } })
  })

  it('el pedido lleva solo los dealers y `idCar`: ni rango, ni Status, ni «Filter Date by Completed», ni Deleted', () => {
    expect(buildWorkOrdersRequest({ dealerIds: [874, 921], range, screen: clicked, visible: ALL_FILTERS_VISIBLE })).toEqual({
      dealerIds: [874, 921],
      idCar: 3310442,
    })
  })

  it('la X restaura todo: el panel y el rango de antes del clic', () => {
    const back = clearWoCarFilter(clicked)
    expect(back.screen).toEqual(before)
    expect(back.screen.filters).toBe(FULL)
    expect(back.range).toEqual(range)
  })

  it('un segundo clic (en otra fila) no pisa lo guardado: la X vuelve a la lista de antes del primer clic', () => {
    const again = applyWoCarFilter(clicked, { idCar: 99, vin: 'OTHER' }, NO_WO_RANGE)
    expect(again).toBe(clicked)
    expect(clearWoCarFilter(again).screen).toEqual(before)
  })

  it('sin auto puesto, la X no hace nada', () => {
    expect(clearWoCarFilter(before)).toEqual({ screen: before, range: null })
  })
})

describe('los textos', () => {
  it('se aplican sin espacios en las puntas y con el largo de su columna', () => {
    expect(normalizeWoText('vin', '  4T1G  ')).toBe('4T1G')
    expect(normalizeWoText('ro', 'R'.repeat(40))).toHaveLength(16)
    expect(normalizeWoText('wo', 'W'.repeat(80))).toHaveLength(64)
  })

  it('Price queda como número escrito entero', () => {
    expect(normalizeWoText('price', '12.')).toBe('12')
    expect(normalizeWoText('price', '.5')).toBe('0.5')
    expect(normalizeWoText('price', '85.50')).toBe('85.50')
  })

  it('Enter aplica todo lo escrito de una vez, sin tocar lo demás', () => {
    const out = setWoTexts(filters({ text: { tag: '9' }, status: [7] }), { vin: ' ABC ', wo: 'W1' })
    expect(out.text).toMatchObject({ vin: 'ABC', wo: 'W1', tag: '9' })
    expect(out.status).toEqual([7])
  })
})

describe('el pedido', () => {
  const build = (f: WoFiltersState, visible = ALL_FILTERS_VISIBLE, dealerIds = [874]) =>
    buildWorkOrdersRequest({ dealerIds, range: NO_WO_RANGE, screen: { filters: f, car: null }, visible })

  it('sin dealer elegido no hay pedido', () => {
    expect(build(EMPTY_WO_FILTERS, ALL_FILTERS_VISIBLE, [])).toBeNull()
    expect(build(FULL, ALL_FILTERS_VISIBLE, [0, -1, Number.NaN])).toBeNull()
    expect(buildWorkOrdersRequest({ dealerIds: [], range: NO_WO_RANGE, screen: EMPTY_WO_SCREEN_FILTERS, visible: ALL_FILTERS_VISIBLE })).toBeNull()
  })

  it('los dealers repetidos viajan una vez', () => {
    expect(build(EMPTY_WO_FILTERS, ALL_FILTERS_VISIBLE, [874, 874, 921])).toEqual({ dealerIds: [874, 921] })
  })

  it('un rango a medias no viaja (el Nest lo rechazaría)', () => {
    const request = buildWorkOrdersRequest({ dealerIds: [874], range: { from: '2026-12-01', to: '' }, screen: EMPTY_WO_SCREEN_FILTERS, visible: ALL_FILTERS_VISIBLE })
    expect(request).toEqual({ dealerIds: [874] })
  })

  it('un Price que no es un importe no viaja', () => {
    for (const price of ['abc', '1.234', '-5', '1e3']) expect(build(filters({ text: { price } })), price).not.toHaveProperty('price')
  })

  it('los filtros atados a una columna que no se ve no viajan (§15)', () => {
    const request = build(FULL, NO_FILTER_VISIBILITY)
    for (const key of ['stock', 'statusIds', 'salespersonId', 'advisorId', 'technicianId', 'price', 'ro', 'po', 'tag']) {
      expect(request, key).not.toHaveProperty(key)
    }
    for (const key of ['survey', 'surveyResponse', 'surveyIgnored', 'surveyTextResponse']) expect(request, key).not.toHaveProperty(key)
    // Lo que no depende de una columna sigue viajando.
    expect(request).toMatchObject({ vin: '4T1G', wo: 'BFM', departmentIds: [10, 20], serviceIds: [100, 200], approved: true, deleted: true })
  })

  it('las opciones de inspección de Approved viajan solo si la empresa tiene inspección final', () => {
    const inspected = filters({ approved: 'inspectedYes' })
    expect(build(inspected, { ...ALL_FILTERS_VISIBLE, inspection: false })).toEqual({ dealerIds: [874] })
    expect(build(inspected)).toEqual({ dealerIds: [874], inspected: true })
  })

  it('Approved es de una sola opción: nunca viajan `approved` e `inspected` juntos', () => {
    for (const approved of ['approvedYes', 'approvedNo', 'inspectedYes', 'inspectedNo'] as const) {
      const request = build(filters({ approved })) ?? { dealerIds: [] }
      expect('approved' in request && 'inspected' in request, approved).toBe(false)
    }
  })

  it('una casilla apagada no viaja como `false`', () => {
    expect(build(setWoFlag(setWoFlag(EMPTY_WO_FILTERS, 'deleted', true), 'deleted', false))).toEqual({ dealerIds: [874] })
  })
})

/**
 * Contrato del filtro (molde: `lib/billing/wo-to-be-billed-filter-contract.json`): la pantalla arma exactamente el
 * pedido de cada caso, con los nombres del DTO del Nest (`WorkOrdersFilterDto`).
 */
describe('buildWorkOrdersRequest — contrato del filtro', () => {
  type Case = {
    name: string
    input: {
      dealerIds: number[]
      range: { from: string; to: string }
      filters: Parameters<typeof filters>[0]
      car?: { idCar: number; vin: string }
    }
    request: Record<string, unknown>
  }
  const { cases } = JSON.parse(readFileSync(join(__dirname, 'work-orders-filter-contract.json'), 'utf8')) as { cases: Case[] }

  it('hay casos', () => {
    expect(cases.length).toBeGreaterThan(10)
  })

  for (const c of cases) {
    it(c.name, () => {
      const plain: WoScreenFilters = { filters: filters(c.input.filters), car: null }
      const screen = c.input.car ? applyWoCarFilter(plain, c.input.car, c.input.range) : plain
      expect(buildWorkOrdersRequest({ dealerIds: c.input.dealerIds, range: c.input.range, screen, visible: ALL_FILTERS_VISIBLE })).toEqual(c.request)
    })
  }

  it('entre todos los casos se usa cada campo del filtro que la pantalla ofrece', () => {
    const used = new Set(cases.flatMap((c) => Object.keys(c.request)))
    const offered = [
      'dealerIds', 'dateFrom', 'dateTo', 'vin', 'stock', 'wo', 'statusIds', 'departmentIds', 'serviceIds', 'servicesOut',
      'salespersonId', 'advisorId', 'technicianId', 'price', 'ro', 'po', 'tag', 'approved', 'inspected', 'ownWo', 'photo', 'attachments',
      'deleted', 'dateByCompleted', 'withoutPo', 'withoutRo', 'withoutStock', 'survey', 'surveyResponse', 'surveyIgnored',
      'surveyTextResponse', 'paid', 'vinOrder', 'idCar',
    ]
    expect(offered.filter((key) => !used.has(key))).toEqual([])
  })
})
