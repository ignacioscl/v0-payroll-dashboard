import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common'
import { InjectDataSource } from '@nestjs/typeorm'
import { DataSource } from 'typeorm'
import { Transactional } from 'typeorm-transactional'

import { SrsContext } from 'src/srs/auth/srs-auth-context.service'
import { lockDealerForBilling } from 'src/srs/billing/billing-dealer-lock'
import { lockStatements } from 'src/srs/billing/billing-statement-lock'
import { ReconciliationDetailDto } from 'src/srs/billing/dto/reconciliation.dto'
import { isDupEntry, mysqlErrno } from 'src/srs/billing/generic-invoice-write-errors'
import { PaymentStatusWriter } from 'src/srs/billing/payment-status/payment-status.writer'
import {
  CheckFields,
  checkFieldsErrors,
  msgCheckExists,
  sameValue,
} from 'src/srs/billing/reconciliation-check-rules'
import { ReconciliationRepository } from 'src/srs/billing/repository/reconciliation.repository'
import {
  canEditCheck,
  ReconciliationRights,
  ReconciliationService,
  toRowDto,
} from 'src/srs/billing/service/reconciliation.service'
import { LogChangeService } from 'src/features/srs-log-change/service/log-change.service'
import {
  CheckFieldsDto,
  CheckItemRefDto,
  CheckItemsDto,
  CompleteCheckDto,
  DeletedCheckDto,
  StartCheckDto,
} from '../dto/reconciliation-write.dto'
import { BILLING_WORKFLOW_PENDING } from '../entity/billing.entity'
import {
  MSG_BALANCE_CHANGED,
  MSG_CHECK_CHANGED,
  MSG_DEALER_INACTIVE,
  MSG_ITEMS_CHANGED,
  MSG_SERVER_BUSY,
  ReconciliationConflictError,
  ReconciliationFieldError,
} from '../reconciliation-conflict.error'
import { LockedCheck, OutgoingRow, ReconciliationRulesRepository } from '../repository/reconciliation-rules.repository'
import { BillingWoRelService, NewCheckItem } from './billing-wo-rel.service'
import { BillingService } from './billing.service'

export const MSG_COMPLETE_EMPTY = 'Please add invoices or work orders before completing.'
export const MSG_ITEM_SHAPE = 'Each item is a whole invoice or a line, not both.'
export const MSG_ITEM_REPEATED = 'An invoice or a line is repeated in the request.'
export const MSG_WHOLE_AND_LINES = 'An invoice cannot go whole and by lines in the same request.'
export const MSG_WHOLE_ONLY = 'TTK invoices and Generic invoices with punches are reconciled whole, not by line.'
export const MSG_NOTHING_TO_SAVE = 'Nothing to save.'

export const LOG_STARTED = 'Check started'
export const LOG_SAVED = 'Check saved'
export const LOG_ITEMS = 'Check items changed'
export const LOG_RECONCILED = 'Check reconciled'
export const LOG_DELETED = 'Check deleted'

/** 1205 (espera de candado vencida) y 1213 (interbloqueo): 409 `RETRY` (§9.3 paso 10). */
function busyFromMysql(err: unknown): ReconciliationConflictError | null {
  const errno = mysqlErrno(err)
  if (errno === 1205 || errno === 1213) return new ReconciliationConflictError('RETRY', MSG_SERVER_BUSY)
  return null
}

/** La fecha de hoy `YYYY-MM-DD` en New York (la zona del negocio). */
export function todayNy(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(now)
}

function fieldsOf(dto: CheckFieldsDto): CheckFields {
  return {
    checkNumber: dto.checkNumber ?? null,
    checkDate: dto.checkDate ?? null,
    amount: dto.amount ?? null,
    notes: dto.notes ? dto.notes : null,
  }
}

function fieldsOfLocked(row: LockedCheck): CheckFields {
  return { checkNumber: row.checkNumber, checkDate: row.checkDate, amount: row.amount, notes: row.notes }
}

const round2 = (v: number) => Math.round(v * 100) / 100

/** Los ítems que entran, ya separados (D3: el pedido no repite ni mezcla una invoice entera con sus líneas). */
type IncomingItems = { whole: number[]; lines: number[]; lineInvoice: Map<number, number> }

