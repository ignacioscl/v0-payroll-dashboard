import { Controller, Get, Inject, Param, ParseIntPipe, Query, Req } from '@nestjs/common'
import { ApiBearerAuth, ApiOkResponse, ApiTags } from '@nestjs/swagger'

import {
  OpenInvoiceLinesQueryDto,
  OpenInvoiceLinesResponseDto,
  OpenInvoicesQueryDto,
  OpenInvoicesResponseDto,
  ReconciliationConfigDto,
  ReconciliationDetailDto,
  ReconciliationFilterDto,
  ReconciliationItemsResponseDto,
  ReconciliationListQueryDto,
  ReconciliationListResponseDto,
  ReconciliationPageQueryDto,
  ReconciliationSummaryDto,
} from '../dto/reconciliation.dto'
import { ReconciliationService } from '../service/reconciliation.service'

/**
 * Billing › Reconciliations: la lectura (plans/plan-reconciliations-v0, T4). Las escrituras van en
 * `features/srs-billing` (mismo prefijo). Las rutas fijas van antes de `/:id`.
 */
@Controller('/srs/billing/reconciliations')
@ApiTags('SRS Billing - Reconciliations')
@ApiBearerAuth()
export class ReconciliationController {
  constructor(@Inject(ReconciliationService) private readonly service: ReconciliationService) {}

  @Get()
  @ApiOkResponse({ type: ReconciliationListResponseDto })
  list(@Req() request: any, @Query() query: ReconciliationListQueryDto): Promise<ReconciliationListResponseDto> {
    return this.service.list(request.srsContext, query)
  }

  @Get('/summary')
  @ApiOkResponse({ type: ReconciliationSummaryDto })
  summary(@Req() request: any, @Query() query: ReconciliationFilterDto): Promise<ReconciliationSummaryDto> {
    return this.service.summary(request.srsContext, query)
  }

  @Get('/config')
  @ApiOkResponse({ type: ReconciliationConfigDto })
  config(@Req() request: any): Promise<ReconciliationConfigDto> {
    return this.service.config(request.srsContext)
  }

  @Get('/open-invoices')
  @ApiOkResponse({ type: OpenInvoicesResponseDto })
  openInvoices(@Req() request: any, @Query() query: OpenInvoicesQueryDto): Promise<OpenInvoicesResponseDto> {
    return this.service.openInvoices(request.srsContext, query)
  }

  @Get('/open-invoices/:idStatement/lines')
  @ApiOkResponse({ type: OpenInvoiceLinesResponseDto })
  openInvoiceLines(
    @Req() request: any,
    @Param('idStatement', ParseIntPipe) idStatement: number,
    @Query() query: OpenInvoiceLinesQueryDto,
  ): Promise<OpenInvoiceLinesResponseDto> {
    return this.service.openInvoiceLines(request.srsContext, idStatement, query)
  }

  @Get('/:id')
  @ApiOkResponse({ type: ReconciliationDetailDto })
  detail(@Req() request: any, @Param('id', ParseIntPipe) id: number): Promise<ReconciliationDetailDto> {
    return this.service.detail(request.srsContext, id)
  }

  @Get('/:id/items')
  @ApiOkResponse({ type: ReconciliationItemsResponseDto })
  items(
    @Req() request: any,
    @Param('id', ParseIntPipe) id: number,
    @Query() query: ReconciliationPageQueryDto,
  ): Promise<ReconciliationItemsResponseDto> {
    return this.service.items(request.srsContext, id, query)
  }
}
