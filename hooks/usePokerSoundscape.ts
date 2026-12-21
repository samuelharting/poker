'use client'

import { useCallback, useEffect, useRef } from 'react'
import type { TableState } from '@/lib/poker/types'
import {
  DEFAULT_POKER_SOUND_PREFERENCES,
  advancePokerSoundEventCursor,
  createPokerSoundEventCursor,
  normalizePokerSoundPreferences,
  type PokerSoundCueKind,
  type PokerSoundEventCursor,
} from '@/lib/poker/soundscape'
import {
  getTableSoundRoomClaimedAt,
  getTableSoundRoomTheme,
  isTableSoundRoomActive,
  subscribeTableSound,
  subscribeTableSoundRoom,
} from '@/lib/audio/tableSoundBus'
import type { TableSoundDebug, TableSoundEngine } from '@/lib/audio/tableSoundEngine'
import {
  FLAT_TABLE_PAN_WIDTH,
  SHUFFLE_DELAY_SECONDS,
  TABLE_CENTRE_X,
  TABLE_CENTRE_Z,
  getAmbienceMode,
  getRelativeSoundSeat,
  getSeatSoundPosition,
  isHandJustOver,
  planBetBodySound,
  planCueSounds,
  type TableAmbienceMode,
  type TableSoundRequest,
} from '@/lib/audio/tableSoundPlan'
import type { TableSoundKind } from '@/lib/audio/tableSoundSynth'

export interface UsePokerSoundscapeOptions {
  enabled?: boolean
  connected?: boolean
  muted?: boolean
  volume?: number
}

export interface PokerSoundscapeController {
  /** Play a visual-timeline cue immediately; blocked/locked audio is not queued. */
  playCue: (kind: PokerSoundCueKind) => void
}

interface SoundscapeOutputState {
  enabled: boolean
  muted: boolean
  volume: number
}

type SafariWindow = Window & typeof globalThis & {
  webkitAudioContext?: typeof AudioContext
}

/**
 * A 3D scene that has just been built replays the table as it stands (every
 * bet slides out again). Like the first snapshot, that replay is silent.
 */
const ROOM_SETTLE_MS = 1200

interface PokerAudioDebugWindow {
  __pokerAudioDebug?: TableSoundDebug & {
    contextState: () => string
    measure: typeof import('@/lib/audio/tableSoundEngine').measureTableSoundsOffline
  }
}

/**
 * Plays shared, procedural table audio for either rendering mode. The hook has
 * no UI and never creates an AudioContext until a real user gesture unlocks it.
 */