/**
 * Billing › Reconciliations, las escrituras (plans/plan-reconciliations-v0, T3, T5, T6 y §9.3). **Cada acción es un
 * pedido y una transacción corta** (D1, P2): Start, cada tilde o «Select all», quitar, Save check, Complete y Delete.
 * Los métodos públicos hacen lo de afuera (permiso, sesión interna, forma del pedido, dealer en alcance) y llaman a su
 * `*Tx` con `@Transactional()`, que toma los candados **antes de cualquier lectura común** y en orden fijo (D2):
 * (1) el dealer, (2) el cheque y sus filas que salen, (3) las invoices de lo que entra y lo que sale, por id ascendente.
 */
@Injectable()
export class ReconciliationFacadeService {
  constructor(
    private readonly screen: ReconciliationService,
    private readonly reads: ReconciliationRepository,
    private readonly rules: ReconciliationRulesRepository,
    private readonly checks: BillingService,
    private readonly items: BillingWoRelService,
    private readonly payStatus: PaymentStatusWriter,
    private readonly logs: LogChangeService,
    @InjectDataSource() private readonly db: DataSource,
  ) {}

  // ------------------------------------------------------------------ Start

  async start(ctx: SrsContext, dto: StartCheckDto): Promise<ReconciliationDetailDto> {
    await this.screen.assertScreenAccess(ctx)
    const fields = fieldsOf(dto)
    this.assertFields(checkFieldsErrors(fields, todayNy()))
    await this.screen.assertDealerInScope(ctx, dto.idDealer)
    const rights = await this.screen.rights(ctx)
    return this.withRetry(() => this.startTx(ctx, dto.idDealer, fields, rights))
  }

  @Transactional()
  async startTx(ctx: SrsContext, idDealer: number, fields: CheckFields, rights: ReconciliationRights): Promise<ReconciliationDetailDto> {
    await this.lockDealer(idDealer, ctx.idDealerProvider)
    const checkNumber = fields.checkNumber!.trim()
    if (await this.rules.checkNumberTaken(ctx.idDealerProvider, idDealer, checkNumber, null)) {
      throw new ReconciliationFieldError(msgCheckExists(checkNumber), [{ field: 'checkNumber', message: msgCheckExists(checkNumber) }], 'CHECK_EXISTS')
    }
    const id = await this.checks.insertCheck({
      idAutor: ctx.idUsuario,
      idDealerProvider: ctx.idDealerProvider,
      idDealer,
      checkNumber,
      amount: fields.amount,
      notes: fields.notes,
      checkDate: fields.checkDate!,
    })
    await this.logs.logBilling(id, ctx.idUsuario, LOG_STARTED, { action: 'start', after: { ...fields, checkNumber } })
    return this.detailAfterWrite(ctx, id, rights)
  }

  // ------------------------------------------------------------------ Save check

  async saveCheck(ctx: SrsContext, id: number, dto: CheckFieldsDto): Promise<ReconciliationDetailDto> {
    const { idDealer, rights } = await this.beforeExisting(ctx, id)
    return this.withRetry(() => this.saveCheckTx(ctx, id, idDealer, fieldsOf(dto), rights))
  }

  @Transactional()
  async saveCheckTx(
    ctx: SrsContext,
    id: number,
    idDealer: number,
    next: CheckFields,
    rights: ReconciliationRights,
  ): Promise<ReconciliationDetailDto> {
    const locked = await this.lockCheckFor(ctx, id, idDealer, rights, 'edit')
    const current = fieldsOfLocked(locked)
    // D16: en un cheque existente se valida solo lo que cambia.
    this.assertFields(checkFieldsErrors(next, todayNy(), current))
    const checkNumber = next.checkNumber?.trim() ?? null
    if (checkNumber && !sameValue('checkNumber', checkNumber, current.checkNumber)) {
      if (await this.rules.checkNumberTaken(ctx.idDealerProvider, idDealer, checkNumber, id)) {
        throw new ReconciliationFieldError(msgCheckExists(checkNumber), [{ field: 'checkNumber', message: msgCheckExists(checkNumber) }], 'CHECK_EXISTS')
      }
    }
    const after: CheckFields = { ...next, checkNumber }
    const affected = await this.checks.updateFields(id, ctx.idDealerProvider, {
      checkNumber,
      amount: after.amount,
      notes: after.notes,
      checkDate: after.checkDate ?? current.checkDate!,
    })
    if (affected !== 1) throw new ReconciliationConflictError('CHECK_CHANGED', MSG_CHECK_CHANGED)
    await this.logs.logBilling(id, ctx.idUsuario, LOG_SAVED, { action: 'save', before: current, after })
    return this.detailAfterWrite(ctx, id, rights)
  }

  // ------------------------------------------------------------------ Tildar y quitar (D20)

