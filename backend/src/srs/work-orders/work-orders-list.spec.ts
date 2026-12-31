import { BadRequestException, ForbiddenException } from '@nestjs/common'
import { plainToInstance } from 'class-transformer'
import { validateSync } from 'class-validator'

import type { SqlRunner } from '../shared/mysql-result'
import type { SrsContext } from '../auth/srs-auth-context.service'
import { ROL_ACCION_WO_VIEW_SURVEY_RESPONSE } from '../auth/srs-permission.repository'
import { SELECT_DEALER_MESSAGE, WorkOrdersFilterDto, WorkOrdersListBodyDto, toWorkOrdersFilter } from './dto/work-orders-list.dto'
import { WorkOrdersListCore } from './service/work-orders-list.core'
import { WorkOrdersListService } from './service/work-orders-list.service'
import { EMPTY_WORK_ORDERS_FILTER } from './work-orders-list-sql'
import { WoViewer, isWoAdminViewer, loadWoViewer, woUserScope } from './work-orders-viewer'

/**
 * La lista de Work Orders sin base (plans/plan-wo-v0-e1-lista, T1): el filtro que acepta el servidor, quién mira
 * (`WoViewer`), la puerta (`WorkOrdersListService`) y las tres consultas del núcleo (`WorkOrdersListCore`).
 */

const admin: SrsContext = { idUsuario: 1, idUsuarioRolrel: 79, idRol: 1, idDealerProvider: 232, isUserDealer: false, isActive: true }

function parse<T extends object>(cls: new () => T, plain: Record<string, unknown>): { dto: T; errors: string[] } {
  // Como el `ValidationPipe` global: transforma y descarta lo que la clase no declara.
  const dto = plainToInstance(cls, plain)
  const errors = validateSync(dto, { whitelist: true }).map((e) => e.property)
  return { dto, errors }
}

describe('WorkOrdersFilterDto: lista cerrada', () => {
  it('acepta el filtro entero con sus tipos', () => {
    const { dto, errors } = parse(WorkOrdersListBodyDto, {
      dealerIds: [874, 921],
      dateFrom: '2026-11-01',
      dateTo: '2026-11-30',
      vin: ' 1HG ',
      stock: 'P1',
      wo: 'LPB',
      statusIds: [15, 5, 6, 7, 16],
      departmentIds: [3],
      serviceIds: [4, 5],
      servicesOut: true,
      salespersonId: 6,
      advisorId: 7,
      technicianId: 8,
      price: 150.5,
      ro: 'R1',
      po: 'P1',
      tag: 'T1',
      approved: false,
      inspected: true,
      ownWo: true,
      photo: true,
      attachments: false,
      unapproved: true,
      deleted: true,
      dateByCompleted: true,
      withoutPo: true,
      withoutRo: true,
      withoutStock: true,
      survey: true,
      surveyResponse: true,
      surveyIgnored: true,
      surveyTextResponse: true,
      paid: false,
      onlyServicesAdded: true,
      vinOrder: 'DESC',
      idCar: 991,
      offset: 50,
      limit: 50,
    })
    expect(errors).toEqual([])
    expect(dto.vin).toBe('1HG')
    expect(dto.vinOrder).toBe('desc')
    const filter = toWorkOrdersFilter(dto)
    expect(Object.keys(filter).sort()).toEqual([...Object.keys(EMPTY_WORK_ORDERS_FILTER), 'dealerIds'].sort())
    expect(filter).toMatchObject({ dealerIds: [874, 921], approved: false, inspected: true, photo: true, attachments: false, survey: true, paid: false, idCar: 991, vinOrder: 'desc', price: 150.5 })
  })

  it('listas como texto «1,2,3» y banderas 1/0 también valen', () => {
    const { dto, errors } = parse(WorkOrdersFilterDto, { dealerIds: '874, 921', statusIds: '15,7', deleted: 1, paid: '0', price: '10.5' })
    expect(errors).toEqual([])
    expect(toWorkOrdersFilter(dto)).toMatchObject({ dealerIds: [874, 921], statusIds: [15, 7], deleted: true, paid: false, price: 10.5 })
  })

  it('lo que no está declarado se descarta: no hay proveedor, ni SQL, ni «id_department» en el pedido', () => {
    const dto = plainToInstance(WorkOrdersFilterDto, { dealerIds: [1], idDealerProvider: 232, dynamicWhere: ' OR 1=1', orderBy: 'c.vin', idDepartment: 5 })
    validateSync(dto, { whitelist: true })
    expect(Object.keys(dto)).toEqual(['dealerIds'])
  })

  it.each([
    ['dealerIds', { dealerIds: [0] }],
    ['dealerIds', { dealerIds: ['1 OR 1=1'] }],
    ['dealerIds', { dealerIds: [1.5] }],
    ['dealerIds', { dealerIds: { a: 1 } }],
    ['dateFrom', { dateFrom: '2026-13-01' }],
    ['dateTo', { dateTo: '01/02/2026' }],
    ['statusIds', { statusIds: [7, 99] }],
    ['departmentIds', { departmentIds: ['x'] }],
    ['serviceIds', { serviceIds: [-1] }],
    ['salespersonId', { salespersonId: 'abc' }],
    ['price', { price: 10.123 }],
    ['price', { price: -1 }],
    ['price', { price: '1 OR 1=1' }],
    ['ro', { ro: 'x'.repeat(17) }],
    ['po', { po: 'x'.repeat(17) }],
    ['tag', { tag: 'x'.repeat(17) }],
    ['vin', { vin: 'x'.repeat(33) }],
    ['approved', { approved: 'maybe' }],
    ['paid', { paid: 2 }],
    ['photo', { photo: 'maybe' }],
    ['attachments', { attachments: 2 }],
    ['vinOrder', { vinOrder: 'c.vin DESC' }],
    ['idCar', { idCar: 0 }],
    ['limit', { limit: 10 }],
    ['limit', { limit: 200 }],
    ['offset', { offset: -1 }],
  ] as Array<[string, Record<string, unknown>]>)('rechaza %s inválido', (property, plain) => {
    expect(parse(WorkOrdersListBodyDto, { dealerIds: [1], ...plain }).errors).toEqual([property])
  })

  it('las tandas son de 25, 50 o 100', () => {
    for (const limit of [25, 50, 100]) expect(parse(WorkOrdersListBodyDto, { dealerIds: [1], limit }).errors).toEqual([])
  })
})

