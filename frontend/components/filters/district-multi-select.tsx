'use client'

import * as React from 'react'
import { useQuery } from '@tanstack/react-query'

import { LookupMultiSelect } from '@/components/shared/lookup-multi-select'
import { canFilterDistrict } from '@/lib/auth/billing-permissions'
import { useSrsMe } from '@/lib/auth/use-srs-me'
import { useFilters } from '@/lib/filter-context'
import type { DistrictSource } from '@/lib/header-filters'
import { useTranslation } from '@/lib/i18n/locale-context'
import { fetchInvoiceDistricts, type InvoiceDistrictOption } from '@/lib/srs-invoices-api'
import { fetchWorkOrderDistricts } from '@/lib/srs-work-orders-api'

/** De dónde pide los distritos cada pantalla: su endpoint revisa el permiso de esa pantalla. */
const FETCH_DISTRICTS: Record<DistrictSource, typeof fetchInvoiceDistricts> = {
  invoices: fetchInvoiceDistricts,
  workOrders: fetchWorkOrderDistricts,
}

/**
 * Districts filter of the header (left of the dealer combo on desktop, below it in the mobile filters sheet).
 *
 * A district is not a query parameter: picking one narrows the dealer combo to the
 * dealers linked to it (same behaviour as legacy `districtManager.selectMultiselectDealer`).
 * Rendered only for users with «District > Show Filter», label included.
 */
export function DistrictMultiSelect({
  source,
  sample,
  label,
  className,
}: {
  source: DistrictSource
  /** Fixed districts instead of the server ones (the Work Orders mock-up). */
  sample?: InvoiceDistrictOption[]
  /** Label above the combo (mobile filters sheet). */
  label?: string
  className?: string
}) {
  const { t } = useTranslation()
  const { user, hasPermission } = useSrsMe()
  const {
    selectedDistricts,
    setSelectedDistricts,
    setSelectedDealers,
    setDealerIdAllowList,
  } = useFilters()

  const [open, setOpen] = React.useState(false)
  const [search, setSearch] = React.useState('')

  const canSee = canFilterDistrict(hasPermission, user?.isSystemAdmin)
  const query = useQuery({
    queryKey: ['district-lookup', source, search],
    queryFn: () => FETCH_DISTRICTS[source]({ search: search || undefined }),
    enabled: canSee && !sample && (open || selectedDistricts.length > 0),
    staleTime: 60_000,
  })
  const options = React.useMemo(() => {
    if (!sample) return query.data?.results ?? []
    const term = search.toLowerCase()
    return sample.filter((o) => o.label.toLowerCase().includes(term))
  }, [sample, query.data, search])

  // The dealers of every district seen so far: with a search typed, `options` no longer has the ones picked before it.
  const dealersOf = React.useRef(new Map<number, number[]>())
  React.useEffect(() => {
    for (const o of options) dealersOf.current.set(o.id, o.dealerIds)
  }, [options])

  const apply = (districtIds: number[]) => {
    setSelectedDistricts(districtIds)

    if (!districtIds.length) {
      setDealerIdAllowList(null)
      return
    }

    const allowList = [...new Set(districtIds.flatMap((id) => dealersOf.current.get(id) ?? []).map(String))]

    setDealerIdAllowList(allowList)
    setSelectedDealers((prev) => {
      const next = prev.filter((id) => allowList.includes(id))
      return next.length > 0 ? next : allowList
    })
  }

  if (!canSee) return null

  const combo = (
    <LookupMultiSelect
      options={options}
      truncated={query.data?.truncated}
      value={selectedDistricts}
      onChange={apply}
      onSearchChange={setSearch}
      onOpenChange={setOpen}
      placeholder={t('filters.allDistricts')}
      loading={query.isFetching}
      className={className}
    />
  )
  if (!label) return combo
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-sm font-medium text-muted-foreground">{label}</span>
      {combo}
    </div>
  )
}
