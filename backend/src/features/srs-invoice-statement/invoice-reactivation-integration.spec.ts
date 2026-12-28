/**
 * Reactivar una invoice eliminada (plans/plan-reactivar-invoice, T2) contra la copia local de PROD, con invoices reales de Auto Wax. **Deja todo como estaba:**
 * - lo de Nest corre dentro de una transacción que se deshace siempre (`inRollback`);
 * - eliminar lo hace el PHP de verdad (`InvoiceStatementDeleteService`, en el contenedor `php-dev-apache`), sobre HGO4362, y
 *   `afterAll` la devuelve a activa y borra su foto y su log. Sin la base, o si le falta algo, falla.
 */
import 'dotenv/config'
import { execFileSync } from 'node:child_process'

import { NotFoundException } from '@nestjs/common'
import { ConfigModule } from '@nestjs/config'
import { Test, TestingModule } from '@nestjs/testing'
import { TypeOrmModule } from '@nestjs/typeorm'
import { DataSource } from 'typeorm'
import { addTransactionalDataSource, initializeTransactionalContext, runInTransaction } from 'typeorm-transactional'

import configuration from 'src/configuration'
import { dataSourceOptions } from 'src/typeorm.config'
import { SRS_CONNECTION, srsDataSourceOptions } from 'src/srs/srs.datasource'
import { SrsContext } from 'src/srs/auth/srs-auth-context.service'
import { SrsPermissionRepository } from 'src/srs/auth/srs-permission.repository'
import { GenericInvoiceRepository } from 'src/srs/billing/repository/generic-invoice.repository'
import { WoToBeBilledRepository } from 'src/srs/billing/repository/wo-to-be-billed.repository'
import type { WoToBeBilledFilter } from 'src/srs/billing/wo-to-be-billed-sql'
import { SrsBillingModule } from 'src/srs/billing/srs-billing.module'
import { InvoiceReactivationDto } from './dto/invoice-reactivation.dto'
import { InvoiceReactivationRulesRepository } from './repository/invoice-reactivation-rules.repository'
import { InvoiceReactivationFacadeService } from './service/invoice-reactivation-facade.service'
import { SrsInvoiceStatementModule } from './srs-invoice-statement.module'
import { NO_MARK, clearPending, localCopy, pendingMark } from 'src/testing/local-copy'

const { db: LOCAL_COPY, container: LOCAL_INSTANCE } = localCopy()

const PROV = 79
const USER = 9339
const admin: SrsContext = { idUsuario: USER, idUsuarioRolrel: null, idRol: 2, idDealerProvider: PROV, isUserDealer: false, isActive: true }

const I3561 = 610894 // By Services, sus 100 WO están en la 3565
const BMWIN121 = 623705 // TTK, sus 64 ponchadas están en la BMWIN122
const TMI2178 = 616402 // TTK, dos ponchadas corregidas 8 minutos después de eliminarla
const TMI2179 = 616523 // TTK eliminada, con las mismas 6 ponchadas
const B8114 = 608527 // Generic de otra empresa: líneas a mano y 24 ponchadas «only timecard» que están en la B8122
const NPH910 = 613908 // Generic, con la NPH909 activa por lo mismo
const LF1029 = 619262 // Generic: el registro es de su alta, y el PO y el RO se cargaron antes de eliminarla
const TMI2061 = 503689 // By Services: una de sus WO se editó después y perdió su servicio
const PSIO385 = 607980 // By Services de octubre, sin choque
const CON_RENGLON = 616490 // 4746 de la empresa 217: un renglón con el servicio de otra WO
const HGO4362 = 624834 // By Services activa: 27 Full Detail. Esas WO tienen además Perma safe en la HGO4361
const HGO4361 = 624833

class Rollback extends Error {}

