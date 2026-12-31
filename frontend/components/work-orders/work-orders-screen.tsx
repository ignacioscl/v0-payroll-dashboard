'use client'

import * as React from 'react'
import { useQueryClient } from '@tanstack/react-query'
import type { RowSelectionState } from '@tanstack/react-table'
import type { DateRange } from 'react-day-picker'
import { ClipboardList } from 'lucide-react'

import { PageHeading } from '@/components/layout/page-heading'
import { ReportRulesNotice } from '@/components/shared/report-rules-notice'
import { WoFiltersPanel } from '@/components/work-orders/wo-filters-panel'
import { WoNotices } from '@/components/work-orders/wo-notices'
import { useWoPrint } from '@/components/work-orders/wo-row-actions'
import { WoTable } from '@/components/work-orders/wo-table'
import type { WoOpen } from '@/components/work-orders/wo-ui'
import { WoWindows, type WoOpenWindow } from '@/components/work-orders/wo-windows'
import {
  WORK_ORDERS_DETAIL_KEY,
  useWorkOrdersConfig,
  useWorkOrdersList,
  useWorkOrdersNotices,
  useWorkOrdersSummary,
} from '@/hooks/use-work-orders'
import { useSrsMe } from '@/lib/auth/use-srs-me'
import { useFilters } from '@/lib/filter-context'
import { useTranslation } from '@/lib/i18n/locale-context'
import {
  fetchWorkOrderDepartments,
  fetchWorkOrderServices,
  WO_LOOKUP_MAX_ROWS,
  postWorkOrdersAccessLog,
  type WoListPageSize,
  type WorkOrderRow,
} from '@/lib/srs-work-orders-api'
import { formatDateParam } from '@/lib/ttk/map-header-filters'
import {
  readWoFiltersMemory,
  DEFAULT_WO_PREFS,
  readWoPrefs,
  restoreWoFilters,
  woFiltersMemoryKey,
  woFiltersMemoryOf,
  woPrefsKey,
  writeWoFiltersMemory,
  writeWoPrefs,
  type WoIconsView,
  type WoLookupNames,
} from '@/lib/work-orders/wo-filters-memory'
import {
  EMPTY_WO_FILTERS,
  EMPTY_WO_SCREEN_FILTERS,
  applyWoCarFilter,
  buildWorkOrdersRequest,
  clearWoCarFilter,
  keepWoAvailable,
  mapWoFilters,
  resetWoScreenFilters,
  setWoFlag,
  type WoFiltersState,
  type WoScreenFilters,
  type WoVinOrder,
} from '@/lib/work-orders/wo-filters-state'
import { countWoRequiredEmpty, withServicesAdded, woRefreshIntervalMs, woRefreshTickRuns } from '@/lib/work-orders/wo-notices'
import { ALL_FILTERS_VISIBLE, NO_FILTER_VISIBILITY, filterVisibility, flagsForDealers } from '@/lib/work-orders/wo-view'

const NO_SELECTION: RowSelectionState = {}
const NO_NAMES: WoLookupNames = {}

/** Lo que la pantalla tiene en memoria, atado a la cuenta y la empresa para las que se leyó. */
interface ScreenStore {
  scope: string
  screen: WoScreenFilters
  names: WoLookupNames
  rows: WoListPageSize
  icons: WoIconsView
}

const storageOf = (kind: 'sessionStorage' | 'localStorage'): Storage | null => {
  try {
    return typeof window === 'undefined' ? null : window[kind]
  } catch {
    return null
  }
}

function loadStore(scope: string, keys: { filters: string; prefs: string }): ScreenStore {
  const memory = readWoFiltersMemory(storageOf('sessionStorage'), keys.filters)
  const prefs = readWoPrefs(storageOf('localStorage'), keys.prefs)
  const filters = setWoFlag(restoreWoFilters(EMPTY_WO_FILTERS, memory), 'byCompleted', prefs.byCompleted)
  return { scope, screen: { filters, car: null }, names: memory?.names ?? NO_NAMES, rows: prefs.rows, icons: prefs.icons }
}

/**
 * Work Orders, la lista (plans/plan-wo-v0-e1-lista, T6 a T8): solo lectura. El mismo armado que la maqueta aprobada:
 * título con el cartel de reglas, panel de filtros con chips y la tabla. Los dealers y el rango son los de la barra; el
 * rango arranca vacío («lo abierto y lo de hoy»). El permiso lo decide `getScreenAccess` (solo el Admin General) y, de
 * verdad, el Nest en cada pedido.
 *
 * Los pedidos esperan a que la barra restaure su rango (`workOrdersReady`) y a leer lo que la pantalla recuerda. **Sin
 * dealer elegido no sale ningún pedido de lista**: se ve «Select a dealer…».
 */
