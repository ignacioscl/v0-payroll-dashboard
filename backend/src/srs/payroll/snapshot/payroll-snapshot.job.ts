import { BadRequestException, Injectable } from '@nestjs/common'

import { PayrollPeriodStateService } from '../../../features/payroll-period-state/service/payroll-period-state.service'
import { PayrollSnapshotRecalcRequest } from '../../../features/payroll-snapshot-recalc-request/entity/payroll-snapshot-recalc-request.entity'
import { PayrollSnapshotRecalcRequestService } from '../../../features/payroll-snapshot-recalc-request/service/payroll-snapshot-recalc-request.service'
import { LiveWindow, liveWindowOf } from '../../../features/srs-expense/rules/expense-piecework-recalc'
import { ExpensePieceworkRecalcService } from '../../../features/srs-expense/service/expense-piecework-recalc.service'
import { emptyJobResult, JobContext, JobForm, JobHandler, JobResult } from '../../../jobs/job.interface'
import { proratedDayId } from './payment-type-ids'
import { calculatePeriod } from './payroll-period.calculator'
import {
  addDays,
  addMonths,
  CALC_VERSION,
  isYmd,
  maxDate,
  minDate,
  PAYROLL_TIME_ZONE,
  snapshotCutoff,
  todayInZone,
  utcDateTime,
} from './payroll-dates'
import { PayrollFingerprintRepository, periodFingerprint, ProviderFingerprintSource } from './payroll-fingerprint.repository'
import { PayrollPeriod, PayrollProviderConfig, SnapshotRow } from './payroll-snapshot.types'
import { PayrollSnapshotWriter } from './payroll-snapshot.writer'
import { PayrollSourceRepository } from './payroll-source.repository'

export const PAYROLL_SNAPSHOT_JOB = 'payroll-snapshot'

/** Versión del cálculo: vive en `payroll-dates.ts`, junto al corte que depende de ella. */
export { CALC_VERSION }

/** Los períodos que terminaron hace menos de 30 días se recalculan siempre. */
const ALWAYS_RECALC_DAYS = 30

/** Primer día del snapshot (decisión D: 2026-01-01). */
export function payrollSnapshotFrom(): string {
  const raw = process.env.PAYROLL_SNAPSHOT_FROM?.trim()
  return isYmd(raw) ? raw : '2026-01-01'
}

/** Meses hacia atrás que mira la huella (decisión D: 5). Lo anterior queda congelado. */
function checkMonths(): number {
  const n = Number(process.env.PAYROLL_SNAPSHOT_CHECK_MONTHS)
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 5
}

export interface PayrollSnapshotPayload {
  idContratista?: number
  desde?: string
  hasta?: string
}

interface DryRunTotals {
  [key: string]: { monto: number; montoTax: number; horas: number; filas: number }
}

interface ProviderStats {
  periods: number
  recalculated: number
  rows: number
  failed: number
  /** Pay periods pedidos por legacy que corren esta noche (T6). */
  requested?: number
}

/** Cómo terminó cada período de una empresa en esta corrida (`periodo.desde` → resultado). */
type PeriodOutcome = Map<string, 'ok' | 'failed'>

/** Lo que necesita el cálculo de un rango de períodos de una empresa. */
interface RangeRun {
  /** Recalcula sin mirar la huella: el de la corrida (`ctx.force`) o true para los pedidos de recálculo (T6). */
  force: boolean
  corte: string
  /**
   * `fecha_calculo` (UTC) de todas las filas de la corrida: el instante del que salió `corte`. Los lectores
   * reconstruyen el corte con `snapshotCutoff(fecha_calculo, calc_version)` (plans/plan-corte-snapshot-ayer).
   */
  fechaCalculo: string
  recentLimit: string
  prorated: number
  /** La ventana viva de la corrida de esa empresa (para las expenses Piecework). */
  window: LiveWindow
  ctx: JobContext
  result: JobResult
  stats: ProviderStats
  dryTotals: DryRunTotals
  outcome: PeriodOutcome
  /** Motivo fijo para el log (los pedidos); sin él, el de `recalcReason`. */
  motivo?: string
}

