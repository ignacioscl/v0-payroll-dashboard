import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common'
import { InjectDataSource } from '@nestjs/typeorm'
import { DataSource } from 'typeorm'

import { SrsContext } from '../../auth/srs-auth-context.service'
import {
  ROL_ACCION_INVOICES_MODULE_ACCESS,
  ROL_ACCION_RECONCILIATION_EDIT_DELETE,
  SrsPermissionRepository,
} from '../../auth/srs-permission.repository'
import { assertDealerInScope, dealerScopeReader, isDealerInScope } from '../billing-dealer-scope'
import {
  OpenInvoiceLinesQueryDto,
  OpenInvoiceLinesResponseDto,
  OpenInvoicesQueryDto,
  OpenInvoicesResponseDto,
  RECON_DEFAULT_PAGE_SIZE,
  RECON_MAX_PAGE_SIZE,
  ReconciliationConfigDto,
  ReconciliationDetailDto,
  ReconciliationFilterDto,
  ReconciliationItemDto,
  ReconciliationItemsResponseDto,
  ReconciliationListQueryDto,
  ReconciliationListResponseDto,
  ReconciliationPageQueryDto,
  ReconciliationRowDto,
  ReconciliationSummaryDto,
} from '../dto/reconciliation.dto'
import { payStatusReadersEnabled } from '../payment-status/payment-status-env'
import { CheckRow, ReconciliationFilter, ReconciliationRepository } from '../repository/reconciliation.repository'

const round2 = (v: number) => Math.round(v * 100) / 100

/** Lo que el usuario puede hacer con los cheques (D17), resuelto una vez por pedido. */
export type ReconciliationRights = { idUsuario: number; canEditAny: boolean }

/** D17: un Pending lo sigue su autor; cualquier otro caso (otro autor, un Reconciled) pide «Edit/Delete Reconciliation». */
export function canEditCheck(rights: ReconciliationRights, check: { status: number; idAuthor: number }): boolean {
  if (rights.canEditAny) return true
  return check.status === 0 && check.idAuthor === rights.idUsuario
}

export function toRowDto(row: CheckRow, rights: ReconciliationRights): ReconciliationRowDto {
  return {
    ...row,
    balance: round2(row.amount - row.total),
    canEdit: canEditCheck(rights, row),
    canDelete: rights.canEditAny,
  }
}

/**
 * Billing › Reconciliations, la lectura (plans/plan-reconciliations-v0, T4). Todo endpoint, también los de lectura, pide
 * «Invoices > Module Access» (15) y sesión interna (D13; lección R3/R4 del molde) y el dealer en alcance. Las
 * escrituras van en `features/srs-billing`, que usa también los controles de acá.
 */
@Injectable()
export class ReconciliationService {
  constructor(
    private readonly repository: ReconciliationRepository,
    private readonly permissions: SrsPermissionRepository,
    @InjectDataSource() private readonly db: DataSource,
  ) {}

  /** La pantalla: Billing (15) y sesión interna. Crear no pide otro permiso (P6, como legacy). */
  async assertScreenAccess(ctx: SrsContext): Promise<void> {
    await this.permissions.assertRolAccion(ctx, ROL_ACCION_INVOICES_MODULE_ACCESS)
    await this.permissions.assertInternalSession(ctx)
  }

  assertDealerInScope(ctx: SrsContext, idDealer: number): Promise<void> {
    return assertDealerInScope(ctx, idDealer, dealerScopeReader(this.db))
  }

  async rights(ctx: SrsContext): Promise<ReconciliationRights> {
    return {
      idUsuario: ctx.idUsuario,
      canEditAny: await this.permissions.userHasRolAccion(ctx, ROL_ACCION_RECONCILIATION_EDIT_DELETE),
    }
  }

  async config(ctx: SrsContext): Promise<ReconciliationConfigDto> {
    await this.assertScreenAccess(ctx)
    const rights = await this.rights(ctx)
    return { canEditAny: rights.canEditAny, canCreate: true, payStatusReaders: payStatusReadersEnabled() }
  }

  async list(ctx: SrsContext, query: ReconciliationListQueryDto): Promise<ReconciliationListResponseDto> {
    await this.assertScreenAccess(ctx)
    const filter = await this.resolveFilter(ctx, query)
    const page = query.page ?? 1
    const pageSize = Math.min(query.pageSize ?? RECON_DEFAULT_PAGE_SIZE, RECON_MAX_PAGE_SIZE)
    const rights = await this.rights(ctx)
    const { rows, hasMore } = await this.repository.list(filter, page, pageSize)
    return { results: rows.map((r) => toRowDto(r, rights)), page, pageSize, hasMore }
  }

  async summary(ctx: SrsContext, query: ReconciliationFilterDto): Promise<ReconciliationSummaryDto> {
    await this.assertScreenAccess(ctx)
    const filter = await this.resolveFilter(ctx, query)
    const s = await this.repository.summary(filter)
    return { ...s, balance: round2(s.amount - s.total) }
  }

  /** El cheque: de la empresa, activo, total (D19) y de un dealer en alcance (D15). Si no, 404. */
  async detail(ctx: SrsContext, id: number): Promise<ReconciliationDetailDto> {
    await this.assertScreenAccess(ctx)
    const check = await this.loadVisibleCheck(ctx, id)
    const rights = await this.rights(ctx)
    return { ...toRowDto(check, rights), items: await this.repository.countItems(id) }
  }

