import {
  PIECEWORK_REASON,
  PieceworkInputs,
  StoredPieceworkRow,
  amountsByExpenseRow,
  changeReasons,
  currentAmount,
  decideRow,
  encodeReasons,
  isLive,
  liveWindowOf,
} from './expense-piecework-recalc'

const inputs = (over: Partial<PieceworkInputs> = {}): PieceworkInputs => ({
  woEstado: 1,
  hasService: 1,
  hasVendor: 1,
  servicePiecework: '30.00',
  servicePrice: '100.00',
  employeePiecework: null,
  employeeCount: 2,
  ...over,
})

const stored = (over: Partial<StoredPieceworkRow> = {}): StoredPieceworkRow => ({
  amount: '15.00',
  idDealer: 10,
  workDate: '2026-10-05',
  checkedAt: new Date('2026-10-20T00:00:00Z'),
  inputs: inputs(),
  ...over,
})

const codes = (rs: { code: string }[]) => rs.map((r) => r.code)

describe('currentAmount (R1: la ponchada no cuenta; la WO, el servicio y el vendor sí)', () => {
  it('toma el piecework de la función', () => expect(currentAmount('15', inputs())).toBe('15.00'))
  it('WO eliminada → $0', () => expect(currentAmount('15', inputs({ woEstado: 0 }))).toBe('0.00'))
  it('sin el servicio → $0', () => expect(currentAmount('15', inputs({ hasService: 0 }))).toBe('0.00'))
  it('sin el vendor → $0', () => expect(currentAmount('15', inputs({ hasVendor: 0 }))).toBe('0.00'))
})

describe('changeReasons (R4)', () => {
  it('cambió el piecework del servicio', () => {
    const r = changeReasons(stored(), { piecework: '20', idDealer: 10, workDate: '2026-10-05', inputs: inputs({ servicePiecework: '40' }) }, '20.00')
    expect(r).toEqual([{ code: PIECEWORK_REASON.servicePiecework, from: '30.00', to: '40.00' }])
  })

  it('sumaron un empleado a la WO: el piecework se reparte', () => {
    const r = changeReasons(stored(), { piecework: '10', idDealer: 10, workDate: '2026-10-05', inputs: inputs({ employeeCount: 3 }) }, '10.00')
    expect(r).toEqual([{ code: PIECEWORK_REASON.employeeCount, from: '2', to: '3' }])
  })

  it('WO eliminada y vuelta a activar', () => {
    const deleted = changeReasons(stored(), { piecework: '15', idDealer: 10, workDate: '2026-10-05', inputs: inputs({ woEstado: 0 }) }, '0.00')
    expect(codes(deleted)).toEqual([PIECEWORK_REASON.woDeleted])
    const back = changeReasons(
      stored({ amount: '0.00', inputs: inputs({ woEstado: 0 }) }),
      { piecework: '15', idDealer: 10, workDate: '2026-10-05', inputs: inputs() },
      '15.00',
    )
    expect(codes(back)).toEqual([PIECEWORK_REASON.woActiveAgain])
  })

  it('nada de lo guardado lo explica → calc, nunca otro motivo', () => {
    const r = changeReasons(stored(), { piecework: '18', idDealer: 10, workDate: '2026-10-05', inputs: inputs() }, '18.00')
    expect(codes(r)).toEqual([PIECEWORK_REASON.calc])
  })

  it('fila de T5 sin revisar (checked_at NULL) que cambia de monto → calc', () => {
    const r = changeReasons(
      stored({ checkedAt: null, inputs: inputs({ servicePiecework: null, employeeCount: null }) }),
      { piecework: '18', idDealer: 10, workDate: '2026-10-05', inputs: inputs() },
      '18.00',
    )
    expect(codes(r)).toEqual([PIECEWORK_REASON.calc])
  })

  it('fila de T5 sin revisar con el mismo monto → sin motivo (no deja histórico)', () => {
    const r = changeReasons(
      stored({ checkedAt: null, inputs: inputs({ servicePiecework: null }) }),
      { piecework: '15', idDealer: 10, workDate: '2026-10-05', inputs: inputs() },
      '15.00',
    )
    expect(r).toEqual([])
  })

  it('cambió el dealer y la fecha, mismo monto', () => {
    const r = changeReasons(stored(), { piecework: '15', idDealer: 11, workDate: '2026-10-07', inputs: inputs() }, '15.00')
    expect(r).toEqual([{ code: PIECEWORK_REASON.dealer }, { code: PIECEWORK_REASON.date, from: '2026-10-05', to: '2026-10-07' }])
  })

  it('cambió el dealer y el cálculo: calc va primero', () => {
    const r = changeReasons(stored(), { piecework: '18', idDealer: 11, workDate: '2026-10-05', inputs: inputs() }, '18.00')
    expect(codes(r)).toEqual([PIECEWORK_REASON.calc, PIECEWORK_REASON.dealer])
  })
})

