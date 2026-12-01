import { Body, Controller, HttpCode, Inject, Param, ParseIntPipe, Post, Put, Req } from '@nestjs/common'
import { ApiBearerAuth, ApiOkResponse, ApiTags } from '@nestjs/swagger'

import { ReconciliationDetailDto } from 'src/srs/billing/dto/reconciliation.dto'
import {
  CheckFieldsDto,
  CheckItemsDto,
  CompleteCheckDto,
  DeletedCheckDto,
  StartCheckDto,
} from '../dto/reconciliation-write.dto'
import { ReconciliationFacadeService } from '../service/reconciliation-facade.service'

/**
 * Billing › Reconciliations: las escrituras (plans/plan-reconciliations-v0, §9.2). El proxy de PRO no tiene PATCH:
 * POST y PUT. Cada pedido es una transacción.
 */
@Controller('/srs/billing/reconciliations')
@ApiTags('SRS Billing - Reconciliations')
@ApiBearerAuth()
export class ReconciliationWriteController {
  constructor(@Inject(ReconciliationFacadeService) private readonly facade: ReconciliationFacadeService) {}

  /** «Start»: graba el cheque, como legacy. */
  @Post()
  @HttpCode(200)
  @ApiOkResponse({ type: ReconciliationDetailDto })
  start(@Req() request: any, @Body() body: StartCheckDto): Promise<ReconciliationDetailDto> {
    return this.facade.start(request.srsContext, body)
  }

  /** «Save check»: los datos del cheque. El dealer no se cambia (D15). */
  @Put('/:id')
  @ApiOkResponse({ type: ReconciliationDetailDto })
  save(
    @Req() request: any,
    @Param('id', ParseIntPipe) id: number,
    @Body() body: CheckFieldsDto,
  ): Promise<ReconciliationDetailDto> {
    return this.facade.saveCheck(request.srsContext, id, body)
  }

  /** Cada tilde, «Select all» o quitar (D20). */
  @Post('/:id/items')
  @HttpCode(200)
  @ApiOkResponse({ type: ReconciliationDetailDto })
  changeItems(
    @Req() request: any,
    @Param('id', ParseIntPipe) id: number,
    @Body() body: CheckItemsDto,
  ): Promise<ReconciliationDetailDto> {
    return this.facade.changeItems(request.srsContext, id, body)
  }

  @Post('/:id/complete')
  @HttpCode(200)
  @ApiOkResponse({ type: ReconciliationDetailDto })
  complete(
    @Req() request: any,
    @Param('id', ParseIntPipe) id: number,
    @Body() body: CompleteCheckDto,
  ): Promise<ReconciliationDetailDto> {
    return this.facade.complete(request.srsContext, id, body)
  }

  @Post('/:id/delete')
  @HttpCode(200)
  @ApiOkResponse({ type: DeletedCheckDto })
  delete(@Req() request: any, @Param('id', ParseIntPipe) id: number): Promise<DeletedCheckDto> {
    return this.facade.delete(request.srsContext, id)
  }
}
