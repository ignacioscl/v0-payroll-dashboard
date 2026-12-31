'use client'

import { useInfiniteQuery, useQuery } from '@tanstack/react-query'

import {
  fetchWorkOrderContacts,
  fetchWorkOrderDepartments,
  fetchWorkOrderDetail,
  fetchWorkOrderFiles,
  fetchWorkOrderLog,
  fetchWorkOrderServices,
  fetchWorkOrdersConfig,
  fetchWorkOrdersList,
  fetchWorkOrdersNotices,
  fetchWorkOrdersSummary,
  type WorkOrderContactType,
  type WorkOrdersListResponse,
  type WorkOrdersRequest,
} from '@/lib/srs-work-orders-api'
import type { WoFileKind } from '@/lib/work-orders/wo-files'

/** Las claves de React Query de la pantalla (el refresco y, más adelante, las acciones las invalidan). */
export const WORK_ORDERS_LIST_KEY = 'srs-work-orders'
export const WORK_ORDERS_SUMMARY_KEY = 'srs-work-orders-summary'
export const WORK_ORDERS_CONFIG_KEY = 'srs-work-orders-config'
export const WORK_ORDERS_DETAIL_KEY = 'srs-work-orders-detail'
export const WORK_ORDERS_NOTICES_KEY = 'srs-work-orders-notices'
const LOOKUP_STALE_MS = 60_000

/**
 * La lista de Work Orders (plans/plan-wo-v0-e1-lista, T6): scroll que trae de a `pageSize` filas con `offset` / `limit`
 * (`hasMore` dice si hay otra tanda). El resumen y la configuración son pedidos aparte: la lista no los espera.
 * `request = null` (sin dealer elegido, o la barra todavía sin restaurar) apaga los pedidos.
 */
export function useWorkOrdersList(request: WorkOrdersRequest | null, pageSize: number) {
  return useInfiniteQuery<WorkOrdersListResponse>({
    queryKey: [WORK_ORDERS_LIST_KEY, request, pageSize],
    queryFn: ({ pageParam }) => fetchWorkOrdersList(request as WorkOrdersRequest, pageParam as number, pageSize),
    initialPageParam: 0,
    // La tanda siguiente empieza donde terminó la anterior: cuántas tandas hay cargadas × el tamaño de la tanda.
    getNextPageParam: (lastPage, pages) => (lastPage.hasMore ? pages.length * pageSize : undefined),
    enabled: request !== null,
  })
}

/** Cantidad y total de todo el filtro. */
export function useWorkOrdersSummary(request: WorkOrdersRequest | null) {
  return useQuery({
    queryKey: [WORK_ORDERS_SUMMARY_KEY, request],
    queryFn: () => fetchWorkOrdersSummary(request as WorkOrdersRequest),
    enabled: request !== null,
  })
}

/** Banderas de la empresa y casillas por dealer, para los dealers elegidos. `null` = sin dealer: no se pide. */
export function useWorkOrdersConfig(dealerIds: number[] | null) {
  const key = dealerIds ? [...dealerIds].sort((a, b) => a - b).join(',') : ''
  return useQuery({
    queryKey: [WORK_ORDERS_CONFIG_KEY, key],
    queryFn: () => fetchWorkOrdersConfig(dealerIds as number[]),
    enabled: dealerIds !== null && dealerIds.length > 0,
    staleTime: 60_000,
  })
}

/** Cabecera y tabla SERVICES/INVOICES de una WO: se pide al abrir el detalle de la fila. */
export function useWorkOrderDetail(idInvoice: number) {
  return useQuery({
    queryKey: [WORK_ORDERS_DETAIL_KEY, idInvoice],
    queryFn: () => fetchWorkOrderDetail(idInvoice),
  })
}

/** Historial de cambios de una WO: se pide al abrir la ventana, siempre de nuevo. */
export function useWorkOrderLog(idInvoice: number) {
  return useQuery({
    queryKey: ['srs-work-orders-log', idInvoice],
    queryFn: () => fetchWorkOrderLog(idInvoice),
    gcTime: 0,
  })
}

/** Los nombres de las fotos o de los adjuntos de una WO: se piden al abrir la ventana, siempre de nuevo. */
export function useWorkOrderFiles(idInvoice: number, kind: WoFileKind) {
  return useQuery({
    queryKey: ['srs-work-orders-files', kind, idInvoice],
    queryFn: () => fetchWorkOrderFiles(idInvoice, kind),
    gcTime: 0,
  })
}

/** Los avisos de la lista (servicios agregados, Service Reminders y repeticiones). `null` = sin dealer: no se pide. */
export function useWorkOrdersNotices(dealerIds: number[] | null) {
  const key = dealerIds ? [...dealerIds].sort((a, b) => a - b).join(',') : ''
  return useQuery({
    queryKey: [WORK_ORDERS_NOTICES_KEY, key],
    queryFn: () => fetchWorkOrdersNotices(dealerIds as number[]),
    enabled: dealerIds !== null && dealerIds.length > 0,
  })
}

export function useWorkOrderDepartmentLookup(dealerIds: number[], search: string, showDeleted: boolean, enabled: boolean) {
  return useQuery({
    queryKey: ['work-orders-dept-lookup', dealerIds.join(','), search, showDeleted],
    queryFn: () => fetchWorkOrderDepartments({ dealerIds, search: search || undefined, showDeleted }),
    enabled: enabled && dealerIds.length > 0,
    staleTime: LOOKUP_STALE_MS,
  })
}

export function useWorkOrderServiceLookup(
  dealerIds: number[],
  departmentIds: number[],
  search: string,
  showDeleted: boolean,
  enabled: boolean,
) {
  return useQuery({
    queryKey: ['work-orders-svc-lookup', dealerIds.join(','), departmentIds.join(','), search, showDeleted],
    queryFn: () => fetchWorkOrderServices({ dealerIds, departmentIds, search: search || undefined, showDeleted }),
    enabled: enabled && dealerIds.length > 0,
    staleTime: LOOKUP_STALE_MS,
  })
}

export function useWorkOrderContactLookup(dealerIds: number[], type: WorkOrderContactType, search: string, enabled: boolean) {
  return useQuery({
    queryKey: ['work-orders-contact-lookup', dealerIds.join(','), type, search],
    queryFn: () => fetchWorkOrderContacts({ dealerIds, type, search: search || undefined }),
    enabled: enabled && dealerIds.length > 0,
    staleTime: LOOKUP_STALE_MS,
  })
}
