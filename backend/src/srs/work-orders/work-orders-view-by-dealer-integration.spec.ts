/**
 * El mapa «qué ve cada usuario en las WO de cada dealer», Nest contra PHP, sobre la copia local
 * (plans/plan-wo-v0-e1-lista, §7.3 y C4). Solo lee.
 *
 * Para usuarios reales **buscados por condición** (interno con varios dealers y casillas distintas, con dos filas en un
 * mismo dealer, con PO apagado en la fila, con TAG, el que más dealers tiene, de otra empresa), compara **casilla por
 * casilla** el mapa de Nest (`woViewRawMap`, con las 22 casillas como las guarda legacy) con el de
 * `Usuario::woViewByDealer`, que se obtiene corriendo en el contenedor `php-dev-apache` el script de solo lectura
 * `plans/plan-migracion-wo-v0/pruebas/rol_rel_view_for.php`. También quién lleva mapa y quién no.
 *
 * A los que **no** llevan mapa (Admin General, Admin Company, interno de un solo dealer) los cubre la tabla de §15 en
 * `work-orders-view-by-dealer.spec.ts`: PHP no les arma mapa.
 */
import 'dotenv/config'
import { execFileSync } from 'child_process'
import { DataSource } from 'typeorm'

import { srsDataSourceOptions } from 'src/srs/srs.datasource'
import { localCopy } from 'src/testing/local-copy'
import {
  WO_VIEW_RAW_FIELDS,
  WoViewRaw,
  loadWoViewSources,
  resolveWoView,
  woCarriesViewMap,
  woViewFlagsOf,
  woViewRawMap,
} from './work-orders-view-by-dealer'
import { WoViewer, loadWoViewer } from './work-orders-viewer'

localCopy()

const PHP_CONTAINER = 'php-dev-apache'
const PHP_SCRIPT = '/var/www/srs.com/plans/plan-migracion-wo-v0/pruebas/rol_rel_view_for.php'
const PHP_TIMEOUT_MS = 60_000

type PhpAnswer = { ok: boolean; error?: string; hasMap?: boolean; map?: Record<string, Record<string, unknown>> | null }

/** El mapa de legacy para ese usuario en esa empresa. El script no escribe nada (ni sesión ni archivo de caché). */
function phpView(idUsuario: number, idEmpresa: number): PhpAnswer {
  const out = execFileSync('docker', ['exec', PHP_CONTAINER, 'php', PHP_SCRIPT, String(idUsuario), String(idEmpresa)], { timeout: PHP_TIMEOUT_MS }).toString()
  const line = out.trim().split('\n').pop() ?? ''
  return JSON.parse(line) as PhpAnswer
}

/** Un valor del mapa de PHP (`"1"`, `1`, `true`, `null`) como número o nulo. */
const phpValue = (v: unknown): number | null => (v === null || v === undefined || v === '' ? null : Number(v))

