import { SetMetadata } from '@nestjs/common'

/**
 * La ruta resuelve ella misma de qué empresa es la sesión: el guard global (`SrsJwtGuard`) le pide login y usuario activo,
 * pero no corta si el contexto general no pudo resolver una empresa (`request.srsContext.idDealerProvider` puede venir en 0).
 *
 * Es para Work Orders (plans/plan-wo-v0-e0-preparacion, D7): su empresa sale del token firmado y la valida
 * `WorkOrdersAccessService.assertScreenAccess`, que contesta 403 con el motivo cuando falta. **Quien usa este decorador
 * no puede leer `idDealerProvider` del contexto**: lo controla `srs/work-orders/work-orders-company-scope.boundary.spec.ts`.
 */
export const OWN_COMPANY_SCOPE_KEY = 'ownCompanyScope'
export const OwnCompanyScope = () => SetMetadata(OWN_COMPANY_SCOPE_KEY, true)
