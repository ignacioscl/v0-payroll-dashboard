import { BadRequestException, Injectable, Logger } from '@nestjs/common'

import { EmailService } from '../../../commons/email/email.service'
import type { ScheduleBillingRun, ScheduleBillingRunStatus } from '../../../features/schedule-billing-run/entity/schedule-billing-run.jobsentity'
import { ScheduleBillingRunService } from '../../../features/schedule-billing-run/service/schedule-billing-run.service'
import { ScheduleBillingNightService } from '../../../features/schedule-billing-night/service/schedule-billing-night.service'
import {
  InvoiceStatementScheduleService,
  ScheduleRuleRow,
} from '../../../features/srs-invoice-statement-schedule/service/invoice-statement-schedule.service'
import { InvoiceStatementInvRelService } from '../../../features/srs-invoice-statement/service/invoice-statement-inv-rel.service'
import { InvoiceStatementService } from '../../../features/srs-invoice-statement/service/invoice-statement.service'
import {
  WoBatchCoreInput,
  WoBatchCoreResult,
  WoInvoiceFacadeService,
} from '../../../features/srs-invoice-statement/service/wo-invoice-facade.service'
import { utcNow } from '../../../features/job-run/service/job-run.service'
import { isRetryableJobError } from '../../../jobs/job-runner.service'
import { emptyJobResult, JobContext, JobForm, JobHandler, JobResult } from '../../../jobs/job.interface'
import { areJobAlertsEnabled } from '../../../jobs/jobs-env'
import { INVOICE_TYPE_SELECTED_SERVICES } from '../dto/wo-to-be-billed.dto'
import { isDupEntry, mysqlErrno } from '../generic-invoice-write-errors'
import { WoToBeBilledRepository } from '../repository/wo-to-be-billed.repository'
import { ResolvedWoFilter } from '../service/wo-to-be-billed.service'
import {
  addDays,
  isYmd,
  nyEpochSeconds,
  SCHEDULE_BILLING_CUTOFF_TIME,
  todayNy,
  usDate,
} from './schedule-billing-dates'
import {
  isScheduleBillingDeliveryEnabled,
  isScheduleBillingEnabled,
  scheduleBillingJobToken,
  scheduleBillingPhpBaseUrl,
  scheduleBillingSince,
  scheduleBillingSummaryTo,
} from './schedule-billing-env'
import {
  attentionRecipients,
  canonicalRecipients,
  deliveryTargets,
  hasMail,
  mailStatusFrom,
  markAttempted,
  mergeResults,
  parseResults,
  RESEND_ALLOWED,
  ruleEmails,
} from './schedule-billing-mail-state'
import { ScheduleBillingPhpClient } from './schedule-billing-php-client'
import { runsOn, ScheduleBatch, scheduleToBatches } from './schedule-to-batches'

export const SCHEDULE_BILLING_JOB = 'schedule-billing'

/** D13. `night` lo pone solo el cron (D18); `mode: 'resend'` va solo por CLI. */
export interface ScheduleBillingPayload {
  date?: string
  night?: boolean
  scheduleIds?: number[]
  dryRun?: boolean
  mode?: 'run' | 'resend'
  recipients?: string[]
}

/** Lo que pasó con una regla en esta corrida (para el resultado, el log y el resumen). */
type RuleOutcome = {
  idSchedule: number
  dealer: string
  status: ScheduleBillingRunStatus | 'planned' | 'already'
  invoicesNew: number
  invoices: number
  mailStatus: ScheduleBillingRun['mailStatus']
  doubtful: string[]
  discarded: string[]
  /** Por qué no se entregó un mail que tocaba (p. ej. el dealer salió de la empresa). */
  mailNote: string | null
  error: string | null
  failed: boolean
}

export const MAIL_NOTE_DEALER_INACTIVE = 'the dealer is no longer active for the company: mail not sent'

function emptyOutcome(rule: ScheduleRuleRow): RuleOutcome {
  return {
    idSchedule: rule.id,
    dealer: rule.dealerName || `dealer ${rule.idDealer}`,
    status: 'failed',
    invoicesNew: 0,
    invoices: 0,
    mailStatus: null,
    doubtful: [],
    discarded: [],
    mailNote: null,
    error: null,
    failed: false,
  }
}

