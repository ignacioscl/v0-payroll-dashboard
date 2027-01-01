'use client'

import { FileText, Paperclip } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { WoLoadState, WoWindow } from '@/components/work-orders/wo-ui'
import { useWorkOrderFiles } from '@/hooks/use-work-orders'
import { useTranslation } from '@/lib/i18n/locale-context'
import type { WorkOrderRow } from '@/lib/srs-work-orders-api'
import { isWoImageFile, woFileUrl } from '@/lib/work-orders/wo-files'

/**
 * Los adjuntos de una WO (plans/plan-wo-v0-e1-lista, T9; §16 M6), como en la maqueta: las imágenes (JPG, JPEG, PNG y
 * GIF) a la vista; los demás archivos, con su nombre y «Open file», que los abre en otra pestaña. Desde la lista no se
 * sube ni se borra nada. Los archivos salen de PRO (`/api/work-order-files/:id/attachments`), nunca directo del Node.
 */
export function WoAttachmentsDialog({ row, onClose }: { row: Pick<WorkOrderRow, 'id' | 'fullNro'>; onClose: () => void }) {
  const { t } = useTranslation()
  const { data, isPending, isError } = useWorkOrderFiles(row.id, 'attachments')
  const files = data ?? []
  return (
    <WoWindow icon={Paperclip} title={t('workOrders.media.attachmentsTitle', { wo: row.fullNro })} onClose={onClose}>
      <WoLoadState loading={isPending} failed={isError} empty={files.length === 0} emptyText={t('workOrders.media.attachmentsEmpty')}>
        <ul data-testid="wo-attachments" className="grid gap-3 sm:grid-cols-2">
          {files.map((name) => {
            const src = woFileUrl(row.id, 'attachments', name)
            return isWoImageFile(name) ? (
              <li key={name} className="overflow-hidden rounded-lg border border-border">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={src} alt={name} className="aspect-video w-full object-cover" />
                <span className="block break-words px-3 py-2 text-sm">{name}</span>
              </li>
            ) : (
              <li key={name} className="flex items-center gap-3 rounded-lg border border-border px-3 py-2 text-sm">
                <FileText className="size-5 shrink-0 text-muted-foreground" aria-hidden />
                <span className="min-w-0 flex-1 break-words">{name}</span>
                <Button asChild variant="outline" size="sm">
                  <a href={src} target="_blank" rel="noopener noreferrer">
                    <FileText />
                    {t('workOrders.media.openFile')}
                  </a>
                </Button>
              </li>
            )
          })}
        </ul>
      </WoLoadState>
    </WoWindow>
  )
}
