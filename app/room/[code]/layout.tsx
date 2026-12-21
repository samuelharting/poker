import { Bitter, Plus_Jakarta_Sans, Unbounded } from 'next/font/google'
import '../../table-styles'

// The root layout's three fonts again, preloaded for the table only. Same options
// as there, so these are the same files and family names.
const jakarta = Plus_Jakarta_Sans({ subsets: ['latin'], weight: ['400', '500', '600', '700', '800'], variable: '--font-jakarta', display: 'swap' })
const unbounded = Unbounded({ subsets: ['latin'], weight: ['500', '600', '700', '800'], variable: '--font-unbounded', display: 'swap' })
const cardIndex = Bitter({ subsets: ['latin'], weight: ['800'], variable: '--font-card', display: 'swap' })

// The root layout sets the variables; naming them here keeps the preloads in the build.
void [jakarta, unbounded, cardIndex]

export default function RoomLayout({ children }: { children: React.ReactNode }) {
  return children
}
