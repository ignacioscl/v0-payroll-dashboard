'use client'

import * as React from 'react'
import { ChevronLeft, ChevronRight, ImageOff } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { nextImageIndex } from '@/lib/attachments/image-viewer-index'
import { useTranslation } from '@/lib/i18n/locale-context'
import { cn } from '@/lib/utils'

export type ViewerImage = { src: string; alt: string }

/**
 * Visor de fotos: una imagen grande, anterior y siguiente (también con las flechas del teclado), contador y miniaturas.
 * Va sobre el `Dialog` del sistema (Esc lo cierra) y en celular ocupa toda la pantalla
 * (plans/plan-wo-v0-e0-preparacion, T7). No pide nada al servidor: recibe las direcciones ya resueltas.
 */
export function ImageViewer({
  open,
  onOpenChange,
  title,
  images,
  initialIndex = 0,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  images: ViewerImage[]
  initialIndex?: number
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex h-dvh max-h-dvh max-w-none flex-col gap-3 rounded-none p-4 sm:h-auto sm:max-h-[90dvh] sm:max-w-3xl sm:rounded-lg">
        {/* El contenido se monta al abrir: cada apertura arranca en `initialIndex`. */}
        <DialogDescription className="sr-only">{title}</DialogDescription>
        <ViewerBody title={title} images={images} initialIndex={initialIndex} />
      </DialogContent>
    </Dialog>
  )
}

function ViewerBody({ title, images, initialIndex }: { title: string; images: ViewerImage[]; initialIndex: number }) {
  const { t } = useTranslation()
  const [index, setIndex] = React.useState(initialIndex)
  const [failed, setFailed] = React.useState<ReadonlySet<string>>(new Set())
  const total = images.length
  const current = images[Math.min(index, total - 1)]
  const go = (step: 1 | -1) => setIndex((i) => nextImageIndex(i, step, total))

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowLeft') setIndex((i) => nextImageIndex(i, -1, total))
      else if (e.key === 'ArrowRight') setIndex((i) => nextImageIndex(i, 1, total))
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [total])

  return (
    <>
      <DialogHeader className="shrink-0 pr-8 text-left">
        <DialogTitle>{title}</DialogTitle>
        <p className="text-sm text-muted-foreground tabular-nums" aria-live="polite">
          {total > 0 ? t('imageViewer.counter', { n: Math.min(index, total - 1) + 1, total }) : t('imageViewer.empty')}
        </p>
      </DialogHeader>
      {current ? (
        <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden rounded-lg border border-border bg-muted/40 sm:h-[60dvh] sm:flex-none">
          {failed.has(current.src) ? (
            <span className="flex flex-col items-center gap-2 text-sm text-muted-foreground">
              <ImageOff className="size-6" aria-hidden />
              {t('imageViewer.loadError')}
            </span>
          ) : (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              key={current.src}
              src={current.src}
              alt={current.alt}
              className="max-h-full max-w-full object-contain"
              onError={() => setFailed((prev) => new Set(prev).add(current.src))}
            />
          )}
          {total > 1 ? (
            <>
              <Button
                type="button"
                variant="outline"
                size="icon"
                className="absolute left-2 top-1/2 -translate-y-1/2 rounded-full"
                aria-label={t('imageViewer.previous')}
                onClick={() => go(-1)}
              >
                <ChevronLeft />
              </Button>
              <Button
                type="button"
                variant="outline"
                size="icon"
                className="absolute right-2 top-1/2 -translate-y-1/2 rounded-full"
                aria-label={t('imageViewer.next')}
                onClick={() => go(1)}
              >
                <ChevronRight />
              </Button>
            </>
          ) : null}
        </div>
      ) : null}
      {total > 1 ? (
        <div className="flex shrink-0 gap-2 overflow-x-auto p-1">
          {images.map((image, i) => (
            <button
              key={`${image.src}-${i}`}
              type="button"
              aria-label={t('imageViewer.counter', { n: i + 1, total })}
              aria-current={i === index}
              onClick={() => setIndex(i)}
              className={cn(
                'h-14 w-20 shrink-0 cursor-pointer overflow-hidden rounded-md border border-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50',
                i === index && 'ring-2 ring-primary',
              )}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={image.src} alt="" className="size-full object-cover" />
            </button>
          ))}
        </div>
      ) : null}
    </>
  )
}
