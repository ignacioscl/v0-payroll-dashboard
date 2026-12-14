import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import { Transform } from 'class-transformer'
import { IsIn, IsNotEmpty, IsOptional, IsString } from 'class-validator'

/**
 * Alcance del reporte (T1 de plans/plan-reporte-tint/PLAN.md): 'all' es el Monthly Closing; 'tint' el
 * Window Tint Closing (solo las líneas de tint, los tinteros y la categoría «Window Tint Film»).
 * PAREJA de frontend/lib/reports/monthly-closing-month.ts (`CLOSING_SCOPES`).
 */
export const CLOSING_SCOPES = ['all', 'tint'] as const
export type ClosingScope = (typeof CLOSING_SCOPES)[number]

const toBool = ({ value }: { value: unknown }) => {
  if (value === undefined || value === null || value === '') return undefined
  if (value === true || value === 'true' || value === '1' || value === 1) return true
  if (value === false || value === 'false' || value === '0' || value === 0) return false
  return undefined
}

export class MonthlyClosingQueryDto {
  /**
   * Sin `payPeriods`, obligatorio y validado en el servicio (Choose a valid month.). Con `payPeriods` no se mira
   * (plans/plan-monthly-closing-quincena §2.1.1).
   */
  @ApiPropertyOptional({ example: '2026-09', description: 'YYYY-MM; required without payPeriods (Choose a valid month.)' })
  @IsOptional()
  @IsString()
  month?: string

  /** «By pay period»: los `desde` de las quincenas elegidas; validados en el servicio (Choose valid pay periods.). */
  @ApiPropertyOptional({
    example: '2026-10-31,2026-11-16',
    description: 'By pay period: the start dates (YYYY-MM-DD) of the chosen pay periods, comma-separated, 1 to 24',
  })
  @IsOptional()
  @IsString()
  payPeriods?: string

  @ApiProperty({ example: '12,34', description: 'Dealer ids of the combo (comma-separated)' })
  @IsString()
  @IsNotEmpty()
  idDealer!: string

  @ApiPropertyOptional({ example: 'false' })
  @IsOptional()
  @Transform(toBool)
  includeRemovedDealers?: boolean

  @ApiPropertyOptional({ enum: CLOSING_SCOPES, default: 'all' })
  @IsOptional()
  @IsIn(CLOSING_SCOPES as unknown as string[], { message: 'scope must be all or tint' })
  scope?: ClosingScope
}

export class ClosingPeriodDto {
  @ApiProperty({ example: '2026-08-31' }) desde!: string
  @ApiProperty({ example: '2026-09-15' }) hasta!: string
  @ApiProperty({ enum: ['complete', 'partial', 'notCalculated'] }) status!: 'complete' | 'partial' | 'notCalculated'
  @ApiPropertyOptional({ example: '2026-10-27', description: 'Last calculated day when partial' })
  calculatedThrough!: string | null
}

export class ClosingRowDto {
  @ApiProperty({ example: 744, description: '0 = Without dealer' }) dealerId!: number
  @ApiProperty({ example: 'AutoNation Nissan Miami' }) dealer!: string
  @ApiProperty() removed!: boolean
  @ApiPropertyOptional({ description: 'Window Tint Closing only: quantity of the tint lines' }) vehicles!: number | null
  @ApiProperty() income!: number
  @ApiProperty() payroll!: number
  @ApiProperty() expenses!: number
  @ApiProperty() profit!: number
  @ApiPropertyOptional({ description: 'Profit ÷ Income, one decimal; null with Income $0' }) pct!: number | null
  @ApiPropertyOptional({ description: 'Monthly Closing only: Accident expenses' }) accident!: number | null
}

export class MonthlyClosingDto {
  @ApiProperty({ enum: CLOSING_SCOPES }) scope!: ClosingScope
  @ApiPropertyOptional({ example: '2026-09', nullable: true, description: 'null with By pay period' })
  month!: string | null
  @ApiProperty({ type: [ClosingRowDto] }) rows!: ClosingRowDto[]
  @ApiProperty({ type: ClosingRowDto }) total!: ClosingRowDto
  @ApiPropertyOptional({ type: ClosingRowDto, description: 'Admin General / Admin Company only' })
  withoutDealer!: ClosingRowDto | null
  @ApiProperty({ type: [ClosingPeriodDto] }) periods!: ClosingPeriodDto[]
}

