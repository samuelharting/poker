import * as THREE from 'three'
import type { AvatarAnimatorInput, AvatarPose } from '@/components/three/avatarAnimator'
import { getSeatPrankInput, type PrankRuntime, type PrankSeat } from '@/components/three/prankEffects'
import { applySmokePose, createSeatSmokeRig, createSeatSmokeState, createSmokeRoster, createSmokeTable, stepSeatSmoke, stepSmokeSprings, updateSeatSmoke } from '@/components/three/avatarSmoke'
import { ArmSeat, DT, mouthOf, type Person } from './armRig'

/** Two seats, one punch, through the room's own prank timing (getSeatPrankInput). */
export class PunchScene {
  readonly thrower: ArmSeat
  readonly target: ArmSeat
  private readonly runtime: PrankRuntime
  private readonly seats = new Map<string, PrankSeat>()
  t = 0
  constructor(a: Person, seatA: number, b: Person, seatB: number, others: readonly ArmSeat[] = []) {
    this.thrower = new ArmSeat(a, seatA)
    this.target = new ArmSeat(b, seatB)
    for (const sim of [this.thrower, this.target, ...others]) {
      this.seats.set(sim.fixture.id, { playerId: sim.fixture.id, root: sim.root, avatar: { bones: sim.asset.bones }, isHero: false, anchors: sim.anchors, passedOut: false } as unknown as PrankSeat)
      for (let i = 0; i < 120; i += 1) sim.step()
    }
    const punch = { id: 'p', fromId: this.thrower.fixture.id, targetId: this.target.fixture.id, startedAt: 0, fromHero: false }
    this.runtime = { shots: new Map(), flicks: new Map(), punches: new Map([['p', punch]]), camera: new THREE.PerspectiveCamera() } as unknown as PrankRuntime
  }
  /** One frame; returns what each side was told. */
  step() {
    this.t += DT
    const inputs = [this.thrower, this.target].map(sim => {
      const prank = getSeatPrankInput(this.runtime, this.seats.get(sim.fixture.id)!, this.t, this.seats)
      sim.step({
        punch: (prank?.punch ?? null) as AvatarAnimatorInput['punch'], punchedElapsed: prank?.punchedElapsed ?? null, punchedSide: prank?.punchedSide, punchedFrom: prank?.punchedFrom ?? null, punchedByHero: prank?.punchedByHero,
      } as Partial<AvatarAnimatorInput>)
      return prank
    })
    return { thrower: inputs[0]!, target: inputs[1]! }
  }
}

/** One seat's smoke break, with the closed-loop reach the room runs after the arm solve. */
export class SmokeScene {
  readonly sim: ArmSeat
  readonly smoke = createSeatSmokeState('smoker')
  private readonly roster = createSmokeRoster()
  private readonly table = createSmokeTable()
  private readonly rig
  private readonly mouth
  force: string | null = 'break'
  constructor(person: Person, seat: number) {
    this.sim = new ArmSeat(person, seat)
    this.mouth = mouthOf(person)
    this.rig = createSeatSmokeRig(this.table, { instanced: false })
    this.sim.root.add(this.rig.group)
    for (let i = 0; i < 120; i += 1) this.sim.step()
    this.sim.overlay = (pose: AvatarPose) => {
      stepSeatSmoke(this.smoke, this.roster, { id: 's', time: this.sim.time, delta: DT, reducedMotion: false, eligible: true, winner: false, winHandsFree: 3, busy: false, urgent: false, quiet: true, force: this.force } as never)
      this.force = null
      stepSmokeSprings(this.smoke, DT, false)
      applySmokePose(this.smoke, pose, this.sim.anchors)
    }
  }
  step() {
    this.sim.step({ idleBlocked: true })
    updateSeatSmoke(this.smoke, this.rig, this.table, { root: this.sim.root, bones: this.sim.asset.bones, anchors: this.sim.anchors, mouthInHead: this.mouth, time: this.sim.time, delta: DT, reducedMotion: false } as never)
    this.sim.root.updateMatrixWorld(true)
  }
}
