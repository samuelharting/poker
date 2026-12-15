import type { Metadata, Viewport } from 'next'
import { Bitter, Plus_Jakarta_Sans, Unbounded } from 'next/font/google'
import './styles/tokens.css'
import './globals.css'
import './styles/base.css'
import './poker-polish.css'
import './styles/table-3d.css'
import './styles/hud-desktop.css'
import './styles/panels.css'
import './styles/table-2d.css'
import './styles/drinks.css'
import './styles/pranks.css'
import './styles/fun.css'
import './styles/companion.css'
import './styles/cards.css'
import './styles/card-peek.css'
import './styles/hand-odds.css'
import './styles/spectator.css'
import './styles/ui-pass.css'
import './styles/sticky-note.css'
import './styles/table-pokernow.css'
import './styles/table-gifs.css'
import './styles/action-area.css'
import './styles/calm-ui.css'
import './styles/settings-menu.css'
import './styles/pokernow-round2.css'
import './styles/pokernow-round8.css'
import './styles/cards-real.css'
import './styles/run-it-twice.css'
// Phone calm: quiets the 2D table on phones and tablets. Keep it last.
import './styles/phone-calm.css'

const jakarta = Plus_Jakarta_Sans({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700', '800'],
  variable: '--font-jakarta',
  display: 'swap',
})

const unbounded = Unbounded({
  subsets: ['latin'],
  weight: ['500', '600', '700', '800'],
  variable: '--font-unbounded',
  display: 'swap',
})

// Card indices: a heavy slab serif, drawn slightly condensed (cards-real.css), like a printed deck.
const cardIndex = Bitter({
  subsets: ['latin'],
  weight: ['800'],
  variable: '--font-card',
  display: 'swap',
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
    <html lang="en" className={`${jakarta.variable} ${unbounded.variable} ${cardIndex.variable}`}>
      <body>{children}</body>
    </html>
  )
}
