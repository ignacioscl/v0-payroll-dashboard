/** La foto que sigue en el visor (`components/shared/image-viewer.tsx`): da la vuelta en las dos puntas. */
export function nextImageIndex(index: number, step: 1 | -1, total: number): number {
  if (total <= 0) return 0
  return (index + step + total) % total
}
