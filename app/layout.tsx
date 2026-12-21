import type { Metadata, Viewport } from 'next'
import { Bitter, Plus_Jakarta_Sans, Unbounded } from 'next/font/google'
import './styles/tokens.css'
import './globals.css'
import './styles/base.css'
import './poker-polish.css'
// The table's own stylesheets load with the room (app/table-styles.ts), not here:
// the landing page only needs the base layers above.

// Not preloaded here: the landing's first view is a picture, and asks for its one
// font by itself. The room preloads all three (app/room/[code]/layout.tsx; keep
// the options the same, so both name the same files).
const jakarta = Plus_Jakarta_Sans({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700', '800'],
  variable: '--font-jakarta',
  display: 'swap',
  preload: false,
})

const unbounded = Unbounded({
  subsets: ['latin'],
  weight: ['500', '600', '700', '800'],
  variable: '--font-unbounded',
  display: 'swap',
  preload: false,
})

// Card indices: a heavy slab serif, drawn slightly condensed (cards-real.css), like a printed deck.
const cardIndex = Bitter({
  subsets: ['latin'],
  weight: ['800'],
  variable: '--font-card',
  display: 'swap',
  preload: false,
})

export const metadata: Metadata = {
  title: 'Poker Night',
  description: 'Multiplayer Texas Hold\'em poker',
  icons: {
    icon: '/icon.svg',
  },
}

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: '#0a1112',
}

export default function RootLayout({
  children,
}: {
  children: React.ReactNode
}) {
  return (
    <html lang="en" suppressHydrationWarning className={`${jakarta.variable} ${unbounded.variable} ${cardIndex.variable}`}>
      <body>{children}</body>
    </html>
  )
}
