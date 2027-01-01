import { describe, expect, it } from 'vitest'

import { EMPTY_WO_FILTERS, type WoFiltersState } from './wo-filters-state'
import {
  DEFAULT_WO_PREFS,
  readWoFiltersMemory,
  readWoPrefs,
  restoreWoFilters,
  woFiltersMemoryKey,
  woFiltersMemoryOf,
  woPrefsKey,
  writeWoFiltersMemory,
  writeWoPrefs,
} from './wo-filters-memory'

/**
 * Lo que la lista de Work Orders recuerda (plans/plan-wo-v0-e1-lista, §7.7 y §15; L-133 y L-134): lo mismo que legacy,
 * y con usuario y empresa en la clave.
 */

function memoryStorage() {
  const data = new Map<string, string>()
  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
  }
}

const FULL: WoFiltersState = {
  ...EMPTY_WO_FILTERS,
  text: { vin: '4T1G', stock: 'B20', wo: 'BFM', price: '85.50', ro: 'R1', po: 'P1', tag: '118' },
  contact: { salesperson: { id: 1, label: 'Karen Holloway' }, advisor: null, technician: null },
  flags: { ...EMPTY_WO_FILTERS.flags, ownWo: true, deleted: true, byCompleted: true, servicesOut: true, withoutPo: true },
  status: [15, 7],
  departments: [10, 20],
  services: [100],
  approved: 'approvedNo',
  paid: 'paidYes',
  vinOrder: 'asc',
}
const NAMES = { d10: 'New Car (Bayfront)', d20: 'Used Car (Bayfront)', s100: 'Full Detail', s999: 'Ya no elegido' }

describe('la clave lleva usuario y empresa', () => {
  it('otro usuario u otra empresa, otra clave', () => {
    const base = woFiltersMemoryKey(7, 79)
    expect(base).toContain('u7')
    expect(base).toContain('c79')
    expect(woFiltersMemoryKey(8, 79)).not.toBe(base)
    expect(woFiltersMemoryKey(7, 232)).not.toBe(base)
    expect(woPrefsKey(7, 79)).not.toBe(woPrefsKey(7, 232))
    expect(woPrefsKey(7, 79)).not.toBe(base)
  })

  it('lo que guarda una cuenta no lo lee otra, ni la misma cuenta en otra empresa', () => {
    const storage = memoryStorage()
    writeWoFiltersMemory(storage, woFiltersMemoryKey(7, 79), woFiltersMemoryOf(FULL, NAMES))
    expect(readWoFiltersMemory(storage, woFiltersMemoryKey(7, 79))?.vin).toBe('4T1G')
    expect(readWoFiltersMemory(storage, woFiltersMemoryKey(8, 79))).toBeNull()
    expect(readWoFiltersMemory(storage, woFiltersMemoryKey(7, 232))).toBeNull()
  })
})

describe('qué se recuerda mientras dure la pestaña (L-133)', () => {
  const storage = memoryStorage()
  const key = woFiltersMemoryKey(7, 79)
  writeWoFiltersMemory(storage, key, woFiltersMemoryOf(FULL, NAMES))
  const restored = restoreWoFilters(EMPTY_WO_FILTERS, readWoFiltersMemory(storage, key))

  it('VIN, Stock, WO, estado, Approved, departamentos, servicios y «Filtering Out»', () => {
    expect(restored.text).toMatchObject({ vin: '4T1G', stock: 'B20', wo: 'BFM' })
    expect(restored.status).toEqual([15, 7])
    expect(restored.approved).toBe('approvedNo')
    expect(restored.departments).toEqual([10, 20])
    expect(restored.services).toEqual([100])
    expect(restored.flags.servicesOut).toBe(true)
  })

  it('NO Price, RO, PO, TAG, SP/SA/Tech, las casillas, Paid ni el orden por VIN', () => {
    expect(restored.text).toMatchObject({ price: '', ro: '', po: '', tag: '' })
    expect(restored.contact).toEqual(EMPTY_WO_FILTERS.contact)
    expect(restored.flags).toMatchObject({ ownWo: false, deleted: false, byCompleted: false, withoutPo: false })
    expect(restored.paid).toBe('all')
    expect(restored.vinOrder).toBeNull()
    expect(JSON.stringify([...storage.data.values()])).not.toMatch(/85\.50|Karen|paidYes/)
  })

  it('con los nombres de lo elegido, para los chips, y solo de lo elegido', () => {
    expect(readWoFiltersMemory(storage, key)?.names).toEqual({ d10: 'New Car (Bayfront)', d20: 'Used Car (Bayfront)', s100: 'Full Detail' })
  })

  it('sin nada guardado, los filtros quedan como estaban', () => {
    expect(restoreWoFilters(FULL, null)).toBe(FULL)
    expect(readWoFiltersMemory(memoryStorage(), key)).toBeNull()
    expect(readWoFiltersMemory(null, key)).toBeNull()
  })
})

