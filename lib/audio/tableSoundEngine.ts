/**
 * The Web Audio side of the table's sound: one mix bus, a small-room reverb,
 * and a capped pool of one-shot voices. Built against BaseAudioContext so the
 * very same graph can be rendered in an OfflineAudioContext and measured.
 *
 *   voice (buffer -> gain -> pan) -+-> dry ------------------+
 *                                  +-> send -> convolver ----+-> compressor -> soft clip -> master -> out
 *   ambience loops (room tone, fridge, buzz) ------------------------------------------------^
 *
 * Nothing here runs on the server: construct it only with a real context.
 */
import {
  AMBIENCE_LEVELS,
  FRIDGE_X,
  FRIDGE_Z,
  HERO_SOUND_X,
  HERO_SOUND_Z,
  admitTableVoice,
  getFridgePhaseSeconds,
  getTableSoundPriority,
  getTableSoundSpatial,
  type TableAmbienceMode,
  type TableSoundSpatial,
} from './tableSoundPlan'
import {
  TABLE_SOUND_KINDS,
  renderAmbienceLoop,
  renderRoomImpulse,
  renderTableSound,
  type AmbienceLoopKind,
  type TableSoundKind,
  type TableSoundParams,
} from './tableSoundSynth'

/** Overall reverb return. */
export const REVERB_RETURN_LEVEL = 0.9
/**
 * The bus compressor: gentle, only there to hold a pile-up of chips together
 * (one sound on its own sits under the knee). Browsers add make-up gain of a
 * few dB to this node, which roughly cancels the centre-pan law of the voices.
 */
export const BUS_COMPRESSOR = { threshold: -12, knee: 8, ratio: 4, attack: 0.004, release: 0.16 } as const
/** Above this the soft clipper starts to round the signal; nothing leaves the bus above SOFT_CLIP_CEILING. */
export const SOFT_CLIP_KNEE = 0.7
export const SOFT_CLIP_CEILING = 0.925

export interface TableSoundDebug {
  /** Sounds started, per kind. */
  counts: Record<string, number>
  played: number
  /** Refused because the voice cap was reached. */
  dropped: number
  /** Cut off to make room for something more important. */
  stolen: number
  activeVoices: number
  peakVoices: number
  /** Audio nodes made for one-shot voices, and how many have been disconnected again. */
  nodesCreated: number
  nodesReleased: number
  ambience: TableAmbienceMode
  fridgeRunning: boolean
}

interface Voice {
  source: AudioBufferSourceNode
  priority: number
}

interface AmbienceLoop {
  source: AudioBufferSourceNode
  gain: GainNode
  panner: StereoPannerNode | null
}

export interface TableSoundEngineOptions {
  /** Seeds the per-sound variation (a fixed seed renders the same take every time). */
  seed?: number
  /** Live contexts cycle the fridge on timers; offline renders do not. */
  live?: boolean
}

export class TableSoundEngine {
  readonly debug: TableSoundDebug = {
    counts: {},
    played: 0,
    dropped: 0,
    stolen: 0,
    activeVoices: 0,
    peakVoices: 0,
    nodesCreated: 0,
    nodesReleased: 0,
    ambience: 'off',
    fridgeRunning: false,
  }

  private readonly context: BaseAudioContext
  private readonly master: GainNode
  private readonly dry: GainNode
  private readonly send: GainNode
  private readonly ambienceBus: GainNode
  private readonly nodes: AudioNode[] = []
  private readonly voices: Voice[] = []
  private readonly priorities: number[] = []
  private readonly spatial: TableSoundSpatial = { pan: 0, gain: 1, wet: 0 }
  private readonly params: TableSoundParams = {}
  private readonly live: boolean
  private readonly loops = new Map<AmbienceLoopKind, AmbienceLoop>()
  private seed: number
  private ambience: TableAmbienceMode = 'off'
  private fridgeTimer: ReturnType<typeof setTimeout> | null = null
  private ambienceTimer: ReturnType<typeof setTimeout> | null = null
  private disposed = false

