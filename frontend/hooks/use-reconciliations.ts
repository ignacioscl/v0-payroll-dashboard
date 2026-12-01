'use client'

import { useInfiniteQuery, useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'

import {
  changeReconciliationItems,
  completeReconciliation,
  deleteReconciliation,
  fetchOpenInvoiceLines,
  fetchOpenInvoices,
  fetchReconciliation,
  fetchReconciliationConfig,
  fetchReconciliationItems,
  fetchReconciliationList,
  fetchReconciliationSummary,
  saveReconciliation,
  startReconciliation,
  type CheckFieldsRequest,
  type CheckItemRef,
  type OpenInvoicesParams,
  type ReconciliationDetail,
  type ReconciliationFilterRequest,
  type ReconciliationListResponse,
} from '@/lib/srs-reconciliations-api'

/** Las claves de React Query de la pantalla: las acciones las invalidan, también cuando fallan. */
export const RECON_LIST_KEY = 'srs-reconciliations'
export const RECON_SUMMARY_KEY = 'srs-reconciliations-summary'
export const RECON_CONFIG_KEY = 'srs-reconciliations-config'
export const RECON_DETAIL_KEY = 'srs-reconciliation'
export const RECON_ITEMS_KEY = 'srs-reconciliation-items'
export const RECON_OPEN_KEY = 'srs-reconciliation-open-invoices'
export const RECON_LINES_KEY = 'srs-reconciliation-lines'

/** Filas que trae cada tanda de «Open invoices» y de «In this check». */
export const RECON_MODAL_PAGE_SIZE = 50

export function useReconciliationList(request: ReconciliationFilterRequest | null, pageSize: number) {
  return useInfiniteQuery<ReconciliationListResponse>({
    queryKey: [RECON_LIST_KEY, request, pageSize],
    queryFn: ({ pageParam }) => fetchReconciliationList(request as ReconciliationFilterRequest, pageParam as number, pageSize),
    initialPageParam: 1,
    getNextPageParam: (last) => (last.hasMore ? last.page + 1 : undefined),
    enabled: request !== null,
  })
}

export function useReconciliationSummary(request: ReconciliationFilterRequest | null) {
  return useQuery({
    queryKey: [RECON_SUMMARY_KEY, request],
    queryFn: () => fetchReconciliationSummary(request as ReconciliationFilterRequest),
    enabled: request !== null,
  })
}

export function useReconciliationConfig(enabled: boolean) {
  return useQuery({ queryKey: [RECON_CONFIG_KEY], queryFn: fetchReconciliationConfig, enabled, staleTime: 60_000 })
}

export function useReconciliation(id: number | null) {
  return useQuery({ queryKey: [RECON_DETAIL_KEY, id], queryFn: () => fetchReconciliation(id as number), enabled: id != null })
}

export function useReconciliationItems(id: number | null) {
  return useInfiniteQuery({
    queryKey: [RECON_ITEMS_KEY, id],
    queryFn: ({ pageParam }) => fetchReconciliationItems(id as number, pageParam as number, RECON_MODAL_PAGE_SIZE),
    initialPageParam: 1,
    getNextPageParam: (last) => (last.hasMore ? last.page + 1 : undefined),
    enabled: id != null,
  })
}

export function useOpenInvoices(params: OpenInvoicesParams | null) {
  return useInfiniteQuery({
    queryKey: [RECON_OPEN_KEY, params],
    queryFn: ({ pageParam }) => fetchOpenInvoices(params!, pageParam as number, RECON_MODAL_PAGE_SIZE),
    initialPageParam: 1,
    getNextPageParam: (last) => (last.hasMore ? last.page + 1 : undefined),
    enabled: params != null,
  })
}

export function useOpenInvoiceLines(
  idStatement: number,
  params: { idDealer: number; idBilling: number | null; q: string; wos: string[] },
) {
  return useQuery({
    queryKey: [RECON_LINES_KEY, idStatement, params],
    queryFn: () => fetchOpenInvoiceLines(idStatement, params),
  })
}

/**
 * Después de cada acción: el cheque, sus listas y las de las pantallas que muestran lo cobrado (Invoices, Open
 * Invoices, Collections). **También cuando el pedido falla o vence** (`onSettled`, como el molde).
 */
function invalidateAfterWrite(queryClient: QueryClient) {
  for (const key of [RECON_LIST_KEY, RECON_SUMMARY_KEY, RECON_DETAIL_KEY, RECON_ITEMS_KEY, RECON_OPEN_KEY, RECON_LINES_KEY]) {
    void queryClient.invalidateQueries({ queryKey: [key] })
  }
  // Invoices; y Open Invoices y Collections (Business KPIs), que leen lo cobrado: sus claves empiezan con `srs-kpi` o `srs-report`.
  for (const key of ['srs-invoices', 'srs-invoices-summary', 'srs-invoices-outstanding', 'srs-invoice-detail', 'srs-kpi', 'srs-report']) {
    void queryClient.invalidateQueries({ queryKey: [key] })
  }
}

/** El cheque como quedó, en la caché del modal (el pie se mueve con lo que devuelve el servidor, D10). */
function putDetail(queryClient: QueryClient, detail: ReconciliationDetail) {
  queryClient.setQueryData([RECON_DETAIL_KEY, detail.id], detail)
}

export function useStartReconciliation() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (vars: { idDealer: number; fields: CheckFieldsRequest }) => startReconciliation(vars.idDealer, vars.fields),
    onSuccess: (detail) => putDetail(queryClient, detail),
    onSettled: () => invalidateAfterWrite(queryClient),
  })
}

export function useSaveReconciliation() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (vars: { id: number; fields: CheckFieldsRequest }) => saveReconciliation(vars.id, vars.fields),
    onSuccess: (detail) => putDetail(queryClient, detail),
    onSettled: () => invalidateAfterWrite(queryClient),
  })
}

export function useChangeReconciliationItems() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (vars: { id: number; add?: CheckItemRef[]; remove?: number[] }) =>
      changeReconciliationItems(vars.id, { add: vars.add, remove: vars.remove }),
    onSuccess: (detail) => putDetail(queryClient, detail),
    onSettled: () => invalidateAfterWrite(queryClient),
  })
}

export function useCompleteReconciliation() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (vars: { id: number; amount: number; total: number }) =>
      completeReconciliation(vars.id, { amount: vars.amount, total: vars.total }),
    onSuccess: (detail) => putDetail(queryClient, detail),
    onSettled: () => invalidateAfterWrite(queryClient),
  })
}

export function useDeleteReconciliation() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (id: number) => deleteReconciliation(id),
    onSettled: () => invalidateAfterWrite(queryClient),
  })
}
