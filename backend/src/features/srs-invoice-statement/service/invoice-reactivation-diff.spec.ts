import {
  diffFreeLines,
  diffFromGenericLog,
  diffInvoice,
  InvoiceState,
  PunchState,
  WoState,
} from './invoice-reactivation-diff'

/** Qué cambió desde que se eliminó (plans/plan-reactivar-invoice, §1.4 y T2): un caso por cada tipo de cambio. */

const wo = (patch: Partial<WoState> = {}): WoState => ({
  idInvoice: 1,
  wo: 'HG025549',
  active: true,
  ro: null,
  po: null,
  stock: null,
  vin: '1HGCM82633A004352',
  department: 'Sales',
  services: [
    { idService: 10, name: 'Full Detail', price: 60, qty: 1 },
    { idService: 11, name: 'Perma safe elite package', price: 10, qty: 1 },
  ],
  ...patch,
})

const punch = (patch: Partial<PunchState> = {}): PunchState => ({
  idEmployeeWork: 5,
  employee: 'Erik Chapman Perez',
  active: true,
  punchIn: '2026-11-08 08:30:59',
  punchOut: '2026-11-08 12:07:06',
  breakStart: null,
  breakEnd: null,
  onlyTimecard: false,
  saved: 97.2,
  amount: 97.2,
  ...patch,
})

const state = (patch: Partial<InvoiceState> = {}, header: Partial<InvoiceState['header']> = {}): InvoiceState => ({
  header: {
    po: null,
    ro: null,
    dateFrom: '2026-12-02',
    dateTo: '2026-12-02',
    note: null,
    headerNote: null,
    tax: null,
    discount: null,
    discountType: null,
    discountDetail: null,
    subtotal: header.total ?? 60,
    total: 60,
    ...header,
  },
  // Full Detail está en esta invoice; Perma safe, en otra (HGO4361).
  workOrders: [wo()],
  invoiced: [{ idInvoice: 1, idService: 10 }],
  punches: [],
  freeLines: [],
  ...patch,
})

const found = (before: InvoiceState, now: InvoiceState) => diffInvoice('HGO4362', before, now)
/** Lo que se muestra; de qué WO o ponchada es (`source`) se prueba aparte. */
const diff = (before: InvoiceState, now: InvoiceState) => found(before, now).map(({ source: _, ...d }) => d)
const HEAD = 'HGO4362'
/** Con cualquier diferencia, el cuadro cierra con el total de antes y el de ahora. */
const TOTAL = { item: HEAD, change: 'TOTAL', before: '$60.00', now: '$60.00' }
const DETAIL = 'HG025549 · Full Detail'

