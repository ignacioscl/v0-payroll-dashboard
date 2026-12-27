jest.mock('typeorm-transactional', () => ({
  Transactional: () => (_target: unknown, _propertyKey: string, descriptor: PropertyDescriptor) => descriptor,
}))

import { ForbiddenException, NotFoundException } from '@nestjs/common'
import { QueryFailedError } from 'typeorm'

import type { SrsContext } from 'src/srs/auth/srs-auth-context.service'
import { ROL_ACCION_INVOICE_REACTIVATE, ROL_ACCION_INVOICES_MODULE_ACCESS } from 'src/srs/auth/srs-permission.repository'
import type { PunchCorrection } from '../repository/invoice-reactivation-rules.repository'
import type { InvoiceState, PunchState, WoState } from './invoice-reactivation-diff'
import { InvoiceReactivationFacadeService } from './invoice-reactivation-facade.service'

/** Reactivar una invoice eliminada (plans/plan-reactivar-invoice, T2): el orquestador, con dobles. */

const admin: SrsContext = { idUsuario: 1306, idUsuarioRolrel: null, idRol: 2, idDealerProvider: 79, isUserDealer: false, isActive: true }
const operative: SrsContext = { ...admin, idUsuario: 5000, idRol: 1359 }

const header = {
  po: null, ro: null, dateFrom: '2026-12-02', dateTo: '2026-12-02', note: null, headerNote: null, tax: null, discount: null,
  discountType: null, discountDetail: null, subtotal: 60, total: 60,
}
const WO: WoState = {
  idInvoice: 1, wo: 'HG025549', active: true, ro: null, po: null, stock: null, vin: 'V', department: 'Sales',
  services: [{ idService: 10, name: 'Full Detail', price: 60, qty: 1 }],
}
const PUNCH: PunchState = {
  idEmployeeWork: 5, employee: 'Erik', active: true, punchIn: '2026-12-02 08:00:00', punchOut: '2026-12-02 10:00:00', breakStart: null,
  breakEnd: null, onlyTimecard: false, saved: 60, amount: 60,
}

type Over = {
  active?: boolean
  type?: number
  missing?: boolean
  permissions?: number[]
  external?: boolean
  restriction?: number
  dealerActive?: boolean
  freeze?: number
  state?: Partial<InvoiceState>
  before?: InvoiceState | null
  elsewhere?: Array<{ idInvoice: number; idService: number; idStatement: number; statementType: number; wo: string; service: string; invoice: string }>
  punchesElsewhere?: Array<{ idEmployeeWork: number; employee: string; punchDate: string; invoice: string }>
  lockError?: number
}

