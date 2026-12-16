import { notFound } from 'next/navigation'
import TvPreview from './TvPreview'

export const metadata = { title: 'TV preview' }
export const dynamic = 'force-dynamic'

/** Dev-only big live view of the basement TV, plus every screen it can show (`?mode=news|nosignal` pins a mode). */
export default async function TvDevPage() {
  if (process.env.NODE_ENV === 'production') notFound()
  return <TvPreview />
}
