'use client'

import { useEffect, useRef, useState } from 'react'
import TvStills from './TvStills'
import { paintTvFrame, TV_CANVAS, tvModeAt, type TvMode } from '@/components/three/roomTvScreen'

const MODES: { id: TvMode | null; label: string }[] = [
  { id: null, label: 'Auto (like the room)' },
  { id: 'news', label: 'News' },
  { id: 'nosignal', label: 'No signal' },
]

/** Paints the TV at the room's rate (8 per second), scaled up big. */
export default function TvPreview() {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [force, setForce] = useState<TvMode | null>(null)
  const [status, setStatus] = useState('')

  useEffect(() => {
    const param = new URLSearchParams(window.location.search).get('mode')
    if (param === 'news' || param === 'nosignal') setForce(param)
  }, [])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')!
    const start = performance.now()
    const id = window.setInterval(() => {
      const t = (performance.now() - start) / 1000
      paintTvFrame(ctx, t, force)
      const auto = tvModeAt(t)
      setStatus(force ? `${force} (pinned), ${t.toFixed(0)} s` : `${auto.mode}, ${auto.local.toFixed(0)} s into it`)
    }, 125)
    return () => window.clearInterval(id)
  }, [force])

  return (
    <main style={{ minHeight: '100vh', background: '#15120f', color: '#ddd', fontFamily: 'Arial, sans-serif', padding: 24 }}>
      <div style={{ display: 'flex', gap: 8, marginBottom: 12, alignItems: 'center' }}>
        {MODES.map(mode => (
          <button
            key={mode.label}
            onClick={() => setForce(mode.id)}
            style={{
              padding: '6px 12px',
              background: force === mode.id ? '#c8102e' : '#333',
              color: '#fff',
              border: 0,
              borderRadius: 4,
              cursor: 'pointer',
            }}
          >
            {mode.label}
          </button>
        ))}
        <span data-tv-status style={{ marginLeft: 12, opacity: 0.7 }}>{status}</span>
      </div>
      <div style={{ background: '#0b0b0c', padding: 18, borderRadius: 10, display: 'inline-block', boxShadow: '0 0 80px rgba(90,127,208,0.25)' }}>
        <canvas
          ref={canvasRef}
          width={TV_CANVAS.width}
          height={TV_CANVAS.height}
          style={{ width: 'min(90vw, 1280px)', aspectRatio: '16 / 9', display: 'block' }}
        />
      </div>
      <p style={{ opacity: 0.6, marginTop: 12 }}>Edit the words in lib/tvNews.ts. The page reloads on save.</p>
      <TvStills />
    </main>
  )
}
