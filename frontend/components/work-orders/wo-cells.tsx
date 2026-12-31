'use client'

import * as React from 'react'
import {
  Car,
  ChevronDown,
  ChevronRight,
  CircleCheck,
  CirclePause,
  Clock,
  type LucideIcon,
  SquareCheck,
  SquareX,
  Truck,
  User,
  UserPlus,
  Wrench,
} from 'lucide-react'

import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { IconHint } from '@/components/work-orders/wo-ui'
import { woUsDate, woUsDateShort, woUsDateTime, woUsTime } from '@/lib/format-db-datetime'
import { useTranslation } from '@/lib/i18n/locale-context'
import { fmtMoney } from '@/lib/kpi-money'
import type { WorkOrderContact, WorkOrderRow, WoViewFlags } from '@/lib/srs-work-orders-api'
import {
  woApprovedLines,
  woCarLine,
  woPromiseText,
  woQtyTotal,
  woRequiredEmpty,
  woServiceName,
  woStatusKey,
  type WoStatusKey,
} from '@/lib/work-orders/wo-format'
import { cn } from '@/lib/utils'

/**
 * Las celdas de la lista de Work Orders (plans/plan-wo-v0-e1-lista, T8; inventario L-055 a L-073), sacadas de la
 * maqueta aprobada. **Cada celda se decide con las casillas del dealer de esa WO** (`flags`): lo que el usuario no ve en
 * ese dealer queda vacío (el servidor ya lo manda vacío). En esta etapa ninguna celda se edita ni cambia nada.
 */

type CellProps = { row: WorkOrderRow; flags: WoViewFlags }

const SUB = 'block text-[11px] text-muted-foreground'

/** VIN (L-056): la flecha del detalle, el VIN (clic: la lista de ese auto), «Created by» si el autor es externo, y el auto. */
export function WoVinCell({
  row,
  expanded,
  onToggle,
  onVinClick,
}: {
  row: WorkOrderRow
  expanded: boolean
  onToggle: () => void
  onVinClick: (row: WorkOrderRow) => void
}) {
  const { t } = useTranslation()
  return (
    <div className="flex min-w-0 items-start gap-1">
      <button
        type="button"
        aria-expanded={expanded}
        aria-label={t(expanded ? 'workOrders.cell.hideDetail' : 'workOrders.cell.showDetail')}
        onClick={onToggle}
        className="mt-px flex size-5 shrink-0 cursor-pointer items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
      >
        {expanded ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
      </button>
      <div className="min-w-0">
        <span className="flex items-center gap-1 whitespace-nowrap">
          <button
            type="button"
            data-testid="wo-vin"
            className="cursor-pointer rounded text-left text-foreground underline-offset-2 hover:text-accent hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
            onClick={() => onVinClick(row)}
          >
            {row.vin}
          </button>
          {row.isAuthorExternal ? (
            <IconHint label={t('workOrders.cell.createdBy', { name: row.authorName, date: woUsDateTime(row.createdAt) })} className="h-4">
              <User />
            </IconHint>
          ) : null}
        </span>
        <span className={cn(SUB, 'whitespace-normal break-words')}>{woCarLine(row)}</span>
      </div>
    </div>
  )
}

/** Stock # (L-057, D-O): el stock de la WO; fondo beige si es semi obligatorio, tenga o no valor. */
export function WoStockCell({ row, flags }: CellProps) {
  if (!flags.viewStock) return null
  return (
    <span data-semi-required={row.stockSemiReq || undefined} className={cn(row.stockSemiReq && 'rounded bg-amber-100 px-1.5 py-0.5')}>
      {row.stockNumber || '—'}
    </span>
  )
}

/** WO # (L-058, L-071): siempre el número completo; tachado y en rojo si la WO está eliminada. */
export function WoNumberCell({ row }: { row: WorkOrderRow }) {
  return <span className={cn('tabular-nums', row.deleted && 'text-destructive line-through')}>{row.fullNro}</span>
}

const STATUS_ICON: Record<WoStatusKey, LucideIcon> = {
  inTransit: Truck,
  arrived: Clock,
  inProcess: Wrench,
  completed: CircleCheck,
  pause: CirclePause,
}

/**
 * Status (L-059, L-137): el ícono del estado con su color y el nombre; al pasar el mouse, el nombre (el alternativo, en
 * las empresas que lo usan), los empleados asignados, la nota del último cambio y la fecha de ese cambio.
 */
export function WoStatusCell({ row, flags, altNames }: CellProps & { altNames: boolean }) {
  const { t } = useTranslation()
  if (!flags.hasStatusIcon) return null
  const key = woStatusKey(row.statusId)
  const name = key ? t(`workOrders.${altNames ? 'statusAlt' : 'status'}.${key}`) : row.statusName
  const Icon = key ? STATUS_ICON[key] : Clock
  const lines = [name, row.employees, row.statusNote, row.statusDate ? woUsDateShort(row.statusDate) : null].filter(Boolean)
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span tabIndex={0} data-status={row.statusId} className="inline-flex items-center gap-1.5 whitespace-nowrap">
          <Icon className="size-4 shrink-0" style={{ color: row.statusColor ?? undefined }} aria-hidden />
          {name}
        </span>
      </TooltipTrigger>
      <TooltipContent className="max-w-xs whitespace-normal">
        {lines.map((line, i) => (
          <span key={i} className="block">
            {line}
          </span>
        ))}
      </TooltipContent>
    </Tooltip>
  )
}