describe('lo guardado se valida al leer', () => {
  const key = woFiltersMemoryKey(7, 79)
  const read = (raw: string) => {
    const storage = memoryStorage()
    storage.setItem(key, raw)
    return readWoFiltersMemory(storage, key)
  }

  it('algo que no es JSON, o no es un objeto: nada', () => {
    expect(read('{not json')).toBeNull()
    expect(read('"text"')).toBeNull()
    expect(read('null')).toBeNull()
  })

  it('cada campo con otra forma vuelve vacío', () => {
    const memory = read(JSON.stringify({ vin: 42, stock: ['x'], wo: 'W'.repeat(200), status: [7, 99, '15'], approved: 'yes', departments: 'all', services: [1, -2, 1.5, 1], servicesOut: 'true', names: { d1: 5, s2: 'ok' } }))
    expect(memory).toEqual({ vin: '', stock: '', wo: 'W'.repeat(64), status: [7], approved: '', departments: [], services: [1], servicesOut: false, names: { s2: 'ok' } })
  })

  it('un navegador que no deja guardar no rompe la pantalla', () => {
    const broken = {
      getItem: () => {
        throw new Error('denied')
      },
      setItem: () => {
        throw new Error('quota')
      },
    }
    expect(readWoFiltersMemory(broken, key)).toBeNull()
    expect(() => writeWoFiltersMemory(broken, key, woFiltersMemoryOf(FULL, NAMES))).not.toThrow()
    expect(readWoPrefs(broken, woPrefsKey(7, 79))).toEqual(DEFAULT_WO_PREFS)
    expect(() => writeWoPrefs(broken, woPrefsKey(7, 79), DEFAULT_WO_PREFS)).not.toThrow()
  })
})

describe('qué se recuerda entre visitas (L-134): «Filter Date by Completed», «Rows» y la vista de los íconos', () => {
  const key = woPrefsKey(7, 79)

  it('se guardan y se leen', () => {
    const storage = memoryStorage()
    writeWoPrefs(storage, key, { byCompleted: true, rows: 100, icons: 'full' })
    expect(readWoPrefs(storage, key)).toEqual({ byCompleted: true, rows: 100, icons: 'full' })
  })

  it('sin nada guardado: sin la casilla, de a 25 y con los íconos agrupados', () => {
    expect(readWoPrefs(memoryStorage(), key)).toEqual({ byCompleted: false, rows: 25, icons: 'grouped' })
    expect(readWoPrefs(undefined, key)).toEqual(DEFAULT_WO_PREFS)
  })

  it('un «Rows» que el servidor no acepta vuelve a 25', () => {
    const storage = memoryStorage()
    storage.setItem(key, JSON.stringify({ byCompleted: 'yes', rows: 500, icons: 'tiny' }))
    expect(readWoPrefs(storage, key)).toEqual({ byCompleted: false, rows: 25, icons: 'grouped' })
    storage.setItem(key, 'oops')
    expect(readWoPrefs(storage, key)).toEqual(DEFAULT_WO_PREFS)
  })
})
