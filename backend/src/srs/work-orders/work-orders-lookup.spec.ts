import { BadRequestException, ForbiddenException } from '@nestjs/common'
import { plainToInstance } from 'class-transformer'
import { validateSync } from 'class-validator'

import type { SqlRunner } from '../shared/mysql-result'
import type { SrsContext } from '../auth/srs-auth-context.service'
import { ROL_ACCION_BILLING_DISTRICT } from '../auth/srs-permission.repository'
import { WorkOrderLookupQueryDto, buildWorkOrderLookupFilter } from './dto/work-orders-lookup.dto'
import { WorkOrdersLookupService } from './service/work-orders-lookup.service'
import { needsServiceRestriction } from './work-orders-service-restriction'

/** Los combos de Work Orders sin base (plans/plan-wo-v0-e0-preparacion, T5): qué puerta piden y qué le pasan al núcleo. */
const admin: SrsContext = { idUsuario: 1, idUsuarioRolrel: 79, idRol: 1, idDealerProvider: 232, isUserDealer: false, isActive: true }

function restrictionDb(over: { ownerEmpresaType?: number | null; restrictingRels?: number } = {}): SqlRunner {
  return {
    async query(sql: string) {
      if (sql.includes('FROM usuarios u')) return [{ ownerEmpresaType: over.ownerEmpresaType ?? 2 }]
      if (sql.includes('FROM USUARIO_ROL_REL rr')) return [{ n: over.restrictingRels ?? 0 }]
      throw new Error(`Consulta inesperada: ${sql}`)
    },
  }
}

function build(over: { access?: 'forbidden'; perms?: number[]; db?: SqlRunner } = {}) {
  const access = {
    assertScreenAccess: jest.fn(async () => {
      if (over.access === 'forbidden') throw new ForbiddenException('Forbidden')
      return { idCompany: 79 }
    }),
  }
  const permissions = {
    assertRolAccion: jest.fn(async (_c: SrsContext, id: number) => {
      if (!(over.perms ?? [ROL_ACCION_BILLING_DISTRICT]).includes(id)) throw new ForbiddenException('Forbidden')
    }),
  }
  const invoices = {
    lookupDistrictsCore: jest.fn(async () => ({ results: [], truncated: false })),
    lookupDepartmentsCore: jest.fn(async () => ({ results: [], truncated: false })),
    lookupServicesCore: jest.fn(async () => ({ results: [], truncated: false })),
  }
  const service = new WorkOrdersLookupService((over.db ?? restrictionDb()) as never, access as never, permissions as never, invoices as never)
  return { service, access, permissions, invoices }
}