/** Date (L-060): la fecha y abajo la hora, del alta; con «Filter Date by Completed», de la terminación. */
export function WoDateCell({ row, byCompleted }: { row: WorkOrderRow; byCompleted: boolean }) {
  const date = byCompleted ? woUsDate(row.statusDate) : woUsDate(row.createdAt)
  const time = byCompleted ? woUsTime(row.statusTime) : woUsTime(row.createdAt)
  return (
    <span className="tabular-nums">
      {date}
      <span className={SUB}>{time}</span>
    </span>
  )
}

/** Department (L-061): el dealer (con el nombre que le puso la empresa) y abajo el departamento. */
export function WoDepartmentCell({ row }: { row: WorkOrderRow }) {
  return (
    <span className="block whitespace-normal break-words">
      {row.dealerName}
      <span className={SUB}>{row.departmentName}</span>
    </span>
  )
}

/**
 * Services (L-062): un servicio por renglón, con su comentario en cursiva y la cantidad pegada al nombre cuando el
 * dealer no tiene columna Qty propia; «Added by» en los que se agregaron después (resaltado si falta leerlo); al final,
 * la observación de la WO.
 */
export function WoServicesCell({ row, flags }: CellProps) {
  const { t } = useTranslation()
  return (
    <ul className="whitespace-normal">
      {row.services.map((s, i) => (
        <li key={`${s.idService}-${i}`}>
          {woServiceName(s, flags.hasQtyOwnColumn)}
          {s.comment ? <em className="text-muted-foreground"> - {s.comment}</em> : null}
          {s.addedBy ? (
            <IconHint
              label={t('workOrders.cell.addedBy', { name: s.addedBy, date: woUsDateTime(s.addedAt) })}
              className={cn('h-4', s.read === false ? 'text-accent' : 'text-muted-foreground')}
            >
              <UserPlus />
            </IconHint>
          ) : null}
        </li>
      ))}
      {row.observation ? <li className="text-[11px] text-muted-foreground">{t('workOrders.cell.obs', { text: row.observation })}</li> : null}
    </ul>
  )
}

/** Qty. (L-063): la suma de las cantidades, solo en los dealers con columna Qty propia. */
export function WoQtyCell({ row, flags }: CellProps) {
  if (!flags.hasQtyOwnColumn) return null
  return <span className="tabular-nums">{woQtyTotal(row.services)}</span>
}

function ContactLine({ prefix, name, contact }: { prefix: string; name: string; contact?: WorkOrderContact | null }) {
  const text = `${prefix}: ${name}`
  const details = [contact?.email, contact?.phone].filter(Boolean)
  if (details.length === 0) return <span className="block">{text}</span>
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span tabIndex={0} className="block">
          {text}
        </span>
      </TooltipTrigger>
      <TooltipContent className="max-w-xs whitespace-normal">
        {details.map((line) => (
          <span key={line} className="block">
            {line}
          </span>
        ))}
      </TooltipContent>
    </Tooltip>
  )
}

/** SP/SA/Tech (L-064): Salesperson (o el texto libre), Technician y Service Advisor; mail y teléfono al pasar el mouse. */
export function WoContactsCell({ row, flags }: CellProps) {
  if (!flags.viewSalesman) return null
  const sp = row.salesperson?.name || row.salesman
  return (
    <span className="block whitespace-normal">
      {sp ? <ContactLine prefix="SP" name={sp} contact={row.salesperson} /> : null}
      {row.technician ? <ContactLine prefix="Tech" name={row.technician.name} /> : null}
      {row.advisor ? <ContactLine prefix="SA" name={row.advisor.name} contact={row.advisor} /> : null}
    </span>
  )
}

