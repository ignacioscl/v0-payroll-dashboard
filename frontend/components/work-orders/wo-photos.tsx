'use client'

import * as React from 'react'
import { Camera } from 'lucide-react'

import { ImageViewer } from '@/components/shared/image-viewer'
import { WoLoadState, WoWindow } from '@/components/work-orders/wo-ui'
import { useWorkOrderFiles } from '@/hooks/use-work-orders'
import { useTranslation } from '@/lib/i18n/locale-context'
import type { WorkOrderRow } from '@/lib/srs-work-orders-api'
import { woFileUrl } from '@/lib/work-orders/wo-files'

/**
 * Las fotos de una WO (plans/plan-wo-v0-e1-lista, T9; D-K): el visor común, con las fotos pedidas por PRO
 * (`/api/work-order-files/:id/photos`), que antes revisa que la WO sea del usuario. Mientras llega la lista, el
 * esqueleto; si falla, el texto de error; sin fotos, «No photos».
 */
export function WoPhotos({ row, onClose }: { row: Pick<WorkOrderRow, 'id' | 'fullNro'>; onClose: () => void }) {
  const { t } = useTranslation()
  const { data, isPending, isError } = useWorkOrderFiles(row.id, 'photos')
  const title = t('workOrders.media.photosTitle', { wo: row.fullNro })
  const images = React.useMemo(
    () =>
      (data ?? []).map((name, i) => ({
        src: woFileUrl(row.id, 'photos', name),
        alt: t('workOrders.media.photoAlt', { n: i + 1, wo: row.fullNro }),
      })),
    [data, row.id, row.fullNro, t],
  )
  if (images.length > 0) return <ImageViewer open onOpenChange={(open) => !open && onClose()} title={title} images={images} />
  return (
    <WoWindow icon={Camera} title={title} size="medium" onClose={onClose}>
      <WoLoadState loading={isPending} failed={isError} empty emptyText={t('workOrders.media.photosEmpty')}>
        {null}
      </WoLoadState>
    </WoWindow>
  )
}