export function usePokerSoundscape(
  state: TableState | undefined,
  yourId: string,
  options: UsePokerSoundscapeOptions = {}
): PokerSoundscapeController {
  const normalizedPreferences = normalizePokerSoundPreferences({
    muted: options.muted ?? DEFAULT_POKER_SOUND_PREFERENCES.muted,
    volume: options.volume ?? DEFAULT_POKER_SOUND_PREFERENCES.volume,
  })
  const outputRef = useRef<SoundscapeOutputState>({
    enabled: (options.enabled ?? true) && (options.connected ?? true),
    ...normalizedPreferences,
  })
  outputRef.current = {
    enabled: (options.enabled ?? true) && (options.connected ?? true),
    ...normalizedPreferences,
  }

  const engineRef = useRef<PokerAudioOutput | null>(null)
  const stateRef = useRef<TableState | undefined>(state)
  stateRef.current = state
  const yourIdRef = useRef(yourId)
  yourIdRef.current = yourId
  const cursorRef = useRef<PokerSoundEventCursor>(createPokerSoundEventCursor())
  const timersRef = useRef<Set<number>>(new Set())
  const reconnectGateRef = useRef<{
    awaitingFreshState: boolean
    staleState: TableState | undefined
  }>({
    awaitingFreshState: false,
    staleState: undefined,
  })

  useEffect(() => {
    const engine = new PokerAudioOutput()
    engineRef.current = engine
    engine.configure(outputRef.current)

    // The 3D room reports its own chips, cards and bodies as they move.
    const stopRoomSounds = subscribeTableSound((kind, delay, x, z, chips, intensity, seconds) => {
      const output = outputRef.current
      if (
        !output.enabled || output.muted || output.volume <= 0 ||
        reconnectGateRef.current.awaitingFreshState ||
        !isTableSoundRoomActive() ||
        performance.now() - getTableSoundRoomClaimedAt() < ROOM_SETTLE_MS
      ) {
        return
      }
      engine.play(kind, delay, x, z, chips, intensity, seconds)
      const body = planBetBodySound(kind, intensity, Math.random())
      // The lean comes with the reach, just before the chips move.
      if (body) engine.play(body, Math.max(0, delay - 0.12), x * 1.5, z * 1.5)
    })
    const syncAmbience = () => engine.setAmbience(getAmbienceMode(isTableSoundRoomActive(), getTableSoundRoomTheme()))
    const stopRoomWatch = subscribeTableSoundRoom(syncAmbience)
    syncAmbience()

    let listeningForUnlock = true
    const stopListeningForUnlock = () => {
      if (!listeningForUnlock) return
      listeningForUnlock = false
      window.removeEventListener('pointerdown', unlock, true)
      window.removeEventListener('keydown', unlock, true)
      window.removeEventListener('touchstart', unlock, true)
    }
    const unlock = () => {
      engine.noteGesture()
      void engine.unlock().then(unlocked => {
        if (unlocked) stopListeningForUnlock()
      })
    }
    const handleVisibilityChange = () => {
      engine.setVisible(document.visibilityState !== 'hidden')
    }

    window.addEventListener('pointerdown', unlock, true)
    window.addEventListener('keydown', unlock, true)
    window.addEventListener('touchstart', unlock, true)
    document.addEventListener('visibilitychange', handleVisibilityChange)
    handleVisibilityChange()

    return () => {
      stopListeningForUnlock()
      stopRoomSounds()
      stopRoomWatch()
      document.removeEventListener('visibilitychange', handleVisibilityChange)
      for (const timer of timersRef.current) window.clearTimeout(timer)
      timersRef.current.clear()
      engine.destroy()
      engineRef.current = null
    }
  }, [])

  useEffect(() => {
    engineRef.current?.configure(outputRef.current)
  }, [options.connected, options.enabled, normalizedPreferences.muted, normalizedPreferences.volume])

  useEffect(() => {
    const connected = options.connected ?? true

    if (!connected) {
      reconnectGateRef.current = {
        awaitingFreshState: true,
        staleState: state,
      }
      for (const timer of timersRef.current) window.clearTimeout(timer)
      timersRef.current.clear()
      return
    }

    const reconnectGate = reconnectGateRef.current
    if (reconnectGate.awaitingFreshState) {
      if (!state || state === reconnectGate.staleState) {
        return
      }

      cursorRef.current = advancePokerSoundEventCursor(
        createPokerSoundEventCursor(),
        state,
        yourId
      ).cursor
      reconnectGateRef.current = {
        awaitingFreshState: false,
        staleState: undefined,
      }
      return
    }

    const handJustOver = isHandJustOver(cursorRef.current.previous, state)
    const frame = advancePokerSoundEventCursor(cursorRef.current, state, yourId)
    cursorRef.current = frame.cursor

    if (frame.events.length === 0 && !handJustOver) {
      return
    }

    const output = outputRef.current
    if (!output.enabled || output.muted || output.volume <= 0) {
      return
    }

    const later = (delayMs: number, run: (engine: PokerAudioOutput) => void) => {
      const timer = window.setTimeout(() => {
        timersRef.current.delete(timer)
        const latestOutput = outputRef.current
        if (!latestOutput.enabled || latestOutput.muted || latestOutput.volume <= 0) {
          return
        }
        if (engineRef.current) run(engineRef.current)
      }, delayMs)
      timersRef.current.add(timer)
    }

    for (const event of frame.events) {
      later(event.delayMs, engine => {
        // Where the acting player sits, relative to you (the 3D room gives real positions itself).
        const seat = getRelativeSoundSeat(stateRef.current, event.playerId, yourIdRef.current)
        const [x, z] = getSeatSoundPosition(seat)
        engine.playCue(event.kind, x, z)
      })
    }
    // The hand is over: once the pot has been pushed, the deck is shuffled for the next one.
    if (handJustOver) {
      later(SHUFFLE_DELAY_SECONDS * 1000, engine => engine.play('shuffle', 0, TABLE_CENTRE_X, TABLE_CENTRE_Z))
    }
  }, [options.connected, state, yourId])

  const playCue = useCallback((kind: PokerSoundCueKind) => {
    const output = outputRef.current
    if (
      reconnectGateRef.current.awaitingFreshState ||
      !output.enabled ||
      output.muted ||
      output.volume <= 0
    ) {
      return
    }
    engineRef.current?.playCue(kind)
  }, [])

  return { playCue }
}

/**
 * Owns the page's one AudioContext (created on the first user gesture, as
 * browsers require) and the table sound engine built on it.
 */
