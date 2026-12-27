'use client'

import { HelpCircle } from 'lucide-react'

import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { useTranslation } from '@/lib/i18n/locale-context'
import { cn } from '@/lib/utils'

/** Una tarjeta de total con su ayuda («?»). La usan Invoices, WO to be Billed y Reconciliations: mismas tarjetas en todas. */
export function StatCell({
  label,
  value,
  help,
  highlight,
  isLoading,
  inline = false,
}: {
  label: string
  value: string
  /** What the card adds up and what it leaves out (rule 16). */
  help: string
  highlight?: 'total' | 'discount' | 'partial' | 'deleted'
  isLoading?: boolean
  /** En un renglón y sin tarjeta, para la barra de una tabla (Work Orders). */
  inline?: boolean
}) {
  const { t } = useTranslation()
  return (
    <div className={inline ? 'flex items-center gap-1.5' : 'min-w-0 rounded-[14px] border border-border bg-card px-3 py-3 shadow-sm sm:px-4'}>
      <div className="flex min-w-0 items-center gap-1">
        <p className="truncate text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
          {label}
        </p>
        <Popover>
          <PopoverTrigger asChild>
            <button
              type="button"
              aria-label={t('common.kpiHelpAria')}
              className="shrink-0 cursor-pointer rounded text-muted-foreground/50 transition-colors hover:text-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
            >
              <HelpCircle className="h-3.5 w-3.5" />
            </button>
          </PopoverTrigger>
          <PopoverContent
            align="start"
            className="w-72 max-w-[calc(100vw-2rem)] text-xs leading-relaxed text-muted-foreground"
          >
            <p className="mb-1 text-sm font-semibold text-foreground">{label}</p>
            {help}
          </PopoverContent>
        </Popover>
      </div>
      {isLoading ? (
        <div className="mt-2 h-5 w-24 animate-pulse rounded bg-muted-foreground/20" />
      ) : (
        <p
          className={cn(
            'truncate font-semibold tabular-nums',
            inline ? 'text-sm' : 'mt-1 text-lg sm:text-xl',
            highlight === 'total' && 'text-accent',
            highlight === 'discount' && 'text-amber-600',
            highlight === 'partial' && 'text-sky-700',
            highlight === 'deleted' && 'text-muted-foreground',
          )}
        >
          {value}
        </p>
      )}
    </div>
  )
}

/** El esqueleto de una tarjeta mientras llegan los totales: mismo panel que la tarjeta, vacío. */
export function StatCellSkeleton() {
  return <div className="h-[72px] animate-pulse rounded-[14px] border border-border bg-card shadow-sm" />
}

/** La grilla de las tarjetas: dos columnas en el celular; desde sm, las que entren (mobile-first-responsive). */
export const SUMMARY_GRID_CLASS = 'grid grid-cols-2 gap-3 sm:grid-cols-[repeat(auto-fit,minmax(10.5rem,1fr))]'
