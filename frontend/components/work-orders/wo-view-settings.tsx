'use client'

import { Settings } from 'lucide-react'

import { SegmentedControl } from '@/components/shared/segmented-control'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslation } from '@/lib/i18n/locale-context'
import { WO_ICONS_VIEWS, type WoIconsView } from '@/lib/work-orders/wo-filters-memory'

/**
 * La ruedita a la derecha de «Columns» (Ignacio, 31/12/2026): cómo se ven los íconos de cada fila, agrupados en uno que
 * los despliega o todos a la vista. Lo elegido lo recuerda el navegador, por usuario y empresa (`WoPrefs`).
 */
export function WoViewSettings({ icons, onIconsChange }: { icons: WoIconsView; onIconsChange: (next: WoIconsView) => void }) {
  const { t } = useTranslation()
  return (
    <Popover>
      <Tooltip>
        <TooltipTrigger asChild>
          <PopoverTrigger asChild>
            <Button type="button" variant="outline" size="icon" className="size-7" aria-label={t('workOrders.view.settings')}>
              <Settings className="size-3.5 text-primary" />
            </Button>
          </PopoverTrigger>
        </TooltipTrigger>
        <TooltipContent>{t('workOrders.view.settings')}</TooltipContent>
      </Tooltip>
      <PopoverContent align="end" className="flex w-auto items-center gap-3 p-3">
        <Label className="text-xs">{t('workOrders.view.rowIcons')}</Label>
        <SegmentedControl<WoIconsView>
          value={icons}
          onValueChange={onIconsChange}
          options={WO_ICONS_VIEWS.map((value) => ({ value, label: t(`workOrders.view.${value}`) }))}
          aria-label={t('workOrders.view.rowIcons')}
        />
      </PopoverContent>
    </Popover>
  )
}
