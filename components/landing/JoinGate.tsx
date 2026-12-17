'use client'

import Link from 'next/link'
import type { PlayerProfile } from '@/lib/profile'
import { JoinForm } from './JoinForm'
import { TableStatusLine, useTableStatus } from './TableStatusLine'
import { hasGameToJoin, requestStartNewGame, startNewGameNeedsConfirm } from '@/lib/tableStatus'
import { TABLE_ROOM_CODE } from '@/lib/roomCode'
import { TablePreview } from './TablePreview'
// Card look for the hero's two cards (TablePreview), always right before
// landing.css so landing.css overrides it whichever page loads the pair first.
import '@/app/styles/landing-cards.css'
import '@/app/styles/landing.css'

/**
 * Shown when someone opens a table link on a device that has no name saved
 * yet. Same look as the landing page, one step: type a name, enter.
 */
export function JoinGate({
  onJoin,
  roomCode = TABLE_ROOM_CODE,
}: {
  onJoin: (profile: PlayerProfile) => void
  roomCode?: string
}) {
  const tableStatus = useTableStatus()
  // The status line and the two choices are about the one real table.
  const isMainTable = roomCode.toLowerCase() === TABLE_ROOM_CODE.toLowerCase()
  const gameToJoin = isMainTable && hasGameToJoin(tableStatus)
  return (
    <main className="lp lp-is-gate">
      <div className="lp-page">
        <section className="lp-gate" aria-labelledby="gate-title">
          <TablePreview compact />
          <p className="lp-brand">Poker Night</p>
          <h1 id="gate-title" className="lp-gate-title">Take your seat</h1>
          <p className="lp-lead">Pick a name and you are in.</p>
          {isMainTable && <TableStatusLine status={tableStatus} />}
          <JoinForm
            // Stays "Enter room" (the join choice) even with a game going: the
            // e2e helpers and scripts look for that name.
            submitLabel="Enter room"
            rememberSaved={false}
            onJoin={onJoin}
            startNew={gameToJoin
              ? {
                needsConfirm: startNewGameNeedsConfirm(tableStatus),
                onStartNew: profile => {
                  requestStartNewGame(roomCode)
                  onJoin(profile)
                },
              }
              : undefined}
          />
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
