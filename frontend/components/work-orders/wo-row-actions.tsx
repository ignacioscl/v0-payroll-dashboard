'use client'

import * as React from 'react'
import { Camera, Clock, Info, LayoutGrid, MapPin, MapPinned, MessageSquareText, MoreHorizontal, Paperclip, Printer } from 'lucide-react'
import { toast } from 'sonner'

import { woErrorMessage } from '@/components/billing/wo-to-be-billed-errors'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { IconHint, type WoOpen } from '@/components/work-orders/wo-ui'
import { useWoPdf } from '@/hooks/use-wo-to-be-billed-mutations'
import { woUsDateTime } from '@/lib/format-db-datetime'
import { useTranslation } from '@/lib/i18n/locale-context'
import { openPdfTabNow } from '@/lib/srs/parse-srs-response'
import type { WorkOrderRow, WoViewFlags } from '@/lib/srs-work-orders-api'
import type { WoIconsView } from '@/lib/work-orders/wo-filters-memory'
import { woShowsCamera } from '@/lib/work-orders/wo-format'
import { cn } from '@/lib/utils'

/**
 * La última columna de la lista de Work Orders (plans/plan-wo-v0-e1-lista, T8; M §2.1 n.º 10): los íconos que
 * **informan** van en un ícono que los despliega, o todos a la vista (lo elige el usuario en la ruedita de la tabla:
 * `wo-view-settings.tsx`), y las **acciones**, en el «⋯». Los dos se despliegan al pasar el mouse (y con foco o clic, para
 * el teclado y el celular). En esta etapa el «⋯» tiene solo Print WO.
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

/** Cuánto espera antes de cerrarse cuando el mouse sale: da tiempo a pasar del botón a lo que se desplegó. */
const HOVER_CLOSE_MS = 150

/**
 * Abrir al pasar el mouse, para los dos botones de la fila. Con el mouse se abre al pasar por arriba y se cierra al
 * salir; un clic con lo desplegado a la vista no lo cierra (si no, pasar el mouse y hacer clic lo abriría y cerraría).
 * Con el teclado y con el dedo se abre y se cierra como cualquier menú.
 */
function useHoverOpen() {
  const [open, setOpen] = React.useState(false)
  const timer = React.useRef<ReturnType<typeof setTimeout> | null>(null)
  /** Lo abrió el mouse al pasar (y no un clic, el dedo o el teclado). */
  const byHover = React.useRef(false)
  const cancelClose = () => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
  }
  React.useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current)
    },
    [],
  )
  // Solo el mouse abre al pasar: con el dedo, «pasar por arriba» es tocar.
  const hover = {
    onPointerEnter: (e: React.PointerEvent) => {
      if (e.pointerType !== 'mouse') return
      cancelClose()
      byHover.current = true
      setOpen(true)
    },
    onPointerLeave: (e: React.PointerEvent) => {
      if (e.pointerType !== 'mouse') return
      cancelClose()
      timer.current = setTimeout(() => setOpen(false), HOVER_CLOSE_MS)
    },
  }
  const onOpenChange = (next: boolean) => {
    if (next) byHover.current = false
    setOpen(next)
  }
  return { open, setOpen, onOpenChange, byHover, hover }
}

const ROW_BUTTON = 'h-7 w-7 shrink-0 text-muted-foreground hover:text-foreground'

/** El «⋯»: las acciones de la WO. */
function HoverMenu({ label, children }: { label: string; children: React.ReactNode }) {
  const { open, onOpenChange, hover } = useHoverOpen()
  return (
    // `modal={false}`: con el menú abierto el resto de la tabla sigue respondiendo al mouse.
    <DropdownMenu open={open} onOpenChange={onOpenChange} modal={false}>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className={ROW_BUTTON}
          aria-label={label}
          {...hover}
          onPointerDown={(e) => {
            // Ya lo abrió el mouse al pasar: el clic no lo cierra.
            if (open && e.pointerType === 'mouse') e.preventDefault()
          }}
        >
          <MoreHorizontal className="h-4 w-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-[12rem]" {...hover}>
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/**
 * El ícono de «ver íconos»: al pasar el mouse despliega, hacia la izquierda y en un renglón, los íconos de la WO. Lleva
 * el color de la promesa (amarillo o rojo) para que el aviso no quede escondido.
 */
function HoverIcons({ label, className, children }: { label: string; className?: string; children: React.ReactNode }) {
  const { open, setOpen, onOpenChange, byHover, hover } = useHoverOpen()
  /** Se abrió la ventana de un ícono: el foco es de esa ventana, no vuelve al botón. */
  const toWindow = React.useRef(false)
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className={cn(ROW_BUTTON, className)}
          aria-label={label}
          {...hover}
          onClick={(e) => {
            // `detail` 0 es el teclado. Ya lo abrió el mouse al pasar: el clic no lo cierra.
            if (open && byHover.current && e.detail > 0) e.preventDefault()
          }}
        >
          <LayoutGrid className="h-4 w-4" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        side="left"
        align="center"
        className="flex w-auto items-center gap-px p-1"
        data-testid="wo-row-icons"
        {...hover}
        // Al pasar el mouse no se le saca el foco a lo que se esté usando. Con el teclado el foco va al recuadro, no al
        // primer ícono: su tooltip se abriría solo y el primer Escape cerraría el tooltip en vez del recuadro.
        onOpenAutoFocus={(e) => {
          toWindow.current = false
          e.preventDefault()
          if (!byHover.current) (e.currentTarget as HTMLElement | null)?.focus()
        }}
        onCloseAutoFocus={(e) => {
          if (byHover.current || toWindow.current) e.preventDefault()
        }}
        // Un ícono que abre su ventana cierra lo desplegado.
        onClick={(e) => {
          if (!(e.target as HTMLElement).closest('button')) return
          toWindow.current = true
          setOpen(false)
        }}
      >
        {children}
      </PopoverContent>
    </Popover>
  )
}

/**
 * Los íconos y el botón de acciones de una fila. Todo sale de las casillas **del dealer de esa WO**: sin la columna de
 * íconos, la celda queda vacía; cada ícono, además, con su casilla (L-070 a L-086; la llave no va).
 */
export function WoRowActions({
  row,
  flags,
  iconsView,
  onOpen,
  onPrint,
}: {
  row: WorkOrderRow
  flags: WoViewFlags
  iconsView: WoIconsView
  onOpen: WoOpen
  onPrint: (row: WorkOrderRow) => void
}) {
  const { t } = useTranslation()
  if (!flags.viewIconsColumn) return null
  const c = (key: 'obs' | 'photos' | 'attachments' | 'woMap' | 'carMap' | 'survey' | 'promise', params?: Record<string, string | number>) =>
    t(`workOrders.cell.${key}`, params)
  const promise =
    flags.hasPromiseDateIcon && row.promiseAt && row.promiseLevel
      ? { level: row.promiseLevel, label: c('promise', { date: woUsDateTime(row.promiseAt) }) }
      : null
  const marks = [
    promise ? (
      <IconHint key="promise" label={promise.label} className={PROMISE_TONE[promise.level]}>
        <Clock data-promise={promise.level} />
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
      {marks.length === 0 ? null : iconsView === 'full' ? (
        <div className="inline-flex items-center gap-px rounded-md border border-border/80 bg-muted/50 px-0.5 py-0.5">{marks}</div>
      ) : (
        <HoverIcons
          label={[t('workOrders.view.icons'), promise?.label].filter(Boolean).join('. ')}
          className={promise && promise.level !== 'black' ? PROMISE_TONE[promise.level] : undefined}
        >
          {marks}
        </HoverIcons>
      )}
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