export class ClosingIncomeLineDto {
  @ApiProperty() nro!: string
  @ApiProperty() dateFrom!: string
  @ApiProperty() dateTo!: string
  @ApiProperty() department!: string
  @ApiProperty() service!: string
  @ApiProperty() qty!: number
  @ApiProperty() total!: number
  @ApiPropertyOptional({ description: 'Window Tint Closing only: «tint» in the service name; null in Monthly Closing' })
  tint!: boolean | null
}

/** Lo que hizo un tintero en un servicio (Window Tint Closing › By service, plans/plan-wtc-by-service-tinteros). */
export class ClosingServiceTinterDto {
  @ApiPropertyOptional({ example: 5439, nullable: true, description: 'null = Without tinter (Generic lines with «tint»)' })
  idUsuario!: number | null
  @ApiProperty({ example: 'Tyler Jorgensen', description: 'Empty for Without tinter' }) name!: string
  @ApiPropertyOptional({ nullable: true }) thumbnailUuid!: string | null
  @ApiPropertyOptional({ nullable: true }) logoImg!: string | null
  @ApiProperty({ description: 'Sum of the Qty' }) vehicles!: number
  @ApiProperty() amount!: number
}

/** By service del modal: las filas del dealer de la solapa «By service» del Excel (groupClosingByService). */
export class ClosingServiceRowDto {
  @ApiProperty({
    enum: ['service', 'generic', 'ttk', 'genericPunch'],
    description: 'WO services, a Generic line description, TTK invoices or Generic punches (part of the row key)',
  })
  kind!: 'service' | 'generic' | 'ttk' | 'genericPunch'
  @ApiProperty() department!: string
  @ApiProperty() service!: string
  @ApiPropertyOptional({
    nullable: true,
    description: 'Sum of the Qty of the service; null = no vehicles (TTK invoices, Generic punches, Monthly Closing Generic lines)',
  })
  vehicles!: number | null
  @ApiProperty() amount!: number
  @ApiProperty({ description: '«tint» in the service name' }) tint!: boolean
  @ApiProperty({ type: [ClosingServiceTinterDto], description: 'Window Tint Closing only; empty in Monthly Closing' })
  tinters!: ClosingServiceTinterDto[]
}

export class ClosingPayrollLineDto {
  @ApiProperty() periodDesde!: string
  @ApiProperty() periodHasta!: string
  @ApiProperty() employee!: string
  @ApiProperty() position!: string
  @ApiProperty() amount!: number
}

export class ClosingExpenseLineDto {
  @ApiProperty() date!: string
  @ApiProperty() vendor!: string
  @ApiProperty() category!: string
  @ApiProperty() amount!: number
  @ApiProperty() notes!: string
  @ApiPropertyOptional({
    nullable: true,
    description: 'By pay period: start of the pay period the line counts in (a Piecework expense, the one of its work orders); null by month',
  })
  periodDesde!: string | null
  @ApiPropertyOptional({ nullable: true }) periodHasta!: string | null
}

/** La lista del combo de «By pay period» (§2.1.3): solo el alcance, para el permiso. */
export class ClosingPayPeriodsQueryDto {
  @ApiProperty({ enum: CLOSING_SCOPES })
  @IsIn(CLOSING_SCOPES as unknown as string[], { message: 'scope must be all or tint' })
  scope!: ClosingScope
}

export class ClosingPayPeriodOptionDto {
  @ApiProperty({ example: '2026-10-31' }) desde!: string
  @ApiProperty({ example: '2026-11-15' }) hasta!: string
}

export class MonthlyClosingDealerDto {
  @ApiProperty() dealerId!: number
  @ApiProperty() dealer!: string
  @ApiProperty({ type: [ClosingIncomeLineDto] }) income!: ClosingIncomeLineDto[]
  @ApiPropertyOptional({ type: [ClosingServiceRowDto], description: 'null only for Without dealer in Monthly Closing' })
  byService!: ClosingServiceRowDto[] | null
  @ApiProperty({ type: [ClosingPayrollLineDto] }) payroll!: ClosingPayrollLineDto[]
  @ApiProperty({ type: [ClosingExpenseLineDto] }) expenses!: ClosingExpenseLineDto[]
}
