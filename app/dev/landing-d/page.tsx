import { notFound } from 'next/navigation'
import { fetchTableStatus } from '@/lib/tableStatus'
import LandingD from './LandingD'

export const metadata = { title: 'Landing D preview' }
export const dynamic = 'force-dynamic'

/** The server's read of the table, so the first paint already has the right button. Never holds the page long. */
const SERVER_STATUS_TIMEOUT_MS = 1200

/** Dev-only landing page idea D: a live 3D view of the back room behind a glass join panel. */
export default async function LandingDDevPage({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  if (process.env.NODE_ENV === 'production') notFound()
  // ?status=client skips the server read (to preview the browser-only states).
  const { status } = await searchParams
  const initialStatus = status === 'client'
    ? undefined
    : await fetchTableStatus(AbortSignal.timeout(SERVER_STATUS_TIMEOUT_MS))
  return <LandingD initialStatus={initialStatus} />
}