/** Días hacia atrás que mira la lista de reglas «no recuperables» de una recuperación (D19). */
export const NOT_RECOVERABLE_LOOKBACK_DAYS = 7

const ERROR_MAX = 1000

function clip(text: string): string {
  return text.length > ERROR_MAX ? `${text.slice(0, ERROR_MAX - 1)}…` : text
}

function messageOf(e: unknown): string {
  return (e as Error)?.message ?? String(e)
}

/** D17: número repetido, espera de candado vencida, interbloqueo y errores de conexión se reintentan una vez. */
export function isScheduleRetryable(e: unknown): boolean {
  const errno = mysqlErrno(e)
  return isDupEntry(e) || errno === 1205 || errno === 1213 || isRetryableJobError(e)
}

/**
 * Schedule Billing en Nest: reemplaza a `public/php/cron/cron.billing.php` (plans/plan-schedule-billing-v0, §8.4).
 * Por cada regla que corre esa noche, en el orden de legacy: genera con el núcleo de WO to be Billed en una transacción
 * (D1, D3), deja la fila de `SCHEDULE_BILLING_RUN` (D5) y le pide el mail al PHP (D6, D9, D10). Una regla que falla no
 * frena las demás (D4). Al final, el resumen a Juan (D16).
 *
 * Excepción de `worker-jobs.mdc` (P1): escribe `INVOICE_STATEMENT`, `INVOICE_STATEMENT_INV_REL`,
 * `INVOICE_STATEMENT_SEL_SER_REL` y `LOG_CHANGE`, solo por `generateBatchCore`.
 */
@Injectable()
export class ScheduleBillingJob implements JobHandler<ScheduleBillingPayload> {
  readonly name = SCHEDULE_BILLING_JOB
  /** D13: en Settings › System solo la fecha de la noche a recuperar. El resto, por CLI. */
  readonly form: JobForm = {
    label: 'Schedule Billing (recover a past night)',
    fields: [{ key: 'date', type: 'night', label: 'Night' }],
  }
  private readonly logger = new Logger('ScheduleBilling')

  constructor(
    private readonly schedules: InvoiceStatementScheduleService,
    private readonly runs: ScheduleBillingRunService,
    private readonly nights: ScheduleBillingNightService,
    private readonly facade: WoInvoiceFacadeService,
    private readonly statements: InvoiceStatementService,
    private readonly invRels: InvoiceStatementInvRelService,
    private readonly woToBeBilled: WoToBeBilledRepository,
    private readonly php: ScheduleBillingPhpClient,
    private readonly email: EmailService,
  ) {}

  /** D8: el runner lo mira antes del candado. */
  isEnabled(): boolean {
    return isScheduleBillingEnabled()
  }

  async run(payload: ScheduleBillingPayload, ctx: JobContext): Promise<JobResult> {
    const p = payload ?? {}
    const mode = p.mode ?? 'run'
    if (mode !== 'run' && mode !== 'resend') throw new BadRequestException('payload.mode tiene que ser run o resend')
    const date = p.date
    // Llega a la pantalla (Settings › System): en inglés y claro.
    if (!isYmd(date)) throw new BadRequestException('Pick the night to run (payload.date, YYYY-MM-DD)')
    const scheduleIds = this.parseIds(p.scheduleIds)
    const dryRun = ctx.dryRun || p.dryRun === true

    if (p.night === true) {
      if (ctx.trigger !== 'cron') throw new BadRequestException('payload.night lo pone solo el cron')
      if (mode !== 'run' || dryRun || scheduleIds.length) {
        throw new BadRequestException('La corrida nocturna es de todas las reglas, sin dryRun')
      }
    } else {
      await this.assertManualDate(date)
    }

    if (mode === 'resend') return this.resend(date, scheduleIds, p.recipients, dryRun, ctx)
    return this.runNight(date, p.night === true, scheduleIds, dryRun, ctx)
  }

  // ------------------------------------------------------------------ validaciones

  private parseIds(raw: unknown): number[] {
    if (raw === undefined || raw === null) return []
    if (!Array.isArray(raw)) throw new BadRequestException('payload.scheduleIds tiene que ser una lista de ids')
    const ids = raw.map(Number)
    if (ids.some((n) => !Number.isInteger(n) || n <= 0)) {
      throw new BadRequestException('payload.scheduleIds tiene que ser una lista de ids')
    }
    return [...new Set(ids)]
  }