  constructor(context: BaseAudioContext, options: TableSoundEngineOptions = {}) {
    this.context = context
    this.live = options.live ?? true
    this.seed = (options.seed ?? Math.floor(Math.random() * 0xffffffff)) >>> 0

    this.master = context.createGain()
    this.master.gain.value = 0
    this.master.connect(context.destination)

    const clip = context.createWaveShaper()
    clip.curve = createSoftClipCurve()
    clip.connect(this.master)

    const compressor = context.createDynamicsCompressor()
    compressor.threshold.value = BUS_COMPRESSOR.threshold
    compressor.knee.value = BUS_COMPRESSOR.knee
    compressor.ratio.value = BUS_COMPRESSOR.ratio
    compressor.attack.value = BUS_COMPRESSOR.attack
    compressor.release.value = BUS_COMPRESSOR.release
    compressor.connect(clip)

    this.dry = context.createGain()
    this.dry.connect(compressor)

    this.send = context.createGain()
    const convolver = context.createConvolver()
    const [left, right] = renderRoomImpulse(context.sampleRate)
    const impulse = context.createBuffer(2, left.length, context.sampleRate)
    impulse.getChannelData(0).set(left)
    impulse.getChannelData(1).set(right)
    convolver.normalize = false
    convolver.buffer = impulse
    const wet = context.createGain()
    wet.gain.value = REVERB_RETURN_LEVEL
    this.send.connect(convolver)
    convolver.connect(wet)
    wet.connect(compressor)

    // The room tone bypasses the compressor: a chip hit must not duck the hum.
    this.ambienceBus = context.createGain()
    this.ambienceBus.connect(this.master)

    this.nodes.push(this.master, clip, compressor, this.dry, this.send, convolver, wet, this.ambienceBus)
  }

  /** Master level (the player's volume setting; 0 when muted or hidden). */
  setMasterVolume(volume: number, immediate = false): void {
    const now = this.context.currentTime
    const target = Math.min(1, Math.max(0, volume))
    this.master.gain.cancelScheduledValues(now)
    if (immediate) this.master.gain.setValueAtTime(target, now)
    else this.master.gain.setTargetAtTime(target, now, 0.025)
  }

  /**
   * Starts one sound `delay` seconds from now at world position (x, z).
   * Returns false when it was dropped (voice cap) or the engine is gone.
   */
  play(
    kind: TableSoundKind,
    delay = 0,
    x = HERO_SOUND_X,
    z = HERO_SOUND_Z,
    chips = 0,
    intensity = 0,
    seconds = 0,
    panWidth = 1
  ): boolean {
    if (this.disposed) return false
    const priority = getTableSoundPriority(kind)
    const verdict = admitTableVoice(this.priorities, priority)
    if (verdict === -2) {
      this.debug.dropped += 1
      return false
    }
    if (verdict >= 0) {
      this.debug.stolen += 1
      const victim = this.voices[verdict]!
      this.voices.splice(verdict, 1)
      this.priorities.splice(verdict, 1)
      try {
        victim.source.stop()
      } catch {
        // Already stopped.
      }
    }

    const context = this.context
    this.seed = (this.seed + 0x9e3779b9) >>> 0
    const params = this.params
    params.chips = chips > 0 ? chips : undefined
    params.intensity = intensity > 0 ? intensity : undefined
    params.seconds = seconds > 0 ? seconds : undefined
    const samples = renderTableSound(kind, context.sampleRate, this.seed, params)
    const buffer = context.createBuffer(1, samples.length, context.sampleRate)
    buffer.getChannelData(0).set(samples)

    const spatial = getTableSoundSpatial(x, z, this.spatial, panWidth)
    const source = context.createBufferSource()
    source.buffer = buffer
    const gain = context.createGain()
    gain.gain.value = spatial.gain
    const panner = typeof context.createStereoPanner === 'function' ? context.createStereoPanner() : null
    if (panner) panner.pan.value = spatial.pan
    const sendGain = context.createGain()
    sendGain.gain.value = spatial.wet
    const out: AudioNode = panner ?? gain
    source.connect(gain)
    if (panner) gain.connect(panner)
    out.connect(this.dry)
    out.connect(sendGain)
    sendGain.connect(this.send)
    const made = panner ? 4 : 3
    this.debug.nodesCreated += made

    const voice: Voice = { source, priority }
    this.voices.push(voice)
    this.priorities.push(priority)
    source.onended = () => {
      source.disconnect()
      gain.disconnect()
      panner?.disconnect()
      sendGain.disconnect()
      this.debug.nodesReleased += made
      const index = this.voices.indexOf(voice)
      if (index >= 0) {
        this.voices.splice(index, 1)
        this.priorities.splice(index, 1)
      }
      this.debug.activeVoices = this.voices.length
    }
    source.start(context.currentTime + 0.006 + Math.max(0, delay))

    this.debug.played += 1
    this.debug.counts[kind] = (this.debug.counts[kind] ?? 0) + 1
    this.debug.activeVoices = this.voices.length
    if (this.voices.length > this.debug.peakVoices) this.debug.peakVoices = this.voices.length
    return true
  }

