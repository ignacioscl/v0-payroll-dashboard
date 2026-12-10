import { QueryFailedError } from 'typeorm'

import type { ScheduleBillingRun } from '../../../features/schedule-billing-run/entity/schedule-billing-run.jobsentity'
import type { ScheduleBillingNight } from '../../../features/schedule-billing-night/entity/schedule-billing-night.jobsentity'
import type { ScheduleRuleRow } from '../../../features/srs-invoice-statement-schedule/service/invoice-statement-schedule.service'
import type { WoBatchCoreInput, WoBatchCoreResult } from '../../../features/srs-invoice-statement/service/wo-invoice-facade.service'
import type { JobContext, JobTrigger } from '../../../jobs/job.interface'
import { addDays, nyEpochSeconds, todayNy, usDate } from './schedule-billing-dates'
import { ScheduleBillingJob, summarySubject } from './schedule-billing.job'

/**
 * plans/plan-schedule-billing-v0, §12: el job con dobles (sin base). Lo que necesita la COPIA (invoices de verdad,
 * transacción, Lock Date, candado) va en `schedule-billing-integration.spec.ts`.
 */

// Fechas relativas a hoy en Nueva York (los timers falsos de jest no andan con este Node).
const TODAY = todayNy()
const DATE = addDays(TODAY, -5)
const SINCE = addDays(TODAY, -7)

function rule(id: number, patch: Partial<ScheduleRuleRow> = {}): ScheduleRuleRow {
  return {
    id,
    idDealerProvider: 232,
    idDealer: 500 + id,
    idDepartment: 492,
    idInvoiceService: 1001,
    idAuthor: 46,
    excecutionOrder: 1,
    excecutionDay: null,
    statementType: 2,
    statementSubtype: null,
    scheduleInterval: 1,
    hasIncludeZero: 0,
    idsStatusIncluded: null,
    invoiceServiceSelRel: null,
    emails: 'a@x.com,b@x.com',
    attachType: 1,
    createDate: '2025-01-10 10:00:00',
    inactivateDate: null,
    estado: 1,
    createdEpoch: nyEpochSeconds('2025-01-10', '10:00:00'),
    dealerName: `Dealer ${id}`,
    ...patch,
  } as ScheduleRuleRow
}

type Store = {
  rules: ScheduleRuleRow[]
  rows: Map<string, ScheduleBillingRun>
  nights: Map<string, ScheduleBillingNight>
  invoices: Array<{ id: number; idSchedule: number; dateFrom: string; dateTo: string; estado: number }>
}