describe('diffInvoice', () => {
  it('idéntica: no avisa nada, tampoco por el servicio de la WO que está en otra invoice', () => {
    expect(diff(state(), state())).toEqual([])
  })

  it('vacío y nulo son lo mismo, igual que la cantidad nula y 1', () => {
    const before = state({ workOrders: [wo({ ro: '', services: [{ idService: 10, name: 'Full Detail', price: 60, qty: null }] })] }, { po: '' })
    const now = state({ workOrders: [wo({ services: [{ idService: 10, name: 'Full Detail', price: 60, qty: 1 }] })] })
    expect(diff(before, now)).toEqual([])
  })

  const services = (price: number, qty = 1) => [{ idService: 10, name: 'Full Detail', price, qty }, wo().services[1]]
  it.each([
    ['un centavo de precio', { workOrders: [wo({ services: services(60.01) })] }, [DETAIL, 'PRICE', '$60.00', '$60.01']],
    ['cantidad', { workOrders: [wo({ services: services(60, 2) })] }, [DETAIL, 'QTY', '1.00', '2.00']],
    [
      'servicio agregado',
      { workOrders: [wo({ services: [...wo().services, { idService: 12, name: 'Wash', price: 8, qty: 1 }] })] },
      ['HG025549 · Wash', 'SERVICE_ADDED', null, '$8.00'],
    ],
    ['servicio quitado', { workOrders: [wo({ services: [wo().services[1]] })] }, [DETAIL, 'SERVICE_REMOVED', '$60.00', null]],
    ['WO eliminada', { workOrders: [wo({ active: false })] }, ['HG025549', 'WO_DELETED', null, null]],
    ['RO de la WO', { workOrders: [wo({ ro: '48210' })] }, ['HG025549', 'RO', null, '48210']],
    ['PO de la WO', { workOrders: [wo({ po: 'P1' })] }, ['HG025549', 'PO', null, 'P1']],
    ['Stock', { workOrders: [wo({ stock: 'S9' })] }, ['HG025549', 'STOCK', null, 'S9']],
    ['VIN', { workOrders: [wo({ vin: 'X' })] }, ['HG025549', 'VIN', '1HGCM82633A004352', 'X']],
    ['departamento', { workOrders: [wo({ department: 'Service' })] }, ['HG025549', 'DEPARTMENT', 'Sales', 'Service']],
    ['línea que legacy sacó', { invoiced: [] }, [DETAIL, 'NOT_ON_INVOICE', '$60.00', null]],
    [
      'línea de más',
      { invoiced: [{ idInvoice: 1, idService: 10 }, { idInvoice: 1, idService: 11 }] },
      ['HG025549 · Perma safe elite package', 'LINE_ADDED', null, '$10.00'],
    ],
  ] as Array<[string, Partial<InvoiceState>, [string, string, string | null, string | null]]>)('%s', (_name, now, [item, change, before, after]) => {
    expect(diff(state(), state(now))).toEqual([{ item, change, before, now: after }, TOTAL])
  })

  it.each([
    ['PO', { po: 'A1' }, null, 'A1'],
    ['RO', { ro: 'R1' }, null, 'R1'],
    ['DATES', { dateTo: '2026-12-03' }, '12/02/2026 – 12/02/2026', '12/02/2026 – 12/03/2026'],
    ['NOTE', { note: 'n' }, null, 'n'],
    ['HEADER', { headerNote: 'h' }, null, 'h'],
    ['TAX', { tax: 6.5 }, null, '6.500%'],
    ['DISCOUNT', { discount: 10, discountType: 1 }, null, '10.00%'],
    ['DISCOUNT', { discount: 5, discountType: 2, discountDetail: 'promo' }, null, '$5.00 · promo'],
    ['TOTAL', { total: 1620 }, '$60.00', '$1,620.00'],
  ] as Array<[string, Partial<InvoiceState['header']>, string | null, string]>)('la invoice: %s %j', (change, header, before, now) => {
    expect(diff(state(), state({}, header))).toEqual(change === 'TOTAL' ? [{ item: HEAD, change, before, now }] : [{ item: HEAD, change, before, now }, TOTAL])
  })

  it('dice de qué WO es cada diferencia; las de la invoice no llevan ninguna', () => {
    const now = state({ workOrders: [wo({ ro: 'R1', services: services(65) })] }, { po: 'A1' })
    expect(found(state(), now).map((d) => [d.change, d.source])).toEqual([
      ['PO', undefined],
      ['RO', { wo: 1 }],
      ['PRICE', { wo: 1 }],
      ['TOTAL', undefined],
    ])
  })

  it('un renglón que legacy sacó y cuyo servicio cambió de precio después: «Before» es el de la foto', () => {
    const now = state({ invoiced: [], workOrders: [wo({ services: services(80) })] })
    expect(diff(state(), now)).toContainEqual({ item: DETAIL, change: 'NOT_ON_INVOICE', before: '$60.00', now: null })
  })

  it('con descuento, el subtotal que cambió se muestra aunque el total sea igual', () => {
    const before = state({}, { subtotal: 100, discount: 40, discountType: 2, total: 60 })
    const now = state({}, { subtotal: 110, discount: 50, discountType: 2, total: 60 })
    expect(diff(before, now)).toEqual([
      { item: HEAD, change: 'DISCOUNT', before: '$40.00', now: '$50.00' },
      { item: HEAD, change: 'SUBTOTAL', before: '$100.00', now: '$110.00' },
      TOTAL,
    ])
  })

  describe('ponchadas', () => {
    const ttk = (p: PunchState[]) => state({ workOrders: [], invoiced: [], punches: p })
    const ITEM = 'Erik Chapman Perez · 11/08/2026'

    it('un segundo en la entrada, la salida y el importe (TMI2178)', () => {
      const now = punch({ punchIn: '2026-11-08 08:30:00', punchOut: '2026-11-08 16:30:00', amount: 216 })
      expect(diff(ttk([punch()]), ttk([now]))).toEqual([
        { item: ITEM, change: 'PUNCH_IN', before: '08:30:59 AM', now: '08:30:00 AM' },
        { item: ITEM, change: 'PUNCH_OUT', before: '12:07:06 PM', now: '04:30:00 PM' },
        { item: ITEM, change: 'AMOUNT', before: '$97.20', now: '$216.00' },
        TOTAL,
      ])
    })
    it('si cambió el día, el horario va con la fecha', () => {
      expect(diff(ttk([punch()]), ttk([punch({ punchOut: '2026-11-09 00:07:06' })]))).toEqual([
        { item: ITEM, change: 'PUNCH_OUT', before: '11/08/2026 12:07:06 PM', now: '11/09/2026 12:07:06 AM' },
        TOTAL,
      ])
    })
    it('break', () => {
      const now = punch({ breakStart: '2026-11-08 10:00:00', breakEnd: '2026-11-08 10:30:00' })
      expect(diff(ttk([punch()]), ttk([now]))).toEqual([
        { item: ITEM, change: 'BREAK', before: null, now: '10:00:00 AM – 10:30:00 AM' },
        TOTAL,
      ])
    })
    it('eliminada', () => {
      expect(diff(ttk([punch()]), ttk([punch({ active: false })]))).toEqual([
        { item: ITEM, change: 'PUNCH_DELETED', before: '$97.20', now: null },
        TOTAL,
      ])
    })
    it('sin tarifa hoy: desconocido, no igual', () => {
      expect(diff(ttk([punch()]), ttk([punch({ amount: null })]))).toEqual([
        { item: ITEM, change: 'AMOUNT', before: '$97.20', now: null },
        TOTAL,
      ])
    })
    it('only timecard: el importe no cuenta, los horarios sí', () => {
      const a = punch({ onlyTimecard: true, saved: 0 })
      expect(diff(ttk([a]), ttk([{ ...a, amount: 500 }]))).toEqual([])
      expect(diff(ttk([a]), ttk([{ ...a, punchIn: '2026-11-08 08:31:00' }]))).toHaveLength(2)
    })
  })
})

