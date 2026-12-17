import { fetchTableStatus } from '@/lib/tableStatus'
import LandingD from '@/components/landing-d/LandingD'

export const dynamic = 'force-dynamic'

/** The server's read of the table, so the first paint already knows which chairs are open. Never holds the page long. */
const SERVER_STATUS_TIMEOUT_MS = 1200

/** Home: the full-screen 3D back room. Click an open chair to sit down. */
export default async function Home() {
  const initialStatus = await fetchTableStatus(AbortSignal.timeout(SERVER_STATUS_TIMEOUT_MS))
  return <LandingD initialStatus={initialStatus} />
}
