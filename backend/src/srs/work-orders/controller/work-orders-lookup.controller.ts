/* eslint-disable @typescript-eslint/no-explicit-any */
import { Controller, Get, Inject, Query, Req } from '@nestjs/common'
import { ApiBearerAuth, ApiOkResponse, ApiTags } from '@nestjs/swagger'

import { OwnCompanyScope } from '../../../commons/decorator/own-company-scope.decorator'
import { InvoiceLookupResponseDto } from '../../billing/dto/invoice-lookup.dto'
import { DistrictLookupResponse } from '../../billing/service/invoice.service'
import { WorkOrderLookupQueryDto } from '../dto/work-orders-lookup.dto'
import { WorkOrdersLookupService } from '../service/work-orders-lookup.service'

/**
 * Work Orders en PRO: los combos de los filtros (plans/plan-wo-v0-e0-preparacion, T5). Cada uno revisa la puerta de
 * Work Orders en el service. El front los pide por el proxy común: `/api/srs-kpis/work-orders/lookups/…`.
 */
@Controller('/srs/work-orders')
// La empresa sale del token y la revisa la puerta: el guard no corta si el contexto general no la resolvió.
@OwnCompanyScope()
@ApiTags('SRS Work Orders')
@ApiBearerAuth()
export class WorkOrdersLookupController {
  constructor(@Inject(WorkOrdersLookupService) private readonly service: WorkOrdersLookupService) {}

  @Get('/lookups/districts')
  districts(@Req() request: any, @Query() query: WorkOrderLookupQueryDto): Promise<DistrictLookupResponse> {
    return this.service.districts(request.srsContext, query)
  }

  @Get('/lookups/departments')
  @ApiOkResponse({ type: InvoiceLookupResponseDto })
  departments(@Req() request: any, @Query() query: WorkOrderLookupQueryDto): Promise<InvoiceLookupResponseDto> {
    return this.service.departments(request.srsContext, query)
  }

  @Get('/lookups/services')
  @ApiOkResponse({ type: InvoiceLookupResponseDto })
  services(@Req() request: any, @Query() query: WorkOrderLookupQueryDto): Promise<InvoiceLookupResponseDto> {
    return this.service.services(request.srsContext, query)
  }
}
