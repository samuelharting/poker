import { notFound } from 'next/navigation'
import LandingD from './LandingD'

export const metadata = { title: 'Landing D preview' }
export const dynamic = 'force-dynamic'

/** Dev-only landing page idea D: a live 3D view of the back room behind a glass join panel. */
export default async function LandingDDevPage() {
  if (process.env.NODE_ENV === 'production') notFound()
  return <LandingD />
}