  async items(ctx: SrsContext, id: number, query: ReconciliationPageQueryDto): Promise<ReconciliationItemsResponseDto> {
    await this.assertScreenAccess(ctx)
    const check = await this.loadVisibleCheck(ctx, id)
    const page = query.page ?? 1
    const pageSize = Math.min(query.pageSize ?? RECON_DEFAULT_PAGE_SIZE, RECON_MAX_PAGE_SIZE)
    const { rows, hasMore, invoiceDealer } = await this.repository.items(id, ctx.idDealerProvider, page, pageSize)
    const results = await this.maskOutOfScope(ctx, check.idDealer, rows, invoiceDealer)
    return { results, page, pageSize, hasMore, count: await this.repository.countItems(id), total: check.total }
  }

  /**
   * Una fila cuya invoice es de un dealer que el usuario no tiene en alcance (un cheque viejo puede tener una de otro
   * dealer; review de código R3) se ve sin número ni detalle. El importe queda: el total del cheque es el mismo en todas
   * las pantallas. Quitarla o borrar el cheque lo controla la escritura (`ReconciliationFacadeService`).
   */
  private async maskOutOfScope(
    ctx: SrsContext,
    checkDealer: number,
    rows: ReconciliationItemDto[],
    invoiceDealer: Map<number, number>,
  ): Promise<ReconciliationItemDto[]> {
    const allowed = new Map<number, boolean>([[checkDealer, true]])
    for (const d of new Set(invoiceDealer.values())) {
      if (!allowed.has(d)) allowed.set(d, await this.isDealerInScope(ctx, d))
    }
    return rows.map((r) =>
      allowed.get(invoiceDealer.get(r.id) ?? checkDealer) === false
        ? { ...r, invoiceNumber: '', woNumber: null, services: null, dateFrom: null, dateTo: null, outOfScope: true }
        : r,
    )
  }

  isDealerInScope(ctx: SrsContext, idDealer: number): Promise<boolean> {
    return isDealerInScope(ctx, idDealer, dealerScopeReader(this.db))
  }

  async openInvoices(ctx: SrsContext, query: OpenInvoicesQueryDto): Promise<OpenInvoicesResponseDto> {
    await this.assertScreenAccess(ctx)
    await this.assertDealerInScope(ctx, query.idDealer)
    const page = query.page ?? 1
    const pageSize = Math.min(query.pageSize ?? RECON_DEFAULT_PAGE_SIZE, RECON_MAX_PAGE_SIZE)
    let idBilling: number | null = null
    if (query.idBilling != null) {
      const check = await this.loadVisibleCheck(ctx, query.idBilling)
      if (check.idDealer !== query.idDealer) throw new NotFoundException('Check not found')
      idBilling = check.id
    }
    const filter = {
      idDealerProvider: ctx.idDealerProvider,
      idDealer: query.idDealer,
      q: query.q ?? null,
      wos: query.wos ?? [],
      readersEnabled: payStatusReadersEnabled(),
      includeZero: query.includeZero ?? false,
      idBilling,
      dateFrom: query.dateFrom ?? null,
      dateTo: query.dateTo ?? null,
    }
    const { rows, hasMore, count } = await this.repository.openInvoices(filter, page, pageSize)
    const missingWos = page === 1 ? await this.repository.missingWos(filter) : []
    return { results: rows, page, pageSize, hasMore, count, missingWos }
  }

  async openInvoiceLines(
    ctx: SrsContext,
    idStatement: number,
    query: OpenInvoiceLinesQueryDto,
  ): Promise<OpenInvoiceLinesResponseDto> {
    const idDealer = query.idDealer
    await this.assertScreenAccess(ctx)
    await this.assertDealerInScope(ctx, idDealer)
    let idBilling: number | null = null
    if (query.idBilling != null) {
      const check = await this.loadVisibleCheck(ctx, query.idBilling)
      if (check.idDealer !== idDealer) throw new NotFoundException('Check not found')
      idBilling = check.id
    }
    const lines = await this.repository.openInvoiceLines(idStatement, idDealer, ctx.idDealerProvider, idBilling, {
      q: query.q ?? null,
      wos: query.wos ?? [],
    })
    if (lines == null) throw new NotFoundException('Invoice not found')
    return { idStatement, results: lines }
  }

  /** El cheque de la empresa (activo y total) y su dealer en alcance; si no, 404 (no se dice si existe en otra empresa). */
  async loadVisibleCheck(ctx: SrsContext, id: number): Promise<CheckRow> {
    const check = await this.repository.findCheck(id, ctx.idDealerProvider)
    if (!check) throw new NotFoundException('Check not found')
    await this.assertDealerInScope(ctx, check.idDealer)
    return check
  }

  /** El filtro de la lista: dealer en alcance, fechas en orden, todo como valor (nada de SQL del navegador). */
  async resolveFilter(ctx: SrsContext, dto: ReconciliationFilterDto): Promise<ReconciliationFilter> {
    if (dto.dateFrom && dto.dateTo && dto.dateTo < dto.dateFrom) {
      throw new BadRequestException('End date cannot be earlier than start date.')
    }
    await this.assertDealerInScope(ctx, dto.idDealer)
    return {
      idDealerProvider: ctx.idDealerProvider,
      idDealer: dto.idDealer,
      dateFrom: dto.dateFrom ?? null,
      dateTo: dto.dateTo ?? null,
      checkNumber: dto.checkNumber ?? null,
      amount: dto.amount ?? null,
      total: dto.total ?? null,
      status: dto.status === '0' ? 0 : dto.status === '1' ? 1 : null,
      notes: dto.notes ?? null,
    }
  }
}
