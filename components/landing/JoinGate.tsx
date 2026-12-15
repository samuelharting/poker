'use client'

import Link from 'next/link'
import type { PlayerProfile } from '@/lib/profile'
import { JoinForm } from './JoinForm'
import { TablePreview } from './TablePreview'
import '@/app/styles/landing.css'

/**
 * Shown when someone opens a table link on a device that has no name saved
 * yet. Same look as the landing page, one step: type a name, enter.
 */
export function JoinGate({ onJoin }: { onJoin: (profile: PlayerProfile) => void }) {
  return (
    <main className="lp lp-is-gate">
      <div className="lp-page">
        <section className="lp-gate" aria-labelledby="gate-title">
          <TablePreview compact />
          <p className="lp-brand">Poker Night</p>
          <h1 id="gate-title" className="lp-gate-title">Take your seat</h1>
          <p className="lp-lead">Pick a name and you are in.</p>
          <JoinForm submitLabel="Enter room" rememberSaved={false} onJoin={onJoin} />
        </section>
        <footer className="lp-foot">
          <p className="lp-fine">
            Play money. No sign-up. <Link href="/" className="lp-link">Home</Link>
          </p>
        </footer>
      </div>
    </main>
  )
}