describe('toWorkOrdersFilter', () => {
  const dto = (plain: Record<string, unknown>) => parse(WorkOrdersFilterDto, plain).dto

  it('sin dealer elegido: 400 «Select at least one dealer»', () => {
    for (const plain of [{}, { dealerIds: [] }, { dealerIds: '' }]) {
      expect(() => toWorkOrdersFilter(dto(plain))).toThrow(new BadRequestException(SELECT_DEALER_MESSAGE))
    }
    expect(SELECT_DEALER_MESSAGE).toBe('Select at least one dealer')
  })

  it('el rango va entero y al derecho', () => {
    expect(() => toWorkOrdersFilter(dto({ dealerIds: [1], dateFrom: '2026-11-01' }))).toThrow(BadRequestException)
    expect(() => toWorkOrdersFilter(dto({ dealerIds: [1], dateTo: '2026-11-01' }))).toThrow(BadRequestException)
    expect(() => toWorkOrdersFilter(dto({ dealerIds: [1], dateFrom: '2026-11-02', dateTo: '2026-11-01' }))).toThrow(BadRequestException)
    expect(toWorkOrdersFilter(dto({ dealerIds: [1], dateFrom: '2026-11-01', dateTo: '2026-11-01' }))).toMatchObject({ dateFrom: '2026-11-01', dateTo: '2026-11-01' })
  })

  it('vacío = sin filtro; los ids repetidos se juntan', () => {
    expect(toWorkOrdersFilter(dto({ dealerIds: [5, 5, 6], vin: '   ', ro: '' }))).toEqual({ ...EMPTY_WORK_ORDERS_FILTER, dealerIds: [5, 6] })
  })
})

