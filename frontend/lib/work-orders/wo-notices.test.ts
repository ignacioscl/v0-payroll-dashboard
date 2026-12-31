import { describe, expect, it } from 'vitest'

import type { WorkOrderReminder, WorkOrdersRequest } from '@/lib/srs-work-orders-api'
import {
  activeWoReminders,
  countWoRequiredEmpty,
  withServicesAdded,
  woRefreshIntervalMs,
  woRefreshTickRuns,
  woReminderKey,
  woReminderView,
} from '@/lib/work-orders/wo-notices'

const row = (over: Partial<Parameters<typeof countWoRequiredEmpty>[0][number]> = {}) => ({
  hasSemiReq: false,
  ro: null,
  po: null,
  stockNumber: null,
  roSemiReq: false,
  poSemiReq: false,
  stockSemiReq: false,
  ...over,
})
const ALL = { viewRo: true, viewPo: true, viewStock: true }

describe('countWoRequiredEmpty: «WO con campos obligatorios vacíos»', () => {
  it('cuenta las filas cargadas con un semi obligatorio vacío, una vez cada una', () => {
    const rows = [
      row({ hasSemiReq: true, roSemiReq: true }),
      row({ hasSemiReq: true, poSemiReq: true, po: '  ' }),
      row({ hasSemiReq: true, stockSemiReq: true }),
      row({ hasSemiReq: true, roSemiReq: true, poSemiReq: true, stockSemiReq: true }),
      row({ roSemiReq: true, ro: 'R1' }),
      row(),
    ]
    expect(countWoRequiredEmpty(rows, ALL)).toBe(4)
    expect(countWoRequiredEmpty([], ALL)).toBe(0)
  })

  it('un semi obligatorio con valor no cuenta, aunque la fila tenga otro campo vacío que no es obligatorio', () => {
    expect(countWoRequiredEmpty([row({ hasSemiReq: false, roSemiReq: true, ro: 'R1', po: null })], ALL)).toBe(0)
  })

  it('manda la marca del servidor: sin `hasSemiReq` la fila no cuenta (Stock vacío donde el usuario no ve el Stock)', () => {
    expect(countWoRequiredEmpty([row({ hasSemiReq: false, stockSemiReq: true, stockNumber: null })], ALL)).toBe(0)
  })

  it('solo cuenta si la columna de ese campo está a la vista', () => {
    const rows = [row({ hasSemiReq: true, roSemiReq: true }), row({ hasSemiReq: true, poSemiReq: true }), row({ hasSemiReq: true, stockSemiReq: true })]
    expect(countWoRequiredEmpty(rows, { viewRo: false, viewPo: true, viewStock: true })).toBe(2)
    expect(countWoRequiredEmpty(rows, { viewRo: true, viewPo: false, viewStock: false })).toBe(1)
    expect(countWoRequiredEmpty(rows, { viewRo: false, viewPo: false, viewStock: false })).toBe(0)
  })
})

const reminder = (idService: number, count: number | null, name = `Dealer - Detail - Service ${idService}`): WorkOrderReminder => ({
  idDealer: 874,
  dealerName: 'Dealer',
  idService,
  name,
  time: '09:00',
  count,
})

describe('Service Reminders', () => {
  it('va como cartel solo el que ya llegó a su hora y no tiene ninguna WO hoy', () => {
    const list = [reminder(1, 0), reminder(2, null), reminder(3, 4), reminder(4, 0, ''), reminder(5, 0)]
    expect(activeWoReminders(list).map((r) => r.idService)).toEqual([1, 5])
  })

  it('hasta tres: los carteles, sin botón', () => {
    const view = woReminderView([reminder(1, 0), reminder(2, 0), reminder(3, 0)], new Set())
    expect(view.banners.map((r) => r.idService)).toEqual([1, 2, 3])
    expect(view.showAllButton).toBe(false)
  })

  it('con más de tres: los tres primeros y el botón con todos', () => {
    const view = woReminderView([1, 2, 3, 4, 5].map((id) => reminder(id, 0)), new Set())
    expect(view.banners.map((r) => r.idService)).toEqual([1, 2, 3])
    expect(view.all).toHaveLength(5)
    expect(view.showAllButton).toBe(true)
  })

  it('un clic oculta ese cartel y no trae otro en su lugar; la ventana sigue con todos', () => {
    const list = [1, 2, 3, 4].map((id) => reminder(id, 0))
    const view = woReminderView(list, new Set([woReminderKey(list[1])]))
    expect(view.banners.map((r) => r.idService)).toEqual([1, 3])
    expect(view.all).toHaveLength(4)
  })
})

describe('withServicesAdded: el filtro del aviso «services added»', () => {
  const request: WorkOrdersRequest = { dealerIds: [874], statusIds: [7] }

  it('apagado, el pedido no cambia (ni una clave de más)', () => {
    expect(withServicesAdded(request, false)).toBe(request)
    expect(withServicesAdded(null, true)).toBeNull()
  })

  it('prendido, suma `onlyServicesAdded` y deja lo demás (lo que no rige lo ignora el servidor)', () => {
    expect(withServicesAdded(request, true)).toEqual({ dealerIds: [874], statusIds: [7], onlyServicesAdded: true })
  })

  it('con la lista filtrada por un auto (clic en el VIN) queda suspendido', () => {
    const byCar: WorkOrdersRequest = { dealerIds: [874], idCar: 55 }
    expect(withServicesAdded(byCar, true)).toBe(byCar)
  })
})

describe('el refresco', () => {
  it('con la casilla marcada y la pantalla pidiendo: los segundos de /config, en milisegundos', () => {
    expect(woRefreshIntervalMs({ checked: true, active: true, seconds: 300 })).toBe(300_000)
    expect(woRefreshIntervalMs({ checked: true, active: true, seconds: 30 })).toBe(30_000)
  })

  it('destildada no hay reloj', () => {
    expect(woRefreshIntervalMs({ checked: false, active: true, seconds: 300 })).toBeNull()
  })

  it('sin dealer elegido (no hay pedido) o sin /config, no hay reloj', () => {
    expect(woRefreshIntervalMs({ checked: true, active: false, seconds: 300 })).toBeNull()
    expect(woRefreshIntervalMs({ checked: true, active: true, seconds: undefined })).toBeNull()
    expect(woRefreshIntervalMs({ checked: true, active: true, seconds: null })).toBeNull()
  })

  it('un valor fuera de lo que acepta el servidor no arma un reloj (nunca un refresco continuo)', () => {
    for (const seconds of [0, -5, 1, 29, 86_401, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(woRefreshIntervalMs({ checked: true, active: true, seconds })).toBeNull()
    }
  })

  it('al cumplirse el tiempo se refresca solo con la pestaña a la vista', () => {
    expect(woRefreshTickRuns('visible')).toBe(true)
    expect(woRefreshTickRuns('hidden')).toBe(false)
    expect(woRefreshTickRuns('prerender')).toBe(false)
  })
})
