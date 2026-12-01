import { ForbiddenException } from '@nestjs/common'

import type { SrsContext } from '../../auth/srs-auth-context.service'
import { ROL_ACCION_INVOICES_MODULE_ACCESS } from '../../auth/srs-permission.repository'
import { ReconciliationService } from './reconciliation.service'

/**
 * Reconciliations (plans/plan-reconciliations-v0, T11.5, D13): toda lectura pide «Invoices > Module Access» (15) y sesión
 * interna antes de leer nada. Una sesión externa (un usuario del dealer) o un usuario sin Billing: 403, y el repositorio
 * no se llama. Las escrituras pasan por el mismo `assertScreenAccess` (`reconciliation-facade.service.spec.ts`).
 */

const ctx: SrsContext = { idUsuario: 76, idUsuarioRolrel: null, idRol: 2, idDealerProvider: 79, isUserDealer: false, isActive: true }

function build(over: { external?: boolean; moduleAccess?: boolean }) {
  const permissions = {
    assertRolAccion: jest.fn(async (_ctx: SrsContext, id: number) => {
      if (id === ROL_ACCION_INVOICES_MODULE_ACCESS && over.moduleAccess === false) throw new ForbiddenException('Forbidden')
    }),
    assertInternalSession: jest.fn(async () => {
      if (over.external) throw new ForbiddenException('Forbidden')
    }),
    userHasRolAccion: jest.fn(async () => true),
  }
  const repository = new Proxy(
    {},
    {
      get: (_t, name) => {
        throw new Error(`the repository was called: ${String(name)}`)
      },
    },
  )
  const db = { query: jest.fn(async () => []) }
  const service = new ReconciliationService(repository as any, permissions as any, db as any)
  return { service, permissions, db }
}

const READS: Array<[string, (s: ReconciliationService) => Promise<unknown>]> = [
  ['config', (s) => s.config(ctx)],
  ['list', (s) => s.list(ctx, { idDealer: 664 })],
  ['summary', (s) => s.summary(ctx, { idDealer: 664 })],
  ['detail', (s) => s.detail(ctx, 10)],
  ['items', (s) => s.items(ctx, 10, {})],
  ['openInvoices', (s) => s.openInvoices(ctx, { idDealer: 664 })],
  ['openInvoiceLines', (s) => s.openInvoiceLines(ctx, 40, { idDealer: 664 })],
]

describe('ReconciliationService — la pantalla pide Billing y sesión interna (D13)', () => {
  for (const [name, call] of READS) {
    it(`${name}: una sesión externa da 403 sin leer nada`, async () => {
      const t = build({ external: true })
      await expect(call(t.service)).rejects.toBeInstanceOf(ForbiddenException)
      expect(t.permissions.assertInternalSession).toHaveBeenCalledWith(ctx)
      expect(t.db.query).not.toHaveBeenCalled()
    })

    it(`${name}: sin «Invoices > Module Access» (15) da 403 sin leer nada`, async () => {
      const t = build({ moduleAccess: false })
      await expect(call(t.service)).rejects.toBeInstanceOf(ForbiddenException)
      expect(t.permissions.assertRolAccion).toHaveBeenCalledWith(ctx, ROL_ACCION_INVOICES_MODULE_ACCESS)
      expect(t.db.query).not.toHaveBeenCalled()
    })
  }
})

describe('ReconciliationService — una fila de otro dealer en un cheque viejo (review de código R3)', () => {
  it('quien no tiene ese dealer en alcance ve la fila sin número ni detalle; el importe y el total quedan', async () => {
    const restricted: SrsContext = { ...ctx, idRol: 5 }
    const row = (id: number, invoiceNumber: string) => ({
      id,
      kind: 'invoice' as const,
      idStatement: id,
      idStatementInvRel: null,
      invoiceNumber,
      statementType: 2,
      woNumber: 'WO1',
      dateFrom: '2023-09-01',
      dateTo: '2023-09-05',
      services: 'Car Wash',
      subtotal: 55,
      discount: null,
      total: 55,
      nroBilled: 1,
    })
    const repository = {
      findCheck: jest.fn(async () => ({ id: 17305, idDealer: 86, total: 110 })),
      items: jest.fn(async () => ({
        rows: [row(1, 'NPP1'), row(2, 'NPP20110')],
        hasMore: false,
        invoiceDealer: new Map([
          [1, 86],
          [2, 665],
        ]),
      })),
      countItems: jest.fn(async () => 2),
    }
    const permissions = {
      assertRolAccion: jest.fn(async () => undefined),
      assertInternalSession: jest.fn(async () => undefined),
      userHasRolAccion: jest.fn(async () => false),
    }
    // DEALER_REL activo para los dos; RESTRICTION_DEALER_V2 deja el 86 y no el 665.
    const db = {
      query: jest.fn(async (sql: string, params: unknown[] = []) => {
        if (sql.includes('FROM DEALER_REL')) return [{ ok: 1 }]
        if (sql.includes('RESTRICTION_DEALER_V2')) return [{ ok: params[1] === 665 ? 0 : 1 }]
        return []
      }),
    }
    const service = new ReconciliationService(repository as any, permissions as any, db as any)
    const out = await service.items(restricted, 17305, {})
    expect(out.total).toBe(110)
    expect(out.results[0]).toMatchObject({ invoiceNumber: 'NPP1', woNumber: 'WO1' })
    expect(out.results[1]).toMatchObject({ invoiceNumber: '', woNumber: null, services: null, total: 55, outOfScope: true })
  })
})
