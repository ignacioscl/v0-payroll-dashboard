import { createHash } from 'node:crypto'

import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common'
import { InjectDataSource } from '@nestjs/typeorm'
import { DataSource } from 'typeorm'
import { Transactional } from 'typeorm-transactional'

import { LogChangeService } from 'src/features/srs-log-change/service/log-change.service'
import { SrsContext } from 'src/srs/auth/srs-auth-context.service'
import {
  ROL_ACCION_INVOICE_REACTIVATE,
  ROL_ACCION_INVOICES_MODULE_ACCESS,
  SrsPermissionRepository,
} from 'src/srs/auth/srs-permission.repository'
import { lockDealerForBilling } from 'src/srs/billing/billing-dealer-lock'
import { checkDateFreezeSql, dealerRelExistsSql, restrictionDealerAllowsSql } from 'src/srs/billing/billing-dealer-scope'
import { lockStatements } from 'src/srs/billing/billing-statement-lock'
import { busyFromMysql } from 'src/srs/billing/generic-invoice-write-errors'
import { skipDealerRestrictionForRol } from 'src/srs/shared/kpi/srs-kpi-dealer-filter'
import { InvoiceReactivationDto, ReactivatedInvoiceDto, ReactivationBlock } from '../dto/invoice-reactivation.dto'
import { InvoiceReactivationConflictError } from '../invoice-reactivation-conflict.error'
import {
  Deletion,
  InvoiceReactivationRulesRepository,
  LOG_INVOICE_REACTIVATED,
  ScopedStatement,
} from '../repository/invoice-reactivation-rules.repository'
import {
  diffFromGenericLog,
  diffInvoice,
  diffPunchTimes,
  FoundDifference,
  hoursCorrected,
  InvoiceState,
  money,
  punchItem,
  PunchState,
  WoState,
} from './invoice-reactivation-diff'
import { reactivatedLogJson } from './invoice-reactivation-log'
import { InvoiceStatementService } from './invoice-statement.service'

const cents = (v: number) => Math.round(v * 100)

/** El servicio de la WO, si hoy está en ella. */
const serviceOf = (wo: WoState | undefined, idService: number) => wo?.services.find((s) => s.idService === idService)

/**
 * Reactivar una invoice eliminada (plans/plan-reactivar-invoice). El GET y el POST usan la misma revisión (`evaluate`). El
 * POST la vuelve a correr con los candados tomados, en una sola transacción: **primero el del dealer** (el mismo de WO to be
 * Billed y del job de Schedule Billing), después el de la invoice. Nada escribe si hay un motivo que frena, ni si lo que se ve
 * ahora no es lo que la persona confirmó (`revision`). Eliminar es del PHP (`InvoiceStatementDeleteService`).
 */
@Injectable()
export class InvoiceReactivationFacadeService {
  constructor(
    private readonly rules: InvoiceReactivationRulesRepository,
    private readonly statements: InvoiceStatementService,
    private readonly logs: LogChangeService,
    private readonly permissions: SrsPermissionRepository,
    @InjectDataSource() private readonly db: DataSource,
  ) {}

  /** `GET …/reactivation`: la revisión, sin escribir. */
  async review(ctx: SrsContext, id: number): Promise<InvoiceReactivationDto> {
    return this.evaluate(ctx, await this.assertAccess(ctx, id))
  }

  /** `POST …/reactivate`. */
  async reactivate(ctx: SrsContext, id: number, revision: string): Promise<ReactivatedInvoiceDto> {
    const statement = await this.assertAccess(ctx, id)
    try {
      return await this.reactivateTx(ctx, id, statement.idDealer, revision)
    } catch (err) {
      throw busyFromMysql(err) ?? err
    }
  }

  @Transactional()
  async reactivateTx(ctx: SrsContext, id: number, idDealer: number, revision: string): Promise<ReactivatedInvoiceDto> {
    // El candado del dealer, primera sentencia. Sin relación activa no hay fila: sale abajo como DEALER_INACTIVE.
    await lockDealerForBilling(this.db, idDealer, ctx.idDealerProvider)
    await lockStatements(this.db, [id])
    const statement = await this.rules.loadScoped(id, ctx.idDealerProvider)
    if (!statement) throw new NotFoundException('Invoice not found')
    const review = await this.evaluate(ctx, statement)
    if (review.reason) throw new InvoiceReactivationConflictError(review.reason, review)
    if (review.revision !== revision) throw new InvoiceReactivationConflictError('REVIEW_CHANGED', review)
    await this.statements.reactivate(id)
    await this.logs.logInvoiceStatement(id, ctx.idUsuario, LOG_INVOICE_REACTIVATED, reactivatedLogJson(review.differences))
    return { idStatement: id, fullNro: statement.fullNro }
  }

