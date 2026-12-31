import 'server-only'

import type { SrsSession } from '@/lib/auth/types'

/**
 * Los encabezados internos que el Nest espera de Next (los mismos que arma el proxy `/api/srs-kpis`): la empresa de la
 * sesión y el tipo de empresa. Salen **solo** de la sesión (cookie httpOnly), nunca de lo que manda el navegador.
 */
export function nestSessionHeaders(session: SrsSession): Record<string, string> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (session.user.idDealerProvider && session.user.idDealerProvider > 0) {
    headers['x-srs-dealer-provider'] = String(session.user.idDealerProvider)
  }
  headers['x-srs-company-type'] = session.user.isCompanyTypeCompany ? '1' : '0'
  return headers
}
