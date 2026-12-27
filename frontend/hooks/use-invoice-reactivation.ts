'use client'

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import { invalidateAfterInvoiceChange } from '@/lib/billing/invalidate-invoice-queries'
import { fetchInvoiceReactivation, reactivateInvoice } from '@/lib/srs-invoice-reactivation-api'

/** La revisión: solo con el cuadro abierto, y cada apertura la pide de nuevo (lo de antes puede haber cambiado). */
export function useInvoiceReactivation(id: number, opening: number, enabled: boolean) {
  const queryClient = useQueryClient()
  return useQuery({
    queryKey: ['srs-invoice-reactivation', id, opening],
    queryFn: async () => {
      const review = await fetchInvoiceReactivation(id)
      // Otra persona ya la reactivó: la lista de atrás la muestra eliminada.
      if (review.reason === 'ALREADY_ACTIVE') invalidateAfterInvoiceChange(queryClient)
      return review
    },
    enabled,
    staleTime: 0,
    gcTime: 0,
    refetchOnWindowFocus: false,
  })
}

/** Refresca también si falla o vence (`onSettled`): con un corte a mitad de camino puede haber quedado reactivada. */
export function useReactivateInvoice() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (vars: { id: number; revision: string }) => reactivateInvoice(vars.id, vars.revision),
    onSettled: () => invalidateAfterInvoiceChange(queryClient),
  })
}