describe('Mapa por dealer de Work Orders — Nest contra PHP, sobre la copia local', () => {
  let srs: DataSource
  /** Internos de una empresa proveedora, no administradores, con filas vigentes en dos o más dealers. */
  const SAMPLE_FROM = `
    FROM USUARIO_ROL_REL rr
    JOIN ROL r ON r.id_rol = rr.id_rol AND r.estado = 1 AND r.tipo = 1
    JOIN usuarios u ON u.id_usuario = rr.id_usuario AND u.estado = 1 AND u.is_inactive = 0 AND COALESCE(u.id_rol, 0) NOT IN (1, 2)
    JOIN CONTRATISTA o ON o.id = u.id_contratista_owner AND o.estado = 1
    LEFT JOIN CONTRATISTA oe ON oe.id = o.id_empresa
   WHERE rr.id_dealer_asigned > 0
     AND COALESCE(oe.type, 0) <> 1
     AND NOT EXISTS (SELECT 1 FROM USUARIO_ROL_REL a WHERE a.id_usuario = u.id_usuario AND a.id_rol IN (1, 2))
   GROUP BY rr.id_usuario, u.id_contratista_owner`

  const pick = async (label: string, having: string, order: string, extraWhere = ''): Promise<{ label: string; idUsuario: number; idEmpresa: number }> => {
    const sql = `SELECT rr.id_usuario AS idUsuario, u.id_contratista_owner AS idEmpresa ${SAMPLE_FROM.replace('GROUP BY', `${extraWhere} GROUP BY`)}
                 HAVING COUNT(DISTINCT rr.id_dealer_asigned) >= 2 ${having} ORDER BY ${order}, rr.id_usuario LIMIT 1`
    const rows: Array<{ idUsuario: unknown; idEmpresa: unknown }> = await srs.query(sql)
    if (!rows.length) throw new Error(`La copia local no tiene: ${label}`)
    return { label, idUsuario: Number(rows[0].idUsuario), idEmpresa: Number(rows[0].idEmpresa) }
  }

  const viewerOf = async (idUsuario: number, idEmpresa: number): Promise<WoViewer> => {
    const [{ isDealer }]: Array<{ isDealer: unknown }> = await srs.query('SELECT IS_USER_DEALER(?) AS isDealer', [idUsuario])
    // Ninguno de la muestra es administrador (la consulta los deja afuera): rol efectivo 0.
    return loadWoViewer(srs, { idUsuario, idRol: 0, isUserDealer: Number(isDealer) === 1 }, idEmpresa)
  }

  let sample: Array<{ label: string; idUsuario: number; idEmpresa: number }>

  beforeAll(async () => {
    srs = new DataSource({ ...srsDataSourceOptions, logging: false } as ConstructorParameters<typeof DataSource>[0])
    await srs.initialize()
    const found = [
      await pick('un interno con Price en unos dealers y en otros no', 'AND SUM(rr.view_price = 0) BETWEEN 1 AND COUNT(*) - 1', 'COUNT(DISTINCT rr.id_dealer_asigned) DESC'),
      await pick('un interno con dos filas en un mismo dealer', 'AND COUNT(*) > COUNT(DISTINCT rr.id_dealer_asigned)', 'COUNT(*) - COUNT(DISTINCT rr.id_dealer_asigned) DESC'),
      await pick('un interno con PO apagado en alguna fila', 'AND SUM(rr.view_po = 0) > 0', 'SUM(rr.view_po = 0) DESC'),
      await pick('un interno con PO sin dato en la fila (lo decide el dealer)', 'AND SUM(rr.view_po IS NULL) > 0 AND SUM(rr.view_salesman IS NULL) > 0', 'COUNT(DISTINCT rr.id_dealer_asigned)'),
      await pick('un interno con TAG en algún dealer', 'AND SUM(rr.view_tag = 1) > 0', 'COUNT(DISTINCT rr.id_dealer_asigned) DESC'),
      await pick('el interno con más dealers', '', 'COUNT(DISTINCT rr.id_dealer_asigned) DESC'),
      await pick('un interno con algún ícono apagado', 'AND SUM(rr.has_print_icon = 0 OR rr.has_obs_icon = 0 OR rr.has_promise_date_icon = 0) > 0', 'COUNT(DISTINCT rr.id_dealer_asigned) DESC'),
    ]
    // Y uno de otra empresa que la del primero, si la copia tiene.
    const others: Array<{ idUsuario: unknown; idEmpresa: unknown }> = await srs.query(
      `SELECT rr.id_usuario AS idUsuario, u.id_contratista_owner AS idEmpresa ${SAMPLE_FROM.replace('GROUP BY', 'AND u.id_contratista_owner <> ? GROUP BY')}
       HAVING COUNT(DISTINCT rr.id_dealer_asigned) >= 2 ORDER BY COUNT(DISTINCT rr.id_dealer_asigned) DESC, rr.id_usuario LIMIT 1`,
      [found[0].idEmpresa],
    )
    if (others.length) found.push({ label: 'un interno de otra empresa', idUsuario: Number(others[0].idUsuario), idEmpresa: Number(others[0].idEmpresa) })
    // Sin repetir usuario.
    sample = found.filter((s, i) => found.findIndex((o) => o.idUsuario === s.idUsuario) === i)
  }, 120_000)

  afterAll(async () => {
    await srs?.destroy()
  })

  it('la muestra tiene varios usuarios distintos', () => {
    expect(sample.length).toBeGreaterThanOrEqual(4)
  })

  it('para cada usuario con mapa: los mismos dealers y las 22 casillas iguales a las de PHP', async () => {
    const report: string[] = []
    for (const s of sample) {
      const php = phpView(s.idUsuario, s.idEmpresa)
      expect({ user: s.idUsuario, ok: php.ok, error: php.error }).toEqual({ user: s.idUsuario, ok: true, error: undefined })

      const viewer = await viewerOf(s.idUsuario, s.idEmpresa)
      const { rows, dealerRels } = await loadWoViewSources(srs, viewer)
      const carries = woCarriesViewMap(viewer, rows)
      expect({ user: s.idUsuario, label: s.label, hasMap: carries }).toEqual({ user: s.idUsuario, label: s.label, hasMap: php.hasMap })
      if (!php.hasMap) continue

      const nest = woViewRawMap(rows, dealerRels, viewer.isUserDealer)
      const phpMap = php.map ?? {}
      expect({ user: s.idUsuario, dealers: Object.keys(nest).sort() }).toEqual({ user: s.idUsuario, dealers: Object.keys(phpMap).sort() })

      const differences: string[] = []
      for (const idDealer of Object.keys(phpMap)) {
        for (const field of WO_VIEW_RAW_FIELDS) {
          const a = (nest[Number(idDealer)] as WoViewRaw)[field]
          const b = phpValue(phpMap[idDealer][field])
          if (a !== b) differences.push(`usuario ${s.idUsuario} dealer ${idDealer} ${field}: Nest ${a} / PHP ${b}`)
        }
      }
      expect(differences).toEqual([])

      // Y lo que llega a la pantalla: las casillas resueltas de Nest contra las de PHP leídas como las lee el navegador.
      const view = resolveWoView(viewer, rows, dealerRels, null)
      expect(view.hasMap).toBe(true)
      for (const idDealer of Object.keys(phpMap)) {
        const fromPhp = woViewFlagsOf(Object.fromEntries(WO_VIEW_RAW_FIELDS.map((f) => [f, phpValue(phpMap[idDealer][f])])) as WoViewRaw, viewer.idRol)
        expect({ user: s.idUsuario, idDealer, flags: view.byDealer?.[Number(idDealer)] }).toEqual({ user: s.idUsuario, idDealer, flags: fromPhp })
      }
      report.push(`${s.label}: usuario ${s.idUsuario}, empresa ${s.idEmpresa}, ${Object.keys(phpMap).length} dealers`)
    }
    // Lo que se comparó, a la vista en la salida de la prueba.
    console.info(`Mapa por dealer comparado con PHP:\n${report.join('\n')}`)
    expect(report.length).toBeGreaterThanOrEqual(4)
  }, 300_000)

  it('un interno con filas en un solo dealer no lleva mapa, ni en Nest ni en PHP', async () => {
    const rows: Array<{ idUsuario: unknown; idEmpresa: unknown }> = await srs.query(
      `SELECT rr.id_usuario AS idUsuario, u.id_contratista_owner AS idEmpresa ${SAMPLE_FROM}
       HAVING COUNT(DISTINCT rr.id_dealer_asigned) = 1 AND COUNT(*) = 1 ORDER BY rr.id_usuario LIMIT 1`,
    )
    if (!rows.length) throw new Error('La copia local no tiene un interno con una sola fila de rol')
    const idUsuario = Number(rows[0].idUsuario)
    const idEmpresa = Number(rows[0].idEmpresa)
    const php = phpView(idUsuario, idEmpresa)
    expect({ ok: php.ok, hasMap: php.hasMap, map: php.map }).toEqual({ ok: true, hasMap: false, map: null })
    const viewer = await viewerOf(idUsuario, idEmpresa)
    const { rows: rolRows, dealerRels } = await loadWoViewSources(srs, viewer)
    expect(resolveWoView(viewer, rolRows, dealerRels, rolRows[0]?.id ?? null)).toMatchObject({ hasMap: false, byDealer: null })
  }, 120_000)

  it('el Admin General no lleva mapa, ni en Nest ni en PHP', async () => {
    const rows: Array<{ id: unknown }> = await srs.query('SELECT u.id_usuario AS id FROM usuarios u WHERE u.id_rol = 1 AND u.estado = 1 AND u.is_inactive = 0 ORDER BY u.id_usuario LIMIT 1')
    if (!rows.length) throw new Error('La copia local no tiene un Admin General activo')
    const idUsuario = Number(rows[0].id)
    const idEmpresa = sample[0].idEmpresa
    expect(phpView(idUsuario, idEmpresa)).toMatchObject({ ok: true, hasMap: false, map: null })
    const viewer = await loadWoViewer(srs, { idUsuario, idRol: 1, isUserDealer: false }, idEmpresa)
    const { rows: rolRows, dealerRels } = await loadWoViewSources(srs, viewer)
    expect(rolRows).toEqual([])
    expect(resolveWoView(viewer, rolRows, dealerRels, idEmpresa)).toMatchObject({ hasMap: false, byDealer: null, fallback: { viewTag: false, hasQtyOwnColumn: false, viewPrice: true } })
  }, 120_000)
})