  /**
   * D13: una corrida a mano exige un día pasado y no anterior a `SCHEDULE_BILLING_SINCE`, y no se acepta para una noche
   * `pending` o `running` (D18).
   */
  private async assertManualDate(date: string): Promise<void> {
    const today = todayNy()
    if (date >= today) throw new BadRequestException(`Only past nights can be run by hand (today is ${today})`)
    const since = scheduleBillingSince()
    if (!since) throw new BadRequestException('Missing SCHEDULE_BILLING_SINCE')
    if (date < since) throw new BadRequestException(`Nights before ${since} were billed by legacy`)
    const night = await this.nights.get(date)
    if (night && (night.status === 'pending' || night.status === 'running')) {
      throw new BadRequestException(`The night ${date} is ${night.status}: it runs by itself`)
    }
  }

  // ------------------------------------------------------------------ corrida

  private async runNight(
    date: string,
    isNight: boolean,
    scheduleIds: number[],
    dryRun: boolean,
    ctx: JobContext,
  ): Promise<JobResult> {
    if (isNight) {
      const night = await this.nights.get(date)
      if (!night || night.status === 'done' || night.status === 'missed') {
        await ctx.log('info', `noche ${date}: ${night ? night.status : 'sin registrar'}, no hay nada que correr`)
        return { ...emptyJobResult(), summary: { date, night: night?.status ?? null } }
      }
      await this.nights.setStatus(night, 'running', { idJobRun: ctx.runId })
    }

    const cutoffEpoch = nyEpochSeconds(date, SCHEDULE_BILLING_CUTOFF_TIME)
    const rules = await this.schedules.listOrdered(1, scheduleIds.length ? scheduleIds : undefined)
    const missing = scheduleIds.filter((id) => !rules.some((r) => r.id === id))
    if (missing.length) await ctx.log('warn', `reglas pedidas que no están activas: ${missing.join(', ')}`)
    await ctx.log('info', 'parámetros', {
      date,
      night: isNight,
      dryRun,
      reglasActivas: rules.length,
      ...(scheduleIds.length ? { scheduleIds } : {}),
    })

    const result = emptyJobResult()
    const outcomes: RuleOutcome[] = []
    for (const rule of rules) {
      let decision: ReturnType<typeof scheduleToBatches>
      try {
        // Dentro del manejo por regla (D4): una falla al leer sus servicios no corta las reglas siguientes.
        const selected = rule.statementType === INVOICE_TYPE_SELECTED_SERVICES ? await this.schedules.selectedServices(rule.id) : []
        decision = scheduleToBatches(rule, date, selected, cutoffEpoch)
      } catch (e) {
        const error = clip(messageOf(e))
        result.itemsTotal++
        result.itemsFailed++
        outcomes.push({ ...emptyOutcome(rule), error, failed: true })
        await ctx.log('error', `regla ${rule.id}: no se pudo leer la regla: ${error}`)
        continue
      }
      if (decision.kind === 'not-today') continue
      if (decision.kind === 'not-valid-that-night') {
        await ctx.log('info', `regla ${rule.id}: creada después de las 23:55 de esa noche, no corre`)
        continue
      }
      result.itemsTotal++
      const outcome = await this.processRule(rule, decision.batch, date, dryRun, ctx)
      outcomes.push(outcome)
      if (outcome.failed) result.itemsFailed++
      else if (outcome.invoicesNew > 0 || outcome.status === 'planned') result.itemsChanged++
      else result.itemsSkipped++
    }

    if (isNight) {
      const night = await this.nights.get(date)
      if (night) await this.nights.setStatus(night, 'done', { finished: true })
    }

    const notRecoverable = !isNight && !scheduleIds.length ? await this.notRecoverable(date, cutoffEpoch) : []
    result.summary = {
      date,
      night: isNight,
      dryRun,
      rules: outcomes.length,
      invoicesNew: outcomes.reduce((n, o) => n + o.invoicesNew, 0),
      byStatus: countBy(outcomes.map((o) => o.status)),
      notRecoverable: notRecoverable.map((r) => r.id),
    }
    if (!dryRun) await this.sendSummary(date, outcomes, notRecoverable, ctx)
    return result
  }

