'use client'

import * as React from 'react'
import { Camera, Car, ClipboardList, History } from 'lucide-react'

import { FormSection } from '@/components/layout/form-dialog'
import { Button } from '@/components/ui/button'
import { SimpleTable, WoLoadState, type WoOpen } from '@/components/work-orders/wo-ui'
import { useWorkOrderDetail } from '@/hooks/use-work-orders'
import { woUsDate, woUsDateTime } from '@/lib/format-db-datetime'
import { useTranslation } from '@/lib/i18n/locale-context'
import { fmtMoney } from '@/lib/kpi-money'
import type { WorkOrderDetail, WorkOrderRow } from '@/lib/srs-work-orders-api'
import { woStatusKey } from '@/lib/work-orders/wo-format'

type DetailKey =
  | 'createdBy'
  | 'detailedBy'
  | 'salesperson'
  | 'promise'
  | 'stock'
  | 'data'
  | 'servicesTitle'
  | 'invoice'
  | 'service'
  | 'servicePrice'
  | 'type'
  | 'invoiceDate'
  | 'sent'
  | 'checkDate'
  | 'checkNumber'
  | 'viewLog'
  | 'viewDamages'
  | 'viewPhotos'

/** Type de la invoice de un servicio (contrato §6): los mismos nombres que usa Invoices. */
const INVOICE_TYPE_KEY: Record<number, string> = {
  1: 'invoices.typeIndividual',
  2: 'invoices.typeByServices',
  3: 'invoices.typeMultiService',
  4: 'invoices.typeSelectedServices',
  5: 'invoices.typeTtk',
}

/**
 * El detalle que se abre debajo de una fila (plans/plan-wo-v0-e1-lista, T8 y T9), sacado de la maqueta: los datos de la
 * WO y, por `children`, la tabla SERVICES/INVOICES. Los botones salen de la fila (están enseguida); los datos, de
 * `GET /:id/detail`: mientras llega, el esqueleto; si falla, el texto de error.
 *
 * RO#, PO# y Salesperson se muestran según `view` del detalle (sin mapa por dealer, siempre: §15). El estado usa el
 * nombre común (el detalle no usa los nombres alternativos) y el Stock es el de la WO, sin mirar casillas, como legacy.
 */
export function WoDetail({
  row,
  detail,
  loading,
  failed,
  onOpen,
  children,
}: {
  row: WorkOrderRow
  detail: WorkOrderDetail | undefined
  loading: boolean
  failed: boolean
  onOpen: WoOpen
  /** La tabla de servicios con sus invoices (`WoDetailServices`). */
  children?: React.ReactNode
}) {
  const { t } = useTranslation()
  const d = (key: DetailKey) => t(`workOrders.detail.${key}`)
  const pair = (label: string, value: React.ReactNode): [string, React.ReactNode] => [label, value]
  const statusKey = detail ? woStatusKey(detail.statusId) : null
  const data: [string, React.ReactNode][] = detail
    ? [
        ...(detail.view.ro ? [pair(t('workOrders.columns.ro'), detail.ro || '—')] : []),
        ...(detail.view.po ? [pair(t('workOrders.columns.po'), detail.po || '—')] : []),
        pair(d('createdBy'), [detail.authorName, woUsDateTime(detail.createdAt)].filter(Boolean).join(' · ') || '—'),
        ...(detail.employees !== null ? [pair(d('detailedBy'), detail.employees || '—')] : []),
        ...(detail.view.salesperson
          ? [pair(d('salesperson'), detail.salesperson ? [detail.salesperson.name, detail.salesperson.phone].filter(Boolean).join(' · ') || '—' : '—')]
          : []),
        pair(t('workOrders.columns.status'), statusKey ? t(`workOrders.status.${statusKey}`) : detail.statusName),
        pair(d('promise'), detail.promiseAt ? woUsDateTime(detail.promiseAt) : '—'),
        pair(d('stock'), detail.stockNumber || '—'),
      ]
    : []
  return (
    <div data-testid="wo-detail" className="grid min-w-0 gap-3 whitespace-normal bg-muted/40 p-3 lg:grid-cols-[18rem_minmax(0,1fr)]">
      <FormSection title={d('data')} icon={ClipboardList}>
        <WoLoadState loading={loading} failed={failed} lines={6}>
          <dl data-testid="wo-detail-data" className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-sm">
            {data.map(([label, value]) => (
              <React.Fragment key={label}>
                <dt className="text-muted-foreground">{label}</dt>
                <dd className="min-w-0 break-words">{value}</dd>
              </React.Fragment>
            ))}
          </dl>
        </WoLoadState>
      </FormSection>
      <div className="min-w-0 space-y-3">
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" size="sm" onClick={() => onOpen('log', row)}>
            <History />
            {d('viewLog')}
          </Button>
          <Button type="button" variant="outline" size="sm" onClick={() => onOpen('damages', row)}>
            <Car />
            {d('viewDamages')}
          </Button>
          {row.photosCount > 0 ? (
            <Button type="button" variant="outline" size="sm" onClick={() => onOpen('photos', row)}>
              <Camera />
              {d('viewPhotos')}
            </Button>
          ) : null}
        </div>
        <h3 className="text-sm font-semibold text-foreground">{d('servicesTitle')}</h3>
        <WoLoadState loading={loading} failed={failed}>
          {children}
        </WoLoadState>
      </div>
    </div>
  )
}