  /** Room tone: 'room' is air only; 'basement' adds the fridge's cycling hum and the electrical buzz. */
  setAmbience(mode: TableAmbienceMode): void {
    if (this.disposed || mode === this.ambience) return
    this.ambience = mode
    this.debug.ambience = mode
    if (this.ambienceTimer !== null) clearTimeout(this.ambienceTimer)
    this.ambienceTimer = null
    if (mode === 'off') {
      this.stopFridgeCycle()
      for (const kind of [...this.loops.keys()]) this.stopLoop(kind)
      return
    }
    const apply = () => {
      this.ambienceTimer = null
      if (this.disposed) return
      this.startLoop('room_tone', AMBIENCE_LEVELS.room_tone, 0)
      if (this.ambience === 'basement') {
        // The buzz hangs overhead and a little left (the sign and the bulb); the fridge is far left.
        this.startLoop('electric_buzz', AMBIENCE_LEVELS.electric_buzz, -0.25)
        this.startLoop('fridge_hum', 0, getTableSoundSpatial(FRIDGE_X, FRIDGE_Z, this.spatial).pan)
        this.startFridgeCycle()
      } else {
        this.stopFridgeCycle()
        this.stopLoop('electric_buzz')
        this.stopLoop('fridge_hum')
      }
    }
    // Rendering the loops takes a few tens of milliseconds the first time: keep it out of the click that unlocked audio.
    if (this.live) this.ambienceTimer = setTimeout(apply, 250)
    else apply()
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    if (this.ambienceTimer !== null) clearTimeout(this.ambienceTimer)
    this.stopFridgeCycle()
    for (const kind of [...this.loops.keys()]) this.stopLoop(kind)
    for (const voice of [...this.voices]) {
      try {
        voice.source.stop()
      } catch {
        // Already stopped.
      }
    }
    for (const node of this.nodes) node.disconnect()
  }

  private startLoop(kind: AmbienceLoopKind, level: number, pan: number): void {
    if (this.loops.has(kind)) return
    const context = this.context
    const samples = renderAmbienceLoop(kind, context.sampleRate)
    const buffer = context.createBuffer(1, samples.length, context.sampleRate)
    buffer.getChannelData(0).set(samples)
    const source = context.createBufferSource()
    source.buffer = buffer
    source.loop = true
    const gain = context.createGain()
    gain.gain.value = 0
    gain.gain.setTargetAtTime(level, context.currentTime, 0.8)
    const panner = pan !== 0 && typeof context.createStereoPanner === 'function' ? context.createStereoPanner() : null
    if (panner) panner.pan.value = pan
    source.connect(gain)
    if (panner) {
      gain.connect(panner)
      panner.connect(this.ambienceBus)
    } else {
      gain.connect(this.ambienceBus)
    }
    source.start()
    this.loops.set(kind, { source, gain, panner })
  }

  private stopLoop(kind: AmbienceLoopKind): void {
    const loop = this.loops.get(kind)
    if (!loop) return
    this.loops.delete(kind)
    try {
      loop.source.stop()
    } catch {
      // Already stopped.
    }
    loop.source.disconnect()
    loop.gain.disconnect()
    loop.panner?.disconnect()
  }

  /** The compressor kicks in with a thump, hums for a while, shudders off, rests, and round again. */
  private startFridgeCycle(): void {
    if (this.fridgeTimer !== null || !this.live) {
      if (!this.live) this.setFridgeRunning(true)
      return
    }
    // A room you walk into has the fridge running about half the time.
    this.setFridgeRunning(Math.random() < 0.5, true)
    const schedule = () => {
      this.fridgeTimer = setTimeout(() => {
        if (this.disposed || this.ambience !== 'basement') return
        this.setFridgeRunning(!this.debug.fridgeRunning)
        schedule()
      }, getFridgePhaseSeconds(this.debug.fridgeRunning, Math.random()) * 1000)
    }
    schedule()
  }

  private stopFridgeCycle(): void {
    if (this.fridgeTimer !== null) clearTimeout(this.fridgeTimer)
    this.fridgeTimer = null
    this.debug.fridgeRunning = false
  }

  private setFridgeRunning(running: boolean, quiet = false): void {
    this.debug.fridgeRunning = running
    const loop = this.loops.get('fridge_hum')
    if (!loop) return
    const now = this.context.currentTime
    loop.gain.gain.cancelScheduledValues(now)
    loop.gain.gain.setTargetAtTime(running ? AMBIENCE_LEVELS.fridge_hum : 0, now, running ? 0.5 : 0.22)
    if (!quiet) this.play('fridge_kick', 0, FRIDGE_X, FRIDGE_Z)
  }
}