  /** Pasos 0 a 3 de §8.4 para una regla. Nunca tira: el error de la regla queda en su fila y en el resultado (D4). */
  private async processRule(
    rule: ScheduleRuleRow,
    batch: ScheduleBatch,
    date: string,
    dryRun: boolean,
    ctx: JobContext,
  ): Promise<RuleOutcome> {
    const outcome = emptyOutcome(rule)
    const tag = `regla ${rule.id} (${outcome.dealer})`
    try {
      let row = await this.runs.get(rule.id, date)

      // 0. Una entrega que quedó a medias: no se sabe si salió (D6).
      if (!dryRun && row?.mailStatus === 'sending') {
        row.mailStatus = 'unknown'
        row = await this.runs.save(row)
        await ctx.log('warn', `${tag}: el mail había quedado «sending»; pasa a «unknown»`)
      }

      // 1. Generar solo si la regla no terminó ese día (D5).
      let status: ScheduleBillingRunStatus
      let error: string | null = null
      const done = row && (row.status === 'generated' || row.status === 'nothing')
      const startedAt = utcNow()
      if (done) {
        status = row!.status
        outcome.status = 'already'
      } else {
        // Con o sin fila: una fila que no dice `generated` ni `nothing` no prueba que no haya habido COMMIT (una
        // recuperación pudo generar y cortarse antes de grabarla). Las eliminadas cuentan: anular una invoice no
        // habilita a emitirla de nuevo (D5).
        const existing = await this.statements.listBySchedulePeriod(rule.id, batch.dateFrom, batch.dateTo, { includeDeleted: true })
        if (existing.length) {
          // La generación ya se hizo y su fila se perdió o quedó vieja: se reconstruye y no se genera (D5).
          status = 'generated'
          outcome.status = 'already'
          await ctx.log(
            'warn',
            `${tag}: ${row ? `fila «${row.status}»` : 'sin fila'} pero con ${existing.length} invoice(s) de ese período; se reconstruye la fila`,
          )
        } else {
          const input = this.coreInput(rule, batch, dryRun)
          let res: WoBatchCoreResult
          try {
            res = await this.generateWithRetry(input, tag, ctx)
          } catch (e) {
            res = { kind: 'nothing' }
            status = 'failed'
            error = clip(messageOf(e))
          }
          if (dryRun) {
            if (res.kind === 'planned') {
              outcome.status = 'planned'
              await ctx.log('info', `${tag}: dryRun, ${res.invoices} invoice(s) y ${res.workOrders} WO`)
            } else {
              outcome.status = error ? 'failed' : mapKind(res)
              outcome.failed = !!error
              outcome.error = error
              await ctx.log(error ? 'error' : 'info', `${tag}: dryRun, ${outcome.status}${error ? `: ${error}` : ''}`)
            }
            return outcome
          }
          status = error ? 'failed' : mapKind(res)
          if (res.kind === 'generated') outcome.invoicesNew = res.invoices.length
        }
      }
      if (dryRun) {
        await ctx.log('info', `${tag}: dryRun, ya estaba ${status}`)
        return outcome
      }

      // 2. Lo generado se lee de INVOICE_STATEMENT (D5, D15) y se graba la fila.
      let invoiceIds: number[] = []
      let workOrders = 0
      if (hasMail(status)) {
        const active = await this.statements.listBySchedulePeriod(rule.id, batch.dateFrom, batch.dateTo, { includeDeleted: false })
        invoiceIds = active.map((s) => s.id)
        workOrders = await this.invRels.countWorkOrders(invoiceIds)
      }
      let mailStatus = row?.mailStatus ?? null
      if (hasMail(status) && mailStatus == null) mailStatus = ruleEmails(rule.emails).length ? 'pending' : 'no_recipients'
      if (!hasMail(status)) mailStatus = null
      row = await this.runs.save({
        idSchedule: rule.id,
        runDate: date,
        idJobRun: ctx.runId,
        status,
        invoices: invoiceIds.length,
        workOrders,
        invoiceIds: invoiceIds.length ? clip(invoiceIds.join(',')) : null,
        mailStatus,
        mailResult: row?.mailResult ?? null,
        error,
        startedAt: row?.startedAt ?? startedAt,
        finishedAt: utcNow(),
      })
      if (outcome.status !== 'already') outcome.status = status
      outcome.invoices = invoiceIds.length
      outcome.error = error
      outcome.failed = status === 'failed'

      // 3. Entregar (D6).
      const results = parseResults(row.mailResult)
      const targets = deliveryTargets(row.status, row.mailStatus, results)
      if (targets.deliver) {
        // D7: el dealer pudo salir de la empresa entre la generación y la entrega; sin relación activa no hay mail.
        if (await this.woToBeBilled.dealerRelActive(rule.idDealer, rule.idDealerProvider)) {
          row = await this.deliver(rule, row, batch, targets.recipients, ctx, tag)
        } else {
          outcome.mailNote = MAIL_NOTE_DEALER_INACTIVE
          await ctx.log('warn', `${tag}: ${MAIL_NOTE_DEALER_INACTIVE}`)
        }
      }
      outcome.mailStatus = row.mailStatus
      const attention = attentionRecipients(parseResults(row.mailResult))
      outcome.doubtful = attention.doubtful
      outcome.discarded = attention.discarded
      // Lo que necesita que alguien mire marca la regla como fallida, aunque no se haya intentado en esta corrida
      // (una entrega recuperada de `sending` queda `unknown`): así el runner alerta (§8.5).
      if (row.mailStatus === 'failed' || row.mailStatus === 'partial' || row.mailStatus === 'unknown') outcome.failed = true
      if (row.error && !outcome.error) outcome.error = row.error
      if (targets.deliver && row.mailStatus === 'pending' && !outcome.mailNote) outcome.failed = true

      // 4. Una línea de log por regla.
      await ctx.log(outcome.failed ? 'error' : 'info', `${tag}: ${status}, mail ${row.mailStatus ?? '-'}`, {
        invoices: row.invoices,
        invoicesNew: outcome.invoicesNew,
        workOrders: row.workOrders,
        ...(outcome.error ? { error: outcome.error } : {}),
      })
    } catch (e) {
      // Un error al leer o grabar el registro: la regla queda fallida en el resultado y la corrida sigue.
      outcome.failed = true
      outcome.error = clip(messageOf(e))
      await ctx.log('error', `${tag}: ${outcome.error}`)
    }
    return outcome
  }

