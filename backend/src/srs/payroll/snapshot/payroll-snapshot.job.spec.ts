/**
 * El job del snapshot con los pedidos de recálculo de legacy (plans/plan-piecework-desde-fecha T6 y T7: «Nest (T6)», (i)
 * y (t)), con dobles: sin base. Hoy es 2026-12-01 en Nueva York: corte 2026-11-30 (hoy − 1, versión 3), ventana de la
 * noche desde 2026-06-30, se recalculan siempre los pay periods que terminan desde el 2026-11-01. La empresa es quincenal (1–15 y 16–fin).
 *
 * Las expenses Piecework se simulan con una fila (una WO de la expense) y la regla real (`decideRow`): el recálculo de
 * un período la mueve o la deja según la ventana que le pasa el job, y si el período falla su transacción se vuelve atrás.
 */
import { decideRow, LiveWindow, periodContaining } from '../../../features/srs-expense/rules/expense-piecework-recalc'
import { JobRunnerService } from '../../../jobs/job-runner.service'
import type { JobContext } from '../../../jobs/job.interface'
import { addDays, coveredThrough } from './payroll-dates'
import { periodFingerprint, ProviderFingerprintSource } from './payroll-fingerprint.repository'
import { CALC_VERSION, PAYROLL_SNAPSHOT_JOB, PayrollSnapshotJob } from './payroll-snapshot.job'
import type { PayrollPeriod, PayrollProviderConfig } from './payroll-snapshot.types'

const CORTE = '2026-11-30'
const PROVIDER: PayrollProviderConfig = { idContratista: 79, paymentMethod: 2, firstDayWeek: 0, payrollTaxPct: 0 }
const OTHER: PayrollProviderConfig = { idContratista: 188, paymentMethod: 2, firstDayWeek: 0, payrollTaxPct: 0 }
const NIGHT = { from: '2026-06-30', to: CORTE }

const febA = { desde: '2026-02-01', hasta: '2026-02-15' }
const aprA = { desde: '2026-04-01', hasta: '2026-04-15' }
const aprB = { desde: '2026-04-16', hasta: '2026-04-30' }
const novA = { desde: '2026-11-01', hasta: '2026-11-15' }
const novB = { desde: '2026-11-16', hasta: '2026-11-30' }

const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate()
const pad = (n: number) => String(n).padStart(2, '0')

/** Quincenas (1–15 y 16–fin) que tocan algún día de [desde, hasta], como TTK_DATE_GROUP_REPORT con payment_method 2. */
function semiMonthly(desde: string, hasta: string): PayrollPeriod[] {
  const out: PayrollPeriod[] = []
  let [y, m] = desde.split('-').map(Number)
  for (;;) {
    const ym = `${y}-${pad(m)}`
    for (const p of [
      { desde: `${ym}-01`, hasta: `${ym}-15` },
      { desde: `${ym}-16`, hasta: `${ym}-${pad(lastDay(y, m))}` },
    ]) {
      if (p.hasta >= desde && p.desde <= hasta) out.push(p)
    }
    if (`${ym}-01` > hasta) break
    m++
    if (m === 13) {
      m = 1
      y++
    }
  }
  return out
}

const emptySource: ProviderFingerprintSource = {
  punchByDay: new Map(),
  woByDay: new Map(),
  rels: { n: 0, x: 0 },
  users: { n: 0, x: 0 },
  dealers: { n: 0, x: 0 },
  config: '2|0|0',
}

interface FakeRequest {
  id: number
  idContratista: number
  desde: string
  hasta: string
  idUsuario: number
  origen: string
  doneAt: string | null
  idJobRun: number | null
}

/** Una fila de una expense Piecework de abril (una WO del vendor): dónde quedó contada y la WO hoy. */
interface ExpenseRow {
  row: { workDate: string; amount: string }
  wo: { workDate: string; piecework: string }
}