  /** Permisos, sesión interna, y la invoice de la empresa y de un dealer del usuario. */
  private async assertAccess(ctx: SrsContext, id: number): Promise<ScopedStatement> {
    await this.permissions.assertRolAccion(ctx, ROL_ACCION_INVOICES_MODULE_ACCESS)
    await this.permissions.assertRolAccion(ctx, ROL_ACCION_INVOICE_REACTIVATE)
    await this.permissions.assertInternalSession(ctx)
    const statement = await this.rules.loadScoped(id, ctx.idDealerProvider)
    if (!statement) throw new NotFoundException('Invoice not found')
    if (
      !skipDealerRestrictionForRol(ctx.idRol) &&
      !(await restrictionDealerAllowsSql(this.db, ctx.idUsuario, statement.idDealer))
    ) {
      throw new ForbiddenException('Forbidden')
    }
    return statement
  }

  // ------------------------------------------------------------------ la revisión

  private async evaluate(ctx: SrsContext, statement: ScopedStatement): Promise<InvoiceReactivationDto> {
    const base: InvoiceReactivationDto = {
      idStatement: statement.id,
      fullNro: statement.fullNro,
      statementType: statement.statementType,
      total: statement.header.total,
      canReactivate: false,
      revision: '',
      reason: null,
      workOrders: [],
      punches: [],
      deletedAt: null,
      snapshot: false,
      comparable: true,
      differences: [],
      totalBefore: null,
      editedSince: [],
      changedPunches: null,
      sameGenerics: [],
      hasPayment: statement.hasPayment,
    }
    if (statement.active) return this.sealed({ ...base, reason: 'ALREADY_ACTIVE' }, null)

    const deletion = await this.rules.loadDeletion(statement.id)
    const before = deletion.idSnapshot != null ? await this.rules.loadSnapshot(deletion.idSnapshot) : null
    const now = await this.rules.loadCurrent(
      statement,
      ctx.idDealerProvider,
      before ? before.workOrders.map((w) => w.idInvoice) : [],
    )
    const blocked = await this.block(ctx, statement, before, now)
    const review = { ...base, deletedAt: deletion.deletedAt, snapshot: before != null, ...blocked }
    if (blocked.reason) return this.sealed(review, deletion)

    const { differences, ...compared } = before
      ? { differences: diffInvoice(statement.fullNro, before, now) }
      : await this.withoutSnapshot(statement, deletion, now)
    return this.sealed(
      {
        ...review,
        ...((await this.punchesCorrected(statement, before, now))
          ? { canReactivate: false, reason: 'PUNCHES_CORRECTED' as const }
          : { canReactivate: true }),
        totalBefore: before?.header.total ?? null,
        ...compared,
        differences: await this.withEdits(differences, deletion.deletedAt),
        changedPunches: this.changedPunches(statement, now),
        sameGenerics:
          this.rules.isGeneric(statement.statementType) && now.freeLines.length
            ? await this.rules.sameGenerics(statement, ctx.idDealerProvider)
            : [],
      },
      deletion,
    )
  }

  /** Lo que frena (§1.3), en este orden. Que ya esté en otra invoice va antes que «no queda nada»: es lo que lo explica. */
  private async block(
    ctx: SrsContext,
    statement: ScopedStatement,
    before: InvoiceState | null,
    now: InvoiceState,
  ): Promise<Pick<InvoiceReactivationDto, 'reason' | 'workOrders' | 'punches'>> {
    const because = (reason: ReactivationBlock | null) => ({ reason, workOrders: [], punches: [] })
    if (!(await dealerRelExistsSql(this.db, statement.idDealer, ctx.idDealerProvider))) return because('DEALER_INACTIVE')
    const { dateFrom } = statement.header
    if (
      dateFrom != null &&
      (await checkDateFreezeSql(this.db, ctx.idUsuario, statement.idDealer, ctx.idDealerProvider, dateFrom)) === 0
    ) {
      return because('LOCK_DATE')
    }

    const workOrders = await this.workOrdersElsewhere(ctx, statement, before, now)
    const punches = await this.rules.punchesOnActiveInvoices(
      [...now.punches, ...(before?.punches ?? [])].map((p) => p.idEmployeeWork),
      statement.id,
      ctx.idDealerProvider,
    )
    if (workOrders.length || punches.length) return { reason: 'ALREADY_INVOICED', workOrders, punches }

    const byId = new Map(now.workOrders.map((w) => [w.idInvoice, w]))
    const alive = now.invoiced.filter((l) => byId.get(l.idInvoice)?.active && serviceOf(byId.get(l.idInvoice), l.idService))
    const billable = alive.length + now.punches.filter((p) => p.active && !p.onlyTimecard).length + now.freeLines.length
    if (!billable) return because('NOTHING_LEFT')

    if (this.rules.isIndividual(statement.statementType)) {
      const onInvoice = new Set(now.invoiced.map((l) => `${l.idInvoice}:${l.idService}`))
      const missing = [...new Set(alive.map((l) => l.idInvoice))].some((id) =>
        byId.get(id)!.services.some((s) => s.price > 0 && !onInvoice.has(`${id}:${s.idService}`)),
      )
      if (missing) return because('WO_CHANGED')
    }
    return because(null)
  }