  private coreInput(rule: ScheduleRuleRow, batch: ScheduleBatch, dryRun: boolean): WoBatchCoreInput & { needsNames: boolean } {
    const resolved: ResolvedWoFilter = {
      invoiceType: batch.invoiceType,
      serviceNames: [],
      filter: {
        idDealerProvider: rule.idDealerProvider,
        idDealer: rule.idDealer,
        dateFrom: batch.dateFrom,
        dateTo: batch.dateTo,
        status: batch.status,
        departments: batch.departments,
        services: batch.services,
        invoiceType: batch.invoiceType,
        includeZero: batch.includeZero,
        approved: '',
        wo: null,
        stock: null,
        price: null,
        ro: null,
        po: null,
        woIds: [],
        fechaAltaBefore: batch.fechaAltaBefore,
        perServicePositive: true,
      },
    }
    return {
      resolved,
      idAuthor: rule.idAuthor,
      idSchedule: rule.id,
      dryRun,
      needsNames: batch.invoiceType === INVOICE_TYPE_SELECTED_SERVICES && batch.services.length > 0,
    }
  }

  /** D17: un reintento por regla, solo esa regla. */
  private async generateWithRetry(
    input: WoBatchCoreInput & { needsNames: boolean },
    tag: string,
    ctx: JobContext,
  ): Promise<WoBatchCoreResult> {
    if (input.needsNames) {
      // «Selected Services»: el texto de la cabecera con los nombres en el orden de la regla (`invoiceFromType:257-266`).
      const f = input.resolved.filter
      const found = await this.woToBeBilled.servicesOfDealer(f.services, f.idDealer, f.idDealerProvider)
      if (found.length !== f.services.length) {
        await ctx.log('warn', `${tag}: ${f.services.length - found.length} servicio(s) elegido(s) no son del dealer`)
      }
      input.resolved.serviceNames = found.map((s) => s.nombre)
    }
    const core: WoBatchCoreInput = {
      resolved: input.resolved,
      idAuthor: input.idAuthor,
      idSchedule: input.idSchedule,
      dryRun: input.dryRun,
    }
    try {
      return await this.facade.generateBatchCore(core)
    } catch (e) {
      if (!isScheduleRetryable(e)) throw e
      await ctx.log('warn', `${tag}: reintento por ${messageOf(e)}`)
      return this.facade.generateBatchCore(core)
    }
  }

