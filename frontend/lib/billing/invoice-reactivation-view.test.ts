import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

import { translate } from '@/lib/i18n/messages'
import { isExternalUser } from '@/lib/auth/payroll-access'
import { canReactivateInvoice, ROL_ACCION_INVOICE_DELETE, ROL_ACCION_INVOICE_REACTIVATE } from '@/lib/auth/billing-permissions'
import type { InvoiceDifferenceKind, InvoiceReactivation } from '@/lib/srs-invoice-reactivation-api'
import { blockedText, changeLabel, lastEditedText, parseReactivatedLog, reactivationNotices } from './invoice-reactivation-view'
import { invoiceNumberText } from './invoice-number-text'

/** Qué dice el cuadro de Reactivate invoice (plans/plan-reactivar-invoice, T3). */

const en = (key: string, params?: Record<string, string | number>) => translate('en', key, params)
const es = (key: string, params?: Record<string, string | number>) => translate('es', key, params)

const review = (patch: Partial<InvoiceReactivation> = {}): InvoiceReactivation => ({
  idStatement: 1,
  fullNro: 'LM11831',
  statementType: 2,
  total: 246,
  canReactivate: true,
  revision: 'x',
  reason: null,
  workOrders: [],
  punches: [],
  deletedAt: '2026-12-20 10:00:00',
  snapshot: true,
  comparable: true,
  differences: [],
  totalBefore: 246,
  editedSince: [],
  changedPunches: null,
  sameGenerics: [],
  hasPayment: false,
  ...patch,
})
const wo = { wo: 'W1', service: 'S', invoice: 'I2' }
const punch = { idEmployeeWork: 1, employee: 'E', punchDate: '2026-12-01', invoice: 'I2' }

describe('quién y cuándo editó', () => {
  const edited = { at: '2026-12-27 11:28:07', by: 'Yarelis del Carmen Leal Sanchez' }
  it('en inglés y en castellano', () => {
    expect(lastEditedText(edited, en)).toBe('Last edited 12/27/2026 11:28 AM by Yarelis del Carmen Leal Sanchez')
    expect(lastEditedText(edited, es)).toBe('Última edición: 12/27/2026 11:28 AM, Yarelis del Carmen Leal Sanchez')
  })
  it('sin registro: nada', () => expect(lastEditedText(null, en)).toBeNull())
})

describe('el detalle de «Invoice reactivated» en el log', () => {
  const differences = [{ item: 'HGO4362', change: 'TOTAL', before: '$1.00', now: '$2.00', edited: null }]
  it('lo lee', () => {
    const saved = JSON.stringify(JSON.stringify({ kind: 'invoice_reactivated', differences, more: 3 }))
    expect(parseReactivatedLog(saved)).toEqual({ differences, more: 3 })
  })
  it.each([[null], [undefined], ['no es json'], ['"hola"'], ['{"items":[]}'], [{ items: [] }]])('lo demás no es suyo: %j', (value) => {
    expect(parseReactivatedLog(value)).toBeNull()
  })
})

describe('avisos', () => {
  it('idéntica: ninguno', () => expect(reactivationNotices(review(), en)).toEqual([]))

  it('ponchadas corregidas: vuelve con el total viejo, y qué hacer para cobrar el nuevo', () => {
    const changed = { count: 2, saved: 1131.03, today: 1368.63 }
    expect(reactivationNotices(review({ changedPunches: changed }), en)).toEqual([
      {
        title: 'This invoice comes back with its old total: $1,131.03.',
        text: "The hours or rates of 2 punches were corrected later. To bill the new total, $1,368.63, don't reactivate it: create a new invoice.",
      },
    ])
    expect(reactivationNotices(review({ changedPunches: changed }), es)[0]).toEqual({
      title: 'Esta factura vuelve con su total viejo: $1,131.03.',
      text: 'Después se corrigieron las horas o tarifas de 2 ponchadas. Para cobrar el total nuevo, $1,368.63, no la reactives: hacé una factura nueva.',
    })
  })

  it('una sola ponchada y sin tarifa de hoy: no muestra un total que no se sabe', () => {
    expect(reactivationNotices(review({ changedPunches: { count: 1, saved: 10, today: null } }), en)[0].text).toBe(
      "The hours or rate of 1 punch were corrected later. To bill today's hours and rates, don't reactivate it: create a new invoice.",
    )
  })

  it('sin foto: que no se puede comparar, y las WO editadas', () => {
    const old = { snapshot: false, comparable: false }
    expect(reactivationNotices(review(old), en)).toEqual([
      { text: "There is no record of this invoice's prices when it was deleted, so they can't be compared." },
    ])
    const editedSince = [{ wo: 'A', date: 'd', by: 'x' }, { wo: 'B', date: 'd', by: 'x' }]
    expect(reactivationNotices(review({ ...old, editedSince }), en)[0].text).toMatch(/compared\. Work orders edited since then: A, B\.$/)
  })

  it('sin fecha de eliminación, un solo aviso; con cobro, se dice', () => {
    expect(reactivationNotices(review({ snapshot: false, comparable: false, deletedAt: null, hasPayment: true }), es)).toEqual([
      { text: 'Tiene un pago registrado, y lo conserva.' },
      { text: 'No hay registro de cuándo se eliminó esta factura, así que no se puede mostrar qué cambió desde entonces.' },
    ])
  })

  it('otra Generic igual', () => {
    expect(reactivationNotices(review({ sameGenerics: [{ invoice: 'NPH909', total: 2500 }] }), en)[0].text).toContain('NPH909')
  })
})

