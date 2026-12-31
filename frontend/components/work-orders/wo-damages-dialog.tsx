'use client'

import * as React from 'react'
import { Car } from 'lucide-react'

import { WoWindow } from '@/components/work-orders/wo-ui'
import { useTranslation } from '@/lib/i18n/locale-context'
import type { WorkOrderRow } from '@/lib/srs-work-orders-api'
import { cn } from '@/lib/utils'
import { parseWoDamage } from '@/lib/work-orders/wo-windows'

/**
 * Los daños de una WO (plans/plan-wo-v0-e1-lista, T9; D-M): el dibujo del auto visto de arriba, en 14 × 8 cuadros, con
 * los dañados marcados, como en la maqueta. **Solo se mira**: no hay clic en los cuadros ni «Save». No pide nada: el
 * croquis viaja con la WO (`damage`).
 */
export function WoDamagesDialog({ row, onClose }: { row: Pick<WorkOrderRow, 'fullNro' | 'damage'>; onClose: () => void }) {
  const { t } = useTranslation()
  const cells = React.useMemo(() => parseWoDamage(row.damage), [row.damage])
  const damaged = cells.filter(Boolean).length
  return (
    <WoWindow
      icon={Car}
      title={t('workOrders.media.damagesTitle', { wo: row.fullNro })}
      subtitle={t('workOrders.media.damagesHint')}
      size="narrow"
      onClose={onClose}
    >
      <div className="space-y-3">
        <p data-testid="wo-damages-count" className="text-center text-sm font-medium">
          {t('workOrders.media.damagesCount', { n: damaged })}
        </p>
        <div className="relative mx-auto w-52">
          <svg viewBox="0 0 160 280" className="w-full" aria-hidden>
            <rect x="22" y="8" width="116" height="264" rx="42" className="fill-muted stroke-foreground/50" strokeWidth="2" />
            <path d="M36 92q44-24 88 0l-10 30H46zM44 206h72l8 28q-44 18-88 0z" className="fill-foreground/20 stroke-foreground/40" />
            <rect x="44" y="126" width="72" height="76" rx="6" className="fill-background stroke-foreground/40" />
            <path d="M22 118l-12-8v12zM138 118l12-8v12z" className="fill-foreground/50" />
          </svg>
          <div data-testid="wo-damages-grid" className="absolute inset-0 grid grid-cols-8 grid-rows-[repeat(14,minmax(0,1fr))]">
            {cells.map((on, i) => (
              <span key={i} data-damaged={on ? 'true' : undefined} className={cn('border border-border/50', on && 'border-destructive bg-destructive/50')} />
            ))}
          </div>
        </div>
      </div>
    </WoWindow>
  )
}