  /**
   * D1: frena el mismo servicio de la misma WO; la WO entera, si una de las dos invoices es individual. Mira las líneas vivas
   * de la invoice y también las de la foto: una que legacy ya sacó, si está en otra activa, frena igual.
   */
  private async workOrdersElsewhere(
    ctx: SrsContext,
    statement: ScopedStatement,
    before: InvoiceState | null,
    now: InvoiceState,
  ): Promise<InvoiceReactivationDto['workOrders']> {
    const byId = new Map(now.workOrders.map((w) => [w.idInvoice, w]))
    const mine = [...now.invoiced, ...(before?.invoiced ?? [])].filter(
      (l) => byId.get(l.idInvoice)?.active && serviceOf(byId.get(l.idInvoice), l.idService),
    )
    const services = new Set(mine.map((l) => `${l.idInvoice}:${l.idService}`))
    const others = await this.rules.workOrdersOnActiveInvoices(
      mine.map((l) => l.idInvoice),
      statement.id,
      ctx.idDealerProvider,
    )
    return others
      .filter(
        (o) =>
          services.has(`${o.idInvoice}:${o.idService}`) ||
          this.rules.isIndividual(statement.statementType) ||
          this.rules.isIndividual(o.statementType),
      )
      .map(({ wo, service, invoice }) => ({ wo, service, invoice }))
  }

  /** Las ponchadas cuyo importe guardado no es horas × tarifa de hoy. */
  private repriced(now: InvoiceState): PunchState[] {
    return now.punches.filter((p) => p.active && !p.onlyTimecard && (p.amount == null || cents(p.saved ?? 0) !== cents(p.amount)))
  }

  /**
   * Frena una TTK si a una ponchada le corrigieron las horas después de facturarla y su importe ya no es ese (Ignacio, 27/12/2026):
   * la invoice, su detalle y su PDF muestran las horas de hoy, y volvería con el importe viejo. Se mira desde que se facturó y no
   * desde que se eliminó: una ya reactivada así y vuelta a eliminar tiene en su foto las horas nuevas. Si solo cambió la tarifa,
   * o en una Generic, se avisa (`changedPunches`).
   */
  private async punchesCorrected(statement: ScopedStatement, before: InvoiceState | null, now: InvoiceState): Promise<boolean> {
    if (this.rules.isGeneric(statement.statementType)) return false
    const repriced = new Map(this.repriced(now).map((p) => [p.idEmployeeWork, p]))
    if (!repriced.size) return false
    const old = before?.punches.some((p) => {
      const punch = repriced.get(p.idEmployeeWork)
      return punch != null && hoursCorrected(p, punch)
    })
    if (old) return true
    const corrections = await this.rules.punchCorrectionsSinceInvoiced(statement.id)
    return corrections.some((c) => repriced.has(c.idEmployeeWork) && hoursCorrected(c.before, c.now))
  }

  /** D3: ponchadas cuyo importe guardado no es horas × tarifa de hoy. Tarifa desconocida cuenta como diferencia. */
  private changedPunches(statement: ScopedStatement, now: InvoiceState): InvoiceReactivationDto['changedPunches'] {
    const changed = this.repriced(now)
    if (!changed.length) return null
    const saved = statement.header.total
    const unknown = changed.some((p) => p.amount == null)
    const delta = changed.reduce((sum, p) => sum + cents(p.amount ?? 0) - cents(p.saved ?? 0), 0) / 100
    // En una Generic las ponchadas llevan su tax y su descuento: el total de hoy se escala con los mismos.
    const { tax, discount, discountType } = statement.header
    const factor =
      (1 + (this.rules.isGeneric(statement.statementType) ? (tax ?? 0) : 0) / 100) *
      (discount && discountType !== 2 ? 1 - discount / 100 : 1)
    return { count: changed.length, saved, today: unknown ? null : Math.round((saved + delta * factor) * 100) / 100 }
  }

