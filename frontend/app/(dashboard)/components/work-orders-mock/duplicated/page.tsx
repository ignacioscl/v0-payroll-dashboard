import { notFound } from 'next/navigation'

/** Maqueta de Work Orders: solo en desarrollo (ver `work-orders-mock/layout.tsx`). */
export default async function DuplicatedScreenPage() {
  if (process.env.NODE_ENV === 'development') {
    const { DuplicatedScreen } = await import('../other-screens')
    return <DuplicatedScreen />
  } else {
    notFound()
  }
}