const round4 = (n: number): number => Math.round((n + Number.EPSILON) * 1e4) / 1e4

/**
 * Snapshot diario de payroll (plan §6.3–§6.4). Por empresa y período:
 *  - corte = hoy − 1 (New York, desde la versión 3): nunca entran datos de hoy. Corte, `today` y
 *    `fecha_calculo` salen de un solo instante, el arranque de la corrida, así el corte que se lee
 *    de `fecha_calculo` es siempre el que aplicó el job aunque la corrida cruce la medianoche;
 *  - sin rango: los períodos que terminan dentro de los últimos 5 meses (ventana); los anteriores
 *    quedan congelados;
 *  - recalcula si `force`, si el período terminó hace menos de 30 días, si no tiene estado, si
 *    cambió la huella o si cambió `CALC_VERSION`;
 *  - escribe con DELETE + INSERT en una transacción por período; si un período falla, sigue.
 * `dryRun` calcula sin escribir y devuelve totales por (período, dealer, tipo, concepto).
 *
 * Pedidos de recálculo (plans/plan-piecework-desde-fecha T6, D2): en la corrida sin rango y sin `dryRun`, después de
 * lo suyo, rehace con force cada pay period pedido por legacy (`PAYROLL_SNAPSHOT_RECALC_REQUEST`), recortado a
 * `PAYROLL_SNAPSHOT_FROM` y al corte; uno repetido, o que la noche ya rehízo, corre una vez. Los pedidos de una empresa
 * son un grupo: se marcan hechos todos juntos y solo si todos sus períodos quedaron `ok`; si uno falla, ninguno se marca
 * y el grupo entero vuelve a correr la noche siguiente. Si no se pueden leer los pay periods del grupo o marcarlo hecho,
 * el grupo queda pendiente y cuenta como una unidad fallida (`itemsFailed`): la corrida termina `failed` y avisa. Sin
 * pedidos, la corrida es la de siempre.
 */
@Injectable()
export class PayrollSnapshotJob implements JobHandler<PayrollSnapshotPayload> {
  readonly name = PAYROLL_SNAPSHOT_JOB
  readonly form: JobForm = {
    label: 'Payroll snapshot',
    fields: [
      { key: 'idContratista', type: 'company', label: 'Company' },
      { key: 'desde', type: 'dateFrom', label: 'From' },
      { key: 'hasta', type: 'dateTo', label: 'To' },
      { key: 'force', type: 'boolean', label: 'Force recalculation' },
    ],
  }

  constructor(
    private readonly source: PayrollSourceRepository,
    private readonly fingerprints: PayrollFingerprintRepository,
    private readonly writer: PayrollSnapshotWriter,
    private readonly states: PayrollPeriodStateService,
    private readonly pieceworkRecalc: ExpensePieceworkRecalcService,
    private readonly recalcRequests: PayrollSnapshotRecalcRequestService,
  ) {}