function build(opts: { requests?: Omit<FakeRequest, 'doneAt' | 'idJobRun' | 'idUsuario' | 'origen'>[]; expense?: ExpenseRow } = {}) {
  const requests: FakeRequest[] = (opts.requests ?? []).map((r) => ({ ...r, idUsuario: 76, origen: 'piecework_from_date', doneAt: null, idJobRun: null }))
  const failing = new Set<string>()
  const expense = opts.expense
  const windows: { desde: string; window: LiveWindow }[] = []

  const source = {
    getProvider: jest.fn(async (id: number) => [PROVIDER, OTHER].find((p) => p.idContratista === id) ?? null),
    listProviders: jest.fn(async () => [PROVIDER]),
    getPeriods: jest.fn(async (_p: PayrollProviderConfig, desde: string, hasta: string) => semiMonthly(desde, hasta)),
  }
  const fingerprints = { load: jest.fn(async () => emptySource) }
  // Todos los pay periods de 2026 con su huella al día: la noche solo rehace los de los últimos 30 días.
  const okStates = new Map(
    semiMonthly('2026-01-01', CORTE).map((p) => [
      p.desde,
      { status: 'ok', calcVersion: CALC_VERSION, fingerprint: periodFingerprint(emptySource, p, CORTE, CALC_VERSION) },
    ]),
  )
  const states = { mapByProvider: jest.fn(async () => okStates), save: jest.fn(async (s: unknown) => s) }

  // La expense: la regla real con la ventana que le pasa el job.
  const allPeriods = semiMonthly('2026-01-01', CORTE)
  const expensePeriods = [aprA, aprB]
  const pieceworkRecalc = {
    recalcPeriod: jest.fn(async (_p: PayrollProviderConfig, periodo: PayrollPeriod, window: LiveWindow) => {
      windows.push({ desde: periodo.desde, window })
      if (!expense) return 0
      const inP = (d: string) => d >= periodo.desde && d <= periodo.hasta
      if (!inP(expense.row.workDate) && !inP(expense.wo.workDate)) return 0
      const d = decideRow(periodContaining(expense.row.workDate, allPeriods), periodContaining(expense.wo.workDate, allPeriods), expensePeriods, window)
      if (d.kind === 'update') expense.row = { workDate: expense.wo.workDate, amount: expense.wo.piecework }
      if (d.kind === 'zero_in_origin') expense.row = { ...expense.row, amount: '0.00' }
      return 1
    }),
  }
  // Una transacción por período: si falla después de recalcular la expense, la expense vuelve a como estaba.
  const writer = {
    rewritePeriod: jest.fn(async (_id: number, desde: string, rows: unknown[], afterWrite?: () => Promise<unknown>) => {
      const before = expense ? { ...expense.row } : null
      try {
        if (afterWrite) await afterWrite()
        if (failing.has(desde)) throw new Error(`falla el período ${desde}`)
        return rows.length
      } catch (e) {
        if (expense && before) expense.row = before
        throw e
      }
    }),
  }
  const recalcRequests = {
    pending: jest.fn(async (id: number | null) => requests.filter((r) => r.doneAt === null && (id === null || r.idContratista === id))),
    markDone: jest.fn(async (ids: number[], at: string, run: number) => {
      let n = 0
      for (const r of requests) {
        if (ids.includes(r.id) && r.doneAt === null) {
          r.doneAt = at
          r.idJobRun = run
          n++
        }
      }
      return n
    }),
  }

  const job = new PayrollSnapshotJob(
    source as any,
    fingerprints as any,
    writer as any,
    states as any,
    pieceworkRecalc as any,
    recalcRequests as any,
  )
  jest.spyOn(job, 'computePeriod').mockResolvedValue([])

  const logs: { level: string; message: string; context?: Record<string, unknown> }[] = []
  const ctx = (runId: number, over: Partial<JobContext> = {}): JobContext => ({
    runId,
    trigger: 'cron',
    dryRun: false,
    force: false,
    log: async (level, message, context) => {
      logs.push({ level, message, context })
    },
    ...over,
  })
  const rewritten = () => writer.rewritePeriod.mock.calls.map((c) => c[1] as string)
  const savedStatus = (desde: string) =>
    states.save.mock.calls.map((c) => c[0] as { periodoDesde: string; status: string }).filter((s) => s.periodoDesde === desde).map((s) => s.status)

  return { job, ctx, requests, failing, windows, source, writer, states, recalcRequests, logs, rewritten, savedStatus, expense: () => expense }
}

