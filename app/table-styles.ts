/**
 * Every stylesheet of the poker table, in cascade order. Imported by the room
 * layout (and the dev pages), so it always lands after the base layers in
 * app/layout.tsx (tokens, globals, base, poker-polish) and the landing page
 * never downloads it. Order matters: later files override earlier ones.
 */
// Table-only rules split out of the root layout's globals and polish sheets (they kept
// their order). First, so they sit where those two files used to sit.
import './styles/table-base.css'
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
import './styles/split-pot.css'
// Big moments: runout edge dim, swing and rare-hand callouts, card glint.
import './styles/big-moments.css'
// How the table UI moves (one motion token set). Its few !important rules beat
// older loops; phone calm still comes after it and keeps the last word.
import './styles/motion.css'
// Phone calm: quiets the 2D table on phones and tablets. Keep it last.
import './styles/phone-calm.css'

export {}