  async run(payload: PayrollSnapshotPayload, ctx: JobContext): Promise<JobResult> {
    const prorated = proratedDayId()
    if (prorated === null) {
      throw new Error('Falta TTK_PRORATED_DAY_ID: sin él las ponchadas Prorated Day se calcularían en $0')
    }
    for (const key of ['desde', 'hasta'] as const) {
      if (payload?.[key] !== undefined && !isYmd(payload[key])) {
        throw new BadRequestException(`payload.${key} tiene que ser YYYY-MM-DD`)
      }
    }

    const from = payrollSnapshotFrom()
    // Un solo instante para toda la corrida: de él salen el corte, `today` y la `fecha_calculo` de cada fila.
    const startedAt = new Date()
    const corte = snapshotCutoff(startedAt)
    const today = todayInZone(PAYROLL_TIME_ZONE, startedAt)
    const fechaCalculo = utcDateTime(startedAt)
    const ventana = addMonths(corte, -checkMonths())
    const recentLimit = addDays(today, -ALWAYS_RECALC_DAYS)
    const explicitRange = !!(payload?.desde || payload?.hasta)
    const rangeFrom = explicitRange ? maxDate(payload.desde ?? from, from) : maxDate(ventana, from)
    const rangeTo = minDate(payload?.hasta ?? corte, corte)
    // La ventana de la noche: también en una corrida a mano con rango (plan v9, R2).
    const nightWindow = { from: maxDate(ventana, from), to: corte }

    const result = emptyJobResult()
    const skippedProviders: number[] = []
    const perProvider: Record<string, ProviderStats> = {}
    const dryTotals: DryRunTotals = {}
    const requestsSummary = { pending: 0, done: 0, leftPending: 0 }

    await ctx.log('info', 'parámetros', { from, corte, ventana, rangeFrom, rangeTo, calcVersion: CALC_VERSION })
    if (rangeFrom > rangeTo) {
      result.summary = { corte, rangeFrom, rangeTo, message: 'rango vacío' }
      return result
    }

    const idContratista = payload?.idContratista !== undefined ? Number(payload.idContratista) : null
    let providers: PayrollProviderConfig[]
    if (idContratista !== null) {
      const one = await this.source.getProvider(idContratista)
      if (!one) throw new BadRequestException(`La empresa ${idContratista} no existe`)
      providers = [one]
    } else {
      providers = await this.source.listProviders(from)
    }

    // T6: los pedidos se leen una vez, antes de la primera empresa. Solo la corrida sin rango los hace (la de la noche,
    // o «Run job» sin fechas); una a mano con rango o en dryRun no los toca.
    const requestsByProvider = new Map<number, PayrollSnapshotRecalcRequest[]>()
    if (!explicitRange && !ctx.dryRun) {
      for (const r of await this.recalcRequests.pending(idContratista)) {
        const id = Number(r.idContratista)
        requestsByProvider.set(id, [...(requestsByProvider.get(id) ?? []), r])
        requestsSummary.pending++
      }
      // Una empresa con pedidos que no entró en la lista (no debería pasar: legacy pide por WO de la empresa).
      for (const id of requestsByProvider.keys()) {
        if (providers.some((p) => p.idContratista === id)) continue
        const one = await this.source.getProvider(id)
        if (one) providers.push(one)
      }
    }

    for (const provider of providers) {
      const group = requestsByProvider.get(provider.idContratista) ?? []
      // payment_method NULL: TTK_DATE_GROUP_REPORT da error 1321. Se saltea (decisión E).
      if (provider.paymentMethod === null) {
        skippedProviders.push(provider.idContratista)
        await ctx.log(
          'warn',
          `empresa ${provider.idContratista} salteada: sin payment_method`,
          group.length ? { pedidosPendientes: group.map((r) => r.id) } : undefined,
        )
        requestsSummary.leftPending += group.length
        continue
      }

      // T6: los pay periods pedidos y la ventana viva de toda la corrida de la empresa (la de la noche ∪ los pedidos),
      // armada antes de recalcular el primer período: así una WO movida entre dos pay periods pedidos da `update` en
      // las expenses Piecework, no $0 (review GPT ciclo 2, G3).
      let requested: PayrollPeriod[] = []
      let requestsReady = true
      if (group.length) {
        try {
          requested = await this.requestedPeriods(provider, group, from, corte)
        } catch (e) {
          requestsReady = false
          // El grupo cuenta como una unidad fallida: la corrida queda `failed` y avisa (onFailed); los pedidos, pendientes.
          result.itemsFailed++
          await ctx.log('error', `empresa ${provider.idContratista}: no se pudieron leer los pay periods pedidos: ${(e as Error)?.message ?? e}`, {
            pedidos: group.map((r) => r.id),
          })
        }
      }
      const window = liveWindowOf(
        nightWindow,
        requested.map((p) => ({ from: p.desde, to: minDate(p.hasta, corte) })),
      )

      const periods = await this.source.getPeriods(provider, rangeFrom, rangeTo)
      const stats: ProviderStats = { periods: periods.length, recalculated: 0, rows: 0, failed: 0 }
      if (group.length) stats.requested = requested.length
      perProvider[provider.idContratista] = stats
      if (group.length && requestsReady) {
        await ctx.log('info', `empresa ${provider.idContratista}: ${group.length} pedidos de recálculo, ${requested.length} pay periods`, {
          pedidos: group.map((r) => r.id),
          periodos: requested.map((p) => `${p.desde}..${p.hasta}`),
          ventana: window,
        })
      }

      const run: RangeRun = {
        force: ctx.force,
        corte,
        fechaCalculo,
        recentLimit,
        prorated,
        window,
        ctx,
        result,
        stats,
        dryTotals,
        outcome: new Map(),
      }
      await this.recalcPeriods(provider, periods, run)

      if (!group.length) continue
      if (!requestsReady) {
        requestsSummary.leftPending += group.length
        continue
      }
      const done = await this.runRequests(provider, group, requested, run)
      if (done) requestsSummary.done += group.length
      else requestsSummary.leftPending += group.length
    }

    result.summary = {
      corte,
      ventana,
      rangeFrom,
      rangeTo,
      calcVersion: CALC_VERSION,
      providers: perProvider,
      skippedProviders,
      ...(requestsSummary.pending ? { recalcRequests: requestsSummary } : {}),
      ...(ctx.dryRun ? { totals: roundTotals(dryTotals) } : {}),
    }
    return result
  }

