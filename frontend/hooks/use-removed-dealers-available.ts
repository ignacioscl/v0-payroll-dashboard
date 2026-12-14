'use client'

import { useEffect, useMemo, useState } from 'react'
import { keepPreviousData, useQuery } from '@tanstack/react-query'

import { useSrsDealers } from '@/hooks/use-srs-dealers'
import { useSrsMe } from '@/lib/auth/use-srs-me'
import { useFilters } from '@/lib/filter-context'
import { fetchRemovedDealersAvailable } from '@/lib/srs-kpis-api'

/**
 * Does the company of the session have a dealer removed with «Remove» with money in these dates?
 * Range and «Filter by completion date» go in the request and in the queryKey (G1 of
 * plans/plan-totales-income-centavos/PLAN.md §4.3). No dates = whole history.
 */
export function useRemovedDealersAvailable(
  fechaDesde: string | undefined,
  fechaHasta: string | undefined,
  filterDateDone: boolean,
  enabled: boolean,
  ranges?: readonly { from: string; to: string }[] | null,
) {
  // Con quincenas la clave es siempre la de rangos, también sin rangos todavía: nunca se lee la respuesta del mes
  // (CODE-review M1).
  return useQuery({
    queryKey: ranges
      ? ['srs-kpi', 'removed-dealers-available', 'ranges', ranges.map((r) => `${r.from}|${r.to}`).join(','), filterDateDone]
      : ['srs-kpi', 'removed-dealers-available', fechaDesde ?? '', fechaHasta ?? '', filterDateDone],
    queryFn: async () => {
      if (!ranges) return fetchRemovedDealersAvailable({ fechaDesde, fechaHasta, filterDateDone })
      // «By pay period» (plans/plan-monthly-closing-quincena §2.2): una pregunta por quincena, de a una, y corta en la
      // primera que dice que sí. Así los días entre dos quincenas salteadas no cuentan. `dealers` es la misma lista
      // en todas (los borrados de la empresa).
      let last: Awaited<ReturnType<typeof fetchRemovedDealersAvailable>> = { available: false, dealers: [] }
      for (const r of ranges) {
        last = await fetchRemovedDealersAvailable({ fechaDesde: r.from, fechaHasta: r.to, filterDateDone })
        if (last.available) return last
      }
      return last
    },
    enabled: enabled && (!ranges || ranges.length > 0),
    // While a new range loads the switch keeps its state; it goes off only when the answer is no. Only within the same
    // mode: the month's answer is never a placeholder for the pay periods, nor the other way round (CODE-review M1).
    placeholderData: (previous, previousQuery) =>
      previousQuery && (previousQuery.queryKey[2] === 'ranges') === Boolean(ranges) ? keepPreviousData(previous) : undefined,
  })
}

export interface RemovedDealersSwitchState {
  /** Admin General / Admin Company, «All dealers» in the combo and something to show. */
  visible: boolean
  checked: boolean
  setChecked: (value: boolean) => void
  /** What goes to the backend as includeRemovedDealers: on only while it is visible. */
  include: boolean
  /** Removed dealers whose rows show «Removed»; empty while `include` is off (§5). */
  removedIds: ReadonlySet<number>
}

const NO_IDS: ReadonlySet<number> = new Set()

/**
 * State of the «Include removed dealers» switch of one screen. It shows only for users that see
 * every dealer of their company (`isSystemAdmin`), with every dealer of the combo selected, and
 * when the endpoint says there is a removed dealer with money. When it stops showing (other range,
 * other combo, other «Filter by completion date») it goes back to off.
 */
export function useRemovedDealersSwitch({
  fechaDesde,
  fechaHasta,
  filterDateDone,
  ready,
  ranges,
}: {
  fechaDesde?: string
  fechaHasta?: string
  filterDateDone: boolean
  ready: boolean
  /** «By pay period»: un rango por quincena elegida (en lugar de `fechaDesde`/`fechaHasta`); sin quincenas no pregunta. */
  ranges?: readonly { from: string; to: string }[] | null
}): RemovedDealersSwitchState {
  const { user } = useSrsMe()
  const { dealers } = useSrsDealers()
  const { selectedDealers } = useFilters()
  const [checked, setChecked] = useState(false)

  const allDealers = useMemo(
    () => dealers.length > 0 && dealers.every((d) => selectedDealers.includes(d.id)),
    [dealers, selectedDealers],
  )
  const canUse = ready && Boolean(user?.isSystemAdmin) && allDealers

  const query = useRemovedDealersAvailable(fechaDesde, fechaHasta, filterDateDone, canUse, ranges)
  const visible = canUse && query.data?.available === true
  const answeredNo = query.isSuccess && !query.isPlaceholderData && query.data?.available !== true

  useEffect(() => {
    if (checked && (!canUse || answeredNo)) setChecked(false)
  }, [checked, canUse, answeredNo])

  const include = visible && checked
  const removedList = query.data?.dealers
  const removedIds = useMemo(
    () => (include && removedList?.length ? new Set(removedList.map((d) => d.dealerId)) : NO_IDS),
    [include, removedList],
  )

  return { visible, checked, setChecked, include, removedIds }
}
