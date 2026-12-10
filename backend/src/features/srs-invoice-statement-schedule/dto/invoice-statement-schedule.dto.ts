import { ApiPropertyOptional } from '@nestjs/swagger'
import { IsInt, IsOptional } from 'class-validator'

/** Consulta base del repositorio (la etapa 1 no expone endpoints). */
export class InvoiceStatementScheduleQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  id?: number
}
