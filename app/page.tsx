import LandingD from '@/components/landing-d/LandingD'
import { landingFirstScript } from '@/components/landing-d/stillPlacement'
import { getTableStatusUrl } from '@/lib/tableStatus'

/**
 * Home: the full-screen back room. Click an open chair to sit down. The HTML is
 * the same for everyone, so it is built once and served from the cache; who is
 * sitting where is asked by its first script, straight from the browser.
 */
export default function Home() {
  return (
    <>
      <script dangerouslySetInnerHTML={{ __html: landingFirstScript(getTableStatusUrl()) }} />
      <LandingD />
    </>
  )
}