/**
 * La corrida de la noche por el runner real (lock, JOB_RUN, alerta con dobles): así se ve el estado con que queda
 * guardada la corrida y si dispara `onFailed`, no solo el `JobResult` del job.
 */
async function runThroughRunner(t: ReturnType<typeof build>) {
  const qr = {
    connect: jest.fn().mockResolvedValue(undefined),
    release: jest.fn().mockResolvedValue(undefined),
    query: jest.fn().mockImplementation((sql: string) => Promise.resolve(sql.includes('GET_LOCK') ? [{ l: 1 }] : [{ r: 1 }])),
  }
  const ds = { createQueryRunner: () => qr, query: jest.fn() }
  const runs = {
    start: jest.fn().mockImplementation((r: object) => Promise.resolve({ ...r, id: 21 })),
    finish: jest.fn().mockImplementation((run: object, status: string, _res: unknown, error: string | null) =>
      Promise.resolve({ ...run, status, error }),
    ),
  }
  const logs = {
    append: jest.fn().mockImplementation(async (_runId: number, level: string, message: string, context?: Record<string, unknown>) => {
      t.logs.push({ level, message, context })
    }),
  }
  const alerts = { onFailed: jest.fn().mockResolvedValue(undefined) }
  const registry = { get: () => t.job }
  const runner = new JobRunnerService(registry as any, runs as any, logs as any, alerts as any, ds as any)
  const outcome = await runner.run(PAYROLL_SNAPSHOT_JOB, {}, 'cron')
  return { outcome, alerts, runs }
}