  /**
   * Los pay periods de los pedidos de una empresa, recortados a `PAYROLL_SNAPSHOT_FROM` y al corte, sin repetir. Un
   * pedido entero antes del snapshot, o que empieza después del corte, no da ninguno (el corte lo alcanza después con
   * la ventana de todas las noches, PLAN §4.6).
   */
  private async requestedPeriods(
    provider: PayrollProviderConfig,
    group: readonly PayrollSnapshotRecalcRequest[],
    from: string,
    corte: string,
  ): Promise<PayrollPeriod[]> {
    const byDesde = new Map<string, PayrollPeriod>()
    const ranges = new Set<string>()
    for (const r of group) {
      const desde = maxDate(String(r.desde), from)
      const hasta = minDate(String(r.hasta), corte)
      if (desde > hasta || ranges.has(`${desde}|${hasta}`)) continue
      ranges.add(`${desde}|${hasta}`)
      for (const p of await this.source.getPeriods(provider, desde, hasta)) byDesde.set(p.desde, p)
    }
    return [...byDesde.values()].sort((a, b) => a.desde.localeCompare(b.desde))
  }

  /**
   * Corre con force los pay periods pedidos que esta corrida no rehízo todavía y, si todos quedaron `ok` (los de la
   * noche también cuentan), marca hechos todos los pedidos de la empresa (review GPT ciclo 3, M3). Devuelve si se
   * marcaron.
   */
  private async runRequests(
    provider: PayrollProviderConfig,
    group: readonly PayrollSnapshotRecalcRequest[],
    requested: readonly PayrollPeriod[],
    run: RangeRun,
  ): Promise<boolean> {
    const { ctx } = run
    // Lo que la noche ya rehízo (bien o mal) no se vuelve a correr: un error de datos no se reintenta (worker-jobs).
    const todo = requested.filter((p) => !run.outcome.has(p.desde))
    await this.recalcPeriods(provider, todo, { ...run, force: true, motivo: 'pedido de recálculo' })

    const ids = group.map((r) => r.id as number)
    const failed = requested.filter((p) => run.outcome.get(p.desde) !== 'ok')
    if (failed.length) {
      await ctx.log('warn', `empresa ${provider.idContratista}: pedidos de recálculo pendientes (falló algún pay period)`, {
        pedidos: ids,
        fallaron: failed.map((p) => `${p.desde}..${p.hasta}`),
      })
      return false
    }
    try {
      const marked = await this.recalcRequests.markDone(ids, utcDateTime(), ctx.runId)
      await ctx.log('info', `empresa ${provider.idContratista}: ${marked} pedidos de recálculo hechos`, { pedidos: ids })
      return true
    } catch (e) {
      // Quedan pendientes y corren de nuevo la noche siguiente: rehacer un período es idempotente. Cuenta como una
      // unidad fallida, así la corrida queda `failed` y avisa: un permiso de UPDATE que falta no pasa callado cada noche.
      run.result.itemsFailed++
      await ctx.log('error', `empresa ${provider.idContratista}: no se pudieron marcar los pedidos: ${(e as Error)?.message ?? e}`, {
        pedidos: ids,
      })
      return false
    }
  }

