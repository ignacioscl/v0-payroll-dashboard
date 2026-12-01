jest.mock('typeorm-transactional', () => ({
  Transactional: () => (_target: unknown, _propertyKey: string, descriptor: PropertyDescriptor) => descriptor,
}))

import { BadRequestException, ForbiddenException } from '@nestjs/common'
import { QueryFailedError } from 'typeorm'

import type { SrsContext } from 'src/srs/auth/srs-auth-context.service'
import type { ReconciliationRights } from 'src/srs/billing/service/reconciliation.service'
import { ReconciliationConflictError } from '../reconciliation-conflict.error'
import type { LockedCheck, OutgoingRow } from '../repository/reconciliation-rules.repository'
import { MSG_WHOLE_AND_LINES, MSG_WHOLE_ONLY, ReconciliationFacadeService, todayNy } from './reconciliation-facade.service'

/** Reconciliations (plans/plan-reconciliations-v0, T11.1): el orquestador con dobles. */

const ctx: SrsContext = { idUsuario: 76, idUsuarioRolrel: null, idRol: 2, idDealerProvider: 79, isUserDealer: false, isActive: true }
const admin: ReconciliationRights = { idUsuario: 76, canEditAny: true }
const author: ReconciliationRights = { idUsuario: 76, canEditAny: false }
const stranger: ReconciliationRights = { idUsuario: 999, canEditAny: false }

function mysqlError(errno: number, code?: string): QueryFailedError {
  const err = new QueryFailedError('q', [], new Error('x'))
  ;(err as unknown as { driverError: { errno: number; code?: string } }).driverError = { errno, code }
  return err
}

const locked = (patch: Partial<LockedCheck> = {}): LockedCheck => ({
  id: 10,
  idDealer: 664,
  workflow: 0,
  idAuthor: 76,
  checkNumber: '123',
  amount: 100,
  checkDate: '2026-11-20',
  notes: null,
  ...patch,
})

function build(
  over: {
    lock?: boolean
    check?: LockedCheck | null
    outgoing?: OutgoingRow[]
    rejectedWhole?: unknown[]
    items?: number
    applied?: number
    otherDealers?: number[]
  } = {},
) {
  const calls: string[] = []
  const params: unknown[][] = []
  const db = {
    query: jest.fn(async (sql: string, p?: unknown[]) => {
      params.push(p ?? [])
      if (sql.includes('FROM DEALER_REL') && sql.includes('FOR UPDATE')) {
        calls.push('lock-dealer')
        return over.lock === false ? [] : [{ id: 1 }]
      }
      if (sql.includes('FROM INVOICE_STATEMENT WHERE id IN') && sql.includes('FOR UPDATE')) {
        calls.push('lock-invoices')
        return (p ?? []).map((id) => ({ id }))
      }
      return []
    }),
  }
  const rules = {
    lockCheck: jest.fn(async () => {
      calls.push('lock-check')
      return over.check === undefined ? locked() : over.check
    }),
    lockOutgoingRows: jest.fn(async (_id: number, ids: number[] | null) => {
      calls.push('lock-outgoing')
      return over.outgoing ?? (ids ?? []).map((id) => ({ id, idStatement: 500 + id, idStatementInvRel: null, invoiceId: 500 + id, nroBilled: 1 }))
    }),
    incomingLines: jest.fn(async (ids: number[]) =>
      ids.map((id) => ({ idStatementInvRel: id, idStatement: id === 77 ? 41 : 40, idEmployeeWork: id === 66 ? 9 : null, wholeOnly: id === 55 })),
    ),
    checkNumberTaken: jest.fn(async () => false),
    revalidateWhole: jest.fn(async () => {
      calls.push('revalidate')
      return over.rejectedWhole ?? []
    }),
    revalidateLines: jest.fn(async () => []),
    nroBilledFor: jest.fn(async () => 2),
    inScopeStatements: jest.fn(async (ids: number[]) => ids.filter((id) => id !== 999)),
    otherDealersOf: jest.fn(async (): Promise<number[]> => over.otherDealers ?? []),
  }
  const screen = {
    assertScreenAccess: jest.fn(async () => undefined),
    assertDealerInScope: jest.fn(async () => undefined),
    rights: jest.fn(async () => admin),
  }
  const reads = {
    checkDealer: jest.fn(async () => 664),
    findCheck: jest.fn(async () => ({ id: 10, idDealer: 664, dealer: 'D', checkNumber: '123', checkDate: '2026-11-20', amount: 100, total: over.applied ?? 0, status: 0, notes: null, idAuthor: 76, author: 'A', createdOn: '2026-11-20' })),
    countItems: jest.fn(async () => over.items ?? 1),
    appliedTotal: jest.fn(async () => over.applied ?? 100),
  }
  const checks = {
    insertCheck: jest.fn(async () => 10),
    updateFields: jest.fn(async () => 1),
    markReconciled: jest.fn(async () => 1),
    markDeleted: jest.fn(async () => 1),
  }
  const items = {
    insertItems: jest.fn(async (_id: number, list: unknown[]) => {
      calls.push('insert')
      return list.map((_x, i) => 1000 + i)
    }),
    deleteRows: jest.fn(async (_id: number, ids: number[]) => {
      calls.push('delete')
      return ids.length
    }),
  }
  const payStatus = { recompute: jest.fn(async () => 0) }
  const logs = { logBilling: jest.fn(async () => 1) }
  const facade = new ReconciliationFacadeService(
    screen as any,
    reads as any,
    rules as any,
    checks as any,
    items as any,
    payStatus as any,
    logs as any,
    db as any,
  )
  return { facade, calls, params, db, rules, screen, reads, checks, items, payStatus, logs }
}

