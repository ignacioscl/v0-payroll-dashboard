import { criticalDailyJobs } from '../../../jobs/watchdog.job'
import { isScheduleBillingDeliveryEnabled, isScheduleBillingEnabled, scheduleBillingSince } from './schedule-billing-env'

/** plans/plan-schedule-billing-v0, D8, D10 y D13: los interruptores del job. */

const KEYS = ['SCHEDULE_BILLING_ENABLED', 'SCHEDULE_BILLING_DELIVERY_ENABLED', 'NODE_ENV', 'JOBS_DEV_FORCE', 'SCHEDULE_BILLING_SINCE']

describe('interruptores de schedule-billing', () => {
  const saved: Record<string, string | undefined> = {}
  beforeEach(() => {
    for (const k of KEYS) saved[k] = process.env[k]
  })
  afterEach(() => {
    for (const k of KEYS) {
      if (saved[k] === undefined) delete process.env[k]
      else process.env[k] = saved[k]
    }
  })

  it('D8: apagado por defecto; el watchdog y el health lo cuentan solo prendido', () => {
    delete process.env.SCHEDULE_BILLING_ENABLED
    expect(isScheduleBillingEnabled()).toBe(false)
    expect(criticalDailyJobs()).not.toContain('schedule-billing')
    process.env.SCHEDULE_BILLING_ENABLED = 'true'
    expect(isScheduleBillingEnabled()).toBe(true)
    expect(criticalDailyJobs()).toContain('schedule-billing')
  })

  it('D10: sin SCHEDULE_BILLING_DELIVERY_ENABLED no hay entrega, aunque NODE_ENV=production o JOBS_DEV_FORCE=true', () => {
    delete process.env.SCHEDULE_BILLING_DELIVERY_ENABLED
    process.env.NODE_ENV = 'production'
    process.env.JOBS_DEV_FORCE = 'true'
    expect(isScheduleBillingDeliveryEnabled()).toBe(false)
  })

  it('D10: con el interruptor pero fuera de producción (JOBS_DEV_FORCE no cuenta), tampoco', () => {
    process.env.SCHEDULE_BILLING_DELIVERY_ENABLED = 'true'
    process.env.NODE_ENV = 'development'
    process.env.JOBS_DEV_FORCE = 'true'
    expect(isScheduleBillingDeliveryEnabled()).toBe(false)
    process.env.NODE_ENV = 'production'
    expect(isScheduleBillingDeliveryEnabled()).toBe(true)
  })

  it('D13: SCHEDULE_BILLING_SINCE tiene que ser una fecha válida', () => {
    process.env.SCHEDULE_BILLING_SINCE = '2026-12-10'
    expect(scheduleBillingSince()).toBe('2026-12-10')
    process.env.SCHEDULE_BILLING_SINCE = '2026-13-01'
    expect(scheduleBillingSince()).toBeNull()
    delete process.env.SCHEDULE_BILLING_SINCE
    expect(scheduleBillingSince()).toBeNull()
  })
})
