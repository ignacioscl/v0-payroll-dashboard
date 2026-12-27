import { describe, expect, it } from 'vitest'

import { SINGLE_DEALER_SCREENS } from './wo-header-memory'
import { readWorkOrdersRange, WORK_ORDERS_HEADER_KEY, writeWorkOrdersRange } from './work-orders-header-memory'

const NOW = 1_800_000_000_000
const MINUTE = 60_000
const EMPTY = { from: null, to: null }

function fakeStorage() {
  const store = new Map<string, string>()
  const touched = new Set<string>()
  return {
    store,
    touched,
    getItem: (k: string) => (touched.add(k), store.get(k) ?? null),
    setItem: (k: string, v: string) => (touched.add(k), void store.set(k, v)),
  }
}

describe('el rango de Work Orders al entrar', () => {
  it('la primera vez, vacío', () => {
    expect(readWorkOrdersRange(fakeStorage(), NOW)).toEqual(EMPTY)
    expect(readWorkOrdersRange(undefined, NOW)).toEqual(EMPTY)
  })

  it('vuelve con el último elegido hasta los 30 minutos; después, vacío', () => {
    const storage = fakeStorage()
    writeWorkOrdersRange(storage, { from: '2026-12-01', to: '2026-12-15' }, NOW)
    expect(readWorkOrdersRange(storage, NOW + 29 * MINUTE)).toEqual({ from: '2026-12-01', to: '2026-12-15' })
    expect(readWorkOrdersRange(storage, NOW + 30 * MINUTE)).toEqual(EMPTY)
  })

  it('un rango borrado se recuerda vacío', () => {
    const storage = fakeStorage()
    writeWorkOrdersRange(storage, { from: '2026-12-01', to: '2026-12-15' }, NOW)
    writeWorkOrdersRange(storage, EMPTY, NOW)
    expect(readWorkOrdersRange(storage, NOW)).toEqual(EMPTY)
  })

  it('lo roto se ignora', () => {
    const storage = fakeStorage()
    for (const bad of ['{roto', '{"from":"2026-12-01"}', `{"from":"01/12/2026","at":${NOW}}`]) {
      storage.store.set(WORK_ORDERS_HEADER_KEY, bad)
      expect(readWorkOrdersRange(storage, NOW), bad).toEqual(EMPTY)
    }
  })

  it('no lee ni escribe lo de WO to be Billed ni lo de Reconciliations', () => {
    const storage = fakeStorage()
    const others = Object.values(SINGLE_DEALER_SCREENS).map((s) => s.key)
    for (const key of others) storage.store.set(key, JSON.stringify({ dealer: '1', from: '2026-11-01', to: '2026-11-02', at: NOW }))
    const before = others.map((key) => storage.store.get(key))
    expect(readWorkOrdersRange(storage, NOW)).toEqual(EMPTY)
    writeWorkOrdersRange(storage, { from: '2026-12-01', to: '2026-12-01' }, NOW)
    expect([...storage.touched]).toEqual([WORK_ORDERS_HEADER_KEY])
    expect(others.map((key) => storage.store.get(key))).toEqual(before)
  })
})