describe('ReconciliationFacadeService — candados y transacción (§9.3, D2)', () => {
  it('el orden fijo: dealer, cheque, filas que salen, invoices; después la revalidación y las escrituras', async () => {
    const t = build()
    await t.facade.changeItemsTx(ctx, 10, 664, { whole: [40], lines: [], lineInvoice: new Map() }, [7], admin)
    expect(t.calls).toEqual(['lock-dealer', 'lock-check', 'lock-outgoing', 'lock-invoices', 'revalidate', 'delete', 'insert'])
    // `lockDealerForBilling(db, idDealer, idDealerProvider)`: el dealer del cheque y la empresa de la sesión.
    expect(t.params[0]).toEqual([664, 79])
    expect(t.rules.lockCheck).toHaveBeenCalledWith(10, 79, 664)
    // El candado 3 toma las invoices de lo que entra (40) y de lo que sale (507), por id ascendente.
    expect(t.params[1]).toEqual([40, 507])
    expect(t.payStatus.recompute).toHaveBeenCalledWith([40, 507])
  })

  it('sin relación activa del dealer: 409 DEALER_INACTIVE sin tocar el cheque (D14)', async () => {
    const t = build({ lock: false })
    const err = await t.facade.changeItemsTx(ctx, 10, 664, { whole: [40], lines: [], lineInvoice: new Map() }, [], admin).catch((e) => e)
    expect(err).toBeInstanceOf(ReconciliationConflictError)
    expect(err.code).toBe('DEALER_INACTIVE')
    expect(t.rules.lockCheck).not.toHaveBeenCalled()
  })

  it('el cheque ya no está (borrado, otra empresa, parcial): 409 CHECK_CHANGED', async () => {
    const t = build({ check: null })
    const err = await t.facade.completeTx(ctx, 10, 664, { amount: 100, total: 100 }, admin).catch((e) => e)
    expect(err.code).toBe('CHECK_CHANGED')
  })

  it('una fila que se quiere sacar ya no está: 409 CHECK_CHANGED y nada se escribe (D5)', async () => {
    const t = build({ outgoing: [] })
    const err = await t.facade.changeItemsTx(ctx, 10, 664, { whole: [], lines: [], lineInvoice: new Map() }, [7], admin).catch((e) => e)
    expect(err.code).toBe('CHECK_CHANGED')
    expect(t.items.deleteRows).not.toHaveBeenCalled()
  })

  it('un ítem que cambió: 409 ITEMS_CHANGED con los motivos y nada se escribe (D6)', async () => {
    const rejected = [{ idStatement: 40, idStatementInvRel: null, reason: 'has_paid_lines' }]
    const t = build({ rejectedWhole: rejected })
    const err = await t.facade.changeItemsTx(ctx, 10, 664, { whole: [40], lines: [], lineInvoice: new Map() }, [7], admin).catch((e) => e)
    expect(err.code).toBe('ITEMS_CHANGED')
    expect(err.meta).toEqual({ items: rejected })
    expect(t.items.deleteRows).not.toHaveBeenCalled()
    expect(t.items.insertItems).not.toHaveBeenCalled()
    // La revalidación no cuenta las filas que el mismo pedido saca.
    expect(t.rules.revalidateWhole).toHaveBeenCalledWith([40], 79, 664, [7])
  })

  it('las líneas: el nro_billed de su invoice (D8) y las invoices de cada línea en el candado', async () => {
    const t = build()
    await t.facade.changeItemsTx(ctx, 10, 664, { whole: [], lines: [70, 77], lineInvoice: new Map([[70, 40], [77, 41]]) }, [], admin)
    expect(t.items.insertItems).toHaveBeenCalledWith(10, [
      { idStatement: null, idStatementInvRel: 70, nroBilled: 2 },
      { idStatement: null, idStatementInvRel: 77, nroBilled: 2 },
    ])
    expect(t.params[1]).toEqual([40, 41])
  })
})

