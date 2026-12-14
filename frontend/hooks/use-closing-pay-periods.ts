'use client'

import { useQuery } from '@tanstack/react-query'

import type { ClosingScope } from '@/lib/reports/monthly-closing-month'
import { fetchClosingPayPeriods } from '@/lib/srs-kpis-api'

/** Pantalla → alcance del cierre: el combo pide las quincenas con el permiso de la pantalla en la que está. */
export function closingScopeOfPath(pathname: string): ClosingScope {
  return pathname === '/reports/window-tint-closing' ? 'tint' : 'all'
}

/**
 * Las quincenas del combo de «By pay period» (plans/plan-monthly-closing-quincena §2.2). El `scope` va en la
 * `queryKey`: un 403 de un alcance no queda pegado al otro al cambiar de pantalla (review 3, M2).
 */
export function useClosingPayPeriods(scope: ClosingScope, enabled: boolean) {
  return useQuery({
    queryKey: ['srs-report', 'monthly-closing-pay-periods', scope],
    queryFn: () => fetchClosingPayPeriods(scope),
    enabled,
    staleTime: 5 * 60_000,
  })
}