function build(over: Over = {}) {
  const calls: string[] = []
  const o = { ...over }
  const db = {
    query: jest.fn(async (sql: string) => {
      if (sql.includes('FROM DEALER_REL') && sql.includes('FOR UPDATE')) {
        calls.push('lock dealer')
        if (o.lockError) {
          const err = new QueryFailedError('q', [], new Error('x'))
          ;(err as unknown as { driverError: { errno: number } }).driverError = { errno: o.lockError }
          throw err
        }
        return [{ id: 1 }]
      }
      if (sql.includes('FROM INVOICE_STATEMENT') && sql.includes('FOR UPDATE')) {
        calls.push('lock invoice')
        return [{ id: 9 }]
      }
      if (sql.includes('RESTRICTION_DEALER_V2')) return [{ ok: o.restriction ?? 1 }]
      if (sql.includes('CHECK_DATE_FREEZE')) return [{ res: o.freeze ?? 1 }]
      if (sql.includes('FROM DEALER_REL')) return o.dealerActive === false ? [] : [{ ok: 1 }]
      throw new Error(`consulta inesperada: ${sql}`)
    }),
  }
  const rules = {
    loadScoped: jest.fn(async () => {
      calls.push('read')
      if (o.missing) return null
      return { id: 9, fullNro: 'HGO4362', idDealer: 594, statementType: o.type ?? 2, active: o.active ?? false, header: { ...header }, discountAmount: 0, hasPayment: false }
    }),
    loadDeletion: jest.fn(async () => ({ idSnapshot: o.before === null ? null : 77, idLog: 88, deletedAt: '2026-12-20 10:00:00' })),
    loadSnapshot: jest.fn(async () => o.before ?? { header, workOrders: [WO], invoiced: [{ idInvoice: 1, idService: 10 }], punches: [], freeLines: [] }),
    loadCurrent: jest.fn(async () => ({ header, workOrders: [WO], invoiced: [{ idInvoice: 1, idService: 10 }], punches: [], freeLines: [], ...o.state })),
    workOrdersOnActiveInvoices: jest.fn(async () => o.elsewhere ?? []),
    punchesOnActiveInvoices: jest.fn(async () => o.punchesElsewhere ?? []),
    sameGenerics: jest.fn(async (): Promise<Array<{ invoice: string; total: number }>> => []),
    workOrdersEditedSince: jest.fn(async (): Promise<Array<{ idInvoice: number; date: string; by: string }>> => []),
    punchCorrectionsSince: jest.fn(async () => []),
    punchCorrectionsSinceInvoiced: jest.fn(async (): Promise<PunchCorrection[]> => []),
    punchesEditedSince: jest.fn(async (): Promise<Array<{ idEmployeeWork: number; date: string; by: string }>> => []),
    genericLogBefore: jest.fn(async () => null),
    poRoEditedAfter: jest.fn(async () => ({ po: false, ro: false })),
    serviceNames: jest.fn(async () => new Map([[11, 'Perma safe']])),
    isIndividual: (t: number) => t === 1,
    isGeneric: (t: number) => t === 6,
  }
  const statements = { reactivate: jest.fn(async () => void calls.push('write')) }
  const logs = { logInvoiceStatement: jest.fn(async () => void calls.push('log')) }
  const permissions = {
    assertRolAccion: jest.fn(async (_ctx: SrsContext, id: number) => {
      if (o.permissions && !o.permissions.includes(id)) throw new ForbiddenException('Forbidden')
    }),
    assertInternalSession: jest.fn(async () => {
      if (o.external) throw new ForbiddenException('Forbidden')
    }),
  }
  const facade = new InvoiceReactivationFacadeService(rules as never, statements as never, logs as never, permissions as never, db as never)
  return { facade, calls, rules, statements, logs, permissions, over: o }
}

const noWrites = (t: ReturnType<typeof build>) => {
  expect(t.statements.reactivate).not.toHaveBeenCalled()
  expect(t.logs.logInvoiceStatement).not.toHaveBeenCalled()
}

describe('acceso', () => {
  it('pide el módulo de Invoices y el permiso propio: «Delete Invoice» no alcanza', async () => {
    const t = build({ permissions: [ROL_ACCION_INVOICES_MODULE_ACCESS, 18] })
    await expect(t.facade.review(operative, 9)).rejects.toThrow(ForbiddenException)
    await expect(t.facade.reactivate(operative, 9, 'x')).rejects.toThrow(ForbiddenException)
    noWrites(t)
    const ok = build({ permissions: [ROL_ACCION_INVOICES_MODULE_ACCESS, ROL_ACCION_INVOICE_REACTIVATE] })
    await expect(ok.facade.review(operative, 9)).resolves.toMatchObject({ canReactivate: true })
  })
  it('usuario externo: 403', async () => {
    await expect(build({ external: true }).facade.review(operative, 9)).rejects.toThrow(ForbiddenException)
  })
  it('de otra empresa: 404', async () => {
    await expect(build({ missing: true }).facade.review(admin, 9)).rejects.toThrow(NotFoundException)
  })
  it('de un dealer que el usuario no tiene: 403; un Admin Company no lleva esa restricción', async () => {
    await expect(build({ restriction: 0 }).facade.review(operative, 9)).rejects.toThrow(ForbiddenException)
    await expect(build({ restriction: 0 }).facade.review(admin, 9)).resolves.toMatchObject({ canReactivate: true })
  })
})

const other = (statementType: number, idService = 10) => ({
  idInvoice: 1, idService, idStatement: 20, statementType, wo: 'HG025549', service: 'S', invoice: 'HGO4400',
})
const row = { wo: 'HG025549', service: 'S', invoice: 'HGO4400' }
const two = { ...WO, services: [...WO.services, { idService: 11, name: 'Perma safe', price: 10, qty: 1 }] }

