import { planBatches, PaymentStatusRefreshJob, STATEMENT_BATCH } from './payment-status-refresh.job'

/** El job del estado de pago (plans/plan-reconciliations-v0, §7.4 y T14, prueba de la cola), con dobles. */
describe('planBatches', () => {
  it('una anotación se borra con la última tanda que tiene una de sus invoices', () => {
    const resolved = new Map<number, number[]>([
      [1, [5]],
      [2, Array.from({ length: 450 }, (_, i) => i + 1)],
      [3, []],
    ])
    const batches = planBatches(resolved, 200)
    expect(batches.map((b) => b.statements.length)).toEqual([200, 200, 50])
    expect(batches[0].doneAnnotations).toEqual([1])
    expect(batches[1].doneAnnotations).toEqual([])
    expect(batches[2].doneAnnotations).toEqual([2])
    // La que da cero invoices no va en ninguna tanda: el job la borra aparte.
    expect(batches.flatMap((b) => b.doneAnnotations)).not.toContain(3)
  })

  it('las invoices van una sola vez y por id ascendente', () => {
    const batches = planBatches(new Map([[1, [9, 3]], [2, [3, 1]]]))
    expect(batches).toEqual([{ statements: [1, 3, 9], doneAnnotations: [1, 2] }])
  })
})

describe('PaymentStatusRefreshJob.run', () => {
  const ctx = { runId: 1, trigger: 'api' as const, dryRun: false, force: false, log: jest.fn(async () => undefined) }

  function build(pendingRounds: Array<Array<Record<string, unknown>>>, lookup: Record<string, Array<{ k: number; sid: number }>> = {}) {
    const db = {
      query: jest.fn(async (sql: string) => {
        if (sql.includes('FROM PAY_STATUS_PENDING')) return pendingRounds.shift() ?? []
        if (sql.includes('FROM BILLING_WO_REL bw')) return lookup.billing ?? []
        if (sql.includes('WHERE id_invoice IN')) return lookup.invoice ?? []
        if (sql.includes('FROM INVOICE_STATEMENT_INV_REL WHERE id IN')) return lookup.rel ?? []
        return []
      }),
    }
    const writer = {
      deleteAnnotations: jest.fn(async () => undefined),
      refreshBatchTx: jest.fn(async (sids: number[]) => sids.length),
    }
    return { job: new PaymentStatusRefreshJob(writer as any, db as any), writer, db }
  }

  const ann = (id: number, patch: Record<string, unknown>) => ({
    id,
    id_statement: null,
    id_statement_inv_rel: null,
    id_billing: null,
    id_invoice: null,
    id_employee_work: null,
    ...patch,
  })

  it('la anotación que da cero invoices (el servicio de una WO sin facturar) se borra ahí mismo', async () => {
    const t = build([[ann(10, { id_invoice: 77 })]], { invoice: [] })
    await t.job.run({}, ctx)
    expect(t.writer.deleteAnnotations).toHaveBeenCalledWith([10])
    expect(t.writer.refreshBatchTx).not.toHaveBeenCalled()
  })

  it('el cheque grande: 50 tandas, y la anotación se borra solo con la última', async () => {
    const sids = Array.from({ length: 50 * STATEMENT_BATCH }, (_, i) => 1000 + i)
    const t = build([[ann(11, { id_billing: 22341 })]], { billing: sids.map((sid) => ({ k: 22341, sid })) })
    await t.job.run({}, ctx)
    expect(t.writer.refreshBatchTx).toHaveBeenCalledTimes(50)
    const done = t.writer.refreshBatchTx.mock.calls.map((c: any[]) => c[1])
    expect(done.slice(0, 49).every((d: number[]) => d.length === 0)).toBe(true)
    expect(done[49]).toEqual([11])
  })

  it('si una tanda se cae a mitad, la anotación queda y la corrida siguiente la procesa entera', async () => {
    const sids = Array.from({ length: 50 * STATEMENT_BATCH }, (_, i) => 1000 + i)
    const t = build([[ann(11, { id_billing: 22341 })]], { billing: sids.map((sid) => ({ k: 22341, sid })) })
    let n = 0
    t.writer.refreshBatchTx.mockImplementation(async (s: number[]) => {
      if (++n === 10) throw new Error('caída')
      return s.length
    })
    await expect(t.job.run({}, ctx)).rejects.toThrow('caída')
    // Nunca se pidió borrar la 11: sigue en la tabla.
    expect(t.writer.refreshBatchTx.mock.calls.flatMap((c: any[]) => c[1])).toEqual([])
  })

  it('las claves por id exacto: una anotación con id menor que llega tarde no se pierde', async () => {
    const t = build([[ann(20, { id_statement: 5 })], [ann(15, { id_statement: 6 })]])
    await t.job.run({}, ctx)
    expect(t.writer.refreshBatchTx).toHaveBeenNthCalledWith(1, [5], [20])
    expect(t.writer.refreshBatchTx).toHaveBeenNthCalledWith(2, [6], [15])
  })

  it('dryRun calcula sin escribir', async () => {
    const t = build([[ann(1, { id_statement: 5 })]])
    const res = await t.job.run({}, { ...ctx, dryRun: true })
    expect(res.itemsSkipped).toBe(1)
    expect(t.writer.refreshBatchTx).not.toHaveBeenCalled()
    expect(t.writer.deleteAnnotations).not.toHaveBeenCalled()
  })
})
