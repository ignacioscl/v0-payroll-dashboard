import { utcNow } from '../features/job-run/service/job-run.service'
import { dailyRunProblem, jobRunMaxAgeMs } from './watchdog.job'

/** La ventana de cada job según su frecuencia (review de código R13 de plans/plan-reconciliations-v0). */
describe('dailyRunProblem — ventana por job', () => {
  const runsWithLastOk = (agoMs: number) => {
    const at = utcNow(new Date(Date.now() - agoMs))
    const run = { id: 1, status: 'ok', startedAt: at, finishedAt: at }
    return { lastOf: jest.fn(async () => run) } as any
  }

  it('payment-status-refresh: una corrida ok de hace una hora ya es atraso', async () => {
    expect(jobRunMaxAgeMs('payment-status-refresh')).toBe(15 * 60_000)
    await expect(dailyRunProblem(runsWithLastOk(3_600_000), 'payment-status-refresh')).resolves.toMatch(/older than 15 min/)
    await expect(dailyRunProblem(runsWithLastOk(5 * 60_000), 'payment-status-refresh')).resolves.toBeNull()
  })

  it('los diarios siguen con 26 h', async () => {
    expect(jobRunMaxAgeMs('payroll-snapshot')).toBe(26 * 3_600_000)
    await expect(dailyRunProblem(runsWithLastOk(3_600_000), 'payroll-snapshot')).resolves.toBeNull()
    await expect(dailyRunProblem(runsWithLastOk(27 * 3_600_000), 'car-vin-recheck')).resolves.toMatch(/older than 26 h/)
  })
})
