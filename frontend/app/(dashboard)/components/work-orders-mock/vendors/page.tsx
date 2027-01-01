import { notFound } from 'next/navigation'

/** Maqueta de Work Orders: solo en desarrollo (ver `work-orders-mock/layout.tsx`). */
export default async function VendorsScreenPage() {
  if (process.env.NODE_ENV === 'development') {
    const { VendorsScreen } = await import('../other-screens')
    return <VendorsScreen />
  } else {
    notFound()
  }
}