export function WorkOrdersScreen() {
  const { t } = useTranslation()
  const { user } = useSrsMe()
  const {
    filtersHydrated,
    selectedDealers,
    workOrdersDateRange,
    setWorkOrdersDateRange,
    workOrdersReady,
    enterWorkOrders,
    leaveWorkOrders,
  } = useFilters()

  // El rango es de esta pantalla (vacío al entrar, memoria de 30 minutos): se restaura al abrir.
  React.useEffect(() => {
    if (!filtersHydrated) return
    enterWorkOrders()
    return () => leaveWorkOrders()
  }, [filtersHydrated, enterWorkOrders, leaveWorkOrders])

  const dealerIds = React.useMemo(
    () => selectedDealers.map(Number).filter((id) => Number.isInteger(id) && id > 0),
    [selectedDealers],
  )

  // ---- Lo que la pantalla recuerda (L-133, L-134): la clave lleva usuario y empresa.
  const idUser = user?.id ?? 0
  const idCompany = user?.idDealerProvider ?? 0
  const keys = React.useMemo(
    () => (idUser > 0 && idCompany > 0 ? { filters: woFiltersMemoryKey(idUser, idCompany), prefs: woPrefsKey(idUser, idCompany) } : null),
    [idUser, idCompany],
  )
  const scope = keys?.filters ?? ''
  const [store, setStore] = React.useState<ScreenStore | null>(null)
  // Se lee una vez por cuenta y empresa, ya en el navegador (`filtersHydrated` es falso en el servidor y en el primer
  // dibujo). Ajustar el estado durante el dibujo es el camino de React para «estado que depende de otro dato».
  if (filtersHydrated && keys && store?.scope !== scope) setStore(loadStore(scope, keys))
  const memoryReady = store !== null && store.scope === scope && scope !== ''
  const screen = memoryReady ? store.screen : EMPTY_WO_SCREEN_FILTERS
  const names = memoryReady ? store.names : NO_NAMES
  const pageSize = memoryReady ? store.rows : 25
  const iconsView = memoryReady ? store.icons : DEFAULT_WO_PREFS.icons

  const setScreen = React.useCallback((change: (prev: WoScreenFilters) => WoScreenFilters) => {
    setStore((prev) => {
      if (!prev) return prev
      const next = change(prev.screen)
      return next === prev.screen ? prev : { ...prev, screen: next }
    })
  }, [])
  const setFilters = React.useCallback(
    (change: (prev: WoFiltersState) => WoFiltersState) =>
      // Con la lista filtrada por un auto el panel está quieto: no hay nada que cambiar.
      setScreen((prev) => (prev.car ? prev : { ...prev, filters: change(prev.filters) })),
    [setScreen],
  )
  const addNames = React.useCallback((found: WoLookupNames) => {
    // Si todos los nombres ya estaban, queda el mismo objeto (si no, cada aviso redibuja y vuelve a guardar).
    setStore((prev) =>
      prev && Object.entries(found).some(([key, name]) => prev.names[key] !== name) ? { ...prev, names: { ...prev.names, ...found } } : prev,
    )
  }, [])
  const setIconsView = React.useCallback((icons: WoIconsView) => setStore((prev) => (prev && prev.icons !== icons ? { ...prev, icons } : prev)), [])
  const setPageSize = React.useCallback((size: number) => {
    // El mismo valor no arma otro objeto: un aviso que no cambia nada no redibuja la pantalla.
    setStore((prev) => (prev && prev.rows !== size ? { ...prev, rows: size as WoListPageSize } : prev))
  }, [])

  // Se guarda con cada cambio. Detrás del chip del VIN, lo que se recuerda es lo de antes del clic.
  const remembered = screen.car ? screen.car.saved.filters : screen.filters
  React.useEffect(() => {
    if (!memoryReady || !keys) return
    writeWoFiltersMemory(storageOf('sessionStorage'), keys.filters, woFiltersMemoryOf(remembered, names))
    writeWoPrefs(storageOf('localStorage'), keys.prefs, { byCompleted: remembered.flags.byCompleted, rows: pageSize, icons: iconsView })
  }, [memoryReady, keys, remembered, names, pageSize, iconsView])

  // ---- La barra, lo recordado y recién entonces los pedidos.
  const gateReady = filtersHydrated && workOrdersReady && memoryReady
  const hasDealers = dealerIds.length > 0
  const config = useWorkOrdersConfig(gateReady && hasDealers ? dealerIds : null)
  const visible = React.useMemo(() => (config.data ? filterVisibility(config.data, dealerIds) : null), [config.data, dealerIds])

  const rangeFrom = formatDateParam(workOrdersDateRange?.from)
  const rangeTo = formatDateParam(workOrdersDateRange?.to ?? workOrdersDateRange?.from)
  // «Solo las WO con servicios agregados»: el clic en su aviso. No es del panel (Reset no lo toca) y con la lista
  // filtrada por un auto queda suspendido (§15).
  const [onlyAdded, setOnlyAdded] = React.useState(false)
  const toggleOnlyAdded = React.useCallback(() => setOnlyAdded((prev) => !prev), [])
  const request = React.useMemo(
    () =>
      gateReady
        ? withServicesAdded(
            buildWorkOrdersRequest({
              dealerIds,
              range: { from: rangeFrom, to: rangeTo },
              screen,
              // Hasta saber qué ve el usuario viaja todo lo elegido: el servidor ignora el filtro de una columna que no ve.
              visible: visible ?? ALL_FILTERS_VISIBLE,
            }),
            onlyAdded,
          )
        : null,
    [gateReady, dealerIds, rangeFrom, rangeTo, screen, visible, onlyAdded],
  )
  const requestKey = React.useMemo(() => JSON.stringify(request), [request])

  // Los pedidos salen juntos, sin esperarse uno al otro.
  const list = useWorkOrdersList(request, pageSize)
  const summary = useWorkOrdersSummary(request)
  const notices = useWorkOrdersNotices(gateReady && hasDealers ? dealerIds : null)

  // El registro de acceso (§17 G1): una sola vez al abrir la pantalla, sin esperar ni mirar el resultado.
  const accessLogged = React.useRef(false)
  React.useEffect(() => {
    if (accessLogged.current) return
    accessLogged.current = true
    postWorkOrdersAccessLog()
  }, [])

  // «WO con campos obligatorios vacíos» (L-119): se cuenta sobre las filas cargadas, con las columnas a la vista.
  const tableFlags = React.useMemo(() => flagsForDealers(config.data?.view, dealerIds), [config.data, dealerIds])
  const requiredEmpty = React.useMemo(
    () => (gateReady && hasDealers && config.data ? countWoRequiredEmpty(list.data?.pages.flatMap((p) => p.rows) ?? [], tableFlags) : 0),
    [gateReady, hasDealers, config.data, list.data, tableFlags],
  )

  // ---- El refresco (M §2.1 n.º 15): cada `refreshSeconds` de `/config`, solo con la casilla marcada y la pestaña del
  // navegador a la vista. Vuelve a pedir las tandas ya cargadas, el resumen, los avisos y los detalles abiertos; los
  // datos se cambian en su lugar: no se mueve el scroll, no se cierra ningún detalle ni se suelta lo tildado.
  const [autoRefresh, setAutoRefresh] = React.useState(true)
  const queryClient = useQueryClient()
  const refetchList = list.refetch
  const refetchSummary = summary.refetch
  const refetchNotices = notices.refetch
  const refreshMs = woRefreshIntervalMs({ checked: autoRefresh, active: request !== null, seconds: config.data?.refreshSeconds })
  React.useEffect(() => {
    if (refreshMs === null) return
    const timer = window.setInterval(() => {
      if (!woRefreshTickRuns(document.visibilityState)) return
      void refetchList()
      void refetchSummary()
      void refetchNotices()
      void queryClient.invalidateQueries({ queryKey: [WORK_ORDERS_DETAIL_KEY] })
    }, refreshMs)
    return () => window.clearInterval(timer)
  }, [refreshMs, refetchList, refetchSummary, refetchNotices, queryClient])

  // Lo tildado queda en la memoria de la pantalla: sobrevive al refresco y a traer más filas (D-N). Otro filtro, otra
  // lista: lo tildado con el filtro anterior no se arrastra.
  const [selection, setSelection] = React.useState<{ requestKey: string; value: RowSelectionState }>({ requestKey: '', value: {} })
  const rowSelection = selection.requestKey === requestKey ? selection.value : NO_SELECTION
  const setRowSelection = React.useCallback((value: RowSelectionState) => setSelection({ requestKey, value }), [requestKey])

  // ---- Al sacar un dealer de la barra se sacan del filtro sus departamentos y servicios (L-013). También al abrir, por
  // si lo recordado es de dealers que ya no están elegidos.
  const checkedDealers = React.useRef<number[] | null>(null)
  const departmentsChosen = remembered.departments
  const servicesChosen = remembered.services
  React.useEffect(() => {
    if (!gateReady) return
    const before = checkedDealers.current
    checkedDealers.current = dealerIds
    const removed = before === null || before.some((id) => !dealerIds.includes(id))
    if (!removed || (departmentsChosen.length === 0 && servicesChosen.length === 0)) return
    let cancelled = false
    void (async () => {
      try {
        let available = { departments: [] as number[], services: [] as number[] }
        if (dealerIds.length > 0) {
          const departments = (await fetchWorkOrderDepartments({ dealerIds, showDeleted: true, limit: WO_LOOKUP_MAX_ROWS })).results.map((o) => o.id)
          const kept = departmentsChosen.filter((id) => departments.includes(id))
          const services =
            servicesChosen.length > 0
              ? (await fetchWorkOrderServices({ dealerIds, departmentIds: kept, showDeleted: true, limit: WO_LOOKUP_MAX_ROWS })).results.map((o) => o.id)
              : []
          available = { departments, services }
        }
        if (!cancelled) setScreen((prev) => mapWoFilters(prev, (f) => keepWoAvailable(f, available)))
      } catch {
        // No se pudo preguntar: el filtro queda como está (el servidor no devuelve WO de un dealer que no se eligió).
      }
    })()
    return () => {
      cancelled = true
    }
    // Solo cuando cambian los dealers: lo elegido en el panel se lee como estaba en ese momento.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gateReady, dealerIds, setScreen])

  // ---- Clic en el VIN de una fila (n.º 35): la lista de ese auto, con su chip y su X para volver a lo de antes.
  const savedRange = React.useRef<DateRange | undefined>(undefined)
  const carActive = screen.car !== null
  const onVinClick = React.useCallback(
    (row: WorkOrderRow) => {
      if (carActive) return
      savedRange.current = workOrdersDateRange
      setScreen((prev) => applyWoCarFilter(prev, { idCar: row.idCar, vin: row.vin }, { from: rangeFrom, to: rangeTo }))
      setWorkOrdersDateRange(undefined)
    },
    [carActive, workOrdersDateRange, rangeFrom, rangeTo, setScreen, setWorkOrdersDateRange],
  )
  const onClearCar = React.useCallback(() => {
    if (!carActive) return
    setScreen((prev) => clearWoCarFilter(prev).screen)
    setWorkOrdersDateRange(savedRange.current)
    savedRange.current = undefined
  }, [carActive, setScreen, setWorkOrdersDateRange])

  /** Reset (L-043 y §15): lo del panel, el rango de la barra y el chip del VIN. */
  const onReset = React.useCallback(() => {
    setScreen((prev) => resetWoScreenFilters(prev).screen)
    setWorkOrdersDateRange(undefined)
    savedRange.current = undefined
  }, [setScreen, setWorkOrdersDateRange])

  const onVinOrderChange = React.useCallback((vinOrder: WoVinOrder) => setFilters((prev) => ({ ...prev, vinOrder })), [setFilters])

  /**
   * **El único lugar** donde se abre lo que piden la fila y su detalle (historial, daños, fotos, adjuntos, los dos mapas
   * y las encuestas): una ventana a la vez, con la fila tal como estaba al abrir (el refresco no la cierra).
   */
  const [openWindow, setOpenWindow] = React.useState<WoOpenWindow>(null)
  const onOpen = React.useCallback<WoOpen>((kind, row) => setOpenWindow({ kind, row }), [])
  const closeWindow = React.useCallback(() => setOpenWindow(null), [])
  const onPrint = useWoPrint()

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <PageHeading
        title={t('workOrders.title')}
        icon={<ClipboardList />}
        variant="info"
        titleAside={<ReportRulesNotice screen="workOrders" />}
        className="items-center"
        actions={
          gateReady && hasDealers ? (
            <WoNotices
              notices={notices.data}
              requiredEmpty={requiredEmpty}
              onlyAdded={onlyAdded && !carActive}
              onToggleAdded={toggleOnlyAdded}
            />
          ) : null
        }
      />
      <WoFiltersPanel
        screen={screen}
        onFilters={setFilters}
        onReset={onReset}
        onClearCar={onClearCar}
        dealerIds={dealerIds}
        visible={visible ?? NO_FILTER_VISIBILITY}
        names={names}
        onNames={addNames}
      />
      <WoTable
        query={list}
        ready={gateReady}
        hasDealers={hasDealers}
        dealerIds={dealerIds}
        config={config.data}
        configFailed={config.isError}
        summary={summary.data}
        byCompleted={screen.filters.flags.byCompleted}
        vinOrder={screen.filters.vinOrder}
        onVinOrderChange={onVinOrderChange}
        selection={rowSelection}
        onSelectionChange={setRowSelection}
        pageSize={pageSize}
        onPageSizeChange={setPageSize}
        autoRefresh={autoRefresh}
        onAutoRefreshChange={setAutoRefresh}
        iconsView={iconsView}
        onIconsViewChange={setIconsView}
        onOpen={onOpen}
        onPrint={onPrint}
        onVinClick={onVinClick}
      />
      <WoWindows open={openWindow} onClose={closeWindow} />
    </div>
  )
}
