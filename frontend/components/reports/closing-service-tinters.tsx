'use client'

import * as React from 'react'
import { EmployeePhoto } from '@/components/ttk/employee-combobox'
import { useTranslation } from '@/lib/i18n/locale-context'
import { fmtMoney } from '@/lib/kpi-money'
import type { ClosingServiceRow } from '@/lib/srs-kpis-api'
import { cn } from '@/lib/utils'

/**
 * Los renglones de los tinteros, alineados con las columnas de la tabla de arriba como en el mock aprobado (compu y
 * 375 px): el nombre debajo de Department + Service, y Vehicles y Amount debajo de los suyos. El desglose de la
 * `DataTable` común queda fijo de costado (sticky) mientras la tabla se desliza; por eso la sub-tabla toma el ancho de
 * la tabla y de cada columna, y se corre lo mismo que ella (review de código, MEDIO 3). No se toca la `DataTable`.
 */
function useAlignWithParent(
  wrapRef: React.RefObject<HTMLDivElement | null>,
  tableRef: React.RefObject<HTMLTableElement | null>,
): { width: number; cols: [number, number, number] } | null {
  const [geo, setGeo] = React.useState<{ width: number; cols: [number, number, number] } | null>(null)
  React.useLayoutEffect(() => {
    const wrap = wrapRef.current
    const parent = wrap?.parentElement?.closest('table')
    const scroller = parent?.parentElement
    if (!wrap || !parent || !scroller) return
    const place = () => {
      const offset = parent.getBoundingClientRect().left - wrap.getBoundingClientRect().left
      if (tableRef.current) tableRef.current.style.transform = `translateX(${offset}px)`
    }
    const measure = () => {
      const heads = [...parent.querySelectorAll<HTMLTableCellElement>(':scope > thead > tr > th')]
      if (heads.length < 3) return setGeo(null)
      const w = (th: HTMLTableCellElement) => th.getBoundingClientRect().width
      const name = heads.slice(0, -2).reduce((a, th) => a + w(th), 0)
      setGeo({ width: parent.getBoundingClientRect().width, cols: [name, w(heads[heads.length - 2]), w(heads[heads.length - 1])] })
      place()
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(parent)
    scroller.addEventListener('scroll', place, { passive: true })
    return () => {
      ro.disconnect()
      scroller.removeEventListener('scroll', place)
    }
  }, [wrapRef, tableRef])
  React.useLayoutEffect(() => {
    // Con el ancho nuevo, volver a ubicarla.
    const wrap = wrapRef.current
    const parent = wrap?.parentElement?.closest('table')
    if (!wrap || !parent || !tableRef.current) return
    tableRef.current.style.transform = `translateX(${parent.getBoundingClientRect().left - wrap.getBoundingClientRect().left}px)`
  }, [geo, wrapRef, tableRef])
  return geo
}

/**
 * Window Tint Closing › By service, un servicio abierto: un renglón por tintero (foto o iniciales, nombre, sus Vehicles
 * y su Amount), del que más hizo al que menos, y «Without tinter» al final (las Generic con «tint»). Los renglones
 * suman la fila. Mismo markup que los empleados de una factura TTK de Income by Dealer (income-dealer-services.tsx):
 * sangría y montos a la derecha (plans/plan-wtc-by-service-tinteros §5.2). El fondo y la raya del detalle los pone
 * la celda de `renderSubComponent` (EXPANDED_DETAIL_CLASS): con EXPANDED_DETAIL_ROW_CLASS acá salían dos rayas.
 */
export function ClosingServiceTinters({ row, wrap }: { row: ClosingServiceRow; wrap: string }) {
  const { t } = useTranslation()
  const wrapRef = React.useRef<HTMLDivElement>(null)
  const tableRef = React.useRef<HTMLTableElement>(null)
  const geo = useAlignWithParent(wrapRef, tableRef)
  const num = 'py-1.5 pl-2 pr-3 text-right tabular-nums'
  return (
    <div ref={wrapRef} className="overflow-hidden">
      <table
        ref={tableRef}
        className={cn('table-fixed text-xs text-muted-foreground', !geo && 'w-full')}
        style={geo ? { width: geo.width } : undefined}
        data-testid="closing-service-tinters"
      >
        <colgroup>
          <col style={geo ? { width: geo.cols[0] } : undefined} />
          <col className={geo ? undefined : 'w-16 sm:w-28'} style={geo ? { width: geo.cols[1] } : undefined} />
          <col className={geo ? undefined : 'w-24 sm:w-36'} style={geo ? { width: geo.cols[2] } : undefined} />
        </colgroup>
        <tbody>
          {row.tinters.map((tinter) => (
            <tr key={tinter.idUsuario ?? 'none'} className="border-t border-border/30 first:border-t-0" data-testid="closing-service-tinter">
              <td className="py-1.5 pl-3 pr-2">
                <span className="flex min-w-0 items-center gap-2">
                  {tinter.idUsuario !== null ? (
                    <EmployeePhoto
                      employee={{
                        id: tinter.idUsuario,
                        nombre: tinter.name,
                        thumbnailUuid: tinter.thumbnailUuid,
                        logoImg: tinter.logoImg,
                      }}
                      size="xs"
                    />
                  ) : null}
                  <span className={cn('min-w-0', wrap)}>
                    {tinter.idUsuario === null ? t('monthlyClosing.withoutTinter') : tinter.name}
                  </span>
                </span>
              </td>
              <td className={num}>{tinter.vehicles.toLocaleString()}</td>
              <td className={num}>{fmtMoney(tinter.amount)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
