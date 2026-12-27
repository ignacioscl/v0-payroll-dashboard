import { Body, Controller, Get, HttpCode, Inject, Param, ParseIntPipe, Post, Req } from '@nestjs/common'
import { ApiBearerAuth, ApiOkResponse, ApiTags } from '@nestjs/swagger'

import { InvoiceReactivationDto, ReactivatedInvoiceDto, ReactivateInvoiceDto } from '../dto/invoice-reactivation.dto'
import { InvoiceReactivationFacadeService } from '../service/invoice-reactivation-facade.service'

/** Billing › Invoices: Reactivate invoice (plans/plan-reactivar-invoice). Eliminar sigue en `invoice-statement-delete.php`. */
@Controller('/srs/billing/invoices')
@ApiTags('SRS Billing - Invoices')
@ApiBearerAuth()
export class InvoiceReactivationController {
  constructor(@Inject(InvoiceReactivationFacadeService) private readonly facade: InvoiceReactivationFacadeService) {}

  /** ¿Se puede? Si no, por qué; si sí, qué cambió desde que se eliminó. No escribe. */
  @Get('/:id/reactivation')
  @ApiOkResponse({ type: InvoiceReactivationDto })
  review(@Req() request: any, @Param('id', ParseIntPipe) id: number): Promise<InvoiceReactivationDto> {
    return this.facade.review(request.srsContext, id)
  }

  /** 409 con `code` y la revisión nueva en `meta` si algo la frena o cambió desde que se vio. */
  @Post('/:id/reactivate')
  @HttpCode(200)
  @ApiOkResponse({ type: ReactivatedInvoiceDto })
  reactivate(
    @Req() request: any,
    @Param('id', ParseIntPipe) id: number,
    @Body() body: ReactivateInvoiceDto,
  ): Promise<ReactivatedInvoiceDto> {
    return this.facade.reactivate(request.srsContext, id, body.revision)
  }
}