describe('ReconciliationFacadeService — permisos con el cheque bloqueado (D17)', () => {
  it('un Pending lo sigue su autor; otro autor sin el permiso, 403', async () => {
    await expect(build().facade.changeItemsTx(ctx, 10, 664, { whole: [40], lines: [], lineInvoice: new Map() }, [], author)).resolves.toBeTruthy()
    await expect(build().facade.changeItemsTx(ctx, 10, 664, { whole: [40], lines: [], lineInvoice: new Map() }, [], stranger)).rejects.toBeInstanceOf(ForbiddenException)
  })

  it('un Reconciled pide el permiso aunque sea del autor; con el permiso, cualquiera', async () => {
    const reconciled = locked({ workflow: 1 })
    await expect(build({ check: reconciled }).facade.completeTx(ctx, 10, 664, { amount: 100, total: 100 }, author)).rejects.toBeInstanceOf(ForbiddenException)
    await expect(build({ check: reconciled }).facade.completeTx(ctx, 10, 664, { amount: 100, total: 100 }, admin)).resolves.toBeTruthy()
  })

  it('Delete siempre pide «Edit/Delete Reconciliation», también al autor', async () => {
    const t = build()
    t.screen.rights.mockResolvedValue(author)
    await expect(t.facade.delete(ctx, 10)).rejects.toBeInstanceOf(ForbiddenException)
    await expect(build().facade.deleteTx(ctx, 10, 664, author)).rejects.toBeInstanceOf(ForbiddenException)
  })
})

describe('ReconciliationFacadeService — sin acceso a la pantalla (sesión externa o sin Billing, D13)', () => {
  const fields = { checkNumber: '123', checkDate: todayNy(), amount: 100, notes: null }
  const WRITES: Array<[string, (f: ReconciliationFacadeService) => Promise<unknown>]> = [
    ['start', (f) => f.start(ctx, { idDealer: 664, ...fields })],
    ['saveCheck', (f) => f.saveCheck(ctx, 10, fields)],
    ['changeItems', (f) => f.changeItems(ctx, 10, { add: [{ idStatement: 40 }] })],
    ['complete', (f) => f.complete(ctx, 10, { amount: 100, total: 100 })],
    ['delete', (f) => f.delete(ctx, 10)],
  ]
  for (const [name, call] of WRITES) {
    it(`${name}: 403 antes de leer o bloquear nada`, async () => {
      const t = build()
      t.screen.assertScreenAccess.mockRejectedValue(new ForbiddenException('Forbidden'))
      await expect(call(t.facade)).rejects.toBeInstanceOf(ForbiddenException)
      expect(t.reads.checkDealer).not.toHaveBeenCalled()
      expect(t.db.query).not.toHaveBeenCalled()
      expect(t.checks.insertCheck).not.toHaveBeenCalled()
      expect(t.logs.logBilling).not.toHaveBeenCalled()
    })
  }
})