function build(rules: ScheduleRuleRow[], core: (input: WoBatchCoreInput) => WoBatchCoreResult | Promise<WoBatchCoreResult>) {
  const store: Store = { rules, rows: new Map(), nights: new Map(), invoices: [] }
  let nextInvoice = 9000
  const key = (id: number, d: string) => `${id}|${d}`
  const schedules = {
    listOrdered: jest.fn(async (estado: number, ids?: number[]) =>
      store.rules.filter((r) => r.estado === estado && (!ids || ids.includes(r.id))),
    ),
    selectedServices: jest.fn(async () => []),
  }
  const runs = {
    get: jest.fn(async (id: number, d: string) => {
      const r = store.rows.get(key(id, d))
      return r ? { ...r } : null
    }),
    save: jest.fn(async (row: ScheduleBillingRun) => {
      const saved = { ...(store.rows.get(key(row.idSchedule, row.runDate)) ?? {}), ...row } as ScheduleBillingRun
      store.rows.set(key(row.idSchedule, row.runDate), saved)
      return { ...saved }
    }),
  }
  const nights = {
    get: jest.fn(async (d: string) => store.nights.get(d) ?? null),
    setStatus: jest.fn(async (n: ScheduleBillingNight, status: ScheduleBillingNight['status'], patch: any = {}) => {
      n.status = status
      if (patch.idJobRun !== undefined) n.idJobRun = patch.idJobRun
      store.nights.set(n.runDate, n)
      return n
    }),
  }
  const facade = {
    generateBatchCore: jest.fn(async (input: WoBatchCoreInput) => {
      const out = await core(input)
      if (out.kind === 'generated') {
        for (const inv of out.invoices) {
          store.invoices.push({
            id: inv.id,
            idSchedule: input.idSchedule!,
            dateFrom: inv.dateFrom,
            dateTo: inv.dateTo,
            estado: 1,
          })
        }
      }
      return out
    }),
  }
  const statements = {
    listBySchedulePeriod: jest.fn(async (id: number, from: string, to: string, opts: { includeDeleted: boolean }) =>
      store.invoices
        .filter((i) => i.idSchedule === id && i.dateFrom === from && i.dateTo === to && (opts.includeDeleted || i.estado === 1))
        .map((i) => ({ id: i.id, fullNro: `A${i.id}`, estado: i.estado })),
    ),
    schedulesWithInvoicesBetween: jest.fn(async () => new Set<number>()),
  }
  const invRels = { countWorkOrders: jest.fn(async (ids: number[]) => ids.length * 2) }
  const inactiveDealers = new Set<number>()
  const woToBeBilled = {
    servicesOfDealer: jest.fn(async () => []),
    dealerRelActive: jest.fn(async (idDealer: number) => !inactiveDealers.has(idDealer)),
  }
  const php = { post: jest.fn() }
  const email = { send: jest.fn(async (_req: unknown) => ({ status: 'sent' })) }
  const job = new ScheduleBillingJob(
    schedules as any,
    runs as any,
    nights as any,
    facade as any,
    statements as any,
    invRels as any,
    woToBeBilled as any,
    php as any,
    email as any,
  )
  const gen = (n: number, input: WoBatchCoreInput): WoBatchCoreResult => ({
    kind: 'generated',
    workOrders: n,
    invoices: Array.from({ length: n }, () => ({
      id: nextInvoice++,
      fullNro: 'A',
      dateFrom: input.resolved.filter.dateFrom!,
      dateTo: input.resolved.filter.dateTo!,
    })),
  })
  return { job, store, schedules, runs, nights, facade, statements, php, email, gen, inactiveDealers }
}

function ctx(trigger: JobTrigger = 'cli', dryRun = false): JobContext & { lines: string[] } {
  const lines: string[] = []
  return {
    runId: 77,
    trigger,
    dryRun,
    force: false,
    lines,
    log: jest.fn(async (_level, message: string) => {
      lines.push(message)
    }),
  }
}

const ENV = {
  SCHEDULE_BILLING_SINCE: SINCE,
  SCHEDULE_BILLING_DELIVERY_ENABLED: 'true',
  NODE_ENV: 'production',
  SCHEDULE_BILLING_JOB_TOKEN: 'tok',
  SRS_API_URL: 'http://php.local',
  JOBS_DEV_FORCE: '',
  SCHEDULE_BILLING_SUMMARY_TO: 'juan@x.com',
}