describe('WoViewer', () => {
  function db(over: { sessionParentType?: number | null; ownerParentType?: number | null; quick?: number[] } = {}): SqlRunner & { calls: string[] } {
    const calls: string[] = []
    return {
      calls,
      async query(sql: string) {
        calls.push(sql)
        if (sql.includes('FROM CONTRATISTA c')) return [{ parentType: over.sessionParentType === undefined ? 2 : over.sessionParentType }]
        if (sql.includes('FROM usuarios u')) return [{ parentType: over.ownerParentType === undefined ? 2 : over.ownerParentType }]
        if (sql.includes('FROM USUARIO_ROL_REL rr')) return (over.quick ?? []).map((idDealer) => ({ idDealer }))
        throw new Error(`Consulta inesperada: ${sql}`)
      },
    }
  }
  const ctx = { idUsuario: 4129, idRol: 0, isUserDealer: false }

  it('la empresa es la que recibe (la de la puerta), y lee lo mismo que legacy', async () => {
    const viewer = await loadWoViewer(db({ quick: [874, 880] }), ctx, 79)
    expect(viewer).toEqual({
      idUsuario: 4129,
      idRol: 0,
      idCompany: 79,
      isUserDealer: false,
      sessionCompanyIsDealerType: false,
      ownerCompanyIsDealerType: false,
      quickWoDealerIds: [874, 880],
    })
  })

  it('Quick WO: solo filas de rol vigentes (ROL.estado = 1) con dealer asignado; a un usuario dealer no se le lee', async () => {
    const runner = db({ quick: [874] })
    await loadWoViewer(runner, ctx, 79)
    const quickSql = runner.calls.find((s) => s.includes('USUARIO_ROL_REL'))!
    expect(quickSql).toContain('r.estado = 1')
    expect(quickSql).toContain('rr.has_quick_wo = 1')
    expect(quickSql).toContain('rr.id_dealer_asigned > 0')

    const dealerRunner = db({ quick: [874] })
    const dealer = await loadWoViewer(dealerRunner, { ...ctx, isUserDealer: true }, 79)
    expect(dealer.quickWoDealerIds).toEqual([])
    expect(dealerRunner.calls.some((s) => s.includes('USUARIO_ROL_REL'))).toBe(false)
  })

  it('el tipo sale de la matriz de cada empresa (tipo 1 = dealer); sin matriz, no es dealer', async () => {
    expect((await loadWoViewer(db({ sessionParentType: 1 }), ctx, 79)).sessionCompanyIsDealerType).toBe(true)
    expect((await loadWoViewer(db({ ownerParentType: 1 }), ctx, 79)).ownerCompanyIsDealerType).toBe(true)
    const none = await loadWoViewer(db({ sessionParentType: null, ownerParentType: null }), ctx, 79)
    expect(none.sessionCompanyIsDealerType).toBe(false)
    expect(none.ownerCompanyIsDealerType).toBe(false)
  })

  it('las tres ramas de L-046', () => {
    const v = (over: Partial<WoViewer>) => ({ idRol: 0, sessionCompanyIsDealerType: false, ownerCompanyIsDealerType: false, ...over })
    expect(woUserScope(v({ idRol: 1 }))).toBe('none')
    expect(woUserScope(v({ idRol: 2, sessionCompanyIsDealerType: true }))).toBe('none')
    expect(woUserScope(v({ sessionCompanyIsDealerType: true }))).toBe('services')
    expect(woUserScope(v({ sessionCompanyIsDealerType: true, ownerCompanyIsDealerType: true }))).toBe('services')
    expect(woUserScope(v({}))).toBe('dealers')
    expect(woUserScope(v({ ownerCompanyIsDealerType: true }))).toBe('none')
    expect(isWoAdminViewer({ idRol: 3 })).toBe(false)
  })
})

describe('WorkOrdersListService: la puerta', () => {
  function build(over: { access?: 'forbidden'; survey?: boolean } = {}) {
    const access = {
      assertScreenAccess: jest.fn(async () => {
        if (over.access === 'forbidden') throw new ForbiddenException('Forbidden')
        return { idCompany: 79 }
      }),
    }
    const permissions = { userHasRolAccion: jest.fn(async () => over.survey ?? true) }
    const core = {
      list: jest.fn(async () => ({ rows: [], hasMore: false })),
      summary: jest.fn(async () => ({ count: 0, total: 0 })),
    }
    const srs: SqlRunner = {
      async query(sql: string) {
        if (sql.includes('FROM USUARIO_ROL_REL rr')) return []
        return [{ parentType: 2 }]
      },
    }
    const service = new WorkOrdersListService(srs as never, access as never, permissions as never, core as never)
    return { service, access, permissions, core }
  }

  it('lista y resumen pasan primero por la puerta de Work Orders: sin acceso no llegan al núcleo', async () => {
    const t = build({ access: 'forbidden' })
    await expect(t.service.list(admin, { dealerIds: [874] })).rejects.toBeInstanceOf(ForbiddenException)
    await expect(t.service.summary(admin, { dealerIds: [874] })).rejects.toBeInstanceOf(ForbiddenException)
    expect(t.core.list).not.toHaveBeenCalled()
    expect(t.core.summary).not.toHaveBeenCalled()
  })

  it('el que mira lleva la empresa que devolvió la puerta, no la del contexto', async () => {
    const t = build()
    await t.service.list(admin, { dealerIds: [874] })
    const [viewer, filter, page] = (t.core.list.mock.calls as unknown as Array<[WoViewer, { dealerIds: number[] }, { offset: number; limit: number }]>)[0]
    expect(t.access.assertScreenAccess).toHaveBeenCalledWith(admin)
    expect(viewer.idCompany).toBe(79)
    expect(viewer.idCompany).not.toBe(232)
    expect(viewer.idUsuario).toBe(1)
    expect(filter.dealerIds).toEqual([874])
    expect(page).toEqual({ offset: 0, limit: 25 })
  })

  it('la tanda pedida llega al núcleo', async () => {
    const t = build()
    await t.service.list(admin, { dealerIds: [874], offset: 100, limit: 50 })
    expect((t.core.list.mock.calls as unknown as Array<[unknown, unknown, unknown]>)[0][2]).toEqual({ offset: 100, limit: 50 })
  })

  it('sin dealer elegido: 400, después de la puerta y sin consultar', async () => {
    const t = build()
    await expect(t.service.list(admin, {})).rejects.toThrow(new BadRequestException(SELECT_DEALER_MESSAGE))
    await expect(t.service.summary(admin, { dealerIds: [] })).rejects.toThrow(new BadRequestException(SELECT_DEALER_MESSAGE))
    expect(t.access.assertScreenAccess).toHaveBeenCalledTimes(2)
    expect(t.core.list).not.toHaveBeenCalled()
    expect(t.core.summary).not.toHaveBeenCalled()
  })

  it('los filtros de encuesta piden «Work Orders > View Survey Response» en el servidor', async () => {
    const t = build({ survey: false })
    await t.service.summary(admin, { dealerIds: [874], surveyResponse: true })
    expect(t.permissions.userHasRolAccion).toHaveBeenCalledWith(admin, ROL_ACCION_WO_VIEW_SURVEY_RESPONSE)
    const view = (t.core.summary.mock.calls as unknown as Array<[unknown, unknown, { scope: Record<string, unknown>; byDealer: { hasMap: boolean } }]>)[0][2]
    // El Admin General no lleva mapa: ve todo salvo TAG (§15), así que el filtro TAG se ignora y el total se suma entero.
    expect(view.scope).toEqual({ fieldDealers: { tag: [] }, surveyFilters: false, seesTotal: true })
    expect(view.byDealer.hasMap).toBe(false)
    expect(ROL_ACCION_WO_VIEW_SURVEY_RESPONSE).toBe(77)
  })
})