  /** Paso 3: `sending` antes de llamar al PHP; el resultado por destinatario después (D6, D10). */
  private async deliver(
    rule: ScheduleRuleRow,
    row: ScheduleBillingRun,
    batch: ScheduleBatch,
    recipients: string[] | undefined,
    ctx: JobContext,
    tag: string,
  ): Promise<ScheduleBillingRun> {
    if (!isScheduleBillingDeliveryEnabled()) {
      row.mailStatus = 'suppressed'
      await ctx.log('info', `${tag}: mail suprimido (SCHEDULE_BILLING_DELIVERY_ENABLED apagado o fuera de producción)`)
      return this.runs.save(row)
    }
    const previous = row.mailStatus
    const previousResult = row.mailResult
    const token = scheduleBillingJobToken()
    const baseUrl = scheduleBillingPhpBaseUrl()
    if (!token || !baseUrl) {
      row.error = !token ? 'Falta SCHEDULE_BILLING_JOB_TOKEN' : 'Falta SRS_API_URL'
      return this.runs.save(row)
    }

    // `sending` y, en la misma grabación, a quién se intenta (como dudoso hasta que el PHP conteste, D6).
    const attempted = recipients ?? ruleEmails(rule.emails)
    row.mailStatus = 'sending'
    row.mailResult = JSON.stringify(markAttempted(parseResults(previousResult), attempted))
    try {
      row = await this.runs.save(row)
    } catch (e) {
      // Si no se puede grabar `sending`, no se llama al PHP.
      row.mailStatus = previous
      row.mailResult = previousResult
      row.error = clip(`no se pudo grabar «sending»: ${messageOf(e)}`)
      return row
    }

    let res
    try {
      res = await this.php.post({
        baseUrl,
        token,
        request: {
          idSchedule: rule.id,
          dateFrom: batch.dateFrom,
          dateTo: batch.dateTo,
          idJobRun: ctx.runId,
          ...(recipients ? { recipients } : {}),
        },
      })
    } catch (e) {
      // Sin respuesta: no se sabe si salió. Nunca se reenvía solo (D6).
      row.mailStatus = 'unknown'
      row.error = clip(messageOf(e))
      return this.runs.save(row)
    }
    if (res.status !== 'success' || !res.data) {
      // El PHP rechazó el pedido antes de mandar (clave, regla, dealer, parámetros): queda como estaba y se reintenta.
      row.mailStatus = previous
      row.mailResult = previousResult
      row.error = clip(`PHP: ${res.message}`)
      await ctx.log('error', `${tag}: el PHP rechazó el pedido del mail: ${res.message}`)
      return this.runs.save(row)
    }
    // Lo que el PHP contestó pisa el «dudoso» de la marca previa; lo que no contestó sigue dudoso.
    const merged = mergeResults(parseResults(row.mailResult), res.data.recipients ?? {})
    row.mailResult = JSON.stringify(merged)
    row.mailStatus = mailStatusFrom(merged)
    row.error = null
    return this.runs.save(row)
  }

  // ------------------------------------------------------------------ resend (D13)

