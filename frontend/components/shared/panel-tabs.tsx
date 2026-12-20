'use client'

/**
 * Solapas en panel: la barra a todo el ancho, con borde, y cada solapa con su ícono; la elegida queda en blanco y con su
 * color. Nacieron en Business KPIs (Billing / Open AR / Punch Quality / Payroll Spend) y se usan también en
 * Reconciliations (plans/plan-wo-not-invoiced-y-bug-buscador-recurring, 19/12: «las solapas quedan feas y sueltas»).
 *
 * Se usan dentro de `<Tabs>` de `@/components/ui/tabs`, igual que `TabsList` / `TabsTrigger`. Las columnas de la barra
 * las pasa quien la usa (`className`, p. ej. `grid-cols-3`), escritas enteras.
 */

import type { LucideIcon } from 'lucide-react'
import type * as React from 'react'

import { TabsList, TabsTrigger } from '@/components/ui/tabs'
import { cn } from '@/lib/utils'

export type PanelTabAccent = 'emerald' | 'sky' | 'amber' | 'violet' | 'rose'

const ACCENT_STYLES: Record<PanelTabAccent, { icon: string; ring: string; label: string }> = {
  emerald: {
    icon: 'group-data-[state=active]:bg-emerald-500 group-data-[state=active]:text-white group-data-[state=active]:shadow-emerald-500/35',
    ring: 'group-data-[state=active]:ring-emerald-500/25',
    label: 'group-data-[state=active]:text-emerald-950',
  },
  sky: {
    icon: 'group-data-[state=active]:bg-accent group-data-[state=active]:text-white group-data-[state=active]:shadow-accent/35',
    ring: 'group-data-[state=active]:ring-accent/25',
    label: 'group-data-[state=active]:text-accent',
  },
  amber: {
    icon: 'group-data-[state=active]:bg-amber-500 group-data-[state=active]:text-white group-data-[state=active]:shadow-amber-500/35',
    ring: 'group-data-[state=active]:ring-amber-500/25',
    label: 'group-data-[state=active]:text-amber-950',
  },
  violet: {
    icon: 'group-data-[state=active]:bg-violet-500 group-data-[state=active]:text-white group-data-[state=active]:shadow-violet-500/35',
    ring: 'group-data-[state=active]:ring-violet-500/25',
    label: 'group-data-[state=active]:text-violet-950',
  },
  rose: {
    icon: 'group-data-[state=active]:bg-rose-500 group-data-[state=active]:text-white group-data-[state=active]:shadow-rose-500/35',
    ring: 'group-data-[state=active]:ring-rose-500/25',
    label: 'group-data-[state=active]:text-rose-950',
  },
}

/** La barra: a todo el ancho, en grilla; las columnas van en `className`. */
export function PanelTabsList({ className, children }: { className?: string; children: React.ReactNode }) {
  return (
    <TabsList
      className={cn('grid h-auto w-full gap-1.5 rounded-xl border border-border/60 bg-muted/25 p-1.5 shadow-sm', className)}
    >
      {children}
    </TabsList>
  )
}

export function PanelTabTrigger({
  value,
  icon: Icon,
  label,
  accent,
}: {
  value: string
  icon: LucideIcon
  label: string
  accent: PanelTabAccent
}) {
  const styles = ACCENT_STYLES[accent]
  return (
    <TabsTrigger
      value={value}
      className={cn(
        'group h-auto min-h-[3.25rem] w-full min-w-0 flex-none cursor-pointer flex-col items-center justify-start gap-1.5 rounded-lg border border-transparent px-2 py-2.5 sm:flex-row sm:justify-start sm:gap-2.5 sm:px-3',
        'text-muted-foreground transition-all duration-200',
        'hover:bg-background/70 hover:text-foreground',
        'data-[state=active]:border-border/70 data-[state=active]:bg-background data-[state=active]:shadow-md',
        styles.ring,
        styles.label,
      )}
    >
      <span
        className={cn(
          'flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-background/90 text-muted-foreground ring-1 ring-border/50 shadow-sm transition-all duration-200',
          'group-data-[state=active]:scale-105 group-data-[state=active]:shadow-md',
          styles.icon,
        )}
      >
        <Icon className="h-[1.125rem] w-[1.125rem]" strokeWidth={2.25} />
      </span>
      {/* En celular el rótulo puede ir en dos líneas: nada cortado con «…». */}
      <span className="max-w-full whitespace-normal break-words text-center text-xs font-semibold leading-tight sm:truncate sm:text-left sm:text-sm">
        {label}
      </span>
    </TabsTrigger>
  )
}
