import { assertDestination, clearPending, resolveLocalCopy } from './local-copy'

const FILE = {
  DB_HOST: '127.0.0.1',
  DB_PORT: '3307',
  DB_USERNAME: 'u',
  DB_DATABASE: 'srssui5_srs_20990101',
  JOBS_DB_DATABASE: 'srssui5_srs_jobs_20990101',
}

describe('localCopy: la base de las pruebas de integración', () => {
  it('toma las dos bases de backend/.env', () => {
    expect(resolveLocalCopy(FILE, {})).toEqual({ db: 'srssui5_srs_20990101', jobsDb: 'srssui5_srs_jobs_20990101' })
    expect(resolveLocalCopy(FILE, { ...FILE })).toEqual({ db: 'srssui5_srs_20990101', jobsDb: 'srssui5_srs_jobs_20990101' })
  })

  it.each([
    ['la base de PROD', { DB_DATABASE: 'srssui5_srs' }],
    ['un nombre vacío', { DB_DATABASE: '' }],
    ['una base de prueba sin fecha', { DB_DATABASE: 'srssui5_srs_wonro_test' }],
    ['otro servidor', { DB_HOST: '10.0.0.1' }],
    ['otro puerto', { DB_PORT: '3306' }],
    ['sin base de jobs', { JOBS_DB_DATABASE: undefined }],
    ['la base de jobs de PROD', { JOBS_DB_DATABASE: 'srssui5_srs_jobs' }],
  ])('rechaza %s', (_name, change) => {
    expect(() => resolveLocalCopy({ ...FILE, ...change }, {})).toThrow()
  })

  it.each(['DB_HOST', 'DB_PORT', 'DB_USERNAME', 'DB_DATABASE', 'JOBS_DB_DATABASE'])('rechaza %s heredada y distinta del archivo', (key) => {
    expect(() => resolveLocalCopy(FILE, { [key]: 'otra' })).toThrow(key)
  })

  it('rechaza otra instancia u otra base', () => {
    expect(() => assertDestination('abc srssui5_srs_20990101', 'abc', 'srssui5_srs_20990101')).not.toThrow()
    expect(() => assertDestination('ded1 srssui5_srs_20990101', 'abc', 'srssui5_srs_20990101')).toThrow()
    expect(() => assertDestination('abc srssui5_srs_20980101', 'abc', 'srssui5_srs_20990101')).toThrow()
    expect(() => assertDestination(' srssui5_srs_20990101', '', 'srssui5_srs_20990101')).toThrow()
  })

  it('clearPending borra solo lo posterior a la marca y de lo que tocó la prueba', async () => {
    const query = jest.fn().mockResolvedValue(undefined)
    await clearPending({ query }, 50, { id_statement: [7, 8], id_invoice: [], id_billing: undefined })
    expect(query.mock.calls).toEqual([['DELETE FROM PAY_STATUS_PENDING WHERE id > ? AND id_statement IN (?, ?)', [50, 7, 8]]])
  })
})