/** Linear below the knee, then eased into a ceiling just under full scale: the bus can never clip. */
export function createSoftClipCurve(points = 2049) {
  const curve = new Float32Array(points)
  const span = SOFT_CLIP_CEILING - SOFT_CLIP_KNEE
  for (let index = 0; index < points; index += 1) {
    const x = (index / (points - 1)) * 2 - 1
    const magnitude = Math.abs(x)
    const shaped = magnitude <= SOFT_CLIP_KNEE
      ? magnitude
      : SOFT_CLIP_KNEE + span * softKnee((magnitude - SOFT_CLIP_KNEE) / (1 - SOFT_CLIP_KNEE))
    curve[index] = Math.sign(x) * shaped
  }
  return curve
}

/** 0..1 -> 0..1 with slope (1 - knee) / span at 0 and flat at 1, so the curve leaves the straight line smoothly. */
function softKnee(t: number): number {
  const slope = (1 - SOFT_CLIP_KNEE) / (SOFT_CLIP_CEILING - SOFT_CLIP_KNEE)
  // Cubic Hermite from (0,0) with that slope to (1,1) with slope 0.
  return slope * t + (3 - 2 * slope) * t * t + (slope - 2) * t * t * t
}

export interface TableSoundMeasurement {
  kind: string
  /** Peak of the rendered stereo output at master volume 1. */
  peak: number
  /** Seconds until the output last exceeds -60 dBFS. */
  seconds: number
  /** When the peak falls, seconds into the render. */
  peakAt: number
}

/** Sounds start this far into an offline render, clear of the graph's first few milliseconds. */
const MEASURE_LEAD_SECONDS = 0.25

type OfflineContextConstructor = new (channels: number, length: number, sampleRate: number) => OfflineAudioContext

/**
 * Renders every sound through the full bus (reverb, compressor, clipper) in an
 * OfflineAudioContext at master volume 1 and reports peak and length, plus a
 * deliberately absurd pile-up of the loudest sounds at the closest seat.
 * Development and tests only: nothing calls this in normal play.
 */
export async function measureTableSoundsOffline(sampleRate = 48_000): Promise<TableSoundMeasurement[]> {
  const scope = globalThis as unknown as { OfflineAudioContext?: OfflineContextConstructor; webkitOfflineAudioContext?: OfflineContextConstructor }
  const Offline = scope.OfflineAudioContext ?? scope.webkitOfflineAudioContext
  if (!Offline) return []
  const measure = async (label: string, seconds: number, run: (engine: TableSoundEngine) => void): Promise<TableSoundMeasurement> => {
    const context = new Offline(2, Math.ceil(seconds * sampleRate), sampleRate)
    const engine = new TableSoundEngine(context, { seed: 0x1234abcd, live: false })
    engine.setMasterVolume(1, true)
    run(engine)
    const rendered = await context.startRendering()
    let peak = 0
    let peakAt = 0
    let last = 0
    for (let channel = 0; channel < rendered.numberOfChannels; channel += 1) {
      const data = rendered.getChannelData(channel)
      for (let index = 0; index < data.length; index += 1) {
        const value = Math.abs(data[index]!)
        if (value > peak) {
          peak = value
          peakAt = index
        }
        if (value > 0.001 && index > last) last = index
      }
    }
    engine.dispose()
    return { kind: label, peak, seconds: last / sampleRate, peakAt: peakAt / sampleRate }
  }
  const results: TableSoundMeasurement[] = []
  for (const kind of TABLE_SOUND_KINDS) {
    const row = await measure(kind, 4, engine => { engine.play(kind, MEASURE_LEAD_SECONDS, 0, 2.6, kind.startsWith('chips_') ? 24 : 0, 1) })
    results.push({ ...row, seconds: Math.max(0, row.seconds - MEASURE_LEAD_SECONDS), peakAt: Math.max(0, row.peakAt - MEASURE_LEAD_SECONDS) })
  }
  results.push(await measure('worst_case_pile_up', 3, engine => {
    for (let repeat = 0; repeat < 3; repeat += 1) {
      engine.play('chips_shove', MEASURE_LEAD_SECONDS, 0, 2.6, 30, 1)
      engine.play('chips_sweep', MEASURE_LEAD_SECONDS, 0, 2.6, 30, 1)
      engine.play('chips_payout', MEASURE_LEAD_SECONDS, 0, 2.6, 30, 1)
      engine.play('chips_splash', MEASURE_LEAD_SECONDS, 0, 2.6, 30, 1)
      engine.play('card_board', MEASURE_LEAD_SECONDS, 0, 2.6)
      engine.play('ui_win_big', MEASURE_LEAD_SECONDS)
    }
  }))
  results.push(await measure('ambience_basement', 3, engine => { engine.setAmbience('basement') }))
  return results
}