  async changeItems(ctx: SrsContext, id: number, dto: CheckItemsDto): Promise<ReconciliationDetailDto> {
    const add = dto.add ?? []
    const remove = [...new Set(dto.remove ?? [])]
    if (!add.length && !remove.length) throw new BadRequestException(MSG_NOTHING_TO_SAVE)
    const { idDealer, rights } = await this.beforeExisting(ctx, id)
    const incoming = await this.resolveIncoming(ctx, idDealer, add)
    return this.withRetry(() => this.changeItemsTx(ctx, id, idDealer, incoming, remove, rights))
  }

  @Transactional()
  async changeItemsTx(
    ctx: SrsContext,
    id: number,
    idDealer: number,
    incoming: IncomingItems,
    remove: number[],
    rights: ReconciliationRights,
  ): Promise<ReconciliationDetailDto> {
    await this.lockCheckFor(ctx, id, idDealer, rights, 'edit')
    // 3b. Lo que sale, bajo el candado del cheque.
    const outgoing = await this.rules.lockOutgoingRows(id, remove)
    if (outgoing.length !== remove.length) throw new ReconciliationConflictError('CHECK_CHANGED', MSG_CHECK_CHANGED)
    await this.assertOutgoingInScope(ctx, idDealer, outgoing)
    // 4. Las invoices de lo que entra y lo que sale: de lo que entra, solo las de la empresa y el dealer del cheque (R2).
    const lineInvoices = [...incoming.lineInvoice.values()]
    const wholeInScope = await this.rules.inScopeStatements(incoming.whole, ctx.idDealerProvider, idDealer)
    await lockStatements(this.db, [...wholeInScope, ...lineInvoices, ...this.invoicesOf(outgoing)])
    // 5 y 6. La revalidación, sin contar lo que el mismo pedido saca.
    const removedIds = outgoing.map((r) => r.id)
    const rejected = [
      ...(await this.rules.revalidateWhole(incoming.whole, ctx.idDealerProvider, idDealer, removedIds)),
      ...(await this.rules.revalidateLines(incoming.lines, ctx.idDealerProvider, idDealer, removedIds)),
    ]
    if (rejected.length) throw new ReconciliationConflictError('ITEMS_CHANGED', MSG_ITEMS_CHANGED, { items: rejected })
    // 7. Las escrituras.
    if (outgoing.length) {
      const deleted = await this.items.deleteRows(id, removedIds)
      if (deleted !== outgoing.length) throw new ReconciliationConflictError('CHECK_CHANGED', MSG_CHECK_CHANGED)
    }
    const toInsert: NewCheckItem[] = incoming.whole.map((idStatement) => ({ idStatement, idStatementInvRel: null, nroBilled: 1 }))
    const nroByInvoice = new Map<number, number>()
    for (const sid of new Set(lineInvoices)) nroByInvoice.set(sid, await this.rules.nroBilledFor(sid, id))
    for (const rel of incoming.lines) {
      toInsert.push({ idStatement: null, idStatementInvRel: rel, nroBilled: nroByInvoice.get(incoming.lineInvoice.get(rel)!)! })
    }
    const insertedIds = toInsert.length ? await this.items.insertItems(id, toInsert) : []
    await this.payStatus.recompute([...incoming.whole, ...lineInvoices, ...this.invoicesOf(outgoing)])
    // 8. El log: lo que entró y lo que salió.
    await this.logs.logBilling(id, ctx.idUsuario, LOG_ITEMS, {
      action: 'items',
      items: [
        ...toInsert.map((item, i) => ({ op: 'add', id: insertedIds[i] ?? null, ...item })),
        ...outgoing.map((row) => ({ op: 'remove', ...row })),
      ],
    })
    return this.detailAfterWrite(ctx, id, rights)
  }

  // ------------------------------------------------------------------ Complete (D22)

  async complete(ctx: SrsContext, id: number, dto: CompleteCheckDto): Promise<ReconciliationDetailDto> {
    const { idDealer, rights } = await this.beforeExisting(ctx, id)
    return this.withRetry(() => this.completeTx(ctx, id, idDealer, dto, rights))
  }

