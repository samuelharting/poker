import type { SeatState } from '@/lib/tableStatus'

/** Longest name drawn in full, as on the live room's tags (landingRuntime.ts). */
const NAME_MAX_CHARS = 14

/**
 * The still picture's chairs, clickable before (or without) the 3D room. Each
 * spot sits over its chair in the picture (places in landing-d.css), looks and
 * reads like the live room's own, and steps aside once that room is up.
 * Pointer and touch only: keyboards get the button list.
 */
export function SeatSpots({ seats, names, leaving, onPick }: {
  /** Null while the table is still being asked: every chair can be picked, the server seats you nearby if it was taken. */
  seats: readonly SeatState[] | null
  names?: readonly (string | null)[]
  /** The live room is fading in with its own chairs and names. */
  leaving: boolean
  onPick?: (seat: number) => void
}) {
  return (
    <div className="ld-spots" data-leaving={leaving ? 'true' : undefined} aria-hidden="true">
      {Array.from({ length: 8 }, (_, seat) => {
        const open = !seats || seats[seat] === 'open'
        const name = open ? '' : (names?.[seat] ?? '').trim()
        return (
          <div key={seat} className="ld-spot" data-place={seat}>
            {open && !leaving && onPick && (
              <div className="ld-spot-hit" data-seat-spot={seat} data-scene-ui onClick={() => onPick(seat)}>
                <span className="ld-spot-tag">Sit here</span>
              </div>
            )}
            {name && <span className="ld-spot-name" title={name}>{name.length > NAME_MAX_CHARS ? `${name.slice(0, NAME_MAX_CHARS - 1)}…` : name}</span>}
          </div>
        )
      })}
    </div>
  )
}
