/**
 * Where the still picture sits, so the live 3D room can fade in over it with
 * nothing moving. On wide screens the live camera never changes place, only
 * its window (scene/landingShot.ts), so one picture shot through a wider
 * window lines up at every size: it only has to be scaled and shifted.
 *
 * No three.js here: this runs before the first paint (app/page.tsx puts the
 * script below in the HTML). Numbers are camera tangents; if the camera,
 * chairs, sign or TV move, tests/landing-still.test.ts fails. Then update them
 * and shoot new stills with scripts/capture-landing-still.mjs.
 */

/** The window the wide still was shot through: this far to each side, and up and down. */
export const STILL_WINDOW = { x: 1, y: 0.5 } as const

/** The live framing's own limits, from landingShot.ts. */
export const STILL_FRAME = { top: 0.4383048, bottom: -0.164606, card: -0.211833, chairs: 0.645846, tv: 0.650824 } as const

export interface StillPlacement { width: number; left: number; top: number }

/** Self-contained on purpose: its source is also sent to the page as text (STILL_SCRIPT). */
export function placeStill(
  width: number,
  height: number,
  frame: { top: number; bottom: number; card: number; chairs: number; tv: number },
  picture: { x: number; y: number },
): StillPlacement {
  const aspect = width / Math.max(1, height)
  const margin = Math.min(0.3, 150 / Math.max(1, height))
  let top = frame.top
  let bottom = Math.min(frame.bottom, (frame.card - margin * top) / (1 - margin))
  const grow = (2 * (aspect > 1.2 ? frame.tv : frame.chairs)) / aspect - (top - bottom)
  if (grow > 0) {
    top += grow * 0.4
    bottom -= grow * 0.6
  }
  // Pixels per tangent; never so few that the picture ends inside the screen.
  const scale = Math.max(height / (top - bottom), width / (2 * picture.x), height / (2 * picture.y))
  const offset = Math.min(0, Math.max(height - 2 * picture.y * scale, (top - picture.y) * scale))
  return { width: 2 * picture.x * scale, left: width / 2 - picture.x * scale, top: offset }
}

/** Puts the picture (and the chairs' tap spots, which share its box) in place. */
export function applyStillPlacement() {
  const { width, left, top } = placeStill(window.innerWidth, window.innerHeight, STILL_FRAME, STILL_WINDOW)
  const style = document.documentElement.style
  style.setProperty('--ld-still-w', `${width}px`)
  style.setProperty('--ld-still-x', `${left}px`)
  style.setProperty('--ld-still-y', `${top}px`)
}

declare global {
  interface Window {
    /** The table status, asked for by the page's first script (null once used). */
    __ldStatus?: Promise<unknown> | null
    /** A chair tapped before the page was ready for it. */
    __ldSeat?: string | null
  }
}

/**
 * The page's first script: places the still before it is painted, asks the
 * game server which chairs are open while the page's code is still
 * downloading, and remembers a chair tapped before that code arrived.
 */
export function landingFirstScript(statusUrl: string) {
  return [
    `var p=(${placeStill.toString()})(innerWidth,innerHeight,${JSON.stringify(STILL_FRAME)},${JSON.stringify(STILL_WINDOW)}),s=document.documentElement.style`,
    `s.setProperty('--ld-still-w',p.width+'px');s.setProperty('--ld-still-x',p.left+'px');s.setProperty('--ld-still-y',p.top+'px')`,
    `window.__ldStatus=fetch(${JSON.stringify(statusUrl)},{cache:'no-store'}).then(function(r){return r.ok?r.json():null}).catch(function(){return null})`,
    // On the window, on the way down: React swallows clicks on a page it has not finished starting.
    `addEventListener('click',function(e){var t=e.target.closest&&e.target.closest('[data-seat-spot]');if(t&&window.__ldSeat!==null)window.__ldSeat=t.getAttribute('data-seat-spot')},true)`,
  ].map(line => `${line};`).join('').replace(/^/, '(function(){').concat('})()').replace(/</g, '\\u003c')
}
