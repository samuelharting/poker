# Swap plan: Landing D becomes the page at /

Written 2026-12-17. Re-read `app/page.tsx` right before the swap, because another agent was editing `app/` when this was written.

## What Landing D is now

- The page is the full-screen 3D back room. The neon sign in the room is the title.
- There is a hidden `<h1>Poker Night</h1>` for screen readers and SEO.
- Click or tap an open chair. A small name prompt opens, already filled in if a name is saved. Enter or the arrow sits you in that chair. Esc or the X cancels.
- Keyboard users: Tab shows a "Pick a chair" row of seat buttons.
- Fallback card: a name field and a "Take a seat" button. It shows when the 3D is off, the 3D fails, the device is weak, or no chair can be picked. When the table is full it says "Watch the game". When the server is unreachable it says so.
- Removed on purpose: the panel, the mini map, the status lines, Start new game, Invite, the settings and mute buttons, and the visible title and subtitle.

## 1. Move the files

Move these out of `app/dev/landing-d/` into a real home, for example `components/landing-d/`:

- `LandingD.tsx`
- `landing-d.css`
- `scene/`, `environment/` and `props/` (these belong to the scene agent)

Leave `props-test/` and this file behind. Then fix the relative imports (`./scene/LandingScene`, `./landing-d.css`).

## 2. Replace `app/page.tsx`

Make it a server component, the same way `app/dev/landing-d/page.tsx` is now:

```tsx
import { fetchTableStatus } from '@/lib/tableStatus'
import LandingD from '@/components/landing-d/LandingD'

export const dynamic = 'force-dynamic'

export default async function Home() {
  const initialStatus = await fetchTableStatus(AbortSignal.timeout(1200))
  return <LandingD initialStatus={initialStatus} />
}
```

Do not copy these from the dev page:

- the `notFound()` production gate
- the `?status=client` switch, which is dev only
- `metadata = { title: 'Landing D preview' }`, because the root layout's "Poker Night" title should win

If the real page has a server-side status read by swap time, keep that code and pass its result as `initialStatus`.

What the current `app/page.tsx` does, and where it went:

- Prefetch of `/room/1`: kept.
- Table status: read on the server, then read again in the browser. A failed read shows at once; a read that hangs gives up after 6 s.
- Saved name and "Change name": the chair prompt is filled in with the saved name, and you can edit it there. The fallback card has a "Not Sam?" link.
- Start new game: **removed** with the panel. It is still in the room's own menu. Ask the owner if / needs it back.
- Invite a friend: **removed** (owner decision).
- "How it works": removed (owner decision).

## 3. Joining by chair

- `requestSeat()` in `lib/tableStatus.ts` puts the chosen chair in sessionStorage.
- `hooks/useRoom.ts` reads it once with `takeSeatRequest()` and sends `{ type: 'seat_me', seatIndex }`. If that chair was taken in the meantime, the server falls back to any open seat.
- The status endpoint now returns `seats: ('open' | 'taken' | 'bot')[]` (`getPublicStatus` in `partykit/room.ts`). The field is optional, so old servers still work: LandingD then treats the first `seated` chairs as taken.
- **Run `wrangler deploy` for PartyKit before the swap goes live.** Without it, prod has no per-seat data.

## 4. CSS

- `app/dev/layout.tsx` imports `app/table-styles.ts`; / does not.
- `landing-d.css` is self-contained. It needs no table CSS, no `table-base.css` and no `landing.css`, and it styles `.entry-error` itself.
- `landing.css` and `landing-cards.css` are no longer loaded by /. The room's name gate (`JoinGate`) still loads them.

## 5. Files that stay

- `JoinGate` is the name gate on a shared table link. It still uses `JoinForm`, `TableStatusLine`, `useTableStatus`, `TablePreview`, `landing.css` and `landing-cards.css`, so keep all of them.

These can go once the owner agrees:

- `app/dev/landing-a`, `app/dev/landing-b` and `app/dev/landing-c`
- the rules in `landing.css` that only the old / used (`.lp-hero`, `.lp-lead`, `.lp-about`, `.lp-secondary`). Check `JoinGate` first.

## 6. Tests to update

- `tests/landing-join.test.tsx`: the first test renders `app/page.tsx` and checks the old page (two `<img>` stills, `lp-primary`, "Take a seat", "How it works").
  - Rewrite it for LandingD: exactly one `<h1>Poker Night</h1>` and no `<canvas>` in the server markup (the 3D is client only).
  - Add `LandingD.tsx` to `COPY_FILES` (the no em dash, no emoji check).
- `e2e/landing.spec.ts` and `e2e/helpers.ts` use the label "Your nickname" and the buttons "Take a seat", "Join game", "Sit down as X" and "Change name". None of these exist on / now. Ways in for tests:
  - `/?scene=still` shows the fallback card ("Your name" and "Take a seat", or "Take a seat as X" with "Not X?").
  - With 3D on, press Tab and click a `nav[aria-label="Open chairs"]` button, then type in the prompt and press Enter.
- `.entry-error` is still on the error text.
- `tests/table-status.test.ts` and `tests/room-idle-reset.test.ts` already cover `seats`, `requestSeat`, `takeSeatRequest` and `seatStates`.

## 7. Check after the swap

- `npx tsc --noEmit`, vitest and the e2e landing spec all pass.
- Look at / at 1440x900, 1024x768, 768x1024, 390x844 and 375x667, with 3D on and with `?scene=still`.
- The 3D chunk starts loading one frame after hydration. No WebGL probe runs before it.
