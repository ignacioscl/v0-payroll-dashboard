'use client'

import * as React from 'react'
import type { LucideIcon } from 'lucide-react'

import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { cn } from '@/lib/utils'

export type FormDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: React.ReactNode
  description?: React.ReactNode
  /** Botones del pie. Van fuera del `<form>`: el submit usa `form={id}`. */
  footer?: React.ReactNode
  /** Con una grabación en curso el modal no se cierra. */
  busy?: boolean
  children: React.ReactNode
  bodyClassName?: string
  /** A pantalla completa: para un formulario grande que tiene que verse entero sin scrollear (Work Orders). */
  fullScreen?: boolean
}

/**
 * Bloque de formulario: tarjeta como la de `FilterPanel`, con encabezado opcional. Va en el cuerpo del modal y también
 * suelto en una pantalla (la barra del cheque de Reconciliations). `actions`: botones a la derecha del encabezado.
 */
export function FormSection({
  title,
  icon: Icon,
  actions,
  className,
  sectionClassName,
  children,
}: {
  title?: React.ReactNode
  icon?: LucideIcon
  actions?: React.ReactNode
  className?: string
  /** Clases de la tarjeta entera (`className` va al contenido). */
  sectionClassName?: string
  children: React.ReactNode
}) {
  return (
    <section className={cn('min-w-0 rounded-[14px] border border-border bg-card shadow-sm', sectionClassName)}>
      {title ? (
        <div className="flex items-center gap-2.5 border-b border-border px-4 py-3">
          {Icon ? (
            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-primary/8 text-primary">
              <Icon className="h-3.5 w-3.5" />
            </div>
          ) : null}
          <h2 className="flex min-w-0 flex-wrap items-center gap-2 text-sm font-semibold text-foreground">{title}</h2>
          {actions ? <div className="ml-auto flex shrink-0 items-center gap-1.5">{actions}</div> : null}
        </div>
      ) : null}
      <div className={cn('min-w-0 p-4', className)}>{children}</div>
    </section>
  )
}

/**
 * Modal grande de formulario de Pro: encabezado y pie fijos, y scrollea solo el cuerpo. Un click afuera
 * no lo cierra, para no perder lo cargado. Regla `form-dialog-layout`.
 */
export function FormDialog({ open, onOpenChange, title, description, footer, busy, children, bodyClassName, fullScreen }: FormDialogProps) {
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!busy) onOpenChange(next)
      }}
    >
      <DialogContent
        className={cn(
          'flex flex-col gap-0 overflow-hidden p-0',
          fullScreen ? 'h-dvh max-w-none rounded-none border-0 sm:max-w-none' : 'max-h-[90dvh] sm:max-w-[min(96vw,65rem)]',
        )}
        onPointerDownOutside={(event) => event.preventDefault()}
        onInteractOutside={(event) => event.preventDefault()}
        onFocusOutside={(event) => event.preventDefault()}
      >
        <DialogHeader className={cn('shrink-0 border-b border-border bg-card px-4 pr-12 text-left sm:px-6', fullScreen ? 'gap-1 py-2' : 'py-4')}>
          <DialogTitle className="text-[19px] font-semibold tracking-[-0.015em]">{title}</DialogTitle>
          {description ? <DialogDescription asChild={typeof description !== 'string'}>{typeof description === 'string' ? description : <div>{description}</div>}</DialogDescription> : <DialogDescription className="sr-only">{title}</DialogDescription>}
        </DialogHeader>
        <div data-slot="form-dialog-body" className={cn('min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain bg-muted/50 px-4 py-4 sm:px-6', bodyClassName)}>
          {children}
        </div>
        {footer ? (
          <DialogFooter className={cn('shrink-0 flex-row flex-wrap items-center justify-end border-t border-border bg-card px-4 sm:px-6', fullScreen ? 'py-2' : 'py-3')}>{footer}</DialogFooter>
        ) : null}
      </DialogContent>
    </Dialog>
  )
}