describe('WorkOrdersListCore: tres consultas', () => {
  const viewer: WoViewer = {
    idUsuario: 1,
    idRol: 1,
    idCompany: 79,
    isUserDealer: false,
    sessionCompanyIsDealerType: false,
    ownerCompanyIsDealerType: false,
    quickWoDealerIds: [],
  }
  const filter = { ...EMPTY_WORK_ORDERS_FILTER, dealerIds: [874] }
  const now = { today: '2026-12-04', now: '2026-12-04 10:00:00' }

  function coreWith(idsFound: number[], extra: { summary?: { count: unknown; total: unknown } } = {}) {
    const calls: Array<{ sql: string; params: unknown[] }> = []
    const db = {
      async query(sql: string, params: unknown[] = []) {
        calls.push({ sql, params })
        if (sql.startsWith('SELECT COUNT(*)')) return [extra.summary ?? { count: 0, total: 0 }]
        if (sql.startsWith('SELECT i.id ')) return idsFound.map((id) => ({ id }))
        // Los datos, en el orden pedido por FIELD.
        return (params.slice(0, params.indexOf(79)) as number[]).map((id) => ({ id, id_workflow: 6, estado: 1, fecha_alta: '2026-12-04 09:00:00' }))
      },
    }
    return { core: new WorkOrdersListCore(db as never), calls }
  }

  it('lista: primero los ids de la tanda (una fila de más), después los datos de esos ids', async () => {
    const { core, calls } = coreWith([30, 10, 20])
    const res = await core.list(viewer, filter, { offset: 0, limit: 2 }, {}, now)
    expect(res.hasMore).toBe(true)
    expect(res.rows.map((r) => r.id)).toEqual([30, 10])
    expect(calls).toHaveLength(2)
    expect(calls[0].params.slice(-2)).toEqual([0, 3])
    expect(calls[1].params).toEqual([30, 10, 79, 30, 10])
    expect(res.rows[0].createdAt).toBe('2026-12-04 09:00:00')
  })

  it('lista: la última tanda no tiene más; sin WO no pide los datos', async () => {
    const last = coreWith([30, 10])
    expect((await last.core.list(viewer, filter, { offset: 0, limit: 2 }, {}, now)).hasMore).toBe(false)
    const empty = coreWith([])
    expect(await empty.core.list(viewer, filter, { offset: 0, limit: 25 }, {}, now)).toEqual({ rows: [], hasMore: false })
    expect(empty.calls).toHaveLength(1)
  })

  it('resumen: una consulta; el total nulo viaja nulo', async () => {
    const some = coreWith([], { summary: { count: '12', total: '1500.50' } })
    expect(await some.core.summary(viewer, filter, {}, now)).toEqual({ count: 12, total: 1500.5 })
    expect(some.calls).toHaveLength(1)
    const hidden = coreWith([], { summary: { count: 3, total: null } })
    expect(await hidden.core.summary(viewer, filter, { scope: { seesTotal: false } }, now)).toEqual({ count: 3, total: null })
    expect(hidden.calls[0].sql).not.toContain('GET_TOTAL_BY_INVOICE')
  })
})
