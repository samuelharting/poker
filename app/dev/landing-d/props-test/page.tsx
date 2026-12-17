import { notFound } from 'next/navigation'
import PropsTest from './PropsTest'

export const metadata = { title: 'Landing D props test' }
export const dynamic = 'force-dynamic'

/** Throwaway dev route: renders every landing-d prop in one lit test scene. */
export default async function LandingDPropsTestPage() {
  if (process.env.NODE_ENV === 'production') notFound()
  return <PropsTest />
}