  private async resend(
    date: string,
    scheduleIds: number[],
    rawRecipients: unknown,
    dryRun: boolean,
    ctx: JobContext,
  ): Promise<JobResult> {
    if (ctx.trigger !== 'cli') throw new BadRequestException('mode resend is CLI only')
    // El dryRun efectivo (CLI o payload), antes de leer o grabar nada.
    if (dryRun) throw new BadRequestException('resend has no dryRun')
    if (scheduleIds.length !== 1) throw new BadRequestException('resend needs exactly one schedule id')
    if (!Array.isArray(rawRecipients) || !rawRecipients.length) throw new BadRequestException('resend needs recipients')
    const requested = rawRecipients.map((r) => String(r).trim()).filter((r) => r !== '')
    if (!requested.length) throw new BadRequestException('resend needs recipients')

    const [rule] = await this.schedules.listOrdered(1, scheduleIds)
    if (!rule) throw new BadRequestException(`Schedule ${scheduleIds[0]} is not active`)
    // Con la clave de la regla: la misma con que el PHP devuelve el resultado.
    const { found: recipients, foreign } = canonicalRecipients(ruleEmails(rule.emails), requested)
    if (foreign.length) throw new BadRequestException(`Not in the schedule emails: ${foreign.join(', ')}`)
    if (!runsOn(rule, date)) throw new BadRequestException(`Schedule ${rule.id} does not run on ${date}`)
    if (!(await this.woToBeBilled.dealerRelActive(rule.idDealer, rule.idDealerProvider))) {
      throw new BadRequestException(`Schedule ${rule.id}: ${MAIL_NOTE_DEALER_INACTIVE}`)
    }

    let row = await this.runs.get(rule.id, date)
    if (!row || !hasMail(row.status)) throw new BadRequestException(`Schedule ${rule.id} has no mail on ${date}`)
    const tag = `regla ${rule.id} (${rule.dealerName || `dealer ${rule.idDealer}`})`
    if (row.mailStatus === 'sending') {
      row.mailStatus = 'unknown'
      row = await this.runs.save(row)
      await ctx.log('warn', `${tag}: el mail había quedado «sending»; pasa a «unknown»`)
    }
    if (!row.mailStatus || !RESEND_ALLOWED.includes(row.mailStatus)) {
      throw new BadRequestException(`Mail status ${row.mailStatus ?? '-'} does not allow resend`)
    }
    const cutoffEpoch = nyEpochSeconds(date, SCHEDULE_BILLING_CUTOFF_TIME)
    const decision = scheduleToBatches(rule, date, [], cutoffEpoch)
    if (decision.kind !== 'run') throw new BadRequestException(`Schedule ${rule.id} was not valid on ${date}`)

    // Un destinatario ya cerrado (enviado) solo se repite si cambiaron las invoices desde el mail (D13): si no, repetir
    // el comando duplicaría un correo confirmado.
    const active = await this.statements.listBySchedulePeriod(rule.id, decision.batch.dateFrom, decision.batch.dateTo, {
      includeDeleted: false,
    })
    const activeIds = active.map((s) => s.id)
    const activeIdsText = activeIds.length ? clip(activeIds.join(',')) : null
    const invoicesChanged = activeIdsText !== (row.invoiceIds ?? null)
    if (!invoicesChanged) {
      const current = parseResults(row.mailResult)
      const closed = recipients.filter((r) => current[r] === 'sent')
      if (closed.length) {
        throw new BadRequestException(`Already sent with these invoices: ${closed.join(', ')}`)
      }
    }

    const result = emptyJobResult()
    result.itemsTotal = 1
    if (!isScheduleBillingDeliveryEnabled()) {
      await ctx.log('info', `${tag}: resend suprimido (SCHEDULE_BILLING_DELIVERY_ENABLED apagado o fuera de producción)`)
      result.itemsSkipped = 1
      return result
    }
    if (invoicesChanged) {
      // Lo que va en este mail: la próxima vez se compara contra esto.
      row.invoiceIds = activeIdsText
      row.invoices = activeIds.length
      row.workOrders = await this.invRels.countWorkOrders(activeIds)
    }
    row = await this.deliver(rule, row, decision.batch, recipients, ctx, tag)
    const bad =
      row.mailStatus === 'unknown' || row.mailStatus === 'failed' || row.mailStatus === 'partial' || row.error != null
    if (bad) result.itemsFailed = 1
    else result.itemsChanged = 1
    await ctx.log(bad ? 'error' : 'info', `${tag}: resend a ${recipients.join(', ')}: mail ${row.mailStatus}`)
    result.summary = { date, idSchedule: rule.id, recipients, mailStatus: row.mailStatus }
    return result
  }

  // ------------------------------------------------------------------ resumen (D16, D19)

  /**
   * D19: reglas dadas de baja que corrían esa noche y seguían facturando en los días previos. No se recuperan (legacy no
   * guarda la fecha de baja y su link de PDF da 403): van al resumen para facturarlas por WO to be Billed.
   */
  private async notRecoverable(date: string, cutoffEpoch: number): Promise<ScheduleRuleRow[]> {
    const inactive = (await this.schedules.listOrdered(0)).filter(
      (r) => r.createdEpoch < cutoffEpoch && runsOn(r, date),
    )
    if (!inactive.length) return []
    const withInvoices = await this.statements.schedulesWithInvoicesBetween(
      inactive.map((r) => r.id),
      addDays(date, -NOT_RECOVERABLE_LOOKBACK_DAYS),
      date,
    )
    return inactive.filter((r) => withInvoices.has(r.id))
  }