  /**
   * El cálculo de un rango de períodos de una empresa, con su `force` (T6: el de la corrida para la noche, true para los
   * pedidos). Escribe con DELETE + INSERT en una transacción por período y anota en `run.outcome` cómo terminó cada uno;
   * si un período falla, sigue.
   */
  private async recalcPeriods(provider: PayrollProviderConfig, periods: readonly PayrollPeriod[], run: RangeRun): Promise<void> {
    if (!periods.length) return
    const { ctx, result, stats, corte, fechaCalculo } = run

    const needsFingerprint = !run.force && !ctx.dryRun
    const fpSource: ProviderFingerprintSource | null = needsFingerprint
      ? await this.fingerprints.load(provider.idContratista, periods[0].desde, corte)
      : null
    const states = needsFingerprint ? await this.states.mapByProvider(provider.idContratista) : new Map()

    for (const periodo of periods) {
      result.itemsTotal++
      const fp = fpSource ? periodFingerprint(fpSource, periodo, corte, CALC_VERSION) : ''
      const state = states.get(periodo.desde)
      const recalc =
        run.force ||
        ctx.dryRun ||
        periodo.hasta >= run.recentLimit ||
        !state ||
        state.status !== 'ok' ||
        state.fingerprint !== fp ||
        state.calcVersion !== CALC_VERSION
      if (!recalc) {
        result.itemsSkipped++
        continue
      }

      const t0 = Date.now()
      try {
        const rows = await this.computePeriod(provider, periodo, corte, fechaCalculo, run.prorated)
        if (ctx.dryRun) {
          accumulate(run.dryTotals, rows)
          stats.recalculated++
          stats.rows += rows.length
          result.itemsChanged++
          run.outcome.set(periodo.desde, 'ok')
          continue
        }
        // La huella se toma de los datos de antes del cálculo: si algo cambia mientras tanto, la
        // corrida siguiente lo vuelve a calcular. Con force se lee solo el período (la huella mira sus días hasta el
        // corte y lo de toda la empresa): un pay period viejo pedido no lee hasta hoy.
        const fpFinal = fp || periodFingerprint(
          await this.fingerprints.load(provider.idContratista, periodo.desde, minDate(periodo.hasta, corte)),
          periodo,
          corte,
          CALC_VERSION,
        )
        // T5b: las expenses Piecework de este período se recalculan en la misma transacción, con la ventana de toda la
        // corrida de la empresa: la de la noche (plan v9, R2) más los pay periods pedidos (T6).
        const written = await this.writer.rewritePeriod(provider.idContratista, periodo.desde, rows, () =>
          this.pieceworkRecalc.recalcPeriod(provider, periodo, run.window),
        )
        await this.states.save({
          idContratista: provider.idContratista,
          periodoDesde: periodo.desde,
          periodoHasta: periodo.hasta,
          paymentMethod: provider.paymentMethod,
          fingerprint: fpFinal,
          calcVersion: CALC_VERSION,
          lastCalculatedAt: fechaCalculo,
          idLastJobRun: ctx.runId,
          rowsWritten: written,
          status: 'ok',
          error: null,
        })
        stats.recalculated++
        stats.rows += written
        result.itemsChanged++
        run.outcome.set(periodo.desde, 'ok')
        await ctx.log('info', `empresa ${provider.idContratista} ${periodo.desde}..${periodo.hasta}: ${written} filas`, {
          ms: Date.now() - t0,
          motivo: run.motivo ?? recalcReason(run.force, periodo.hasta >= run.recentLimit, state, fp, CALC_VERSION),
        })
      } catch (e) {
        const message = (e as Error)?.message ?? String(e)
        stats.failed++
        result.itemsFailed++
        run.outcome.set(periodo.desde, 'failed')
        await ctx.log('error', `empresa ${provider.idContratista} ${periodo.desde}..${periodo.hasta}: ${message}`, {
          stack: (e as Error)?.stack,
        })
        if (!ctx.dryRun) {
          await this.states
            .save({
              idContratista: provider.idContratista,
              periodoDesde: periodo.desde,
              periodoHasta: periodo.hasta,
              paymentMethod: provider.paymentMethod,
              fingerprint: fp,
              calcVersion: CALC_VERSION,
              lastCalculatedAt: fechaCalculo,
              idLastJobRun: ctx.runId,
              rowsWritten: 0,
              status: 'failed',
              error: message.slice(0, 60_000),
            })
            .catch(() => undefined)
        }
      }
    }
  }