describe('ReconciliationFacadeService — alcance de lo que entra y lo que sale (review de código R2, R3)', () => {
  it('una invoice entera de otra empresa o de otro dealer no se bloquea (la revalidación la rechaza)', async () => {
    const t = build()
    await t.facade.changeItemsTx(ctx, 10, 664, { whole: [40, 999], lines: [], lineInvoice: new Map() }, [], admin)
    expect(t.rules.inScopeStatements).toHaveBeenCalledWith([40, 999], 79, 664)
    // El candado 3 toma solo la del alcance.
    expect(t.params[1]).toEqual([40])
  })

  it('las líneas se resuelven con la empresa y el dealer del cheque', async () => {
    const t = build()
    await t.facade.changeItems(ctx, 10, { add: [{ idStatementInvRel: 5 }] })
    expect(t.rules.incomingLines).toHaveBeenCalledWith([5], 79, 664)
  })

  it('quitar o borrar una fila de una invoice de otro dealer pide ese dealer en alcance: si no, 403 y nada se escribe', async () => {
    for (const run of [
      (f: ReconciliationFacadeService) => f.changeItemsTx(ctx, 10, 664, { whole: [], lines: [], lineInvoice: new Map() }, [7], admin),
      (f: ReconciliationFacadeService) => f.deleteTx(ctx, 10, 664, admin),
    ]) {
      const t = build({ otherDealers: [665] })
      t.screen.assertDealerInScope.mockRejectedValueOnce(new ForbiddenException('Forbidden'))
      await expect(run(t.facade)).rejects.toBeInstanceOf(ForbiddenException)
      expect(t.screen.assertDealerInScope).toHaveBeenCalledWith(ctx, 665)
      expect(t.items.deleteRows).not.toHaveBeenCalled()
      expect(t.checks.markDeleted).not.toHaveBeenCalled()
      expect(t.logs.logBilling).not.toHaveBeenCalled()
    }
  })
})

describe('ReconciliationFacadeService — la forma del pedido (D3, D19)', () => {
  it('invoice entera y una línea suya en el mismo pedido: 400', async () => {
    const t = build()
    await expect(t.facade.changeItems(ctx, 10, { add: [{ idStatement: 40 }, { idStatementInvRel: 70 }] })).rejects.toThrow(MSG_WHOLE_AND_LINES)
  })

  it('una ponchada o una línea de una invoice que va solo entera (TTK, Generic con horas): 400', async () => {
    await expect(build().facade.changeItems(ctx, 10, { add: [{ idStatementInvRel: 66 }] })).rejects.toThrow(MSG_WHOLE_ONLY)
    await expect(build().facade.changeItems(ctx, 10, { add: [{ idStatementInvRel: 55 }] })).rejects.toThrow(MSG_WHOLE_ONLY)
  })

  it('un pedido vacío o con un ítem con invoice y línea a la vez: 400', async () => {
    await expect(build().facade.changeItems(ctx, 10, {})).rejects.toBeInstanceOf(BadRequestException)
    await expect(build().facade.changeItems(ctx, 10, { add: [{ idStatement: 1, idStatementInvRel: 2 }] })).rejects.toBeInstanceOf(BadRequestException)
  })
})

describe('ReconciliationFacadeService — Complete (D22) y errores de la base', () => {
  it('con el Total que cambió desde la confirmación: 409 BALANCE_CHANGED con los valores actuales, sin completar', async () => {
    const t = build({ applied: 80 })
    const err = await t.facade.completeTx(ctx, 10, 664, { amount: 100, total: 100 }, admin).catch((e) => e)
    expect(err.code).toBe('BALANCE_CHANGED')
    expect(err.meta).toEqual({ amount: 100, total: 80, balance: 20 })
    expect(t.checks.markReconciled).not.toHaveBeenCalled()
  })

  it('sin ítems: 400', async () => {
    await expect(build({ items: 0 }).facade.completeTx(ctx, 10, 664, { amount: 100, total: 100 }, admin)).rejects.toBeInstanceOf(BadRequestException)
  })

  it('1205 y 1213 salen 409 RETRY; el repetido que rechaza la base (037), 409 ITEMS_CHANGED', async () => {
    for (const errno of [1205, 1213]) {
      const t = build()
      t.items.insertItems.mockRejectedValueOnce(mysqlError(errno))
      const err = await t.facade.changeItems(ctx, 10, { add: [{ idStatement: 40 }] }).catch((e) => e)
      expect(err.code).toBe('RETRY')
    }
    const t = build()
    t.items.insertItems.mockRejectedValueOnce(mysqlError(1062, 'ER_DUP_ENTRY'))
    const err = await t.facade.changeItems(ctx, 10, { add: [{ idStatement: 40 }] }).catch((e) => e)
    expect(err.code).toBe('ITEMS_CHANGED')
  })

  it('la fecha de hoy es la de New York', () => {
    expect(todayNy(new Date('2026-11-29T03:00:00Z'))).toBe('2026-11-28')
  })
})