  @Transactional()
  async completeTx(
    ctx: SrsContext,
    id: number,
    idDealer: number,
    dto: CompleteCheckDto,
    rights: ReconciliationRights,
  ): Promise<ReconciliationDetailDto> {
    const locked = await this.lockCheckFor(ctx, id, idDealer, rights, 'edit')
    if ((await this.reads.countItems(id)) === 0) throw new BadRequestException(MSG_COMPLETE_EMPTY)
    const amount = round2(locked.amount ?? 0)
    const total = await this.reads.appliedTotal(id)
    if (Math.round(amount * 100) !== Math.round(dto.amount * 100) || Math.round(total * 100) !== Math.round(dto.total * 100)) {
      throw new ReconciliationConflictError('BALANCE_CHANGED', MSG_BALANCE_CHANGED, {
        amount,
        total,
        balance: round2(amount - total),
      })
    }
    if ((await this.checks.markReconciled(id, ctx.idDealerProvider)) !== 1) {
      throw new ReconciliationConflictError('CHECK_CHANGED', MSG_CHECK_CHANGED)
    }
    await this.logs.logBilling(id, ctx.idUsuario, LOG_RECONCILED, {
      action: 'complete',
      before: { workflow: locked.workflow },
      after: { workflow: 1 },
      amount,
      total,
      balance: round2(amount - total),
    })
    return this.detailAfterWrite(ctx, id, rights)
  }

  // ------------------------------------------------------------------ Delete (P4, T6)

  async delete(ctx: SrsContext, id: number): Promise<DeletedCheckDto> {
    const { idDealer, rights } = await this.beforeExisting(ctx, id)
    if (!rights.canEditAny) throw new ForbiddenException('Forbidden')
    return this.withRetry(() => this.deleteTx(ctx, id, idDealer, rights))
  }

  @Transactional()
  async deleteTx(ctx: SrsContext, id: number, idDealer: number, rights: ReconciliationRights): Promise<DeletedCheckDto> {
    const locked = await this.lockCheckFor(ctx, id, idDealer, rights, 'delete')
    // 3b. Todas las filas, bajo el candado del cheque: lo que otra sesión agregó antes del candado también sale.
    const outgoing = await this.rules.lockOutgoingRows(id, null)
    await this.assertOutgoingInScope(ctx, idDealer, outgoing)
    const invoices = this.invoicesOf(outgoing)
    await lockStatements(this.db, invoices)
    if ((await this.checks.markDeleted(id, ctx.idDealerProvider)) !== 1) {
      throw new ReconciliationConflictError('CHECK_CHANGED', MSG_CHECK_CHANGED)
    }
    if (outgoing.length) {
      const deleted = await this.items.deleteRows(id, outgoing.map((r) => r.id))
      if (deleted !== outgoing.length) throw new ReconciliationConflictError('CHECK_CHANGED', MSG_CHECK_CHANGED)
    }
    await this.payStatus.recompute(invoices)
    await this.logs.logBilling(id, ctx.idUsuario, LOG_DELETED, {
      action: 'delete',
      before: { ...fieldsOfLocked(locked), workflow: locked.workflow },
      items: outgoing.map((row) => ({ op: 'remove', ...row })),
    })
    return { id, checkNumber: locked.checkNumber, items: outgoing.length }
  }

  // ------------------------------------------------------------------ lo común

  /**
   * Fuera de la transacción, para un cheque existente (§9.3 paso 1, D15): Billing y sesión interna; el dealer **sale de
   * `BILLING`** (con la empresa de la sesión), y ese dealer tiene que estar en alcance. Un parcial o un cheque de otra
   * empresa: 404.
   */
  private async beforeExisting(ctx: SrsContext, id: number): Promise<{ idDealer: number; rights: ReconciliationRights }> {
    await this.screen.assertScreenAccess(ctx)
    const idDealer = await this.reads.checkDealer(id, ctx.idDealerProvider)
    if (idDealer == null) throw new NotFoundException('Check not found')
    await this.screen.assertDealerInScope(ctx, idDealer)
    return { idDealer, rights: await this.screen.rights(ctx) }
  }

  /** Candado 1. Sin relación activa con la empresa: 409 `DEALER_INACTIVE` (D14). */
  private async lockDealer(idDealer: number, idDealerProvider: number): Promise<void> {
    if (!(await lockDealerForBilling(this.db, idDealer, idDealerProvider))) {
      throw new ReconciliationConflictError('DEALER_INACTIVE', MSG_DEALER_INACTIVE)
    }
  }