describe('motivos que frenan: no escriben nada', () => {
  it.each([
    ['ALREADY_ACTIVE', { active: true }, {}],
    ['DEALER_INACTIVE', { dealerActive: false }, {}],
    ['LOCK_DATE', { freeze: 0 }, {}],
    ['ALREADY_INVOICED', { elsewhere: [other(2)] }, { workOrders: [row] }],
    ['ALREADY_INVOICED', { state: { workOrders: [two] }, elsewhere: [other(1, 11)] }, { workOrders: [row] }],
    ['ALREADY_INVOICED', { type: 1, state: { workOrders: [two] }, elsewhere: [other(2, 11)] }, { workOrders: [row] }],
    [
      'ALREADY_INVOICED',
      { type: 5, state: { workOrders: [], invoiced: [], punches: [PUNCH] }, punchesElsewhere: [{ idEmployeeWork: 5, employee: 'Erik', punchDate: '2026-12-02', invoice: 'T2' }] },
      { punches: [{ idEmployeeWork: 5, employee: 'Erik', punchDate: '2026-12-02', invoice: 'T2' }] },
    ],
    // Legacy sacó la línea de la eliminada, y la WO está en una nueva: frena por la foto.
    ['ALREADY_INVOICED', { state: { invoiced: [] }, elsewhere: [other(2)] }, { workOrders: [row] }],
    ['NOTHING_LEFT', { state: { workOrders: [{ ...WO, active: false }] } }, {}],
    ['NOTHING_LEFT', { state: { workOrders: [{ ...WO, services: [] }] } }, {}],
    ['NOTHING_LEFT', { type: 6, state: { workOrders: [], invoiced: [], punches: [{ ...PUNCH, onlyTimecard: true }] } }, {}],
    ['WO_CHANGED', { type: 1, state: { workOrders: [two] } }, {}],
  ] as Array<[string, Over, object]>)('%s %#', async (reason, over, extra) => {
    const t = build(over)
    const review = await t.facade.review(admin, 9)
    expect(review).toMatchObject({ canReactivate: false, reason, ...extra })
    await expect(t.facade.reactivate(admin, 9, review.revision)).rejects.toMatchObject({ code: reason, meta: { reason } })
    noWrites(t)
  })

  it('D1: otro servicio de la misma WO en otra «by Services» no frena', async () => {
    const t = build({ state: { workOrders: [two] }, elsewhere: [other(2, 11)] })
    expect(await t.facade.review(admin, 9)).toMatchObject({ canReactivate: true, reason: null })
  })
  it('Lock Date con el permiso de pasarlo (2) no frena', async () => {
    expect(await build({ freeze: 2 }).facade.review(operative, 9)).toMatchObject({ canReactivate: true })
  })
})

describe('reactivar', () => {
  it('candado del dealer primero, después la invoice, relee, escribe y deja el log', async () => {
    const t = build()
    const { revision } = await t.facade.review(admin, 9)
    t.calls.length = 0
    await expect(t.facade.reactivate(admin, 9, revision)).resolves.toEqual({ idStatement: 9, fullNro: 'HGO4362' })
    expect(t.calls).toEqual(['read', 'lock dealer', 'lock invoice', 'read', 'write', 'log'])
    expect(t.logs.logInvoiceStatement).toHaveBeenCalledWith(9, 1306, 'Invoice reactivated', null)
  })

  it.each([
    ['cambió el precio', (t: ReturnType<typeof build>) => {
      t.over.state = { workOrders: [{ ...WO, services: [{ ...WO.services[0], price: 65 }] }] }
    }],
    ['se reactivó y se volvió a eliminar sin cambiar nada', (t: ReturnType<typeof build>) => {
      t.rules.loadDeletion.mockResolvedValue({ idSnapshot: 78, idLog: 99, deletedAt: '2026-12-20 10:00:00' })
    }],
  ])('REVIEW_CHANGED si %s entre el GET y el POST', async (_name, change) => {
    const t = build()
    const { revision } = await t.facade.review(admin, 9)
    change(t)
    await expect(t.facade.reactivate(admin, 9, revision)).rejects.toMatchObject({ code: 'REVIEW_CHANGED', meta: { canReactivate: true } })
    noWrites(t)
  })

  it('REVIEW_CHANGED si apareció otra Generic igual', async () => {
    const t = build({ type: 6, before: null, state: { workOrders: [], invoiced: [], freeLines: [{ description: 'Flat', qty: 1, amount: 60 }] } })
    const { revision } = await t.facade.review(admin, 9)
    t.rules.sameGenerics.mockResolvedValue([{ invoice: 'NPH909', total: 60 }])
    await expect(t.facade.reactivate(admin, 9, revision)).rejects.toMatchObject({ code: 'REVIEW_CHANGED' })
    noWrites(t)
  })

  it.each([1205, 1213])('error %i de la base: RETRY', async (errno) => {
    const t = build({ lockError: errno })
    await expect(t.facade.reactivate(admin, 9, 'x')).rejects.toMatchObject({ code: 'RETRY' })
    noWrites(t)
  })
})

