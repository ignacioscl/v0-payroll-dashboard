import { ForbiddenException } from '@nestjs/common'

import type { SqlRunner } from '../shared/mysql-result'
import type { SrsContext } from '../auth/srs-auth-context.service'
import { ROL_ACCION_WO_MODULE_ACCESS } from '../auth/srs-permission.repository'
import {
  WO_COMPANY_NOT_VERIFIED_MESSAGE,
  WO_NO_COMPANY_MESSAGE,
  WorkOrdersAccessService,
  resolveWorkOrdersSession,
} from './work-orders-access.service'

/**
 * La puerta de Work Orders (plans/plan-wo-v0-e0-preparacion, T5 y D7) con una base simulada. Contra la base local y por
 * HTTP: `work-orders-lookups-integration.spec.ts`.
 */
type Company = { id: number; estado: number; tipoEmpresa: number; type: number | null; parentType: number | null | undefined }

const PROVIDER: Company = { id: 79, estado: 1, tipoEmpresa: 1, type: null, parentType: 2 }
const DEALER: Company = { id: 594, estado: 1, tipoEmpresa: 1, type: null, parentType: 1 }

/** Contesta las dos consultas de la puerta: «¿se puede elegir?» y el tipo efectivo (`loadCompanyTypes`). */
function fakeDb(companies: Company[]): SqlRunner & { queries: string[] } {
  const queries: string[] = []
  return {
    queries,
    async query(sql: string, params: unknown[] = []) {
      queries.push(sql)
      if (sql.includes('c.tipo_empresa = ?')) {
        return companies.filter((c) => c.id === params[0] && c.estado === 1 && c.tipoEmpresa === params[1]).map((c) => ({ id: c.id }))
      }
      if (sql.includes('typeEfectivo')) {
        return companies
          .filter((c) => (params as number[]).includes(c.id))
          .map((c) => ({ id: c.id, typeEfectivo: c.parentType === undefined ? c.type : c.parentType ?? c.type }))
      }
      throw new Error(`Consulta inesperada: ${sql}`)
    },
  }
}

const adminGeneral = (company: number | null) => ({ idRol: 1, idUsuarioRolrel: company })

describe('resolveWorkOrdersSession — la empresa de la sesión de Work Orders', () => {
  it('Admin General con una empresa proveedora elegida en el token: esa empresa', async () => {
    await expect(resolveWorkOrdersSession(adminGeneral(79), fakeDb([PROVIDER, DEALER]))).resolves.toEqual({ idCompany: 79 })
  })

  it('una empresa sin matriz usa su propio tipo', async () => {
    const own: Company = { id: 60, estado: 1, tipoEmpresa: 1, type: 2, parentType: undefined }
    await expect(resolveWorkOrdersSession(adminGeneral(60), fakeDb([own]))).resolves.toEqual({ idCompany: 60 })
  })

  it('hasta el cierre de la etapa 5 solo entra el Admin General: ni Admin Company ni otro rol, y sin leer la base', async () => {
    for (const idRol of [2, 3, 0, 57]) {
      const db = fakeDb([PROVIDER])
      await expect(resolveWorkOrdersSession({ idRol, idUsuarioRolrel: 79 }, db)).rejects.toBeInstanceOf(ForbiddenException)
      expect(db.queries).toEqual([])
    }
  })

  it('sin empresa elegida en el token: 403 con el motivo', async () => {
    for (const company of [null, 0, -3]) {
      await expect(resolveWorkOrdersSession(adminGeneral(company), fakeDb([PROVIDER]))).rejects.toThrow(WO_NO_COMPANY_MESSAGE)
    }
  })

  it('una empresa que el selector no ofrece (no existe, dada de baja o de otro tipo): 403', async () => {
    const db = fakeDb([
      { ...PROVIDER, id: 80, estado: 2 },
      { ...PROVIDER, id: 81, tipoEmpresa: 2 },
    ])
    for (const company of [999, 80, 81]) {
      await expect(resolveWorkOrdersSession(adminGeneral(company), db)).rejects.toThrow(WO_COMPANY_NOT_VERIFIED_MESSAGE)
    }
  })

  it('una empresa de tipo dealer (lado del dealer, etapa 6): 403', async () => {
    await expect(resolveWorkOrdersSession(adminGeneral(594), fakeDb([PROVIDER, DEALER]))).rejects.toBeInstanceOf(ForbiddenException)
  })

  it('un tipo que no se puede determinar: 403', async () => {
    const unknown: Company = { id: 70, estado: 1, tipoEmpresa: 1, type: null, parentType: undefined }
    await expect(resolveWorkOrdersSession(adminGeneral(70), fakeDb([unknown]))).rejects.toThrow(WO_COMPANY_NOT_VERIFIED_MESSAGE)
  })
})

describe('WorkOrdersAccessService.assertScreenAccess', () => {
  const ctx: SrsContext = { idUsuario: 1, idUsuarioRolrel: 79, idRol: 1, idDealerProvider: 232, isUserDealer: false, isActive: true }

  it('pide «Work Orders > Module Access» y devuelve la empresa del token, no la del contexto', async () => {
    const permissions = { assertRolAccion: jest.fn(async () => undefined) }
    const service = new WorkOrdersAccessService(fakeDb([PROVIDER]) as never, permissions as never)
    await expect(service.assertScreenAccess(ctx)).resolves.toEqual({ idCompany: 79 })
    expect(permissions.assertRolAccion).toHaveBeenCalledWith(ctx, ROL_ACCION_WO_MODULE_ACCESS)
  })

  it('sin el permiso: 403 antes de mirar la empresa', async () => {
    const db = fakeDb([PROVIDER])
    const permissions = {
      assertRolAccion: jest.fn(async () => {
        throw new ForbiddenException('Forbidden')
      }),
    }
    const service = new WorkOrdersAccessService(db as never, permissions as never)
    await expect(service.assertScreenAccess({ ...ctx, idRol: 0 })).rejects.toBeInstanceOf(ForbiddenException)
    expect(db.queries).toEqual([])
  })
})