/**
 * La tabla SERVICES/INVOICES del detalle (contrato §6): #Invoice, Service, Service Price (**unitario**, §16 M5), Type,
 * Date Invoice, Sent, Check Date y Check #. Sin la casilla Price del dealer de la WO (`view.price`), la columna Service
 * Price no se dibuja (el precio tampoco viaja).
 */
export function WoDetailServices({ detail }: { detail: WorkOrderDetail }) {
  const { t } = useTranslation()
  const d = (key: DetailKey) => t(`workOrders.detail.${key}`)
  // Un servicio con más de un cobro activo viene repetido: la clave del renglón lleva su posición.
  const rows = React.useMemo(() => detail.services.map((s, i) => ({ ...s, id: `${s.id}-${i}` })), [detail.services])
  type Line = (typeof rows)[number]
  return (
    <SimpleTable<Line>
      tableId="work-orders-detail-services"
      flex="service"
      rows={rows}
      columns={[
        { id: 'invoice', title: d('invoice'), size: 90, cell: (s) => s.invoiceNumber || '—' },
        { id: 'service', title: d('service'), size: 160, cell: (s) => s.name },
        ...(detail.view.price
          ? [{ id: 'price', title: d('servicePrice'), size: 110, numeric: true, cell: (s: Line) => (s.price === null ? '—' : fmtMoney(s.price)) }]
          : []),
        {
          id: 'type',
          title: d('type'),
          size: 110,
          cell: (s) => (s.invoiceType !== null && INVOICE_TYPE_KEY[s.invoiceType] ? t(INVOICE_TYPE_KEY[s.invoiceType]) : '—'),
        },
        { id: 'date', title: d('invoiceDate'), size: 150, cell: (s) => (s.invoiceDate ? woUsDateTime(s.invoiceDate) : '—') },
        { id: 'sent', title: d('sent'), size: 70, cell: (s) => (s.sent === null ? '—' : t(`workOrders.filters.${s.sent ? 'yes' : 'no'}`)) },
        { id: 'checkDate', title: d('checkDate'), size: 100, cell: (s) => (s.checkDate ? woUsDate(s.checkDate) : '—') },
        { id: 'check', title: d('checkNumber'), size: 80, cell: (s) => s.checkNumber || '—' },
      ]}
    />
  )
}

/**
 * El detalle de una fila con su pedido: al abrir la flecha pide `GET /:id/detail` y arma la cabecera y, por `children`
 * de `WoDetail`, la tabla con las invoices.
 */
export function WoDetailPanel({ row, onOpen }: { row: WorkOrderRow; onOpen: WoOpen }) {
  const { data, isPending, isError } = useWorkOrderDetail(row.id)
  return (
    <WoDetail row={row} detail={data} loading={isPending} failed={isError && !data} onOpen={onOpen}>
      {data ? <WoDetailServices detail={data} /> : null}
    </WoDetail>
  )
}
