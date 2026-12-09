import type { ScheduleBillingNight } from '../../../features/schedule-billing-night/entity/schedule-billing-night.jobsentity'
import { addDays, nyEpochSeconds, todayNy } from './schedule-billing-dates'
import { INTERRUPTED_BY_RESTART, ScheduleBillingNightScheduler } from './schedule-billing-night.scheduler'

/** plans/plan-schedule-billing-v0, D18: la noche pendiente vive en la base. */

function build(
  initial: ScheduleBillingNight[],
  runStatus: 'ok' | 'skipped' = 'ok',
  jobRuns: Record<number, any> = {},
  lockFree = false,
) {
  const nights = new Map(initial.map((n) => [n.runDate, { ...n }]))
  const service = {
    ensurePending: jest.fn(async (d: string) => {
      if (!nights.has(d)) nights.set(d, { runDate: d, status: 'pending', requestedAt: '', finishedAt: null, idJobRun: null })
      return nights.get(d)!
    }),
    listByStatus: jest.fn(async (s: string[]) =>
      [...nights.values()].filter((n) => s.includes(n.status)).sort((a, b) => a.runDate.localeCompare(b.runDate)),
    ),
    setStatus: jest.fn(async (n: ScheduleBillingNight, status: ScheduleBillingNight['status']) => {
      n.status = status
      nights.set(n.runDate, n)
      return n
    }),
  }
  const runner = {
    run: jest.fn(async () => ({ runId: 1, status: runStatus })),
    isJobLockFree: jest.fn(async () => lockFree),
  }
  const runs = {
    findById: jest.fn(async (id: number) => jobRuns[id] ?? null),
    markInterrupted: jest.fn(async (ids: number[]) => ids.length),
  }
  const alerts = { onNightMissed: jest.fn(async () => undefined) }
  const scheduler = new ScheduleBillingNightScheduler(runner as any, service as any, runs as any, alerts as any)
  return { scheduler, nights, runner, alerts, runs }
}

const night = (runDate: string, status: ScheduleBillingNight['status'], idJobRun: number | null = null): ScheduleBillingNight => ({
  runDate,
  status,
  requestedAt: '',
  finishedAt: null,
  idJobRun,
})

describe('ScheduleBillingNightScheduler', () => {
  it('el tick de las 23:55 graba la noche de hoy pending y pide la corrida nocturna', async () => {
    const t = build([])
    const now = new Date(nyEpochSeconds('2026-12-03', '23:55:00') * 1000)
    await t.scheduler.tick(now)
    expect(t.nights.get('2026-12-03')?.status).toBe('pending')
    expect(t.runner.run).toHaveBeenCalledWith('schedule-billing', { date: '2026-12-03', night: true }, 'cron')
  })

  it('con el candado ocupado la noche sigue pending y se vuelve a pedir en la próxima pasada', async () => {
    const today = todayNy()
    const t = build([night(today, 'pending'), night(addDays(today, -1), 'pending')], 'skipped')
    // Antes de las 06:00 del día siguiente a ayer no: usamos la noche de hoy y la de ayer sin vencer.
    const now = new Date(nyEpochSeconds(today, '05:00:00') * 1000)
    await t.scheduler.resume(now)
    // La primera (la más vieja) se pide; como el candado está ocupado, la pasada corta ahí.
    expect(t.runner.run).toHaveBeenCalledTimes(1)
    expect(t.runner.run).toHaveBeenCalledWith('schedule-billing', { date: addDays(today, -1), night: true }, 'cron')
  })

  it('pasadas las 06:00 del día siguiente, una noche pending pasa a missed con alerta y no corre', async () => {
    const t = build([night('2026-12-03', 'pending')])
    await t.scheduler.resume(new Date(nyEpochSeconds('2026-12-04', '06:00:00') * 1000))
    expect(t.nights.get('2026-12-03')?.status).toBe('missed')
    expect(t.alerts.onNightMissed).toHaveBeenCalledWith('schedule-billing', '2026-12-03')
    expect(t.runner.run).not.toHaveBeenCalled()
  })

  it('una noche running no pasa a missed; si su corrida murió por un reinicio, vuelve a pending y corre', async () => {
    const t = build([night('2026-12-03', 'running', 10), night('2026-12-02', 'running', 11)], 'ok', {
      10: { id: 10, status: 'failed', error: INTERRUPTED_BY_RESTART },
      11: { id: 11, status: 'running', error: null },
    })
    await t.scheduler.resume(new Date(nyEpochSeconds('2026-12-03', '23:59:00') * 1000))
    expect(t.nights.get('2026-12-02')?.status).toBe('running')
    expect(t.runner.run).toHaveBeenCalledWith('schedule-billing', { date: '2026-12-03', night: true }, 'cron')
    // Y una running vieja nunca pasa a missed.
    const late = build([night('2026-12-03', 'running', 11)], 'ok', { 11: { id: 11, status: 'running', error: null } })
    await late.scheduler.resume(new Date(nyEpochSeconds('2026-12-05', '07:00:00') * 1000))
    expect(late.nights.get('2026-12-03')?.status).toBe('running')
    expect(late.alerts.onNightMissed).not.toHaveBeenCalled()
  })

  it('una noche running cuya corrida falló por otro error (fuera de las reglas) vuelve a pending y corre', async () => {
    const t = build([night('2026-12-03', 'running', 10)], 'ok', { 10: { id: 10, status: 'failed', error: 'ECONNREFUSED' } })
    await t.scheduler.resume(new Date(nyEpochSeconds('2026-12-03', '23:59:00') * 1000))
    expect(t.runner.run).toHaveBeenCalledWith('schedule-billing', { date: '2026-12-03', night: true }, 'cron')
  })

  it('una corrida running sin candado (proceso muerto en otro host) pasa a failed y la noche a pending', async () => {
    const t = build([night('2026-12-03', 'running', 11)], 'ok', { 11: { id: 11, status: 'running', error: null } }, true)
    await t.scheduler.resume(new Date(nyEpochSeconds('2026-12-03', '23:59:00') * 1000))
    expect(t.runs.markInterrupted).toHaveBeenCalledWith([11])
    expect(t.runner.run).toHaveBeenCalledWith('schedule-billing', { date: '2026-12-03', night: true }, 'cron')
  })
})
