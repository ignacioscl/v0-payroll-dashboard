import { BadRequestException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common'

import { SrsContext } from '../../auth/srs-auth-context.service'
import {
  ROL_ACCION_BILLING_DISTRICT,
  ROL_ACCION_INVOICE_CREATE,
  ROL_ACCION_INVOICES_MODULE_ACCESS,
  SrsPermissionRepository,
} from '../../auth/srs-permission.repository'
import { skipDealerRestrictionForRol } from '../../shared/kpi/srs-kpi-dealer-filter'
import { InvoiceRepository } from '../repository/invoice.repository'
import { InvoiceListQueryDto, InvoiceListResponseDto, InvoiceSummaryResponseDto, buildInvoiceListFilter } from '../dto/invoice-list.dto'
import {
  InvoiceDetailQueryDto,
  InvoiceDetailResponseDto,
  buildInvoiceDetailSlice,
} from '../dto/invoice-detail.dto'
import {
  InvoiceLookupQueryDto,
  InvoiceLookupResponseDto,
  buildDepartmentLookupFilter,
  buildServiceLookupFilter,
  capLookupRows,
} from '../dto/invoice-lookup.dto'

/** Lo que el núcleo de cada combo necesita ya resuelto por la pantalla que lo pide. `limit` es el tope que ve el usuario. */
interface LookupCoreScope {
  /** La empresa (proveedor) de la sesión: la del contexto en Billing; la elegida y verificada en Work Orders. */
  idDealerProvider: number
  idUsuario: number
  dealerIds: number[]
  skipDealerRestriction: boolean
  /** Work Orders: el dealer con el nombre que le puso el proveedor. */
  dealerNameByProvider?: boolean
  search?: string
  limit: number
}

export interface DepartmentLookupCore extends LookupCoreScope {
  /** Work Orders, «Show deleted departments». */
  includeInactive?: boolean
}

export interface ServiceLookupCore extends LookupCoreScope {
  departmentIds: number[]
  includeInactive?: boolean
  /** Work Orders: el servicio es de la empresa y tiene nombre, como el catálogo de legacy. */
  workOrdersCatalog?: boolean
  /** Work Orders: solo los servicios asignados a este usuario. */
  onlyServicesOfUser?: number
}

export interface DistrictLookupResponse {
  results: Array<{ id: number; label: string; dealerIds: number[] }>
  truncated: boolean
}

@Injectable()
export class InvoiceService {
  constructor(
    @Inject(InvoiceRepository) private readonly repository: InvoiceRepository,
    @Inject(SrsPermissionRepository) private readonly permissions: SrsPermissionRepository,
  ) {}

  private async assertInvoicesModuleAccess(ctx: SrsContext): Promise<void> {
    await this.permissions.assertRolAccion(ctx, ROL_ACCION_INVOICES_MODULE_ACCESS)
  }

  async list(ctx: SrsContext, query: InvoiceListQueryDto): Promise<InvoiceListResponseDto> {
    await this.assertInvoicesModuleAccess(ctx)
    const filter = buildInvoiceListFilter(ctx, query)
    if (filter.dealerIds.length === 0) {
      throw new BadRequestException('Select at least one dealer to list invoices')
    }
    const { results, hasMore } = await this.repository.listPage(filter)
    return {
      results,
      page: filter.page,
      pageSize: filter.pageSize,
      hasMore,
    }
  }

  async summary(ctx: SrsContext, query: InvoiceListQueryDto): Promise<InvoiceSummaryResponseDto> {
    await this.assertInvoicesModuleAccess(ctx)
    const filter = buildInvoiceListFilter(ctx, query)
    if (filter.dealerIds.length === 0) {
      throw new BadRequestException('Select at least one dealer to list invoices')
    }
    return this.repository.summary(filter)
  }

  async detail(
    ctx: SrsContext,
    idStatement: number,
    query: InvoiceDetailQueryDto,
  ): Promise<InvoiceDetailResponseDto> {
    await this.assertInvoicesModuleAccess(ctx)
    const { inScope, statementType } = await this.repository.isStatementInScope({
      idStatement,
      idDealerProvider: ctx.idDealerProvider,
      idUsuario: ctx.idUsuario,
      skipDealerRestriction: skipDealerRestrictionForRol(ctx.idRol),
    })
    if (!inScope) {
      throw new NotFoundException('Invoice not found')
    }
    // Espeja el legacy (app.binvoice_main_table_inv.js): WO (tipo != 5 y != 6)
    // usa el detalle de servicios; TTK (5) y Generic (6) usan el rollup generic.
    // Pedir ambos genera filas vacías en statements WO (la query generic no
    // filtra id_invoice IS NULL), por eso ramificamos por tipo.
    const isWo = statementType !== 5 && statementType !== 6
    const idDealerProvider = ctx.idDealerProvider
    const slice = buildInvoiceDetailSlice(query)
    const [woRows, genericRows] = await Promise.all([
      isWo
        ? this.repository.detailWoRows(idStatement, idDealerProvider, slice)
        : Promise.resolve([]),
      isWo
        ? Promise.resolve([])
        : this.repository.detailGenericRows(idStatement, idDealerProvider, slice),
    ])
    return { idStatement, statementType, woRows, genericRows }
  }

  async lookupDepartments(
    ctx: SrsContext,
    query: InvoiceLookupQueryDto,
  ): Promise<InvoiceLookupResponseDto> {
    await this.assertInvoicesModuleAccess(ctx)
    const { dealerIds, search, limit } = buildDepartmentLookupFilter(query)
    if (dealerIds.length === 0) {
      throw new BadRequestException('Select at least one dealer')
    }
    return this.lookupDepartmentsCore({
      idDealerProvider: ctx.idDealerProvider,
      idUsuario: ctx.idUsuario,
      dealerIds,
      skipDealerRestriction: skipDealerRestrictionForRol(ctx.idRol),
      search,
      limit,
    })
  }

  /**
   * Los tres combos sin puerta (`…Core`): el SQL de siempre, para la pantalla que ya revisó la suya. Los de Invoices, WO to
   * be Billed y Reconciliations entran por los métodos de arriba y abajo, con «Invoices > Modulde Access»; Work Orders, por
   * `srs/work-orders`, con «Work Orders > Module Access» y la empresa de su sesión (plans/plan-wo-v0-e0-preparacion, D6 y
   * D7). **Quien llama a un `…Core` ya revisó el permiso y de qué empresa es `idDealerProvider`.**
   */
  async lookupDepartmentsCore(f: DepartmentLookupCore): Promise<InvoiceLookupResponseDto> {
    const rows = await this.repository.lookupDepartments({ ...f, limit: f.limit + 1 })
    return capLookupRows(rows, f.limit)
  }

  async lookupServices(
    ctx: SrsContext,
    query: InvoiceLookupQueryDto,
  ): Promise<InvoiceLookupResponseDto> {
    await this.assertInvoicesModuleAccess(ctx)
    const { dealerIds, departmentIds, includeInactive, search, limit } = buildServiceLookupFilter(query)
    if (dealerIds.length === 0) {
      throw new BadRequestException('Select at least one dealer')
    }
    if (includeInactive) {
      // «Show deleted services» es de WO to be Billed: pide lo mismo que esa pantalla — Create Invoice, sesión interna
      // y relación activa empresa–dealer, también para los Admin (R4 de plans/plan-wo-to-be-billed-v0/CODE-review.md).
      // El lookup de Invoices, sin inactivos, sigue como estaba.
      await this.permissions.assertRolAccion(ctx, ROL_ACCION_INVOICE_CREATE)
      await this.permissions.assertInternalSession(ctx)
      for (const idDealer of dealerIds) {
        if (!(await this.repository.dealerRelExists(idDealer, ctx.idDealerProvider))) {
          throw new ForbiddenException('Forbidden')
        }
      }
    }
    return this.lookupServicesCore({
      idDealerProvider: ctx.idDealerProvider,
      idUsuario: ctx.idUsuario,
      dealerIds,
      departmentIds,
      skipDealerRestriction: skipDealerRestrictionForRol(ctx.idRol),
      includeInactive,
      search,
      limit,
    })
  }

  /** Sin puerta: ver `lookupDepartmentsCore`. */
  async lookupServicesCore(f: ServiceLookupCore): Promise<InvoiceLookupResponseDto> {
    const rows = await this.repository.lookupServices({ ...f, limit: f.limit + 1 })
    return capLookupRows(rows, f.limit)
  }

  async lookupAuthors(
    ctx: SrsContext,
    query: InvoiceLookupQueryDto,
  ): Promise<InvoiceLookupResponseDto> {
    await this.assertInvoicesModuleAccess(ctx)
    const { dealerIds, search, limit } = buildDepartmentLookupFilter(query)
    if (dealerIds.length === 0) {
      throw new BadRequestException('Select at least one dealer')
    }
    const rows = await this.repository.lookupAuthors({
      idDealerProvider: ctx.idDealerProvider,
      idUsuario: ctx.idUsuario,
      dealerIds,
      skipDealerRestriction: skipDealerRestrictionForRol(ctx.idRol),
      search,
      limit: limit + 1,
    })
    return capLookupRows(rows, limit)
  }

  async lookupWorkers(
    ctx: SrsContext,
    query: InvoiceLookupQueryDto,
  ): Promise<InvoiceLookupResponseDto> {
    await this.assertInvoicesModuleAccess(ctx)
    const { dealerIds, search, limit } = buildDepartmentLookupFilter(query)
    if (dealerIds.length === 0) {
      throw new BadRequestException('Select at least one dealer')
    }
    const rows = await this.repository.lookupWorkers({
      idDealerProvider: ctx.idDealerProvider,
      idUsuario: ctx.idUsuario,
      dealerIds,
      skipDealerRestriction: skipDealerRestrictionForRol(ctx.idRol),
      search,
      limit: limit + 1,
    })
    return capLookupRows(rows, limit)
  }

  async lookupDistricts(ctx: SrsContext, query: InvoiceLookupQueryDto): Promise<DistrictLookupResponse> {
    await this.assertInvoicesModuleAccess(ctx)
    await this.permissions.assertRolAccion(ctx, ROL_ACCION_BILLING_DISTRICT)
    const { search, limit } = buildDepartmentLookupFilter(query)
    return this.lookupDistrictsCore({ idDealerProvider: ctx.idDealerProvider, search, limit })
  }

  /** Sin puerta: ver `lookupDepartmentsCore`. */
  async lookupDistrictsCore(f: { idDealerProvider: number; search?: string; limit: number }): Promise<DistrictLookupResponse> {
    const rows = await this.repository.lookupDistricts({ ...f, limit: f.limit + 1 })
    return capLookupRows(rows, f.limit)
  }
}