/** Price (L-065): el total de la WO, precio × cantidad de sus servicios. */
export function WoPriceCell({ row, flags }: CellProps) {
  // `total` viaja en `null` cuando el usuario no ve Price en el dealer de esa WO: la celda queda vacía.
  if (!flags.viewPrice || row.total === null) return null
  return <span className="tabular-nums">{fmtMoney(row.total)}</span>
}

/**
 * RO# / PO# (L-066, D-O, §15): el valor; en rojo si es semi obligatorio y está vacío, **también cuando el usuario no ve
 * el valor en ese dealer** (la marca viaja igual). Sin lápiz: editar es de la etapa 2.
 */
export function WoRoPoCell({ row, flags, field }: CellProps & { field: 'ro' | 'po' }) {
  const { t } = useTranslation()
  const visible = field === 'ro' ? flags.viewRo : flags.viewPo
  if (woRequiredEmpty(row, field)) {
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <span tabIndex={0} data-required-empty className="inline-flex rounded bg-destructive/10 px-1.5 text-destructive">
            —
          </span>
        </TooltipTrigger>
        <TooltipContent>{t('workOrders.cell.requiredEmpty')}</TooltipContent>
      </Tooltip>
    )
  }
  if (!visible) return null
  return <span>{(field === 'ro' ? row.ro : row.po) || '—'}</span>
}

/** TAG# (L-067). */
export function WoTagCell({ row, flags }: CellProps) {
  if (!flags.viewTag) return null
  return <span>{row.tag || '—'}</span>
}

/** Age (L-068): «Spot», el tiempo trabajado y la promesa (solo la hora si es hoy). */
export function WoAgeCell({ row, flags }: CellProps) {
  const { t } = useTranslation()
  if (!flags.viewAge) return null
  const promise = woPromiseText(row)
  return (
    <span className="block whitespace-normal">
      {row.hasSpot ? <strong className="block font-semibold">{t('workOrders.cell.spot')}</strong> : null}
      {row.workedTime}
      {promise ? <span className={SUB}>{t('workOrders.cell.promise', { date: promise })}</span> : null}
    </span>
  )
}

const APPROVED_ICON = '[&_svg]:size-5'

/**
 * Approved (L-069, §16 M2, §17 M1): qué se dibuja lo decide el servidor (`approvedDisplay`). X roja con la nota de
 * desaprobación, tilde verde con «Approved By», o el auto de la inspección (gris pendiente, rojo rechazada, verde
 * aprobada) con quién aprobó e inspeccionó. Sin clic: aprobar e inspeccionar son de la etapa 2.
 */
export function WoApprovedCell({ row }: { row: WorkOrderRow }) {
  const { t } = useTranslation()
  if (row.approvedDisplay === 'none') return null
  if (row.approvedDisplay === 'unapproved') {
    return (
      <IconHint label={row.unapprovedNote || t('workOrders.cell.notApproved')} className={cn(APPROVED_ICON, 'text-destructive')}>
        <SquareX data-approved="unapproved" />
      </IconHint>
    )
  }
  const by = woApprovedLines(row).map((line) => {
    const key = line.kind === 'approved' ? 'approvedBy' : line.kind === 'inspected' ? 'inspectedBy' : 'internalInspectedBy'
    return t(`workOrders.cell.${key}`, { name: line.name, date: line.date })
  })
  if (row.approvedDisplay === 'approved') {
    return (
      <IconHint
        label={by.length ? <Lines lines={by} /> : t('workOrders.filters.approvedYes')}
        name={by.join('. ') || undefined}
        className={cn(APPROVED_ICON, 'text-emerald-600')}
      >
        <SquareCheck data-approved="approved" />
      </IconHint>
    )
  }
  const state =
    row.approvedDisplay === 'inspectionPending'
      ? { text: t('workOrders.cell.inspectionPending'), tone: 'text-muted-foreground' }
      : row.approvedDisplay === 'inspectionRejected'
        ? { text: t('workOrders.cell.inspectionRejected'), tone: 'text-destructive' }
        : { text: t('workOrders.filters.inspectedYes'), tone: 'text-emerald-600' }
  return (
    <IconHint
      label={<Lines lines={[state.text, ...by]} />}
      name={[state.text, ...by].filter(Boolean).join('. ') || undefined}
      className={cn(APPROVED_ICON, state.tone)}
    >
      <Car data-approved={row.approvedDisplay} />
    </IconHint>
  )
}

function Lines({ lines }: { lines: (string | null)[] }) {
  return (
    <>
      {lines.filter(Boolean).map((line, i) => (
        <span key={i} className="block">
          {line}
        </span>
      ))}
    </>
  )
}