describe('quién y cuándo editó', () => {
  const EDIT = { date: '2026-12-27 11:28:07', by: 'Yarelis' }
  it('la WO que cambió lleva su última edición desde que se eliminó; el total, no', async () => {
    const t = build({ state: { workOrders: [{ ...WO, services: [{ ...WO.services[0], price: 65 }] }] } })
    t.rules.workOrdersEditedSince.mockResolvedValue([{ idInvoice: 1, ...EDIT }])
    expect((await t.facade.review(admin, 9)).differences.map((d) => [d.change, d.edited])).toEqual([
      ['PRICE', { at: EDIT.date, by: EDIT.by }],
      ['TOTAL', null],
    ])
    expect(t.rules.workOrdersEditedSince).toHaveBeenCalledWith([1], '2026-12-20 10:00:00')
  })
  it('sin registro del cambio: nulo, y `source` no sale en la respuesta', async () => {
    const t = build({ state: { workOrders: [{ ...WO, ro: 'R1' }] } })
    expect((await t.facade.review(admin, 9)).differences[0]).toEqual({
      item: 'HG025549', change: 'RO', before: null, now: 'R1', edited: null,
    })
  })
  it('una ponchada: la de su registro', async () => {
    const before: InvoiceState = { header, workOrders: [], invoiced: [], punches: [PUNCH], freeLines: [] }
    const t = build({ type: 5, before, state: { workOrders: [], invoiced: [], punches: [{ ...PUNCH, punchIn: '2026-12-02 08:05:00' }] } })
    t.rules.punchesEditedSince.mockResolvedValue([{ idEmployeeWork: 5, ...EDIT }])
    expect((await t.facade.review(admin, 9)).differences[0]).toMatchObject({ change: 'PUNCH_IN', edited: { at: EDIT.date, by: EDIT.by } })
  })
  it('al reactivar, el log guarda lo que mostró el cuadro; idéntica, nada', async () => {
    const t = build({ state: { workOrders: [{ ...WO, services: [{ ...WO.services[0], price: 65 }] }] } })
    const seen = await t.facade.review(admin, 9)
    await t.facade.reactivate(admin, 9, seen.revision)
    const json = (t.logs.logInvoiceStatement.mock.calls as unknown as Array<[number, number, string, string]>)[0][3]
    expect(JSON.parse(JSON.parse(json) as string)).toEqual({ kind: 'invoice_reactivated', differences: seen.differences, more: 0 })

    const same = build()
    await same.facade.reactivate(admin, 9, (await same.facade.review(admin, 9)).revision)
    expect(same.logs.logInvoiceStatement).toHaveBeenCalledWith(9, admin.idUsuario, 'Invoice reactivated', null)
  })
  it('idéntica: no busca ediciones', async () => {
    const t = build()
    await t.facade.review(admin, 9)
    expect(t.rules.workOrdersEditedSince).not.toHaveBeenCalled()
    expect(t.rules.punchesEditedSince).not.toHaveBeenCalled()
  })
})