  /** A cada diferencia de una WO o de una ponchada le suma su última edición desde que se eliminó la invoice. */
  private async withEdits(found: FoundDifference[], since: string | null): Promise<InvoiceReactivationDto['differences']> {
    const sources = found.flatMap((d) => (d.source ? [d.source] : []))
    const wos = sources.flatMap((s) => ('wo' in s ? [s.wo] : []))
    const punches = sources.flatMap((s) => ('punch' in s ? [s.punch] : []))
    const byWo = new Map((since && wos.length ? await this.rules.workOrdersEditedSince(wos, since) : []).map((e) => [e.idInvoice, e]))
    const byPunch = new Map(
      (since && punches.length ? await this.rules.punchesEditedSince(punches, since) : []).map((e) => [e.idEmployeeWork, e]),
    )
    return found.map(({ source, ...d }) => {
      const edit = source && ('wo' in source ? byWo.get(source.wo) : byPunch.get(source.punch))
      return { ...d, edited: edit?.by ? { at: edit.date, by: edit.by } : null }
    })
  }

  /** Eliminada antes de este cambio: lo que el sistema sí guardó, y si no alcanza para comparar, se dice (§1.4). */
  private async withoutSnapshot(
    statement: ScopedStatement,
    deletion: Deletion,
    now: InvoiceState,
  ): Promise<Pick<InvoiceReactivationDto, 'comparable' | 'editedSince'> & { differences: FoundDifference[] }> {
    const { deletedAt, idLog } = deletion
    if (deletedAt == null || idLog == null) return { comparable: false, differences: [], editedSince: [] }

    const differences: FoundDifference[] = []
    // Los horarios corregidos después, para una TTK o las ponchadas de una Generic.
    const punches = new Map(now.punches.map((p) => [p.idEmployeeWork, p]))
    for (const p of now.punches.filter((x) => !x.active)) {
      const source = { punch: p.idEmployeeWork }
      differences.push({ item: punchItem(p), change: 'PUNCH_DELETED', before: money(p.saved), now: null, source })
    }
    for (const c of await this.rules.punchCorrectionsSince([...punches.keys()], deletedAt)) {
      const p = punches.get(c.idEmployeeWork)
      if (p?.active) differences.push(...diffPunchTimes(punchItem(p), p.idEmployeeWork, c.before, c.now))
    }
    if (this.rules.isGeneric(statement.statementType)) {
      const log = await this.rules.genericLogBefore(statement.id, idLog)
      if (!log) return { comparable: false, differences, editedSince: [] }
      const editedAfter = await this.rules.poRoEditedAfter(statement.id, idLog)
      differences.push(...diffFromGenericLog(statement.fullNro, log, now, statement.discountAmount, editedAfter))
      return { comparable: true, differences, editedSince: [] }
    }
    if (!now.workOrders.length) return { comparable: true, differences, editedSince: [] }

    const byId = new Map(now.workOrders.map((w) => [w.idInvoice, w]))
    const edited = await this.rules.workOrdersEditedSince([...byId.keys()], deletedAt)
    // Un servicio que hoy no está en la WO solo se da por quitado si la WO tiene cambios posteriores: hay renglones que nunca fueron
    // de esa WO (§1.5).
    const editedIds = new Set(edited.map((e) => e.idInvoice))
    const gone = now.invoiced.filter(
      (l) => editedIds.has(l.idInvoice) && byId.get(l.idInvoice)!.active && !serviceOf(byId.get(l.idInvoice), l.idService),
    )
    const names = await this.rules.serviceNames(gone.map((l) => l.idService))
    for (const { idInvoice } of edited) {
      const wo = byId.get(idInvoice)!
      const source = { wo: idInvoice }
      if (!wo.active) differences.push({ item: wo.wo, change: 'WO_DELETED', before: null, now: null, source })
      for (const l of gone.filter((x) => x.idInvoice === idInvoice)) {
        const item = `${wo.wo} · ${names.get(l.idService) ?? ''}`
        differences.push({ item, change: 'SERVICE_REMOVED', before: null, now: null, source })
      }
    }
    return {
      comparable: false,
      differences,
      editedSince: edited.map((e) => ({ wo: byId.get(e.idInvoice)!.wo, date: e.date, by: e.by })),
    }
  }

  /** La huella: la respuesta entera, más qué eliminación es (dos eliminaciones que muestran lo mismo no son la misma). */
  private sealed(review: InvoiceReactivationDto, deletion: Deletion | null): InvoiceReactivationDto {
    const { revision: _, ...shown } = review
    const content = JSON.stringify([shown, deletion?.idSnapshot ?? null, deletion?.idLog ?? null])
    return { ...review, revision: createHash('sha256').update(content).digest('hex') }
  }
}