describe('WorkOrdersLookupService', () => {
  it('los tres combos pasan primero por la puerta de Work Orders: sin acceso no llegan al SQL', async () => {
    const t = build({ access: 'forbidden' })
    await expect(t.service.districts(admin, {})).rejects.toBeInstanceOf(ForbiddenException)
    await expect(t.service.departments(admin, { idDealer: '594' })).rejects.toBeInstanceOf(ForbiddenException)
    await expect(t.service.services(admin, { idDealer: '594' })).rejects.toBeInstanceOf(ForbiddenException)
    expect(t.invoices.lookupDistrictsCore).not.toHaveBeenCalled()
    expect(t.invoices.lookupDepartmentsCore).not.toHaveBeenCalled()
    expect(t.invoices.lookupServicesCore).not.toHaveBeenCalled()
  })

  it('distritos: pide además «District > Show Filter» y consulta la empresa de la sesión de Work Orders', async () => {
    const t = build()
    await t.service.districts(admin, { search: ' north ' })
    expect(t.permissions.assertRolAccion).toHaveBeenCalledWith(admin, ROL_ACCION_BILLING_DISTRICT)
    expect(t.invoices.lookupDistrictsCore).toHaveBeenCalledWith({ idDealerProvider: 79, search: 'north', limit: 5000 })

    const without = build({ perms: [] })
    await expect(without.service.districts(admin, {})).rejects.toBeInstanceOf(ForbiddenException)
    expect(without.invoices.lookupDistrictsCore).not.toHaveBeenCalled()
  })

  it('departamentos: sin dealer 400; con «Show deleted» y el nombre del dealer por proveedor', async () => {
    const t = build()
    await expect(t.service.departments(admin, {})).rejects.toBeInstanceOf(BadRequestException)
    await t.service.departments(admin, { idDealer: '594,76', showDeleted: true })
    expect(t.invoices.lookupDepartmentsCore).toHaveBeenCalledWith({
      idDealerProvider: 79,
      idUsuario: 1,
      dealerIds: [594, 76],
      skipDealerRestriction: true,
      includeInactive: true,
      dealerNameByProvider: true,
      search: undefined,
      limit: 5000,
    })
  })

  it('servicios: por departamento; solo los del usuario cuando legacy se los restringe', async () => {
    const t = build()
    await expect(t.service.services(admin, {})).rejects.toBeInstanceOf(BadRequestException)
    await t.service.services(admin, { idDealer: '594', idDepartment: '10,11' })
    expect(t.invoices.lookupServicesCore).toHaveBeenCalledWith({
      idDealerProvider: 79,
      idUsuario: 1,
      dealerIds: [594],
      departmentIds: [10, 11],
      skipDealerRestriction: true,
      includeInactive: false,
      dealerNameByProvider: true,
      workOrdersCatalog: true,
      onlyServicesOfUser: undefined,
      search: undefined,
      limit: 5000,
    })

    // Cuando se saque el corte por rol: un usuario con un rol externo ve solo sus servicios.
    const user: SrsContext = { ...admin, idUsuario: 4521, idRol: 57 }
    const restricted = build({ db: restrictionDb({ restrictingRels: 1 }) })
    await restricted.service.services(user, { idDealer: '594' })
    expect(restricted.invoices.lookupServicesCore).toHaveBeenCalledWith(
      expect.objectContaining({ idUsuario: 4521, skipDealerRestriction: false, onlyServicesOfUser: 4521 }),
    )
  })
})

describe('needsServiceRestriction — pareja de GeneralUtils::needAccesServicesRestring', () => {
  const user = { idUsuario: 4521, idRol: 57 }

  it('Admin General y Admin Company: nunca, y sin leer la base', async () => {
    const db: SqlRunner = {
      async query() {
        throw new Error('no tenía que consultar')
      },
    }
    await expect(needsServiceRestriction({ idUsuario: 1, idRol: 1 }, db)).resolves.toBe(false)
    await expect(needsServiceRestriction({ idUsuario: 76, idRol: 2 }, db)).resolves.toBe(false)
  })

  it('interno de un proveedor, con todos sus roles internos y sin Quick WO: no', async () => {
    await expect(needsServiceRestriction(user, restrictionDb())).resolves.toBe(false)
  })

  it('la empresa de su dueña es de tipo company (lado del dealer): sí', async () => {
    await expect(needsServiceRestriction(user, restrictionDb({ ownerEmpresaType: 1 }))).resolves.toBe(true)
  })

  it('alguna fila de rol vigente externa o con Quick WO: sí', async () => {
    await expect(needsServiceRestriction(user, restrictionDb({ restrictingRels: 2 }))).resolves.toBe(true)
  })
})

describe('WorkOrderLookupQueryDto', () => {
  const parse = (raw: Record<string, unknown>) => {
    const dto = plainToInstance(WorkOrderLookupQueryDto, raw)
    return { dto, errors: validateSync(dto, { whitelist: true }) }
  }

  it('lee los dealers, los departamentos, «Show deleted» y el tope', () => {
    const { dto, errors } = parse({ idDealer: '594, 76,x,594', idDepartment: '10', showDeleted: '1', search: '  wash ', limit: '20' })
    expect(errors).toEqual([])
    expect(buildWorkOrderLookupFilter(dto)).toEqual({ dealerIds: [594, 76], departmentIds: [10], showDeleted: true, search: 'wash', limit: 20 })
  })

  it('sin nada: sin dealers, sin borrados y con el tope máximo', () => {
    const { dto, errors } = parse({})
    expect(errors).toEqual([])
    expect(buildWorkOrderLookupFilter(dto)).toEqual({ dealerIds: [], departmentIds: [], showDeleted: false, search: undefined, limit: 5000 })
  })

  it('un tope fuera de rango o que no es número se rechaza', () => {
    expect(parse({ limit: '0' }).errors.length).toBe(1)
    expect(parse({ limit: '999999' }).errors.length).toBe(1)
    expect(parse({ idDealer: ['594'] }).errors.length).toBe(1)
  })
})