  private async sendSummary(
    date: string,
    outcomes: RuleOutcome[],
    notRecoverable: ScheduleRuleRow[],
    ctx: JobContext,
  ): Promise<void> {
    const subject = summarySubject(date, outcomes)
    const text = summaryText(date, outcomes, notRecoverable)
    if (!areJobAlertsEnabled()) {
      await ctx.log('info', 'resumen no enviado (desarrollo)', { subject })
      return
    }
    const to = scheduleBillingSummaryTo()
    if (!to) {
      await ctx.log('warn', 'resumen no enviado: falta SCHEDULE_BILLING_SUMMARY_TO')
      return
    }
    try {
      const res = await this.email.send({ purpose: 'schedule-billing-summary', audience: 'internal', to, subject, text })
      await ctx.log(res.status === 'sent' ? 'info' : 'warn', `resumen: ${res.status}${res.error ? ` (${res.error})` : ''}`)
    } catch (e) {
      this.logger.error(`[run ${ctx.runId}] resumen: ${messageOf(e)}`)
      await ctx.log('error', `resumen: ${messageOf(e)}`)
    }
  }
}

function mapKind(res: WoBatchCoreResult): ScheduleBillingRunStatus {
  switch (res.kind) {
    case 'generated':
      return 'generated'
    case 'blocked':
      return 'blocked'
    case 'no-dealer-rel':
      return 'skipped'
    default:
      return 'nothing'
  }
}

function countBy(values: string[]): Record<string, number> {
  const out: Record<string, number> = {}
  for (const v of values) out[v] = (out[v] ?? 0) + 1
  return out
}

/** §7: `[SRS jobs] Schedule Billing 12/06/2026: N rules, M invoices[, K failed]`. */
export function summarySubject(date: string, outcomes: Array<Pick<RuleOutcome, 'invoicesNew' | 'failed'>>): string {
  const invoices = outcomes.reduce((n, o) => n + o.invoicesNew, 0)
  const failed = outcomes.filter((o) => o.failed).length
  return `[SRS jobs] Schedule Billing ${usDate(date)}: ${outcomes.length} rules, ${invoices} invoices${failed ? `, ${failed} failed` : ''}`
}

const STATUS_TEXT: Record<string, string> = {
  blocked: 'blocked by Lock Date',
  skipped: 'skipped: the dealer is not active for the company',
  failed: 'failed',
}

/** §7: una línea por regla que no quedó bien, con el dealer y el motivo; las que generaron, en total. */
export function summaryText(date: string, outcomes: RuleOutcome[], notRecoverable: ScheduleRuleRow[]): string {
  const lines: string[] = [`Schedule Billing ${usDate(date)}`, '']
  const generated = outcomes.filter((o) => o.invoicesNew > 0)
  lines.push(
    `Generated: ${generated.length} rules, ${generated.reduce((n, o) => n + o.invoicesNew, 0)} invoices.`,
    `Nothing to bill: ${outcomes.filter((o) => o.status === 'nothing').length} rules.`,
  )
  const problems: string[] = []
  for (const o of outcomes) {
    const reason =
      STATUS_TEXT[o.status] ??
      (o.mailStatus === 'failed' || o.mailStatus === 'partial' || o.mailStatus === 'unknown' ? `mail ${o.mailStatus}` : null)
    const doubtful = o.doubtful.length ? `doubtful delivery to ${o.doubtful.join(', ')}` : null
    const discarded = o.discarded.length ? `invalid address, not sent: ${o.discarded.join(', ')}` : null
    const parts = [reason, o.mailNote, doubtful, discarded, o.failed && o.error ? o.error : null].filter(Boolean)
    if (parts.length) problems.push(`- Schedule #${o.idSchedule} (${o.dealer}): ${parts.join('; ')}`)
  }
  if (problems.length) lines.push('', 'Needs attention:', ...problems)
  if (notRecoverable.length) {
    lines.push(
      '',
      'Inactive schedules that ran before this night (not recoverable; bill them from WO to be Billed):',
      ...notRecoverable.map((r) => `- Schedule #${r.id} (${r.dealerName || `dealer ${r.idDealer}`})`),
    )
  }
  return lines.join('\n')
}