describe('PayrollSnapshotJob — pedidos de recálculo (T6)', () => {
  const env = { ...process.env }

  beforeAll(() => {
    jest.useFakeTimers({
      now: new Date('2026-12-01T15:00:00Z'),
      doNotFake: ['nextTick', 'setImmediate', 'setTimeout', 'setInterval', 'queueMicrotask', 'performance', 'hrtime'],
    })
    process.env.TTK_PRORATED_DAY_ID = '14479'
    process.env.PAYROLL_SNAPSHOT_FROM = '2026-01-01'
    delete process.env.PAYROLL_SNAPSHOT_CHECK_MONTHS
  })
  afterAll(() => {
    jest.useRealTimers()
    process.env = env
  })

  it('sin pedidos, igual que hoy: solo los períodos de la noche, con la ventana de la noche, y nada que marcar', async () => {
    const t = build()
    const result = await t.job.run({}, t.ctx(1))
    expect(t.rewritten()).toEqual([novA.desde, novB.desde])
    expect(t.windows.map((w) => w.window)).toEqual([[NIGHT], [NIGHT]])
    expect(t.recalcRequests.markDone).not.toHaveBeenCalled()
    expect(result.summary).not.toHaveProperty('recalcRequests')
    expect(result.itemsChanged).toBe(2)
    expect(result.itemsFailed).toBe(0)
  })

  it('una corrida a mano con rango o en dryRun no lee ni toca los pedidos', async () => {
    const t = build({ requests: [{ id: 1, idContratista: 79, ...aprA }] })
    await t.job.run({ desde: '2026-10-01', hasta: '2026-10-31' }, t.ctx(1, { force: true }))
    await t.job.run({}, t.ctx(2, { dryRun: true }))
    expect(t.recalcRequests.pending).not.toHaveBeenCalled()
    expect(t.rewritten()).not.toContain(aprA.desde)
    expect(t.requests[0].doneAt).toBeNull()
  })

  it('un pedido pendiente rehace su pay period con force, las expenses lo siguen y queda hecho', async () => {
    const t = build({ requests: [{ id: 1, idContratista: 79, ...aprA }] })
    const result = await t.job.run({}, t.ctx(7))
    // La huella de abril no cambió: sin el pedido, la noche no lo tocaría. Con el pedido se rehace igual (force).
    expect(t.rewritten()).toEqual([novA.desde, novB.desde, aprA.desde])
    expect(t.savedStatus(aprA.desde)).toEqual(['ok'])
    // Las expenses de ese período se recalculan con la ventana de toda la corrida: la noche ∪ el pedido; y los de la
    // noche también la usan (la lista se arma antes del primer período).
    const expected = [{ from: aprA.desde, to: aprA.hasta }, NIGHT]
    expect(t.windows.find((w) => w.desde === aprA.desde)?.window).toEqual(expected)
    expect(t.windows.find((w) => w.desde === novA.desde)?.window).toEqual(expected)
    expect(t.requests[0]).toMatchObject({ idJobRun: 7 })
    expect(t.requests[0].doneAt).toMatch(/^2026-12-01 15:00:\d\d$/)
    expect(result.summary?.recalcRequests).toEqual({ pending: 1, done: 1, leftPending: 0 })
    expect(t.logs.some((l) => l.message.includes(`${aprA.desde}..${aprA.hasta}`) && l.context?.motivo === 'pedido de recálculo')).toBe(true)
  })

  it('pedidos repetidos del mismo período, o de uno que la noche ya rehízo, corren una vez', async () => {
    const t = build({
      requests: [
        { id: 1, idContratista: 79, ...aprA },
        { id: 2, idContratista: 79, ...aprA },
        { id: 3, idContratista: 79, ...novA },
      ],
    })
    await t.job.run({}, t.ctx(3))
    expect(t.rewritten()).toEqual([novA.desde, novB.desde, aprA.desde])
    expect(t.requests.map((r) => r.idJobRun)).toEqual([3, 3, 3])
  })

  it('se recorta a PAYROLL_SNAPSHOT_FROM y al corte: lo de antes y lo que empieza después del corte no se rehace, y queda hecho', async () => {
    const t = build({
      requests: [
        { id: 1, idContratista: 79, desde: '2025-06-01', hasta: '2025-06-15' },
        { id: 2, idContratista: 79, desde: '2025-12-16', hasta: '2026-01-15' },
        { id: 3, idContratista: 79, desde: '2026-12-01', hasta: '2026-12-15' },
      ],
    })
    await t.job.run({}, t.ctx(4))
    expect(t.source.getPeriods).toHaveBeenCalledWith(PROVIDER, '2026-01-01', '2026-01-15')
    expect(t.source.getPeriods).not.toHaveBeenCalledWith(PROVIDER, '2025-06-01', expect.anything())
    expect(t.rewritten()).toEqual([novA.desde, novB.desde, '2026-01-01'])
    expect(t.requests.every((r) => r.idJobRun === 4)).toBe(true)
  })

  it('un período pedido que falla deja el pedido pendiente', async () => {
    const t = build({ requests: [{ id: 1, idContratista: 79, ...aprA }] })
    t.failing.add(aprA.desde)
    const result = await t.job.run({}, t.ctx(5))
    expect(t.savedStatus(aprA.desde)).toEqual(['failed'])
    expect(t.recalcRequests.markDone).not.toHaveBeenCalled()
    expect(t.requests[0].doneAt).toBeNull()
    expect(result.itemsFailed).toBe(1)
    expect(result.summary?.recalcRequests).toEqual({ pending: 1, done: 0, leftPending: 1 })
  })

  it('los pedidos de una empresa son un grupo: si uno falla no se marca ninguno; los de otra empresa sí', async () => {
    const t = build({
      requests: [
        { id: 1, idContratista: 79, ...febA },
        { id: 2, idContratista: 79, ...aprA },
        { id: 3, idContratista: 188, ...aprA },
      ],
    })
    t.failing.add(febA.desde)
    t.source.listProviders.mockResolvedValue([PROVIDER])
    await t.job.run({}, t.ctx(6))
    // abril de la 79 quedó bien, pero febrero falló: el grupo de la 79 entero sigue pendiente.
    expect(t.savedStatus(aprA.desde)).toContain('ok')
    // La 188 no estaba en la lista de empresas de la noche: entra por su pedido.
    expect(t.source.getProvider).toHaveBeenCalledWith(188)
    expect(t.requests.map((r) => r.idJobRun)).toEqual([null, null, 6])
  })

  it('no se pueden leer los pay periods pedidos: la corrida termina failed (con alerta) y el pedido queda pendiente', async () => {
    const t = build({ requests: [{ id: 1, idContratista: 79, ...aprA }] })
    // Falla solo la lectura de los pay periods del pedido; los de la noche se leen bien.
    t.source.getPeriods.mockImplementation(async (_p: PayrollProviderConfig, desde: string, hasta: string) => {
      if (desde === aprA.desde) throw new Error('Lock wait timeout exceeded')
      return semiMonthly(desde, hasta)
    })
    const { outcome, alerts } = await runThroughRunner(t)
    expect(outcome.status).toBe('failed')
    expect(alerts.onFailed).toHaveBeenCalledTimes(1)
    expect(outcome.result?.itemsFailed).toBe(1)
    expect(outcome.result?.summary?.recalcRequests).toEqual({ pending: 1, done: 0, leftPending: 1 })
    // La noche corrió lo suyo igual; el pedido no se rehízo ni se marcó.
    expect(t.rewritten()).toEqual([novA.desde, novB.desde])
    expect(t.recalcRequests.markDone).not.toHaveBeenCalled()
    expect(t.requests[0].doneAt).toBeNull()
    expect(t.logs.some((l) => l.level === 'error' && l.message.includes('no se pudieron leer los pay periods pedidos'))).toBe(true)
  })

  it('falla markDone: la corrida termina failed (con alerta) y el pedido queda pendiente', async () => {
    const t = build({ requests: [{ id: 1, idContratista: 79, ...aprA }] })
    t.recalcRequests.markDone.mockRejectedValue(new Error('UPDATE command denied to user'))
    const { outcome, alerts } = await runThroughRunner(t)
    expect(outcome.status).toBe('failed')
    expect(alerts.onFailed).toHaveBeenCalledTimes(1)
    expect(outcome.result?.itemsFailed).toBe(1)
    expect(outcome.result?.summary?.recalcRequests).toEqual({ pending: 1, done: 0, leftPending: 1 })
    // El período pedido sí se rehízo bien; lo que falló es marcarlo.
    expect(t.savedStatus(aprA.desde)).toEqual(['ok'])
    expect(t.requests[0].doneAt).toBeNull()
    expect(t.logs.some((l) => l.level === 'error' && l.message.includes('no se pudieron marcar los pedidos'))).toBe(true)
  })

  it('sin fallas, la misma corrida por el runner termina ok y sin alerta', async () => {
    const t = build({ requests: [{ id: 1, idContratista: 79, ...aprA }] })
    const { outcome, alerts } = await runThroughRunner(t)
    expect(outcome.status).toBe('ok')
    expect(alerts.onFailed).not.toHaveBeenCalled()
    expect(t.requests[0].doneAt).not.toBeNull()
  })

  it('una empresa sin payment_method se saltea y sus pedidos quedan pendientes', async () => {
    const t = build({ requests: [{ id: 1, idContratista: 79, ...aprA }] })
    t.source.listProviders.mockResolvedValue([{ ...PROVIDER, paymentMethod: null }])
    await t.job.run({}, t.ctx(8))
    expect(t.rewritten()).toEqual([])
    expect(t.requests[0].doneAt).toBeNull()
  })

  it('(i) una WO de la expense movida entre dos quincenas viejas pedidas la misma noche termina en update, no en $0', async () => {
    const t = build({
      requests: [
        { id: 1, idContratista: 79, ...aprA },
        { id: 2, idContratista: 79, ...aprB },
      ],
      expense: { row: { workDate: '2026-04-10', amount: '30.00' }, wo: { workDate: '2026-04-20', piecework: '40.00' } },
    })
    await t.job.run({}, t.ctx(9))
    expect(t.expense()?.row).toEqual({ workDate: '2026-04-20', amount: '40.00' })
    expect(t.requests.map((r) => r.idJobRun)).toEqual([9, 9])
  })

  it('(t) dos períodos pedidos con una expense movida entre ellos; el destino falla: ninguno queda hecho, la noche siguiente corren los dos y la expense queda bien', async () => {
    const t = build({
      requests: [
        { id: 1, idContratista: 79, ...aprA },
        { id: 2, idContratista: 79, ...aprB },
      ],
      expense: { row: { workDate: '2026-04-10', amount: '30.00' }, wo: { workDate: '2026-04-20', piecework: '40.00' } },
    })
    t.failing.add(aprB.desde)
    await t.job.run({}, t.ctx(10))
    expect(t.savedStatus(aprA.desde)).toEqual(['ok'])
    expect(t.savedStatus(aprB.desde)).toEqual(['failed'])
    expect(t.requests.map((r) => r.doneAt)).toEqual([null, null])
    expect(t.logs.some((l) => l.level === 'warn' && l.message.includes('pedidos de recálculo pendientes'))).toBe(true)

    // La noche siguiente (al día siguiente, el destino ya no falla): el grupo entero, con la misma ventana unida.
    t.failing.clear()
    t.writer.rewritePeriod.mockClear()
    t.windows.length = 0
    jest.setSystemTime(new Date('2026-12-02T15:00:00Z'))
    await t.job.run({}, t.ctx(11))
    expect(t.rewritten()).toEqual(expect.arrayContaining([aprA.desde, aprB.desde]))
    const aprWindow = t.windows.find((w) => w.desde === aprB.desde)?.window ?? []
    expect(aprWindow).toEqual(expect.arrayContaining([{ from: aprA.desde, to: aprA.hasta }, { from: aprB.desde, to: aprB.hasta }]))
    expect(t.requests.map((r) => r.idJobRun)).toEqual([11, 11])
    expect(t.expense()?.row).toEqual({ workDate: '2026-04-20', amount: '40.00' })
    jest.setSystemTime(new Date('2026-12-01T15:00:00Z'))
  })

  it('una corrida que cruza la medianoche graba en todos los períodos la hora en que fijó el corte (plan-corte-snapshot-ayer)', async () => {
    // Arranca el 30/12 a las 23:59 NY (corte 29/12) y, después del primer período, el reloj pasa al 31/12 00:05 NY.
    jest.setSystemTime(new Date('2026-12-31T04:59:00Z'))
    const t = build()
    const fechas: string[] = []
    jest.spyOn(t.job, 'computePeriod').mockImplementation(async (_p, _periodo, _corte, fechaCalculo) => {
      fechas.push(fechaCalculo)
      jest.setSystemTime(new Date('2026-12-31T05:05:00Z'))
      return []
    })
    await t.job.run({}, t.ctx(30))
    expect(fechas.length).toBeGreaterThan(1)
    expect(new Set(fechas)).toEqual(new Set(['2026-12-31 04:59:00']))
    // Lo que el lector reconstruye de esa fecha es el corte que aplicó el job: la quincena 16–31/12 queda en el 29.
    expect(coveredThrough('2026-12-31', fechas[fechas.length - 1], CALC_VERSION)).toBe('2026-12-29')
    jest.setSystemTime(new Date('2026-12-01T15:00:00Z'))
  })

  it('sanity: las quincenas del doble son las de la empresa', () => {
    expect(semiMonthly('2026-04-10', '2026-04-20')).toEqual([aprA, aprB])
    expect(addDays(CORTE, 1)).toBe('2026-12-01')
  })
})
