import { BadRequestException, Injectable } from '@nestjs/common'
import { InjectDataSource } from '@nestjs/typeorm'
import { DataSource } from 'typeorm'

import { SRS_CONNECTION } from '../../srs.datasource'
import { SrsContext } from '../../auth/srs-auth-context.service'
import { ROL_ACCION_BILLING_DISTRICT, SrsPermissionRepository } from '../../auth/srs-permission.repository'
import { skipDealerRestrictionForRol } from '../../shared/kpi/srs-kpi-dealer-filter'
import { InvoiceLookupResponseDto } from '../../billing/dto/invoice-lookup.dto'
import { DistrictLookupResponse, InvoiceService } from '../../billing/service/invoice.service'
import { WorkOrderLookupQueryDto, buildWorkOrderLookupFilter } from '../dto/work-orders-lookup.dto'
import { WorkOrdersAccessService } from '../work-orders-access.service'
import { needsServiceRestriction } from '../work-orders-service-restriction'

/**
 * Los combos de los filtros de Work Orders (plans/plan-wo-v0-e0-preparacion, T5 y D6): el SQL es el de Billing
 * (`InvoiceService.…Core`); acá va la puerta de Work Orders y lo que esta pantalla tiene distinto: la empresa de su sesión,
 * los dados de baja, el nombre del dealer que le puso el proveedor y los servicios asignados al usuario.
 */
@Injectable()
export class WorkOrdersLookupService {
  constructor(
    @InjectDataSource(SRS_CONNECTION) private readonly srs: DataSource,
    private readonly access: WorkOrdersAccessService,
    private readonly permissions: SrsPermissionRepository,
    private readonly invoices: InvoiceService,
  ) {}

  /** Pide además «District > Show Filter», como el de Invoices: sigue valiendo cuando se saque el corte por rol. */
  async districts(ctx: SrsContext, query: WorkOrderLookupQueryDto): Promise<DistrictLookupResponse> {
    const session = await this.access.assertScreenAccess(ctx)
    await this.permissions.assertRolAccion(ctx, ROL_ACCION_BILLING_DISTRICT)
    const { search, limit } = buildWorkOrderLookupFilter(query)
    return this.invoices.lookupDistrictsCore({ idDealerProvider: session.idCompany, search, limit })
  }

  async departments(ctx: SrsContext, query: WorkOrderLookupQueryDto): Promise<InvoiceLookupResponseDto> {
    const session = await this.access.assertScreenAccess(ctx)
    const { dealerIds, showDeleted, search, limit } = buildWorkOrderLookupFilter(query)
    if (dealerIds.length === 0) {
      throw new BadRequestException('Select at least one dealer')
    }
    return this.invoices.lookupDepartmentsCore({
      idDealerProvider: session.idCompany,
      idUsuario: ctx.idUsuario,
      dealerIds,
      skipDealerRestriction: skipDealerRestrictionForRol(ctx.idRol),
      includeInactive: showDeleted,
      dealerNameByProvider: true,
      search,
      limit,
    })
  }

  async services(ctx: SrsContext, query: WorkOrderLookupQueryDto): Promise<InvoiceLookupResponseDto> {
    const session = await this.access.assertScreenAccess(ctx)
    const { dealerIds, departmentIds, showDeleted, search, limit } = buildWorkOrderLookupFilter(query)
    if (dealerIds.length === 0) {
      throw new BadRequestException('Select at least one dealer')
    }
    const restricted = await needsServiceRestriction(ctx, this.srs)
    return this.invoices.lookupServicesCore({
      idDealerProvider: session.idCompany,
      idUsuario: ctx.idUsuario,
      dealerIds,
      departmentIds,
      skipDealerRestriction: skipDealerRestrictionForRol(ctx.idRol),
      includeInactive: showDeleted,
      dealerNameByProvider: true,
      workOrdersCatalog: true,
      onlyServicesOfUser: restricted ? ctx.idUsuario : undefined,
      search,
      limit,
    })
  }
}
