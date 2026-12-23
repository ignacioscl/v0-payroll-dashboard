import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger'
import { Transform, Type } from 'class-transformer'
import { IsArray, IsIn, IsInt, IsOptional, IsString, MaxLength, Min, MinLength } from 'class-validator'

import { RequestPaginationDto } from 'src/commons/pagination/Pagination.dto'

const toOptionalInt = ({ value }: { value: unknown }) => {
  if (value === undefined || value === null || value === '') return undefined
  const n = Number(value)
  return Number.isFinite(n) ? Math.trunc(n) : undefined
}

export class RolTemplateQueryDto extends RequestPaginationDto {
  @ApiPropertyOptional()
  @IsOptional()
  @Transform(toOptionalInt)
  @IsInt()
  id?: number

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(toOptionalInt)
  @IsInt()
  idCompaniaOwner?: number

  @ApiPropertyOptional({ enum: ['1', '2'] })
  @IsOptional()
  @IsIn(['1', '2'])
  type?: string

  @ApiPropertyOptional({ enum: ['0', '1'] })
  @IsOptional()
  @IsIn(['0', '1'])
  estado?: string

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  term?: string
}

export class CreateRolTemplateDto {
  @ApiProperty({ enum: [1, 2] })
  @Type(() => Number)
  @IsInt()
  @IsIn([1, 2])
  tipo!: number

  @ApiProperty()
  @IsString()
  @MinLength(1)
  @MaxLength(64)
  nombre!: string

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  ponderacion?: number | null
}

export class UpdateRolTemplateDto extends PartialType(CreateRolTemplateDto) {
  @ApiPropertyOptional({ enum: [0, 1] })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @IsIn([0, 1])
  estado?: number

  /** tipo is immutable after create — strip in service */
  tipo?: never
}

export class RolAccionRelTemplateQueryDto extends RequestPaginationDto {
  @ApiPropertyOptional()
  @IsOptional()
  @Transform(toOptionalInt)
  @IsInt()
  id?: number

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(toOptionalInt)
  @IsInt()
  idRolTemplate?: number
}

export class RolActivityLogQueryDto extends RequestPaginationDto {
  @ApiPropertyOptional()
  @IsOptional()
  @Transform(toOptionalInt)
  @IsInt()
  id?: number

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(toOptionalInt)
  @IsInt()
  idRolTemplate?: number

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(toOptionalInt)
  @IsInt()
  idRol?: number
}

/** @deprecated Use RolActivityLogQueryDto */
export class RolTemplateLogQueryDto extends RolActivityLogQueryDto {}

export class SetRolTemplatePermissionsDto {
  @ApiProperty({ type: [Number] })
  @IsArray()
  @IsInt({ each: true })
  @Type(() => Number)
  idsRolAccion!: number[]

  /**
   * Every permission the screen was showing, checked or not. One the template has and the screen didn't show (its report
   * was turned off when it was opened) is kept, even if the report was turned on again since then.
   */
  @ApiPropertyOptional({ type: [Number] })
  @IsOptional()
  @IsArray()
  @IsInt({ each: true })
  @Type(() => Number)
  idsShown?: number[]
}

/**
 * Asignar un template a un rol interno: el nombre queda «<template> - <suffix>» (Ignacio, 13/11), así un template
 * interno se asigna a varios roles sin repetir nombre. En externos no se usa: el nombre lleva el dealer.
 */
export class AssignTemplateToRoleDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(64)
  suffix?: string
}

export class CreateRolesFromTemplateDto {
  @ApiPropertyOptional({ type: [Number] })
  @IsOptional()
  @IsArray()
  @IsInt({ each: true })
  @Type(() => Number)
  idDealers?: number[]

  /** Interno: el nombre queda «<template> - <suffix>»; vacío = el nombre del template (Ignacio, 13/11). */
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(64)
  suffix?: string
}
