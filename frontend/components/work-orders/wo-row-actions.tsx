'use client'

import * as React from 'react'
import { Camera, Clock, Info, MapPin, MapPinned, MessageSquareText, MoreHorizontal, Paperclip, Printer } from 'lucide-react'
import { toast } from 'sonner'

import { woErrorMessage } from '@/components/billing/wo-to-be-billed-errors'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { IconHint, type WoOpen } from '@/components/work-orders/wo-ui'
import { useWoPdf } from '@/hooks/use-wo-to-be-billed-mutations'
import { woUsDateTime } from '@/lib/format-db-datetime'
import { useTranslation } from '@/lib/i18n/locale-context'
import { openPdfTabNow } from '@/lib/srs/parse-srs-response'
import type { WorkOrderRow, WoViewFlags } from '@/lib/srs-work-orders-api'
import { woShowsCamera } from '@/lib/work-orders/wo-format'
import { cn } from '@/lib/utils'

/**
 * La última columna de la lista de Work Orders (plans/plan-wo-v0-e1-lista, T8; M §2.1 n.º 10): los íconos que
 * **informan** quedan a la vista, en un grupo, y las **acciones** van en un solo botón que se despliega al pasar el
 * mouse (y con foco o clic, para el teclado y el celular). En esta etapa adentro va solo Print WO.
 */

const PROMISE_TONE = { black: 'text-foreground', yellow: 'text-amber-500', red: 'text-destructive' } as const

/** Print WO: el PDF de la WO en otra pestaña, abierta en el mismo clic para que el navegador no la bloquee. */
export function useWoPrint() {
  const { t } = useTranslation()
  const fetchPdf = useWoPdf()
  return React.useCallback(
    (row: WorkOrderRow) => {
      const tab = openPdfTabNow()
      void fetchPdf(row.id, 'work-orders')
        .then((blob) => tab.load(blob, `WO_${row.fullNro}.pdf`))
        .catch((err: unknown) => {
          tab.close()
          const denied = (err as { status?: number } | null)?.status === 403
          toast.error(denied ? t('workOrders.actions.printDenied') : woErrorMessage(err, t))
        })
    },
    [fetchPdf, t],
  )
}

/** Cuánto espera el menú antes de cerrarse cuando el mouse sale: da tiempo a pasar del botón al menú. */
const HOVER_CLOSE_MS = 150

/**
 * El botón único de acciones. Con el mouse se abre al pasar por arriba y se cierra al salir; un clic con el menú ya
 * abierto no lo cierra (si no, pasar el mouse y hacer clic lo abriría y cerraría). Con el teclado (Enter, espacio,
 * flecha abajo) y con el dedo se abre y se cierra como cualquier menú.
 */
function HoverMenu({ label, children }: { label: string; children: React.ReactNode }) {
  const [open, setOpen] = React.useState(false)
  const timer = React.useRef<ReturnType<typeof setTimeout> | null>(null)
  const cancelClose = () => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
  }
  const openNow = () => {
    cancelClose()
    setOpen(true)
  }
  const closeSoon = () => {
    cancelClose()
    timer.current = setTimeout(() => setOpen(false), HOVER_CLOSE_MS)
  }
  React.useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current)
    },
    [],
  )
  // Solo el mouse abre al pasar: con el dedo, «pasar por arriba» es tocar.
  const onEnter = (e: React.PointerEvent) => {
    if (e.pointerType === 'mouse') openNow()
  }
  const onLeave = (e: React.PointerEvent) => {
    if (e.pointerType === 'mouse') closeSoon()
  }
  return (
    // `modal={false}`: con el menú abierto el resto de la tabla sigue respondiendo al mouse.
    <DropdownMenu open={open} onOpenChange={setOpen} modal={false}>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="h-7 w-7 shrink-0 text-muted-foreground hover:text-foreground"
          aria-label={label}
          onPointerEnter={onEnter}
          onPointerLeave={onLeave}
          onPointerDown={(e) => {
            // Ya lo abrió el mouse al pasar: el clic no lo cierra.
            if (open && e.pointerType === 'mouse') e.preventDefault()
          }}
        >
          <MoreHorizontal className="h-4 w-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-[12rem]" onPointerEnter={onEnter} onPointerLeave={onLeave}>
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/**
 * Los íconos y el botón de acciones de una fila. Todo sale de las casillas **del dealer de esa WO**: sin la columna de
 * íconos, la celda queda vacía; cada ícono, además, con su casilla (L-070 a L-086; la llave no va).
 */
export function WoRowActions({
  row,
  flags,
  onOpen,
  onPrint,
}: {
  row: WorkOrderRow
  flags: WoViewFlags
  onOpen: WoOpen
  onPrint: (row: WorkOrderRow) => void
}) {
  const { t } = useTranslation()
  if (!flags.viewIconsColumn) return null
  const c = (key: 'obs' | 'photos' | 'attachments' | 'woMap' | 'carMap' | 'survey' | 'promise', params?: Record<string, string | number>) =>
    t(`workOrders.cell.${key}`, params)
  const marks = [
    flags.hasPromiseDateIcon && row.promiseAt && row.promiseLevel ? (
      <IconHint key="promise" label={c('promise', { date: woUsDateTime(row.promiseAt) })} className={PROMISE_TONE[row.promiseLevel]}>
        <Clock data-promise={row.promiseLevel} />
      </IconHint>
    ) : null,
    flags.hasObsIcon && row.observation ? (
      <IconHint key="obs" label={c('obs', { text: row.observation })}>
        <Info />
      </IconHint>
    ) : null,
    woShowsCamera(row, flags) ? (
      <IconHint key="photos" label={c('photos', { n: row.photosCount })} onClick={() => onOpen('photos', row)}>
        <Camera />
      </IconHint>
    ) : null,
    row.attachmentsCount > 0 ? (
      <IconHint key="clip" label={c('attachments')} onClick={() => onOpen('attachments', row)}>
        <Paperclip />
      </IconHint>
    ) : null,
    row.lat !== null && row.lng !== null ? (
      <IconHint key="woMap" label={c('woMap')} onClick={() => onOpen('woMap', row)}>
        <MapPin />
      </IconHint>
    ) : null,
    flags.hasMapIcon && row.carLat !== null && row.carLng !== null ? (
      <IconHint key="carMap" label={c('carMap')} onClick={() => onOpen('carMap', row)}>
        <MapPinned />
      </IconHint>
    ) : null,
    flags.hasSurveyIcon && row.hasSurvey ? (
      <IconHint key="survey" label={c('survey')} onClick={() => onOpen('surveys', row)}>
        <MessageSquareText />
      </IconHint>
    ) : null,
  ].filter(Boolean)
  return (
    <div className="flex items-center justify-end gap-1">
      {marks.length > 0 ? (
        <div className={cn('inline-flex items-center gap-px rounded-md border border-border/80 bg-muted/50 px-0.5 py-0.5')}>{marks}</div>
      ) : null}
      {/* Sin ninguna acción para esta WO no se dibuja un botón que no abre nada. */}
      {flags.hasPrintIcon ? (
        <HoverMenu label={t('workOrders.columns.actions')}>
          <DropdownMenuItem onClick={() => onPrint(row)}>
            <Printer className="size-4" />
            {t('workOrders.actions.print')}
          </DropdownMenuItem>
        </HoverMenu>
      ) : null}
    </div>
  )
}