describe('ScheduleBillingJob', () => {
  const saved: Record<string, string | undefined> = {}
  beforeEach(() => {
    for (const [k, v] of Object.entries(ENV)) {
      saved[k] = process.env[k]
      process.env[k] = v
    }
  })
  afterEach(() => {
    for (const k of Object.keys(ENV)) {
      if (saved[k] === undefined) delete process.env[k]
      else process.env[k] = saved[k]
    }
  })

  describe('corrida a mano (D13)', () => {
    it.each([
      ['hoy', TODAY, 'Only past nights'],
      ['futuro', addDays(TODAY, 1), 'Only past nights'],
      ['antes de SCHEDULE_BILLING_SINCE', addDays(SINCE, -1), 'billed by legacy'],
    ])('se rechaza una fecha de %s', async (_label, date, msg) => {
      const t = build([rule(1)], (i) => ({ kind: 'nothing' }))
      await expect(t.job.run({ date }, ctx('api'))).rejects.toThrow(msg)
      expect(t.facade.generateBatchCore).not.toHaveBeenCalled()
    })

    it.each(['pending', 'running'] as const)('se rechaza si la noche está %s (D18)', async (status) => {
      const t = build([rule(1)], () => ({ kind: 'nothing' }))
      t.store.nights.set(DATE, { runDate: DATE, status, requestedAt: '', finishedAt: null, idJobRun: null })
      await expect(t.job.run({ date: DATE }, ctx('api'))).rejects.toThrow(`is ${status}`)
    })

    it('`night` solo lo pone el cron', async () => {
      const t = build([rule(1)], () => ({ kind: 'nothing' }))
      await expect(t.job.run({ date: DATE, night: true }, ctx('api'))).rejects.toThrow('solo el cron')
    })
  })

  it('una regla bloqueada o salteada no frena las demás, y no tiene mail (D4, D6, D7)', async () => {
    const rules = [rule(1), rule(2), rule(3), rule(4)]
    const t = build(rules, (input) => {
      if (input.idSchedule === 1) return { kind: 'blocked' }
      if (input.idSchedule === 2) return { kind: 'no-dealer-rel' }
      if (input.idSchedule === 3) throw new Error('Unknown column x')
      return t.gen(1, input)
    })
    t.php.post.mockResolvedValue({ status: 'success', message: '', data: { invoices: 1, recipients: { 'a@x.com': 'sent', 'b@x.com': 'sent' } } })
    const res = await t.job.run({ date: DATE }, ctx())
    const row = (id: number) => t.store.rows.get(`${id}|${DATE}`)!
    expect(row(1)).toMatchObject({ status: 'blocked', mailStatus: null })
    expect(row(2)).toMatchObject({ status: 'skipped', mailStatus: null })
    expect(row(3)).toMatchObject({ status: 'failed', mailStatus: null, error: 'Unknown column x' })
    expect(row(4)).toMatchObject({ status: 'generated', mailStatus: 'sent', invoices: 1 })
    expect(t.php.post).toHaveBeenCalledTimes(1)
    expect(res).toMatchObject({ itemsTotal: 4, itemsFailed: 1, itemsChanged: 1, itemsSkipped: 2 })
  })

  it.each([1062, 1205, 1213])('error %i en una regla: se reintenta una vez, solo esa (D17)', async (errno) => {
    let calls = 0
    const t = build([rule(1), rule(2)], (input) => {
      if (input.idSchedule === 1) {
        calls++
        if (calls === 1) {
          const err = new QueryFailedError('q', [], new Error('x'))
          ;(err as unknown as { driverError: { errno: number } }).driverError = { errno }
          throw err
        }
      }
      return t.gen(1, input)
    })
    t.php.post.mockResolvedValue({ status: 'success', message: '', data: { invoices: 1, recipients: { 'a@x.com': 'sent' } } })
    await t.job.run({ date: DATE }, ctx())
    expect(t.facade.generateBatchCore).toHaveBeenCalledTimes(3)
    expect(t.store.rows.get(`1|${DATE}`)).toMatchObject({ status: 'generated' })
  })

  it('el segundo error seguido deja la regla failed y las demás corren', async () => {
    const t = build([rule(1), rule(2)], (input) => {
      if (input.idSchedule === 1) {
        const err = new QueryFailedError('q', [], new Error('Lock wait timeout'))
        ;(err as unknown as { driverError: { errno: number } }).driverError = { errno: 1205 }
        throw err
      }
      return t.gen(1, input)
    })
    t.php.post.mockResolvedValue({ status: 'success', message: '', data: { invoices: 1, recipients: { 'a@x.com': 'sent', 'b@x.com': 'sent' } } })
    const res = await t.job.run({ date: DATE }, ctx())
    expect(t.store.rows.get(`1|${DATE}`)).toMatchObject({ status: 'failed', mailStatus: null })
    expect(t.store.rows.get(`2|${DATE}`)).toMatchObject({ status: 'generated' })
    expect(res.itemsFailed).toBe(1)
  })

  it('una regla terminada no se vuelve a generar; sin fila pero con invoices de ese período (aun eliminadas), se reconstruye (D5)', async () => {
    const t = build([rule(1), rule(2)], (input) => t.gen(1, input))
    t.store.rows.set(`1|${DATE}`, { idSchedule: 1, runDate: DATE, status: 'nothing', mailStatus: 'sent' } as ScheduleBillingRun)
    t.store.invoices.push({ id: 5, idSchedule: 2, dateFrom: DATE, dateTo: DATE, estado: 0 })
    t.php.post.mockResolvedValue({ status: 'success', message: '', data: { invoices: 0, recipients: { 'a@x.com': 'sent', 'b@x.com': 'sent' } } })
    await t.job.run({ date: DATE }, ctx())
    expect(t.facade.generateBatchCore).not.toHaveBeenCalled()
    expect(t.store.rows.get(`2|${DATE}`)).toMatchObject({ status: 'generated', invoices: 0, mailStatus: 'sent' })
  })

  it('dryRun no escribe nada de negocio ni el registro, y no pide mails', async () => {
    const t = build([rule(1)], () => ({ kind: 'planned', invoices: 2, workOrders: 3 }))
    const res = await t.job.run({ date: DATE }, ctx('cli', true))
    expect(t.facade.generateBatchCore).toHaveBeenCalledWith(expect.objectContaining({ dryRun: true }))
    expect(t.runs.save).not.toHaveBeenCalled()
    expect(t.php.post).not.toHaveBeenCalled()
    expect(t.email.send).not.toHaveBeenCalled()
    expect(res.itemsChanged).toBe(1)
  })

  it('el autor, la regla y el corte de las 23:55 llegan al núcleo (D1, D12)', async () => {
    const t = build([rule(1, { idAuthor: 999 })], () => ({ kind: 'nothing' }))
    t.php.post.mockResolvedValue({ status: 'success', message: '', data: { invoices: 0, recipients: {} } })
    await t.job.run({ date: DATE }, ctx())
    const input = t.facade.generateBatchCore.mock.calls[0][0] as WoBatchCoreInput
    expect(input).toMatchObject({ idAuthor: 999, idSchedule: 1 })
    expect(input.resolved.filter).toMatchObject({ idDealerProvider: 232, idDealer: 501, fechaAltaBefore: `${DATE} 23:55:00` })
  })

  describe('el mail (D6, D10)', () => {
    it('sin SCHEDULE_BILLING_DELIVERY_ENABLED queda «suppressed» y no se llama al PHP', async () => {
      delete process.env.SCHEDULE_BILLING_DELIVERY_ENABLED
      process.env.JOBS_DEV_FORCE = 'true'
      const t = build([rule(1)], (i) => t.gen(1, i))
      await t.job.run({ date: DATE }, ctx())
      expect(t.php.post).not.toHaveBeenCalled()
      expect(t.store.rows.get(`1|${DATE}`)).toMatchObject({ mailStatus: 'suppressed' })
    })

    it('regla sin emails → no_recipients, sin pedido', async () => {
      const t = build([rule(1, { emails: null })], (i) => t.gen(1, i))
      await t.job.run({ date: DATE }, ctx())
      expect(t.php.post).not.toHaveBeenCalled()
      expect(t.store.rows.get(`1|${DATE}`)).toMatchObject({ mailStatus: 'no_recipients' })
    })

    it('«sending» se graba antes del pedido; después, sent', async () => {
      const t = build([rule(1)], (i) => t.gen(1, i))
      const seen: Array<string | null> = []
      t.php.post.mockImplementation(async () => {
        seen.push(t.store.rows.get(`1|${DATE}`)!.mailStatus)
        return { status: 'success', message: '', data: { invoices: 1, recipients: { 'a@x.com': 'sent', 'b@x.com': 'sent' } } }
      })
      await t.job.run({ date: DATE }, ctx())
      expect(seen).toEqual(['sending'])
      expect(t.store.rows.get(`1|${DATE}`)).toMatchObject({ mailStatus: 'sent' })
    })

    it('un no entregado → partial; la corrida siguiente manda solo a ese; lo dudoso no se reenvía', async () => {
      const t = build([rule(1, { emails: 'a@x.com,b@x.com,c@x.com' })], (i) => t.gen(1, i))
      t.php.post.mockResolvedValueOnce({
        status: 'success',
        message: '',
        data: { invoices: 1, recipients: { 'a@x.com': 'sent', 'b@x.com': 'not_delivered', 'c@x.com': 'doubtful' } },
      })
      const first = await t.job.run({ date: DATE }, ctx())
      expect(t.store.rows.get(`1|${DATE}`)).toMatchObject({ mailStatus: 'partial' })
      expect(first.itemsFailed).toBe(1)

      t.php.post.mockResolvedValueOnce({ status: 'success', message: '', data: { invoices: 1, recipients: { 'b@x.com': 'sent' } } })
      await t.job.run({ date: DATE }, ctx())
      expect(t.php.post.mock.calls[1][0].request.recipients).toEqual(['b@x.com'])
      expect(t.facade.generateBatchCore).toHaveBeenCalledTimes(1)
      // c sigue dudoso: no se reenvía solo.
      expect(t.store.rows.get(`1|${DATE}`)).toMatchObject({ mailStatus: 'partial' })
      await t.job.run({ date: DATE }, ctx())
      expect(t.php.post).toHaveBeenCalledTimes(2)
    })

    it('sin respuesta del PHP → unknown, y la corrida siguiente no lo manda', async () => {
      const t = build([rule(1)], (i) => t.gen(1, i))
      t.php.post.mockRejectedValueOnce(new Error('el PHP tardó demasiado en responder'))
      await t.job.run({ date: DATE }, ctx())
      expect(t.store.rows.get(`1|${DATE}`)).toMatchObject({ mailStatus: 'unknown' })
      await t.job.run({ date: DATE }, ctx())
      expect(t.php.post).toHaveBeenCalledTimes(1)
    })

    it('una fila que quedó en «sending» pasa a unknown y no se manda', async () => {
      const t = build([rule(1)], (i) => t.gen(1, i))
      t.store.rows.set(`1|${DATE}`, { idSchedule: 1, runDate: DATE, status: 'generated', mailStatus: 'sending', mailResult: null } as ScheduleBillingRun)
      await t.job.run({ date: DATE }, ctx())
      expect(t.store.rows.get(`1|${DATE}`)).toMatchObject({ mailStatus: 'unknown' })
      expect(t.php.post).not.toHaveBeenCalled()
    })

    it('un sent no se repite aunque la corrida vuelva a pasar (reintento del runner)', async () => {
      const t = build([rule(1)], (i) => t.gen(1, i))
      t.php.post.mockResolvedValue({ status: 'success', message: '', data: { invoices: 1, recipients: { 'a@x.com': 'sent', 'b@x.com': 'sent' } } })
      await t.job.run({ date: DATE }, ctx())
      await t.job.run({ date: DATE }, ctx())
      expect(t.php.post).toHaveBeenCalledTimes(1)
    })

    it('el PHP rechaza el pedido antes de mandar → queda pending y se reintenta la próxima', async () => {
      const t = build([rule(1)], (i) => t.gen(1, i))
      t.php.post.mockResolvedValueOnce({ status: 'fail', message: 'Unauthorized', data: null })
      const res = await t.job.run({ date: DATE }, ctx())
      expect(t.store.rows.get(`1|${DATE}`)).toMatchObject({ mailStatus: 'pending', error: 'PHP: Unauthorized' })
      expect(res.itemsFailed).toBe(1)
    })
  })

  describe('resend (D13)', () => {
    const row = (mailStatus: ScheduleBillingRun['mailStatus'], status: ScheduleBillingRun['status'] = 'generated') =>
      ({ idSchedule: 1, runDate: DATE, status, mailStatus, mailResult: JSON.stringify({ 'a@x.com': 'doubtful', 'b@x.com': 'sent' }) }) as ScheduleBillingRun

    it('solo por CLI, una regla, destinatarios de la regla; manda solo a esos y no genera', async () => {
      const t = build([rule(1)], (i) => t.gen(1, i))
      t.store.rows.set(`1|${DATE}`, row('unknown'))
      t.php.post.mockResolvedValue({ status: 'success', message: '', data: { invoices: 1, recipients: { 'a@x.com': 'sent' } } })
      await t.job.run({ date: DATE, mode: 'resend', scheduleIds: [1], recipients: ['a@x.com'] }, ctx('cli'))
      expect(t.facade.generateBatchCore).not.toHaveBeenCalled()
      expect(t.php.post.mock.calls[0][0].request.recipients).toEqual(['a@x.com'])
      expect(t.store.rows.get(`1|${DATE}`)).toMatchObject({ mailStatus: 'sent' })
    })

    it('se rechaza desde la API, con una dirección ajena, o para una regla bloqueada / salteada', async () => {
      const t = build([rule(1)], (i) => t.gen(1, i))
      t.store.rows.set(`1|${DATE}`, row('unknown'))
      await expect(t.job.run({ date: DATE, mode: 'resend', scheduleIds: [1], recipients: ['a@x.com'] }, ctx('api'))).rejects.toThrow('CLI only')
      await expect(t.job.run({ date: DATE, mode: 'resend', scheduleIds: [1], recipients: ['z@x.com'] }, ctx('cli'))).rejects.toThrow('Not in the schedule emails')
      t.store.rows.set(`1|${DATE}`, row(null, 'skipped'))
      await expect(t.job.run({ date: DATE, mode: 'resend', scheduleIds: [1], recipients: ['a@x.com'] }, ctx('cli'))).rejects.toThrow('has no mail')
      expect(t.php.post).not.toHaveBeenCalled()
    })
  })

  describe('revisión de código de la etapa 1', () => {
    const allSent = { status: 'success', message: '', data: { invoices: 1, recipients: { 'a@x.com': 'sent', 'b@x.com': 'sent' } } }

    it.each(['blocked', 'failed', 'skipped'] as const)(
      'con una fila «%s» y invoices de ese período (aun eliminadas) no se genera: se reconstruye (D5)',
      async (status) => {
        const t = build([rule(1)], (i) => t.gen(1, i))
        t.store.rows.set(`1|${DATE}`, { idSchedule: 1, runDate: DATE, status, mailStatus: null, mailResult: null } as ScheduleBillingRun)
        t.store.invoices.push({ id: 5, idSchedule: 1, dateFrom: DATE, dateTo: DATE, estado: 0 })
        t.php.post.mockResolvedValue({ ...allSent, data: { ...allSent.data, invoices: 0 } })
        await t.job.run({ date: DATE }, ctx())
        expect(t.facade.generateBatchCore).not.toHaveBeenCalled()
        expect(t.store.rows.get(`1|${DATE}`)).toMatchObject({ status: 'generated', invoices: 0, error: null })
      },
    )

    it('una dirección repetida en la regla se intenta una sola vez', async () => {
      const t = build([rule(1, { emails: 'a@x.com, A@x.com ,b@x.com,a@x.com' })], (i) => t.gen(1, i))
      const marked: string[] = []
      t.php.post.mockImplementation(async () => {
        marked.push(...Object.keys(JSON.parse(t.store.rows.get(`1|${DATE}`)!.mailResult!)))
        return allSent
      })
      await t.job.run({ date: DATE }, ctx())
      expect(marked).toEqual(['a@x.com', 'b@x.com'])
      expect(t.store.rows.get(`1|${DATE}`)).toMatchObject({ mailStatus: 'sent' })
    })

    it('resend con dryRun en el payload se rechaza antes de grabar o pedir nada', async () => {
      const t = build([rule(1)], (i) => t.gen(1, i))
      t.store.rows.set(`1|${DATE}`, { idSchedule: 1, runDate: DATE, status: 'generated', mailStatus: 'unknown', mailResult: null } as ScheduleBillingRun)
      await expect(
        t.job.run({ date: DATE, mode: 'resend', scheduleIds: [1], recipients: ['a@x.com'], dryRun: true }, ctx('cli')),
      ).rejects.toThrow('no dryRun')
      expect(t.runs.save).not.toHaveBeenCalled()
      expect(t.php.post).not.toHaveBeenCalled()
    })

    it('sin respuesta para A y B, resend solo a A deja a B dudoso (partial), no sent', async () => {
      const t = build([rule(1)], (i) => t.gen(1, i))
      t.php.post.mockRejectedValueOnce(new Error('el PHP tardó demasiado en responder'))
      await t.job.run({ date: DATE }, ctx())
      expect(t.store.rows.get(`1|${DATE}`)).toMatchObject({ mailStatus: 'unknown' })
      expect(JSON.parse(t.store.rows.get(`1|${DATE}`)!.mailResult!)).toEqual({ 'a@x.com': 'doubtful', 'b@x.com': 'doubtful' })

      t.php.post.mockResolvedValueOnce({ status: 'success', message: '', data: { invoices: 1, recipients: { 'a@x.com': 'sent' } } })
      const res = await t.job.run({ date: DATE, mode: 'resend', scheduleIds: [1], recipients: ['A@X.com'] }, ctx('cli'))
      expect(t.php.post.mock.calls[1][0].request.recipients).toEqual(['a@x.com'])
      expect(t.store.rows.get(`1|${DATE}`)).toMatchObject({ mailStatus: 'partial' })
      expect(JSON.parse(t.store.rows.get(`1|${DATE}`)!.mailResult!)).toEqual({ 'a@x.com': 'sent', 'b@x.com': 'doubtful' })
      expect(res.itemsFailed).toBe(1)
    })

    it('resend no repite a un destinatario ya enviado si las invoices no cambiaron', async () => {
      const t = build([rule(1)], (i) => t.gen(1, i))
      t.php.post.mockResolvedValue(allSent)
      await t.job.run({ date: DATE }, ctx())
      expect(t.store.rows.get(`1|${DATE}`)).toMatchObject({ mailStatus: 'sent' })
      await expect(
        t.job.run({ date: DATE, mode: 'resend', scheduleIds: [1], recipients: ['a@x.com'] }, ctx('cli')),
      ).rejects.toThrow('Already sent with these invoices')
      expect(t.php.post).toHaveBeenCalledTimes(1)

      // Con una invoice nueva de ese período sí, una vez.
      t.store.invoices.push({ id: 7777, idSchedule: 1, dateFrom: DATE, dateTo: DATE, estado: 1 })
      await t.job.run({ date: DATE, mode: 'resend', scheduleIds: [1], recipients: ['a@x.com'] }, ctx('cli'))
      expect(t.php.post).toHaveBeenCalledTimes(2)
      await expect(
        t.job.run({ date: DATE, mode: 'resend', scheduleIds: [1], recipients: ['a@x.com'] }, ctx('cli')),
      ).rejects.toThrow('Already sent with these invoices')
    })

    it('un dealer que salió de la empresa después de generar no recibe el mail; resend se rechaza (D7)', async () => {
      const t = build([rule(1)], (i) => t.gen(1, i))
      t.inactiveDealers.add(501)
      const res = await t.job.run({ date: DATE }, ctx())
      expect(t.php.post).not.toHaveBeenCalled()
      expect(t.store.rows.get(`1|${DATE}`)).toMatchObject({ status: 'generated', mailStatus: 'pending' })
      expect(res.itemsFailed).toBe(0)
      expect((t.email.send.mock.calls[0][0] as any).text).toContain('no longer active for the company')

      t.store.rows.get(`1|${DATE}`)!.mailStatus = 'unknown'
      await expect(
        t.job.run({ date: DATE, mode: 'resend', scheduleIds: [1], recipients: ['a@x.com'] }, ctx('cli')),
      ).rejects.toThrow('no longer active')
      expect(t.php.post).not.toHaveBeenCalled()
    })

    it('si falla la lectura de los servicios de una regla, las demás corren y la noche se cierra', async () => {
      const t = build([rule(1, { statementType: 4 }), rule(2)], (i) => t.gen(1, i))
      t.schedules.selectedServices.mockRejectedValueOnce(new Error('ECONNREFUSED'))
      t.store.nights.set(DATE, { runDate: DATE, status: 'pending', requestedAt: '', finishedAt: null, idJobRun: null })
      t.php.post.mockResolvedValue(allSent)
      const res = await t.job.run({ date: DATE, night: true }, ctx('cron'))
      expect(t.store.rows.get(`2|${DATE}`)).toMatchObject({ status: 'generated', mailStatus: 'sent' })
      expect(t.store.nights.get(DATE)).toMatchObject({ status: 'done' })
      expect(res).toMatchObject({ itemsTotal: 2, itemsFailed: 1 })
    })

    it('una entrega recuperada de «sending» marca la corrida fallida; las direcciones descartadas van al resumen', async () => {
      const t = build([rule(1), rule(2, { emails: ' bad@, c@x.com' })], (i) => t.gen(1, i))
      t.store.rows.set(`1|${DATE}`, { idSchedule: 1, runDate: DATE, status: 'generated', mailStatus: 'sending', mailResult: null } as ScheduleBillingRun)
      t.php.post.mockResolvedValue({ status: 'success', message: '', data: { invoices: 1, recipients: { 'bad@': 'discarded', 'c@x.com': 'sent' } } })
      const res = await t.job.run({ date: DATE }, ctx())
      expect(t.store.rows.get(`1|${DATE}`)).toMatchObject({ mailStatus: 'unknown' })
      expect(res.itemsFailed).toBe(1)
      const text = (t.email.send.mock.calls[0][0] as any).text as string
      expect(text).toContain('Schedule #1 (Dealer 1): mail unknown')
      expect(text).toContain('invalid address, not sent: bad@')
    })
  })

  describe('la noche (D18)', () => {
    it('solo la corrida nocturna mueve la noche: running con su corrida y después done', async () => {
      const t = build([rule(1)], () => ({ kind: 'nothing' }))
      t.store.nights.set(DATE, { runDate: DATE, status: 'pending', requestedAt: '', finishedAt: null, idJobRun: null })
      t.php.post.mockResolvedValue({ status: 'success', message: '', data: { invoices: 0, recipients: {} } })
      await t.job.run({ date: DATE, night: true }, ctx('cron'))
      expect(t.nights.setStatus.mock.calls.map((c) => c[1])).toEqual(['running', 'done'])
      expect(t.store.nights.get(DATE)).toMatchObject({ status: 'done', idJobRun: 77 })
    })

    it('una corrida a mano con scheduleIds o dryRun no la toca', async () => {
      const t = build([rule(1)], () => ({ kind: 'nothing' }))
      t.store.nights.set(DATE, { runDate: DATE, status: 'done', requestedAt: '', finishedAt: null, idJobRun: 1 })
      t.php.post.mockResolvedValue({ status: 'success', message: '', data: { invoices: 0, recipients: {} } })
      await t.job.run({ date: DATE, scheduleIds: [1] }, ctx('cli'))
      await t.job.run({ date: DATE }, ctx('cli', true))
      expect(t.nights.setStatus).not.toHaveBeenCalled()
    })

    it('una noche ya hecha o perdida no vuelve a correr', async () => {
      const t = build([rule(1)], () => ({ kind: 'nothing' }))
      t.store.nights.set(DATE, { runDate: DATE, status: 'done', requestedAt: '', finishedAt: null, idJobRun: 1 })
      await t.job.run({ date: DATE, night: true }, ctx('cron'))
      expect(t.facade.generateBatchCore).not.toHaveBeenCalled()
    })
  })

  it('resumen a Juan con el prefijo [SRS jobs] (D16, §7)', async () => {
    const t = build([rule(1), rule(2)], (input) => (input.idSchedule === 1 ? t.gen(2, input) : { kind: 'blocked' }))
    t.php.post.mockResolvedValue({ status: 'success', message: '', data: { invoices: 2, recipients: { 'a@x.com': 'sent', 'b@x.com': 'sent' } } })
    await t.job.run({ date: DATE }, ctx())
    const sent = t.email.send.mock.calls[0][0] as any
    expect(sent).toMatchObject({
      audience: 'internal',
      to: 'juan@x.com',
      subject: `[SRS jobs] Schedule Billing ${usDate(DATE)}: 2 rules, 2 invoices`,
    })
    expect(sent.text).toContain('Schedule #2 (Dealer 2): blocked by Lock Date')
    expect(summarySubject('2026-12-03', [{ invoicesNew: 1, failed: true }])).toBe(
      '[SRS jobs] Schedule Billing 12/03/2026: 1 rules, 1 invoices, 1 failed',
    )
  })
})