  /** Lee las filas fuente del período hasta el corte y las pasa por el calculator. */
  async computePeriod(
    provider: PayrollProviderConfig,
    periodo: PayrollPeriod,
    corte: string,
    fechaCalculo: string,
    prorated: number | null,
  ): Promise<SnapshotRow[]> {
    const last = minDate(periodo.hasta, corte)
    const [punchRows, pieceworkDayRows, salaryRows] = await Promise.all([
      this.source.getPunchRows(provider.idContratista, periodo.desde, last),
      this.source.getPieceworkDayRows(provider.idContratista, periodo.desde, last),
      this.source.getSalaryRows(provider.idContratista, periodo.desde),
    ])
    return calculatePeriod({
      provider,
      periodo,
      corte,
      punchRows,
      pieceworkDayRows,
      salaryRows,
      fechaCalculo,
      calcVersion: CALC_VERSION,
      proratedDayId: prorated,
    })
  }
}

function recalcReason(
  force: boolean,
  recent: boolean,
  state: { fingerprint: string; calcVersion: number; status: string } | undefined,
  fp: string,
  calcVersion: number,
): string {
  if (force) return 'force'
  if (!state) return 'sin estado'
  if (state.status !== 'ok') return 'falló antes'
  if (state.calcVersion !== calcVersion) return 'calc_version'
  if (state.fingerprint !== fp) return 'huella'
  if (recent) return 'últimos 30 días'
  return '-'
}

function accumulate(totals: DryRunTotals, rows: SnapshotRow[]): void {
  for (const r of rows) {
    const key = `${r.periodoDesde}|${r.idDealer ?? 'null'}|${r.idPaymentType}|${r.concepto}`
    const t = totals[key] ?? (totals[key] = { monto: 0, montoTax: 0, horas: 0, filas: 0 })
    t.monto += r.monto
    t.montoTax += r.montoTax
    t.horas += r.concepto === 'ponchada' ? r.horas : 0
    t.filas++
  }
}

function roundTotals(totals: DryRunTotals): DryRunTotals {
  const out: DryRunTotals = {}
  for (const key of Object.keys(totals)) {
    const t = totals[key]
    out[key] = { monto: round4(t.monto), montoTax: round4(t.montoTax), horas: round4(t.horas), filas: t.filas }
  }
  return out
}
