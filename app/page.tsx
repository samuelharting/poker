'use client'

import { useCallback, useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { TABLE_ROOM_CODE } from '@/lib/roomCode'
import { JoinForm } from '@/components/landing/JoinForm'
import { TableStatusLine, useTableStatus } from '@/components/landing/TableStatusLine'
import { hasGameToJoin, requestStartNewGame, startNewGameNeedsConfirm } from '@/lib/tableStatus'
import { TablePreview } from '@/components/landing/TablePreview'
// Card look for the hero's two cards (TablePreview), always right before
// landing.css so landing.css overrides it whichever page loads the pair first.
import '@/app/styles/landing-cards.css'
import '@/app/styles/landing.css'

const ROOM_PATH = `/room/${TABLE_ROOM_CODE}`

export default function LandingPage() {
  const router = useRouter()
  const [inviteStatus, setInviteStatus] = useState('')

  useEffect(() => {
    // Warm the table route so the tap on the button goes straight in.
    router.prefetch(ROOM_PATH)
  }, [router])

  const handleJoin = useCallback(() => {
    router.push(ROOM_PATH)
  }, [router])
  const tableStatus = useTableStatus()
  const gameToJoin = hasGameToJoin(tableStatus)
  const handleStartNew = useCallback(() => {
    requestStartNewGame(TABLE_ROOM_CODE)
    router.push(ROOM_PATH)
  }, [router])

  const handleInvite = useCallback(async () => {
    const url = window.location.origin + '/'
    const canShare = typeof navigator.share === 'function' && window.matchMedia?.('(pointer: coarse)').matches
    try {
      if (canShare) {
        await navigator.share({ title: 'Poker Night', text: 'Pull up a seat at Poker Night.', url })
        return
      }
      await navigator.clipboard.writeText(url)
      setInviteStatus('Link copied')
    } catch (error) {
      // Share sheet closed: nothing to say. No clipboard access: show the link instead.
      if (error instanceof Error && error.name === 'AbortError') return
      setInviteStatus(url)
    }
    window.setTimeout(() => setInviteStatus(''), 4000)
  }, [])

  return (
    <main className="lp">
      <div className="lp-page">
        <section className="lp-hero" aria-labelledby="lp-title">
          <TablePreview />

          <div className="lp-copy">
            <h1 id="lp-title" className="lp-title">Poker Night</h1>
            <p className="lp-lead">
              Texas Hold&apos;em for the crew. One table, play money, up to 8 seats.
            </p>

            <TableStatusLine status={tableStatus} />
            <JoinForm
              submitLabel={gameToJoin ? 'Join game' : 'Take a seat'}
              savedLabel={gameToJoin ? name => `Join game as ${name}` : undefined}
              onJoin={handleJoin}
              startNew={gameToJoin
                ? { needsConfirm: startNewGameNeedsConfirm(tableStatus), onStartNew: handleStartNew }
                : undefined}
            />

            <div className="lp-secondary">
              <button type="button" className="lp-link" onClick={handleInvite}>
                Invite a friend
              </button>
              <span className="lp-invite-status" role="status" aria-live="polite">
                {inviteStatus}
              </span>
            </div>
          </div>
        </section>

        <footer className="lp-foot">
          <details className="lp-about">
            <summary>How it works</summary>
            <ul>
              <li>Pick a name and you take the next open seat. If all 8 are taken, you watch until one opens.</li>
              <li>On a computer the table is a 3D room. On phones and tablets it is a flat table.</li>
              <li>The leaderboard, settle-up and table options are in the table menu: Options on a phone, Settings on a computer.</li>
              <li>Chips are play money. There is no account and nothing to install.</li>
            </ul>
          </details>
          <p className="lp-fine">Free. No sign-up.</p>
        </footer>
      </div>
    </main>
  )
}