describe('sin foto: un servicio que ya no está en la WO', () => {
  const old = () =>
    build({ before: null, state: { invoiced: [{ idInvoice: 1, idService: 10 }, { idInvoice: 1, idService: 11 }] } })
  it('con cambios registrados después de eliminarla, sale como quitado', async () => {
    const t = old()
    t.rules.workOrdersEditedSince.mockResolvedValue([{ idInvoice: 1, date: '2026-12-21 10:00:00', by: 'X' }])
    expect(await t.facade.review(admin, 9)).toMatchObject({
      canReactivate: true,
      comparable: false,
      differences: [{ item: 'HG025549 · Perma safe', change: 'SERVICE_REMOVED', before: null, now: null, edited: { at: '2026-12-21 10:00:00', by: 'X' } }],
    })
  })
  it('sin cambios registrados es un renglón que nunca fue de esa WO: no se da por quitado', async () => {
    expect((await old().facade.review(admin, 9)).differences).toEqual([])
  })
})

describe('D3: ponchadas con otro importe hoy', () => {
  const ttk = (p: Partial<PunchState>) => build({ type: 5, before: null, state: { workOrders: [], invoiced: [], punches: [{ ...PUNCH, ...p }] } })
  it('avisa con los dos importes', async () => {
    expect((await ttk({ amount: 100 }).facade.review(admin, 9)).changedPunches).toEqual({ count: 1, saved: 60, today: 100 })
  })
  it('sin tarifa, hoy es desconocido', async () => {
    expect((await ttk({ amount: null }).facade.review(admin, 9)).changedPunches).toEqual({ count: 1, saved: 60, today: null })
  })

  const times = { punchIn: PUNCH.punchIn, punchOut: PUNCH.punchOut, breakStart: null, breakEnd: null }
  const fix = { idEmployeeWork: 5, before: times, now: { ...times, punchOut: '2026-12-02 12:00:00' } }
  it('horas corregidas después de facturarla: frena, con los dos importes, y no escribe', async () => {
    const t = ttk({ punchOut: fix.now.punchOut, amount: 120 })
    t.rules.punchCorrectionsSinceInvoiced.mockResolvedValue([fix])
    const r = await t.facade.review(admin, 9)
    expect(r).toMatchObject({ canReactivate: false, reason: 'PUNCHES_CORRECTED', changedPunches: { count: 1, saved: 60, today: 120 } })
    await expect(t.facade.reactivate(admin, 9, r.revision)).rejects.toMatchObject({ code: 'PUNCHES_CORRECTED' })
    noWrites(t)
  })
  it('la foto alcanza, aunque no haya registro de la corrección', async () => {
    const before: InvoiceState = { header, workOrders: [], invoiced: [], punches: [PUNCH], freeLines: [] }
    const state = { workOrders: [], invoiced: [], punches: [{ ...PUNCH, punchOut: fix.now.punchOut, amount: 120 }] }
    expect(await build({ type: 5, before, state }).facade.review(admin, 9)).toMatchObject({ reason: 'PUNCHES_CORRECTED' })
  })
  it.each([
    ['corregida, pero con el mismo importe', { amount: 60 }, fix],
    ['corrida entera: las mismas horas', { amount: 120 }, { ...fix, now: { ...times, punchIn: '2026-12-02 09:00:00', punchOut: '2026-12-02 11:00:00' } }],
  ])('%s: se puede', async (_name, patch, correction) => {
    const t = ttk(patch)
    t.rules.punchCorrectionsSinceInvoiced.mockResolvedValue([correction])
    expect(await t.facade.review(admin, 9)).toMatchObject({ canReactivate: true, reason: null })
  })
  it('en una Generic se avisa y se puede', async () => {
    const t = build({ type: 6, before: null, state: { workOrders: [], invoiced: [], punches: [{ ...PUNCH, amount: 120 }] } })
    t.rules.punchCorrectionsSinceInvoiced.mockResolvedValue([fix])
    expect(await t.facade.review(admin, 9)).toMatchObject({ canReactivate: true, changedPunches: { today: 120 } })
  })
  it('igual: no avisa', async () => {
    expect((await ttk({}).facade.review(admin, 9)).changedPunches).toBeNull()
  })
})