  /**
   * Candados 1 y 2, y **con la fila del cheque bloqueada** el permiso de D17: un Pending lo sigue su autor; otro autor o
   * un Reconciled piden «Edit/Delete Reconciliation»; Delete, siempre.
   */
  private async lockCheckFor(
    ctx: SrsContext,
    id: number,
    idDealer: number,
    rights: ReconciliationRights,
    action: 'edit' | 'delete',
  ): Promise<LockedCheck> {
    await this.lockDealer(idDealer, ctx.idDealerProvider)
    const locked = await this.rules.lockCheck(id, ctx.idDealerProvider, idDealer)
    if (!locked) throw new ReconciliationConflictError('CHECK_CHANGED', MSG_CHECK_CHANGED)
    const allowed =
      action === 'delete'
        ? rights.canEditAny
        : canEditCheck(rights, { status: locked.workflow === BILLING_WORKFLOW_PENDING ? 0 : 1, idAuthor: locked.idAuthor })
    if (!allowed) throw new ForbiddenException('Forbidden')
    return locked
  }

  /**
   * La forma de lo que entra (§9.3 paso 1, D3 y D19), fuera de la transacción: cada ítem es una invoice entera o una
   * línea; nada repetido; la invoice de cada línea sale de la línea; una TTK o una Generic con ponchadas no entra por
   * línea; y una invoice no va entera y por líneas en el mismo pedido. Si no, 400.
   */
  private async resolveIncoming(ctx: SrsContext, idDealer: number, add: CheckItemRefDto[]): Promise<IncomingItems> {
    const whole: number[] = []
    const lines: number[] = []
    for (const item of add) {
      const hasWhole = item.idStatement != null
      const hasLine = item.idStatementInvRel != null
      if (hasWhole === hasLine) throw new BadRequestException(MSG_ITEM_SHAPE)
      if (hasWhole) whole.push(item.idStatement!)
      else lines.push(item.idStatementInvRel!)
    }
    if (new Set(whole).size !== whole.length || new Set(lines).size !== lines.length) {
      throw new BadRequestException(MSG_ITEM_REPEATED)
    }
    const found = await this.rules.incomingLines(lines, ctx.idDealerProvider, idDealer)
    const lineInvoice = new Map<number, number>()
    for (const line of found) {
      if (line.idEmployeeWork != null || line.wholeOnly) throw new BadRequestException(MSG_WHOLE_ONLY)
      lineInvoice.set(line.idStatementInvRel, line.idStatement)
    }
    const wholeSet = new Set(whole)
    if ([...lineInvoice.values()].some((sid) => wholeSet.has(sid))) throw new BadRequestException(MSG_WHOLE_AND_LINES)
    // Una línea que no existe o es de otra empresa queda sin invoice: la revalidación la rechaza con su motivo.
    return { whole, lines, lineInvoice }
  }

  /**
   * Lo que sale del cheque (quitar o Delete), con las filas bloqueadas: una invoice de otro dealer (un cheque viejo puede
   * tenerla) pide tener ese dealer en alcance; si no, 403 y nada se toca (review de código R3).
   */
  private async assertOutgoingInScope(ctx: SrsContext, idDealer: number, outgoing: readonly OutgoingRow[]): Promise<void> {
    for (const other of await this.rules.otherDealersOf(this.invoicesOf(outgoing), idDealer)) {
      await this.screen.assertDealerInScope(ctx, other)
    }
  }

  private invoicesOf(rows: readonly OutgoingRow[]): number[] {
    return rows.map((r) => r.invoiceId).filter((v): v is number => v != null)
  }

  private assertFields(errors: Array<{ field: string; message: string }>): void {
    if (errors.length) throw new ReconciliationFieldError(errors[0].message, errors)
  }

  /** Lo que quedó, leído por la misma conexión (lección R15 del molde). */
  private async detailAfterWrite(ctx: SrsContext, id: number, rights: ReconciliationRights): Promise<ReconciliationDetailDto> {
    const check = await this.reads.findCheck(id, ctx.idDealerProvider)
    if (!check) throw new ReconciliationConflictError('CHECK_CHANGED', MSG_CHECK_CHANGED)
    return { ...toRowDto(check, rights), items: await this.reads.countItems(id) }
  }

  /**
   * Espera de candado vencida o interbloqueo: 409 `RETRY`. Un repetido que la base rechazó (la restricción de la 037,
   * por un escritor que no toma estos candados, como legacy): 409 `ITEMS_CHANGED`. Cualquier otro sigue al filtro
   * global (500 sin mensaje).
   */
  private async withRetry<T>(run: () => Promise<T>): Promise<T> {
    try {
      return await run()
    } catch (err) {
      const busy = busyFromMysql(err)
      if (busy) throw busy
      if (isDupEntry(err)) throw new ReconciliationConflictError('ITEMS_CHANGED', MSG_ITEMS_CHANGED, { items: [] })
      throw err
    }
  }
}