describe('encodeReasons', () => {
  it('code y code:antes>después separados por |', () => {
    expect(encodeReasons([{ code: 'wo_deleted' }, { code: 'employee_count', from: '2', to: '3' }])).toBe('wo_deleted|employee_count:2>3')
  })
})

describe('decideRow (R2 de los ciclos 1 y 2, D20)', () => {
  const window = [{ from: '2026-06-20', to: '2026-11-20' }]
  const juneA = { desde: '2026-05-31', hasta: '2026-06-15' } // congelado
  const juneB = { desde: '2026-06-16', hasta: '2026-06-30' } // vivo
  const julyA = { desde: '2026-07-01', hasta: '2026-07-15' }
  const june = [juneA, juneB]

  it('mismo pay period vivo → update', () => expect(decideRow(juneB, juneB, june, window)).toEqual({ kind: 'update' }))
  it('origen congelado → keep, aunque el destino esté vivo', () => expect(decideRow(juneA, juneB, june, window)).toEqual({ kind: 'keep' }))
  it('origen vivo, destino congelado de la misma expense → $0 en el origen', () =>
    expect(decideRow(juneB, juneA, june, window)).toEqual({ kind: 'zero_in_origin' }))
  it('destino fuera de los pay periods de la expense → release (D20)', () =>
    expect(decideRow(juneB, julyA, june, window)).toEqual({ kind: 'release' }))
  it('sin pay period de destino → release', () => expect(decideRow(juneB, null, june, window)).toEqual({ kind: 'release' }))
})

describe('ventana de la corrida como lista de tramos (plans/plan-piecework-desde-fecha T6; review GPT ciclo 2, G3)', () => {
  const night = { from: '2026-07-01', to: '2026-11-30' }
  const janA = { desde: '2025-12-31', hasta: '2026-01-15' }
  const febA = { desde: '2026-02-01', hasta: '2026-02-15' }
  const aprA = { desde: '2026-04-01', hasta: '2026-04-15' }
  const aprB = { desde: '2026-04-16', hasta: '2026-04-30' }
  const april = [aprA, aprB]
  const req = (p: { desde: string; hasta: string }) => ({ from: p.desde, to: p.hasta })

  it('sin pedidos, la ventana es la de la noche (igual que antes)', () => {
    expect(liveWindowOf(night)).toEqual([night])
    expect(isLive(aprA, liveWindowOf(night))).toBe(false)
    expect(isLive({ desde: '2026-06-16', hasta: '2026-07-01' }, liveWindowOf(night))).toBe(true)
  })

  it('vivo si toca alguno de los tramos; los pay periods del medio siguen congelados', () => {
    const w = liveWindowOf(night, [req(janA), req(aprA)])
    expect(isLive(janA, w)).toBe(true)
    expect(isLive(aprA, w)).toBe(true)
    expect(isLive(febA, w)).toBe(false)
    expect(isLive(aprB, w)).toBe(false)
  })

  it('tramos repetidos o vacíos no se suman, y quedan en orden', () => {
    const w = liveWindowOf(night, [req(aprA), req(janA), req(aprA), { from: '2026-05-10', to: '2026-05-01' }])
    expect(w).toEqual([req(janA), req(aprA), night])
  })

  it('(i) WO movida entre dos quincenas viejas del mismo mes, las dos pedidas la misma noche → update, no $0', () => {
    const both = liveWindowOf(night, [req(aprA), req(aprB)])
    expect(decideRow(aprA, aprB, april, both)).toEqual({ kind: 'update' })
    expect(decideRow(aprB, aprA, april, both)).toEqual({ kind: 'update' })
  })

  it('(i) con una ventana por pedido el origen daba $0: lo que la lista evita', () => {
    expect(decideRow(aprA, aprB, april, liveWindowOf(night, [req(aprA)]))).toEqual({ kind: 'zero_in_origin' })
  })

  it('solo el destino pedido: el origen sigue congelado → keep', () =>
    expect(decideRow(aprA, aprB, april, liveWindowOf(night, [req(aprB)]))).toEqual({ kind: 'keep' }))
})

describe('amountsByExpenseRow', () => {
  it('suma por fila de EXP_EXPENSE', () => {
    const m = amountsByExpenseRow([
      { idExpense: 1, amount: '10.10' },
      { idExpense: 1, amount: '0.20' },
      { idExpense: 2, amount: '5' },
    ])
    expect([...m.entries()]).toEqual([
      [1, '10.30'],
      [2, '5.00'],
    ])
  })
})