async function inRollback(fn: () => Promise<void>): Promise<void> {
  let failure: unknown
  try {
    await runInTransaction(async () => {
      try {
        await fn()
      } catch (e) {
        failure = e
      }
      throw new Rollback()
    })
  } catch (e) {
    if (!(e instanceof Rollback)) throw e
  }
  if (failure) throw failure
}

/** Elimina con el mismo servicio de PHP que usan PRO y legacy. */
function phpDelete(id: number): void {
  const script = `<?php
$_SERVER['REQUEST_URI']='/'; $_SERVER['HTTP_HOST']='srs.com'; $_SERVER['PHP_SELF']='/index.php';
$path='/var/www/srs.com/public'; chdir($path); error_reporting(0);
foreach (['/config.php','/php/utils/DB_connect.php','/php/utils/RequestUtil.php','/php/utils/GeneralUtils.php','/php/utils/DataTableManager.php','/php/services/UsuarioService.php','/php/services/InvoiceService.php','/php/services/DealerRelService.php','/php/services/invoice/InvoiceStatementService.php','/php/services/invoice/InvoiceStatementDeleteService.php'] as $f) include_once $path.$f;
$where = DB_Connect::connect()->query('SELECT CONCAT(@@hostname, " ", DATABASE())')->fetchColumn();
if ($where !== '${LOCAL_INSTANCE} ${LOCAL_COPY}') { echo 'otra base: '.$where; exit; }
$usr = new Usuario(${USER}); $usr->contratistaOwner = new Contratista(${PROV}); $usr->empresa = new Contratista(${PROV});
$ok = (new InvoiceStatementDeleteService())->delete((new InvoiceStatementService())->getById(${id}), $usr);
echo DB_DATABASE.' '.($ok ? 'deleted' : 'already');`
  const out = execFileSync('docker', ['exec', '-i', 'php-dev-apache', 'php'], { input: script, timeout: 30_000 }).toString()
  expect(out).toBe(`${LOCAL_COPY} deleted`)
}