describe('diffFreeLines: por contenido, no por id', () => {
  const line = (description: string, qty: number | null, amount: number) => ({ description, qty, amount })
  it('guardar sin cambiar nada, aunque el orden sea otro: nada', () => {
    expect(diffFreeLines([line('A', 1, 5), line('B', null, 7)], [line('B', 1, 7), line('A', 1, 5)])).toEqual([])
  })
  it('2 × $50 pasa a 1 × $100: se muestra aunque el total sea igual', () => {
    expect(diffFreeLines([line('Flat', 2, 50)], [line('Flat', 1, 100)])).toEqual([
      { item: 'Flat', change: 'QTY', before: '2.00', now: '1.00' },
      { item: 'Flat', change: 'AMOUNT', before: '$50.00', now: '$100.00' },
    ])
  })
  it('una se quita y otra se agrega', () => {
    expect(diffFreeLines([line('A', 2, 5)], [line('B', 1, 7)])).toEqual([
      { item: 'A', change: 'LINE_REMOVED', before: '$10.00', now: null },
      { item: 'B', change: 'LINE_ADDED', before: null, now: '$7.00' },
    ])
  })
})

describe('diffFromGenericLog: Generic eliminada antes de este cambio', () => {
  const now = state(
    { workOrders: [], invoiced: [], freeLines: [{ description: 'Monthly Flat', qty: null, amount: 1900 }] },
    { dateFrom: '2026-11-01', dateTo: '2026-11-30', headerNote: 'Flat' },
  )
  const log = {
    dateFrom: '2026-11-01',
    dateTo: '2026-11-30',
    invoiceNote: '',
    headerNote: 'Flat',
    tax: null,
    discountAmount: null,
    items: [{ type: 'line', description: 'Monthly Flat', unitAmount: 1900, qty: 0 }],
  }
  const NO = { po: false, ro: false }
  it('la cantidad 0 del registro es «sin cantidad»: idéntica', () => {
    expect(diffFromGenericLog('F48543', log, now, 0, NO)).toEqual([])
  })
  it('PO puesto antes de eliminarla (LF1029): no es un cambio; tocado después, el de antes es desconocido', () => {
    const conPo = { ...now, header: { ...now.header, po: '77' } }
    expect(diffFromGenericLog('F48543', log, conPo, 0, NO)).toEqual([])
    expect(diffFromGenericLog('F48543', log, conPo, 0, { po: true, ro: false })).toEqual([
      { item: 'F48543', change: 'PO', before: null, now: '77' },
    ])
  })
  it('un descuento que no es el del registro: el de antes es desconocido', () => {
    expect(diffFromGenericLog('F48543', { ...log, discountAmount: 50 }, now, 190, NO)).toEqual([
      { item: 'F48543', change: 'DISCOUNT', before: null, now: '$190.00' },
    ])
  })
})
