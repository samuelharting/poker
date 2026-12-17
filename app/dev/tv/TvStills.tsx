'use client'

import { useEffect, useRef } from 'react'
import { IDENT_SECONDS, paintTvFrame, shuffledIndex, TV_CANVAS, type TvMode } from '@/components/three/roomTvScreen'
import { TV_CHANNEL, TV_HEADLINES, TV_SCHEDULE, TV_SCREENSAVER_TEXT, TV_TICKER } from '@/lib/tvNews'

type Still = { key: string; title: string; detail: string; mode: TvMode; t: number }

function stills(): Still[] {
  const list: Still[] = [
    { key: 'ident', title: 'Channel ident', detail: `${TV_CHANNEL.fullName} / ${TV_CHANNEL.slogan}`, mode: 'news', t: 1.2 },
  ]
  const count = TV_HEADLINES.length
  for (let slot = 0; slot < count; slot += 1) {
    const headline = TV_HEADLINES[shuffledIndex(slot, count)]!
    list.push({
      key: `story-${slot}`,
      title: `${slot + 1}. ${headline.tag}`,
      detail: `${headline.text}  (background: ${headline.scene})`,
      mode: 'news',
      t: IDENT_SECONDS + slot * TV_SCHEDULE.headlineSeconds + 5,
    })
  }
  list.push({ key: 'nosignal', title: 'No signal screensaver', detail: `Logo: ${TV_SCREENSAVER_TEXT}`, mode: 'nosignal', t: 4 })
  return list
}

function StillCanvas({ mode, t }: { mode: TvMode; t: number }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const ctx = ref.current?.getContext('2d')
    if (ctx) paintTvFrame(ctx, t, mode)
  }, [mode, t])
  return <canvas ref={ref} width={TV_CANVAS.width} height={TV_CANVAS.height} style={{ width: '100%', display: 'block', borderRadius: 4 }} />
}

/** Every screen the TV can show, as stills, plus the ticker lines. */
export default function TvStills() {
  return (
    <section style={{ marginTop: 32 }}>
      <h2 style={{ fontSize: 18, margin: '0 0 12px' }}>Everything on the TV (edit in lib/tvNews.ts)</h2>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(420px, 1fr))', gap: 16 }}>
        {stills().map(still => (
          <figure key={still.key} style={{ margin: 0, background: '#0b0b0c', padding: 10, borderRadius: 8 }}>
            <StillCanvas mode={still.mode} t={still.t} />
            <figcaption style={{ marginTop: 8, fontSize: 13, lineHeight: 1.4 }}>
              <strong>{still.title}</strong>
              <br />
              <span style={{ opacity: 0.7 }}>{still.detail}</span>
            </figcaption>
          </figure>
        ))}
      </div>
      <h2 style={{ fontSize: 18, margin: '28px 0 8px' }}>Ticker lines (scroll along the bottom)</h2>
      <ol style={{ margin: 0, paddingLeft: 22, lineHeight: 1.7 }}>
        {TV_TICKER.map(line => (
          <li key={line}>{line}</li>
        ))}
      </ol>
    </section>
  )
}