class PokerAudioOutput {
  private context: AudioContext | null = null
  private engine: TableSoundEngine | null = null
  private unlocked = false
  /** The player has touched the page: unmuting later may start the sound at once. */
  private hasGesture = false
  private visible = true
  private ambience: TableAmbienceMode = 'room'
  private output: SoundscapeOutputState = {
    enabled: true,
    ...DEFAULT_POKER_SOUND_PREFERENCES,
  }

  configure(output: SoundscapeOutputState): void {
    this.output = {
      enabled: output.enabled,
      ...normalizePokerSoundPreferences(output),
    }
    if (!this.unlocked && this.hasGesture && this.isAudible()) void this.unlock()
    this.applyOutput()
  }

  noteGesture(): void {
    this.hasGesture = true
  }

  setVisible(visible: boolean): void {
    this.visible = visible
    this.applyOutput()
  }

  setAmbience(mode: TableAmbienceMode): void {
    this.ambience = mode
    this.applyOutput()
  }

  async unlock(): Promise<boolean> {
    // Muted (the default): no AudioContext, no room reverb to build (about
    // 190 ms on the first tap) and no synth download until it can be heard.
    if (!this.isAudible()) return false
    const context = this.ensureContext()
    if (!context) return false

    try {
      if (context.state === 'suspended') {
        await context.resume()
      }
      await this.ensureEngine(context)
      if (this.context !== context) return false
      this.unlocked = context.state === 'running'
      this.applyOutput()
      return this.unlocked
    } catch {
      return false
    }
  }

  /** A game cue (snapshot-derived or from a visual timeline), from the seat at (x, z). */
  playCue(kind: PokerSoundCueKind, x = 0, z = 0): void {
    if (!this.canPlay()) return
    const roomVoiced = isTableSoundRoomActive()
    const requests: TableSoundRequest[] = planCueSounds(kind, x, z, roomVoiced)
    for (const request of requests) {
      this.engine?.play(
        request.kind,
        request.delay,
        request.x,
        request.z,
        request.chips ?? 0,
        request.intensity ?? 0,
        request.seconds ?? 0,
        roomVoiced ? 1 : FLAT_TABLE_PAN_WIDTH
      )
    }
  }

  /** One sound at a world position (see lib/audio/tableSoundBus.ts). */
  play(kind: TableSoundKind, delay = 0, x = 0, z = 0, chips = 0, intensity = 0, seconds = 0): void {
    if (!this.canPlay()) return
    this.engine?.play(kind, delay, x, z, chips, intensity, seconds)
  }

  destroy(): void {
    const context = this.context
    this.engine?.dispose()
    this.engine = null
    this.context = null
    this.unlocked = false
    if (process.env.NODE_ENV !== 'production' && typeof window !== 'undefined') {
      delete (window as PokerAudioDebugWindow).__pokerAudioDebug
    }
    if (context && context.state !== 'closed') {
      void context.close().catch(() => {})
    }
  }

  private canPlay(): boolean {
    return Boolean(
      this.context &&
      this.engine &&
      this.unlocked &&
      this.context.state === 'running' &&
      this.isAudible()
    )
  }

  private ensureContext(): AudioContext | null {
    if (this.context) return this.context
    if (typeof window === 'undefined') return null

    const AudioContextConstructor = window.AudioContext ??
      (window as SafariWindow).webkitAudioContext
    if (!AudioContextConstructor) return null

    try {
      const context = new AudioContextConstructor()
      this.context = context
      return context
    } catch {
      return null
    }
  }

  /** The synth and mix bus are their own chunk. */
  private async ensureEngine(context: AudioContext): Promise<void> {
    if (this.engine) return
    const { TableSoundEngine, measureTableSoundsOffline } = await import('@/lib/audio/tableSoundEngine')
    if (this.engine || this.context !== context) return
    const engine = new TableSoundEngine(context)
    this.engine = engine
    if (process.env.NODE_ENV !== 'production') {
      // Development-only: what has been played, and an offline render of every sound.
      ;(window as PokerAudioDebugWindow).__pokerAudioDebug = Object.assign(engine.debug, {
        contextState: () => context.state,
        measure: measureTableSoundsOffline,
      })
    }
  }

  private isAudible(): boolean {
    return this.output.enabled && !this.output.muted && this.output.volume > 0 && this.visible
  }

  private applyOutput(): void {
    if (!this.engine) return
    const audible = this.isAudible()
    this.engine.setMasterVolume(audible ? this.output.volume : 0)
    // Loops only run while they can be heard.
    this.engine.setAmbience(audible && this.unlocked ? this.ambience : 'off')
  }
}