describe('el número abajo del título', () => {
  it('dice que es una invoice, sin repetir el #', () => {
    expect(invoiceNumberText('3561', en)).toBe('Invoice #3561')
    expect(invoiceNumberText('#120', en)).toBe('Invoice #120')
    expect(invoiceNumberText('3561', es)).toBe('Factura #3561')
  })
})

describe('por qué no se puede', () => {
  it.each([
    [{ reason: 'ALREADY_INVOICED', workOrders: [wo, wo] }, "These work orders are already on another active invoice, so invoice #LM11831 can't be reactivated."],
    [{ reason: 'ALREADY_INVOICED', workOrders: [wo] }, "This work order is already on another active invoice, so invoice #LM11831 can't be reactivated."],
    [{ reason: 'ALREADY_INVOICED', punches: [punch, punch] }, "These punches are already on another active invoice, so invoice #LM11831 can't be reactivated."],
    [{ reason: 'ALREADY_INVOICED', punches: [punch] }, "This punch is already on another active invoice, so invoice #LM11831 can't be reactivated."],
    [{ reason: 'NOTHING_LEFT' }, 'There is nothing left to bill on invoice #LM11831.'],
    [{ reason: 'WO_CHANGED' }, 'The work order of invoice #LM11831 now has services that are not on this invoice. Bill it again from WO to be Billed.'],
    [
      { reason: 'PUNCHES_CORRECTED', total: 1131.03, changedPunches: { count: 2, saved: 1131.03, today: 1368.63 } },
      "The hours of its punches were corrected after this invoice was created, so it can't come back with its old total, $1,131.03. To bill the new total, $1,368.63, create a new invoice.",
    ],
    [
      { reason: 'PUNCHES_CORRECTED', total: 10, changedPunches: { count: 1, saved: 10, today: null } },
      "The hours of its punches were corrected after this invoice was created, so it can't come back with its old total, $10.00. To bill today's hours, create a new invoice.",
    ],
    [{ reason: 'LOCK_DATE' }, "The dates of invoice #LM11831 are locked by the dealer's Lock Date."],
    [{ reason: 'DEALER_INACTIVE' }, 'This dealer is no longer active for your company.'],
    [{ reason: 'ALREADY_ACTIVE' }, 'Invoice #LM11831 is already active.'],
  ] as Array<[Partial<InvoiceReactivation>, string]>)('%j', (patch, text) => {
    expect(blockedText(review({ canReactivate: false, ...patch }), en)).toBe(text)
  })
})

// Dentro de la imagen de Docker del front no está el back: el control corre en el gate local (pnpm run gate).
const DTO = fileURLToPath(new URL('../../../backend/src/features/srs-invoice-statement/dto/invoice-reactivation.dto.ts', import.meta.url))

describe('textos y permiso', () => {
  it.skipIf(!existsSync(DTO))('cada tipo de cambio tiene su rótulo en los dos idiomas', () => {
    const dto = readFileSync(DTO, 'utf8')
    const kinds = [...dto.split('export type DifferenceKind =')[1].split('\n\n')[0].matchAll(/'([A-Z_]+)'/g)].map((m) => m[1])
    expect(kinds).toHaveLength(25)
    for (const kind of kinds) {
      for (const t of [en, es]) expect(changeLabel(kind as InvoiceDifferenceKind, t)).not.toMatch(/^$|^invoices\./)
    }
  })

  it('ningún texto del cuadro queda sin traducir', () => {
    const source = readFileSync(fileURLToPath(new URL('../../components/billing/invoice-reactivate-dialog.tsx', import.meta.url)), 'utf8')
    const keys = [...source.matchAll(/'((?:invoices|common)\.[A-Za-z.]+)'/g)].map((m) => m[1])
    expect(keys.length).toBeGreaterThan(15)
    for (const key of keys) for (const t of [en, es]) expect(t(key)).not.toBe(key)
  })

  it('externo es lo que dice `isExternalSession`, aunque `isCompanyTypeCompany` diga lo contrario', () => {
    const user = (isCompanyTypeCompany: boolean, isExternalSession?: boolean) => ({ isCompanyTypeCompany, isExternalSession }) as never
    expect(isExternalUser(user(true, false))).toBe(false)
    expect(isExternalUser(user(false, true))).toBe(true)
    expect(isExternalUser(user(true))).toBe(true)
    expect(isExternalUser(null)).toBe(false)
  })

  it('pide su propio permiso: «Delete Invoice» no alcanza', () => {
    expect(canReactivateInvoice((id) => id === ROL_ACCION_INVOICE_DELETE, false)).toBe(false)
    expect(canReactivateInvoice((id) => id === ROL_ACCION_INVOICE_REACTIVATE, false)).toBe(true)
    expect(canReactivateInvoice(() => false, true)).toBe(true)
  })
})
