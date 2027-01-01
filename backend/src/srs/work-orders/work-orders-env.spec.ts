import { parse } from 'dotenv'
import { readFileSync } from 'fs'
import { join } from 'path'

import { validateEnv } from '../../config/env.validation'
import {
  woAutofillRoPoCompanies,
  woEnvelopeLabelReceivingReportCompanies,
  woKeyLabelCompanies,
  woPromiseRowHighlightCompanies,
  woStatusAltNamesCompanies,
} from './work-orders-env'

/** Las cinco listas de empresas de Work Orders (plans/plan-wo-v0-e0-preparacion, T6; D4). */
const NAMES = [
  'WO_STATUS_ALT_NAMES_COMPANIES',
  'WO_PROMISE_ROW_HIGHLIGHT_COMPANIES',
  'WO_ENVELOPE_LABEL_RECEIVING_REPORT_COMPANIES',
  'WO_KEY_LABEL_COMPANIES',
  'WO_AUTOFILL_RO_PO_COMPANIES',
] as const

const READERS: Record<(typeof NAMES)[number], () => number[]> = {
  WO_STATUS_ALT_NAMES_COMPANIES: woStatusAltNamesCompanies,
  WO_PROMISE_ROW_HIGHLIGHT_COMPANIES: woPromiseRowHighlightCompanies,
  WO_ENVELOPE_LABEL_RECEIVING_REPORT_COMPANIES: woEnvelopeLabelReceivingReportCompanies,
  WO_KEY_LABEL_COMPANIES: woKeyLabelCompanies,
  WO_AUTOFILL_RO_PO_COMPANIES: woAutofillRoPoCompanies,
}

/** Lo obligatorio para que `validateEnv` pase: así un error es de la variable que se prueba. */
const REQUIRED = { PORT: '3020', DB_HOST: '127.0.0.1', DB_PORT: '3307', DB_USERNAME: 'u', DB_PASSWORD: 'p', DB_DATABASE: 'srs', JWT_SECRET: 'x'.repeat(40) }

describe('listas de empresas de Work Orders', () => {
  const saved: Record<string, string | undefined> = {}

  beforeEach(() => {
    for (const name of NAMES) {
      saved[name] = process.env[name]
      delete process.env[name]
    }
  })
  afterEach(() => {
    for (const name of NAMES) {
      if (saved[name] === undefined) delete process.env[name]
      else process.env[name] = saved[name]
    }
  })

  it('sin la línea: la lista de hoy', () => {
    expect(woStatusAltNamesCompanies()).toEqual([232])
    expect(woPromiseRowHighlightCompanies()).toEqual([232])
    expect(woEnvelopeLabelReceivingReportCompanies()).toEqual([61, 188])
    expect(woKeyLabelCompanies()).toEqual([61, 188, 701])
    expect(woAutofillRoPoCompanies()).toEqual([606])
  })

  it('con la línea vacía: ninguna empresa', () => {
    for (const name of NAMES) {
      process.env[name] = ''
      expect(READERS[name]()).toEqual([])
      expect(() => validateEnv({ ...REQUIRED, [name]: '' })).not.toThrow()
    }
  })

  it('«61,188» son esas dos; se aceptan espacios y no se repite', () => {
    for (const name of NAMES) {
      process.env[name] = '61,188'
      expect(READERS[name]()).toEqual([61, 188])
      process.env[name] = ' 61 , 188,61 '
      expect(READERS[name]()).toEqual([61, 188])
      expect(() => validateEnv({ ...REQUIRED, [name]: '61,188' })).not.toThrow()
      expect(() => validateEnv({ ...REQUIRED, [name]: ' 61 , 188 ' })).not.toThrow()
    }
  })

  it('una línea mal escrita no deja arrancar, y el error nombra la variable', () => {
    for (const name of NAMES) {
      for (const bad of ['abc', '61;188', '61,,188', '61,', '-5', '6.5', '0', '61,0']) {
        expect(() => validateEnv({ ...REQUIRED, [name]: bad })).toThrow(new RegExp(name))
        // El lector usa el mismo criterio: lo que el arranque rechaza, él también.
        process.env[name] = bad
        expect(() => READERS[name]()).toThrow(new RegExp(name))
        delete process.env[name]
      }
    }
  })

  it('cambiar una lista no cambia las otras', () => {
    process.env.WO_KEY_LABEL_COMPANIES = '900'
    expect(woKeyLabelCompanies()).toEqual([900])
    expect(woEnvelopeLabelReceivingReportCompanies()).toEqual([61, 188])
  })

  it('las líneas de los dos archivos de ejemplo, sin comentar, dan la lista de hoy', () => {
    for (const file of ['.env.template', 'srs-backend.env.example']) {
      const example = parse(readFileSync(join(__dirname, '..', '..', '..', file)))
      for (const name of NAMES) {
        expect(example[name]).toBeDefined()
        const today = READERS[name]()
        process.env[name] = example[name]
        expect(READERS[name]()).toEqual(today)
        delete process.env[name]
      }
    }
  })
})