describe('Reactivar una invoice — contra la copia local', () => {
  jest.setTimeout(120_000)
  let moduleRef: TestingModule
  let db: DataSource
  let other: DataSource
  let facade: InvoiceReactivationFacadeService
  let rules: InvoiceReactivationRulesRepository
  let permissions: SrsPermissionRepository
  let maxLog = NO_MARK
  /** La eliminó esta corrida: solo entonces se devuelve a activa y se borran su foto y su Log. */
  let deletedHere = false
  let pending = NO_MARK
  let maxPhoto = NO_MARK

  const restore = async () => {
    if (!deletedHere) return
    await other.query(
      `DELETE l FROM INVOICE_STATEMENT_DELETED_LINE l JOIN INVOICE_STATEMENT_DELETED d ON d.id = l.id_statement_deleted WHERE d.id_statement = ? AND d.id > ?`,
      [HGO4362, maxPhoto],
    )
    await other.query('DELETE FROM INVOICE_STATEMENT_DELETED WHERE id_statement = ? AND id > ?', [HGO4362, maxPhoto])
    await other.query('DELETE FROM LOG_CHANGE WHERE id > ? AND id_invoice_statement = ?', [maxLog, HGO4362])
    await other.query('UPDATE INVOICE_STATEMENT SET estado = 1 WHERE id = ?', [HGO4362])
    await clearPending(other, pending, { id_statement: [HGO4362] })
  }

  beforeAll(async () => {
    initializeTransactionalContext()
    moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ load: [configuration], isGlobal: true }),
        TypeOrmModule.forRootAsync({
          useFactory: () => ({ ...dataSourceOptions, logging: false }) as typeof dataSourceOptions,
          dataSourceFactory: async (options) => addTransactionalDataSource(new DataSource(options ?? dataSourceOptions)),
        }),
        TypeOrmModule.forRootAsync({ name: SRS_CONNECTION, useFactory: () => ({ ...srsDataSourceOptions, logging: false }) as typeof srsDataSourceOptions }),
        SrsBillingModule,
        SrsInvoiceStatementModule,
      ],
    }).compile()
    db = moduleRef.get(DataSource)
    other = await new DataSource({ ...dataSourceOptions, logging: false, poolSize: 2 } as typeof dataSourceOptions).initialize()
    facade = moduleRef.get(InvoiceReactivationFacadeService)
    rules = moduleRef.get(InvoiceReactivationRulesRepository)
    permissions = moduleRef.get(SrsPermissionRepository)
    const [m]: { m: unknown }[] = await other.query('SELECT MAX(id) AS m FROM LOG_CHANGE')
    maxLog = Number(m.m)
    // Tiene que estar activa: si no, alguien la está usando y no se toca. Las fotos que ya tenga (de probarla a mano) se quedan.
    const [state]: { base: string; estado: unknown; photo: unknown }[] = await other.query(
      `SELECT DATABASE() AS base, s.estado, (SELECT COALESCE(MAX(d.id), 0) FROM INVOICE_STATEMENT_DELETED d) AS photo
         FROM INVOICE_STATEMENT s WHERE s.id = ?`,
      [HGO4362],
    )
    expect({ base: state.base, estado: Number(state.estado) }).toEqual({ base: LOCAL_COPY, estado: 1 })
    maxPhoto = Number(state.photo)
    pending = await pendingMark(other)
    deletedHere = true
    phpDelete(HGO4362)
  }, 120_000)

  afterAll(async () => {
    if (other?.isInitialized) {
      await restore()
      await other.destroy()
    }
    await moduleRef?.close()
  }, 120_000)

  const review = (id: number, ctx = admin) => facade.review(ctx, id)
  const reactivate = async (id: number) => facade.reactivate(admin, id, (await review(id)).revision)
  const shape = (r: InvoiceReactivationDto) => ({ can: r.canReactivate, reason: r.reason })

  describe('lo que frena', () => {
    it('3561: sus 100 WO están en la 3565', async () => {
      const r = await review(I3561)
      expect(shape(r)).toEqual({ can: false, reason: 'ALREADY_INVOICED' })
      expect(r.workOrders).toHaveLength(100)
      expect(new Set(r.workOrders.map((w) => w.invoice))).toEqual(new Set(['3565']))
      expect(r.workOrders[0]).toEqual({ wo: 'GM-167863', service: 'Service Wash', invoice: '3565' })
      await expect(facade.reactivate(admin, I3561, r.revision)).rejects.toMatchObject({ code: 'ALREADY_INVOICED' })
    })
    it('BMWIN121: sus 64 ponchadas están en la BMWIN122', async () => {
      const r = await review(BMWIN121)
      expect(shape(r)).toEqual({ can: false, reason: 'ALREADY_INVOICED' })
      expect(r.punches).toHaveLength(64)
      expect(new Set(r.punches.map((p) => p.invoice))).toEqual(new Set(['BMWIN122']))
    })
    it('B8114: las ponchadas «only timecard» también frenan', async () => {
      const [{ p }]: { p: unknown }[] = await db.query('SELECT id_dealer_provider AS p FROM INVOICE_STATEMENT WHERE id = ?', [B8114])
      const r = await review(B8114, { ...admin, idDealerProvider: Number(p) })
      expect(shape(r)).toEqual({ can: false, reason: 'ALREADY_INVOICED' })
      expect(r.punches).toHaveLength(24)
    })
    it('un renglón con el servicio de otra WO no cuenta', async () => {
      const r = await review(CON_RENGLON, { ...admin, idDealerProvider: 217 })
      const [{ wo, name }]: { wo: string; name: string }[] = await db.query(
        'SELECT (SELECT full_nro FROM INVOICE WHERE id = 4416359) AS wo, (SELECT nombre FROM INVOICE_SERVICE WHERE id = 9557) AS name',
      )
      expect(r.workOrders.filter((w) => w.wo === wo && w.service === name)).toEqual([])
    })
    it('de otra empresa: 404', async () => {
      await expect(review(I3561, { ...admin, idDealerProvider: 232 })).rejects.toThrow(NotFoundException)
    })
    it('Lock Date: frena a quien no tiene el permiso y no a un Admin', async () => {
      const users: { id: unknown; f: unknown; ok: unknown }[] = await db.query(
        `SELECT * FROM (SELECT u.id_usuario AS id, CHECK_DATE_FREEZE(u.id_usuario, s.id_dealer, s.id_dealer_provider, s.fecha_desde) AS f,
                RESTRICTION_DEALER_V2(u.id_usuario, s.id_dealer) AS ok
           FROM INVOICE_STATEMENT s JOIN usuarios u ON u.id_contratista_owner = s.id_dealer_provider AND u.id_rol_system_v2 > 0
          WHERE s.id = ?) t WHERE t.f = 0 AND t.ok = 1 LIMIT 1`,
        [PSIO385],
      )
      expect(users).toHaveLength(1)
      const operative = { ...admin, idUsuario: Number(users[0].id), idRol: 9999 }
      const spies = [
        jest.spyOn(permissions, 'assertRolAccion').mockResolvedValue(undefined),
        jest.spyOn(permissions, 'assertInternalSession').mockResolvedValue(undefined),
      ]
      try {
        expect(shape(await review(PSIO385, operative))).toEqual({ can: false, reason: 'LOCK_DATE' })
      } finally {
        spies.forEach((s) => s.mockRestore())
      }
      expect(shape(await review(PSIO385))).toEqual({ can: true, reason: null })
    })
  })

  describe('TTK y Generic eliminadas antes de este cambio', () => {
    it('TMI2178: le corrigieron las horas, frena; con ella activa, la TMI2179 frena por las mismas ponchadas', async () => {
      await inRollback(async () => {
        // Como estaba en PROD, aunque en la copia la hayan reactivado y eliminado de nuevo para probar.
        await db.query('DELETE l FROM INVOICE_STATEMENT_DELETED_LINE l JOIN INVOICE_STATEMENT_DELETED d ON d.id = l.id_statement_deleted WHERE d.id_statement = ?', [TMI2178])
        await db.query('DELETE FROM INVOICE_STATEMENT_DELETED WHERE id_statement = ?', [TMI2178])
        const [back]: { id: unknown }[] = await db.query(
          `SELECT MIN(id) AS id FROM LOG_CHANGE WHERE id_invoice_statement = ? AND desc_cambio = 'Invoice reactivated'`,
          [TMI2178],
        )
        if (back.id !== null) await db.query('DELETE FROM LOG_CHANGE WHERE id_invoice_statement = ? AND id >= ?', [TMI2178, Number(back.id)])
        await db.query('UPDATE INVOICE_STATEMENT SET estado = 0 WHERE id = ?', [TMI2178])
        const r = await review(TMI2178)
        expect(r).toMatchObject({ canReactivate: false, reason: 'PUNCHES_CORRECTED', total: 1131.03 })
        expect(r.changedPunches).toEqual({ count: 2, saved: 1131.03, today: 1368.63 })
        expect(r.differences).toContainEqual({
          item: 'Erik Chapman Perez · 11/08/2026',
          change: 'PUNCH_IN',
          before: '08:30:59 AM',
          now: '08:30:00 AM',
          edited: { at: expect.stringMatching(/^2026-11-/), by: expect.stringMatching(/\w/) },
        })
        expect(r.differences.filter((d) => d.change === 'PUNCH_OUT')).toHaveLength(2)
        await expect(facade.reactivate(admin, TMI2178, r.revision)).rejects.toMatchObject({ code: 'PUNCHES_CORRECTED' })

        await db.query('UPDATE INVOICE_STATEMENT SET estado = 1 WHERE id = ?', [TMI2178])
        const after = await review(TMI2179)
        expect(shape(after)).toEqual({ can: false, reason: 'ALREADY_INVOICED' })
        expect(after.punches).toHaveLength(6)
      })
    })
    it('NPH910: idéntica a su registro, y avisa que la NPH909 es igual', async () => {
      const r = await review(NPH910)
      expect(r).toMatchObject({ canReactivate: true, comparable: true, differences: [], total: 2500 })
      expect(r.sameGenerics).toEqual([{ invoice: 'NPH909', total: 2500 }])
    })
    it('LF1029: el PO y el RO se pusieron antes de eliminarla, no son cambios', async () => {
      const r = await review(LF1029)
      expect(r).toMatchObject({ canReactivate: true, comparable: true })
      expect(r.differences.filter((d) => ['PO', 'RO'].includes(d.change))).toEqual([])
    })
    it('TMI2061: la WO se editó después y ya no tiene «Delivery Models 3/Y»', async () => {
      const r = await review(TMI2061)
      expect(r).toMatchObject({ canReactivate: true, snapshot: false, comparable: false })
      expect(r.differences).toContainEqual({
        item: 'TMO35966 · Delivery Models 3/Y',
        change: 'SERVICE_REMOVED',
        before: null,
        now: null,
        edited: { at: expect.stringMatching(/^2026-/), by: expect.stringMatching(/\w/) },
      })
    })
    it('PSIO385: sin foto, no se puede comparar y se dice', async () => {
      const r = await review(PSIO385)
      expect(r).toMatchObject({ canReactivate: true, snapshot: false, comparable: false, totalBefore: null })
      expect(r.deletedAt).toMatch(/^2026-/)
    })
  })

  describe('HGO4362, eliminada por el PHP con su foto', () => {
    const price = (value: number) =>
      db.query(
        `UPDATE INVOICE_SERVICE_REL isr JOIN INVOICE i ON i.id = isr.id_invoice JOIN INVOICE_STATEMENT_INV_REL r
             ON r.id_invoice = isr.id_invoice AND r.id_invoice_service = isr.id_service_invoice AND r.id_statement = ?
            SET isr.price = ? WHERE i.full_nro = 'HG025549'`,
        [HGO4362, value],
      )

    /** El precio de la WO y el total de hoy: en la copia se los cambia quien prueba la pantalla a mano. */
    const current = async (): Promise<{ price: number; total: number }> => {
      const [r]: { price: unknown; total: unknown }[] = await db.query(
        `SELECT isr.price, GET_TOTAL_BY_STATEMENT(s.id, s.discount, NULL, s.discount_type, NULL) AS total
           FROM INVOICE_STATEMENT s JOIN INVOICE_STATEMENT_INV_REL r ON r.id_statement = s.id JOIN INVOICE i ON i.id = r.id_invoice
           JOIN INVOICE_SERVICE_REL isr ON isr.id_invoice = r.id_invoice AND isr.id_service_invoice = r.id_invoice_service
          WHERE s.id = ? AND i.full_nro = 'HG025549'`,
        [HGO4362],
      )
      return { price: Number(r.price), total: Number(r.total) }
    }
    const money = (n: number) => `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

    it('idéntica: no avisa nada, tampoco por Perma safe, que está en la HGO4361 (D1)', async () => {
      const { total } = await current()
      expect(total).toBeGreaterThan(0)
      const r = await review(HGO4362)
      expect(r).toMatchObject({
        canReactivate: true, snapshot: true, comparable: true, differences: [], total, totalBefore: total, workOrders: [], hasPayment: false,
      })
    })

    it('si la otra fuera individual, frena la WO entera', async () => {
      await inRollback(async () => {
        await db.query('UPDATE INVOICE_STATEMENT SET statement_type = 1 WHERE id = ?', [HGO4361])
        const r = await review(HGO4362)
        expect(shape(r)).toEqual({ can: false, reason: 'ALREADY_INVOICED' })
        expect(r.workOrders).toHaveLength(27)
      })
    })

    it('cambia un precio: los dos precios y los dos totales; con la huella vieja no se reactiva', async () => {
      await inRollback(async () => {
        const seen = await review(HGO4362)
        const before = await current()
        await price(before.price + 5)
        const r = await review(HGO4362)
        expect(r.differences).toEqual([
          { item: 'HG025549 · Full Detail', change: 'PRICE', before: money(before.price), now: money(before.price + 5), edited: null },
          { item: 'HGO4362', change: 'TOTAL', before: money(before.total), now: money(before.total + 5), edited: null },
        ])
        // Después de eliminarla: la última edición de la WO, no que alguien leyó un servicio.
        const log = (text: string, minutes: number) =>
          db.query(
            `INSERT INTO LOG_CHANGE (id_invoice, id_autor, desc_cambio, fecha)
             SELECT id, ?, ?, NOW() + INTERVAL ? MINUTE FROM INVOICE WHERE full_nro = 'HG025549'`,
            [USER, text, minutes],
          )
        await log('Status: Completed', 1)
        await log('Service Full Detail was readed', 2)
        const [author]: { nombre: string }[] = await db.query('SELECT TRIM(nombre) AS nombre FROM usuarios WHERE id_usuario = ?', [USER])
        const edited = await review(HGO4362)
        expect(edited.differences.map((d) => d.edited?.by ?? null)).toEqual([author.nombre, null])
        r.revision = edited.revision
        await expect(facade.reactivate(admin, HGO4362, seen.revision)).rejects.toMatchObject({ code: 'REVIEW_CHANGED' })
        await expect(facade.reactivate(admin, HGO4362, r.revision)).resolves.toEqual({ idStatement: HGO4362, fullNro: 'HGO4362' })
      })
    })

    it('legacy saca las líneas de una WO que se facturó de nuevo: frena por la foto', async () => {
      await inRollback(async () => {
        const [line]: { id_invoice: unknown; id_invoice_service: unknown }[] = await db.query(
          'SELECT id_invoice, id_invoice_service FROM INVOICE_STATEMENT_INV_REL WHERE id_statement = ? ORDER BY id LIMIT 1',
          [HGO4362],
        )
        await db.query('DELETE FROM INVOICE_STATEMENT_INV_REL WHERE id_statement = ? AND id_invoice = ?', [HGO4362, line.id_invoice])
        expect((await review(HGO4362)).differences.map((d) => d.change)).toEqual(['NOT_ON_INVOICE', 'TOTAL'])
        await db.query('INSERT INTO INVOICE_STATEMENT_INV_REL (id_statement, id_invoice, id_invoice_service) VALUES (?, ?, ?)', [
          I3561 + 4, // la 3565, activa
          line.id_invoice,
          line.id_invoice_service,
        ])
        const r = await review(HGO4362)
        expect(shape(r)).toEqual({ can: false, reason: 'ALREADY_INVOICED' })
        expect(r.workOrders).toHaveLength(1)
      })
    })

    it('reactivar: una sola línea en el log, nada más cambia, y sus WO dejan de estar pendientes', async () => {
      await inRollback(async () => {
        const row = async () =>
          (await db.query('SELECT *, GET_TOTAL_BY_STATEMENT(id, discount, NULL, discount_type, NULL) AS total FROM INVOICE_STATEMENT WHERE id = ?', [HGO4362]))[0]
        const lines = () => db.query('SELECT * FROM INVOICE_STATEMENT_INV_REL WHERE id_statement = ? ORDER BY id', [HGO4362])
        const [before, linesBefore] = [await row(), await lines()]
        const filter: WoToBeBilledFilter = {
          idDealerProvider: PROV, idDealer: Number(before.id_dealer), dateFrom: null, dateTo: null, status: [], departments: [],
          services: [], invoiceType: null, includeZero: false, approved: '', wo: null, stock: null, price: null, ro: null, po: null,
          woIds: linesBefore.map((l: { id_invoice: unknown }) => Number(l.id_invoice)),
        }
        const pending = async () => {
          const fromLines = new Set(linesBefore.map((l: { id_invoice: unknown; id_invoice_service: unknown }) => `${l.id_invoice}:${l.id_invoice_service}`))
          return (await moduleRef.get(WoToBeBilledRepository, { strict: false }).pendingLines(filter)).filter((l) => fromLines.has(`${l.idInvoice}:${l.idServiceInvoice}`)).length
        }
        expect(await pending()).toBe(27)
        await reactivate(HGO4362)
        expect(await pending()).toBe(0)
        expect(await row()).toEqual({ ...before, estado: 1 })
        expect(await lines()).toEqual(linesBefore)
        const logs: { d: string; u: unknown; o: string }[] = await db.query(
          "SELECT desc_cambio AS d, id_autor AS u, origen AS o FROM LOG_CHANGE WHERE id_invoice_statement = ? AND desc_cambio = 'Invoice reactivated' AND id > ?",
          [HGO4362, maxLog],
        )
        expect(logs.map((l) => ({ ...l, u: Number(l.u) }))).toEqual([{ d: 'Invoice reactivated', u: USER, o: 'pro' }])
        // La prueba que cierra el círculo: ninguna de sus líneas vivas está en otra activa.
        const own = new Set(linesBefore.map((l: { id_invoice: unknown; id_invoice_service: unknown }) => `${l.id_invoice}:${l.id_invoice_service}`))
        const elsewhere = await rules.workOrdersOnActiveInvoices(filter.woIds, HGO4362, PROV)
        expect(elsewhere.filter((o) => own.has(`${o.idInvoice}:${o.idService}`))).toEqual([])
        expect(shape(await review(HGO4362))).toEqual({ can: false, reason: 'ALREADY_ACTIVE' })
      })
    })

    it('reactivada y eliminada otra vez a mano en la base: la foto vieja no se usa', async () => {
      await inRollback(async () => {
        await reactivate(HGO4362)
        await db.query('UPDATE INVOICE_STATEMENT SET estado = 0 WHERE id = ?', [HGO4362])
        expect(await review(HGO4362)).toMatchObject({ canReactivate: true, snapshot: false, deletedAt: null, comparable: false })
      })
    })
  })

  describe('la regla común no cambió lo que ya la usaba', () => {
    it('«Add TTK»: las mismas ponchadas que con la condición de antes', async () => {
      const dealers: { d: unknown }[] = await db.query(
        `SELECT id_dealer AS d FROM TTK_EMPLOYEE_WORK WHERE id_dealer_provider = ? AND punch_in >= '2026-11-23' AND estado = 1 GROUP BY 1 ORDER BY COUNT(*) DESC LIMIT 4`,
        [PROV],
      )
      let total = 0
      for (const { d } of dealers) {
        const now = await moduleRef.get(GenericInvoiceRepository, { strict: false }).listTtkPunches({ idDealer: Number(d), idDealerProvider: PROV, dateFrom: '2026-11-23', dateTo: '2026-12-04' })
        const before: { id: unknown }[] = await db.query(
          `SELECT tew.id FROM TTK_EMPLOYEE_WORK tew WHERE tew.estado = 1 AND tew.id_dealer = ? AND tew.id_dealer_provider = ?
              AND tew.id_payment_type <> 3 AND tew.id_payment_type <> 15003 AND tew.punch_in BETWEEN '2026-11-23' AND DATE_ADD('2026-12-04', INTERVAL 1 DAY)
              AND NOT EXISTS (SELECT l.id FROM INVOICE_STATEMENT_INV_REL l JOIN INVOICE_STATEMENT s ON s.id = l.id_statement AND s.estado = 1 WHERE l.id_employee_work = tew.id)`,
          [d, PROV],
        )
        expect(now.map((p) => p.idEmployeeWork).sort()).toEqual(before.map((p) => Number(p.id)).sort())
        total += now.length
      }
      expect(total).toBeGreaterThan(0)
    })
  })
})
