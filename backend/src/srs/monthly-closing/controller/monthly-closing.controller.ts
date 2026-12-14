import { Controller, Get, Inject, Param, ParseIntPipe, Query, Req, Res } from '@nestjs/common'
import { ApiBearerAuth, ApiOkResponse, ApiTags } from '@nestjs/swagger'
import type { Response } from 'express'

import {
  ClosingPayPeriodOptionDto,
  ClosingPayPeriodsQueryDto,
  MonthlyClosingDealerDto,
  MonthlyClosingDto,
  MonthlyClosingQueryDto,
} from '../dto/monthly-closing.dto'
import { MonthlyClosingService } from '../service/monthly-closing.service'

/**
 * Reports › Monthly Closing y Reports › Window Tint Closing (`scope=tint`). T4 de plans/plan-monthly-closing/PLAN.md.
 * `/export` va antes de `/dealer/:idDealer` solo por orden de lectura: las rutas no se pisan.
 */
@Controller('/srs/reports/monthly-closing')
@ApiTags('SRS Reports - Monthly Closing')
@ApiBearerAuth()
export class MonthlyClosingController {
  constructor(@Inject(MonthlyClosingService) private readonly service: MonthlyClosingService) {}

  @Get('/')
  @ApiOkResponse({ type: MonthlyClosingDto })
  async getSummary(@Req() request: any, @Query() query: MonthlyClosingQueryDto): Promise<MonthlyClosingDto> {
    return this.service.getSummary(request.srsContext, query)
  }

  @Get('/export')
  @ApiOkResponse({ description: 'XLSX: Report Info, Summary, (By service), Income, Payroll, Expenses' })
  async export(@Req() request: any, @Query() query: MonthlyClosingQueryDto, @Res() res: Response): Promise<void> {
    await this.service.export(request.srsContext, query, res)
  }

  /**
   * El combo de «By pay period» (plans/plan-monthly-closing-quincena §2.1.3): las quincenas de la empresa de la sesión,
   * de la más nueva a la más vieja. `scope` obligatorio: decide el permiso (151 o 152).
   */
  @Get('/pay-periods')
  @ApiOkResponse({ type: [ClosingPayPeriodOptionDto] })
  async getPayPeriods(@Req() request: any, @Query() query: ClosingPayPeriodsQueryDto): Promise<ClosingPayPeriodOptionDto[]> {
    return this.service.getPayPeriods(request.srsContext, query.scope)
  }

  /** `:idDealer = 0` = Without dealer (solo Payroll, solo Admin General y Admin Company). */
  @Get('/dealer/:idDealer')
  @ApiOkResponse({ type: MonthlyClosingDealerDto })
  async getDealer(
    @Req() request: any,
    @Param('idDealer', ParseIntPipe) idDealer: number,
    @Query() query: MonthlyClosingQueryDto,
  ): Promise<MonthlyClosingDealerDto> {
    return this.service.getDealer(request.srsContext, idDealer, query)
  }
}
