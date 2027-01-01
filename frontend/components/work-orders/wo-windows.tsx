'use client'

import { WoAttachmentsDialog } from '@/components/work-orders/wo-attachments-dialog'
import { WoDamagesDialog } from '@/components/work-orders/wo-damages-dialog'
import { WoLogDialog } from '@/components/work-orders/wo-log-dialog'
import { WoMapDialog } from '@/components/work-orders/wo-map-dialog'
import { WoPhotos } from '@/components/work-orders/wo-photos'
import { WoSurveysDialog } from '@/components/work-orders/wo-surveys-dialog'
import type { WoOpenKind } from '@/components/work-orders/wo-ui'
import type { WorkOrderRow } from '@/lib/srs-work-orders-api'

/** La ventana abierta: qué se pidió y de qué WO (una **foto** de la fila al abrir: el refresco no la cambia ni la cierra). */
export type WoOpenWindow = { kind: WoOpenKind; row: WorkOrderRow } | null

/**
 * Las ventanas de consulta de una WO (plans/plan-wo-v0-e1-lista, T9), una por archivo: historial, daños, fotos, adjuntos,
 * los dos mapas y encuestas. Ninguna escribe nada. Cada una se monta al abrir y pide lo suyo de nuevo.
 */
export function WoWindows({ open, onClose }: { open: WoOpenWindow; onClose: () => void }) {
  if (!open) return null
  const { kind, row } = open
  switch (kind) {
    case 'log':
      return <WoLogDialog row={row} onClose={onClose} />
    case 'damages':
      return <WoDamagesDialog row={row} onClose={onClose} />
    case 'photos':
      return <WoPhotos row={row} onClose={onClose} />
    case 'attachments':
      return <WoAttachmentsDialog row={row} onClose={onClose} />
    case 'woMap':
    case 'carMap':
      return <WoMapDialog kind={kind} row={row} onClose={onClose} />
    case 'surveys':
      return <WoSurveysDialog row={row} onClose={onClose} />
  }
}
