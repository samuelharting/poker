'use client'

import { useEffect, useRef } from 'react'
import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js'
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js'
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js'
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js'
import {
  createCard,
  createChipStack,
  createFeltSurface,
  createHangingLamp,
  createLeatherRail,
  createNeonSign,
  type Prop,
} from '../props'

/**
 * Throwaway test bench for the landing-d props. Camera from the URL:
 * ?cam=x,y,z,tx,ty,tz  (metres). Default: a low hero view over the chips.
 */
export default function PropsTest() {
  const hostRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' })
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    renderer.setSize(host.clientWidth, host.clientHeight)
    renderer.toneMapping = THREE.ACESFilmicToneMapping
    renderer.toneMappingExposure = 1
    renderer.outputColorSpace = THREE.SRGBColorSpace
    renderer.shadowMap.enabled = true
    renderer.shadowMap.type = THREE.PCFSoftShadowMap
    host.appendChild(renderer.domElement)

    const scene = new THREE.Scene()
    scene.background = new THREE.Color('#0b0806')
    const pmrem = new THREE.PMREMGenerator(renderer)
    const envTexture = pmrem.fromScene(new RoomEnvironment(), 0.04).texture
    scene.environment = envTexture
    scene.environmentIntensity = 0.12

    const camera = new THREE.PerspectiveCamera(38, host.clientWidth / host.clientHeight, 0.01, 50)
    const params = new URLSearchParams(window.location.search)
    const cam = (params.get('cam') ?? '0.05,0.32,0.95,0,0.02,0.1').split(',').map(Number)
    camera.position.set(cam[0]!, cam[1]!, cam[2]!)
    const controls = new OrbitControls(camera, renderer.domElement)
    controls.target.set(cam[3]!, cam[4]!, cam[5]!)
    controls.update()

    // Room: dark wood-ish walls so the neon has something to light.
    const roomMaterial = new THREE.MeshStandardMaterial({ color: '#2a1a10', roughness: 0.8 })
    const room = new THREE.Mesh(new THREE.BoxGeometry(8, 3.2, 6), roomMaterial)
    room.geometry.scale(-1, 1, 1)
    room.position.set(0, 0.8, -0.6)
    room.receiveShadow = true
    scene.add(room)
    scene.add(new THREE.HemisphereLight('#ffd9b0', '#1a120c', 0.15))

    const props: Prop[] = []
    const add = <T extends Prop>(prop: T, parent: THREE.Object3D = scene) => {
      props.push(prop)
      parent.add(prop.object)
      return prop
    }

    // Table at y = 0.
    const table = new THREE.Group()
    scene.add(table)
    add(createFeltSurface({ centerText: params.has('logo') ? 'POKER NIGHT' : undefined }), table)
    add(createLeatherRail(), table)

    const stacks: Array<[string, number, number, number]> = [
      ['red', 16, -0.12, 0.32],
      ['blue', 20, -0.06, 0.24],
      ['green', 14, 0.03, 0.28],
      ['black', 11, -0.04, 0.35],
      ['red', 9, -0.34, 0.05],
      ['blue', 12, -0.3, -0.02],
      ['green', 10, -0.25, 0.04],
      ['white', 7, 0.4, -0.3],
      ['purple', 6, 0.46, -0.26],
      ['yellow', 5, -0.5, -0.32],
    ]
    stacks.forEach(([color, count, x, z], index) => {
      const stack = add(createChipStack({ color, count, seed: index * 97 + 3 }), table)
      stack.object.position.set(x, 0, z)
    })
    // A loose chip lying on its face, and a toppled one.
    const loose = add(createChipStack({ color: 'black', count: 1, seed: 5 }), table)
    loose.object.position.set(0.1, 0, 0.38)

    const ace = add(createCard({ rank: 'A', suit: 'spades', faceUp: true }), table)
    ace.object.position.set(0.18, 0, 0.3)
    ace.object.rotation.y = 0.18
    const king = add(createCard({ rank: 'K', suit: 'hearts', faceUp: true }), table)
    king.object.position.set(0.25, 0.0004, 0.31)
    king.object.rotation.y = -0.12
    const down = add(createCard({ rank: '7', suit: 'c', faceUp: false }), table)
    down.object.position.set(0.42, 0, 0.08)
    down.object.rotation.y = 0.5

    const lamp = add(createHangingLamp({ drop: 0.85 }))
    lamp.object.position.set(0, 1.95, 0)

    const neon = add(createNeonSign({ text: params.get('neon') ?? 'HOME\nGAME', letterHeight: 0.2 }))
    neon.object.position.set(0.9, 1.05, -3.59)

    const composer = new EffectComposer(renderer)
    composer.addPass(new RenderPass(scene, camera))
    const bloom = new UnrealBloomPass(new THREE.Vector2(host.clientWidth, host.clientHeight), 0.55, 0.5, 0.92)
    if (!params.has('nobloom')) composer.addPass(bloom)
    composer.addPass(new OutputPass())

    const onResize = () => {
      camera.aspect = host.clientWidth / host.clientHeight
      camera.updateProjectionMatrix()
      renderer.setSize(host.clientWidth, host.clientHeight)
      composer.setSize(host.clientWidth, host.clientHeight)
    }
    window.addEventListener('resize', onResize)

    let frame = 0
    const loop = () => {
      frame = requestAnimationFrame(loop)
      controls.update()
      composer.render()
    }
    loop()
    ;(window as unknown as { __propsTest?: unknown }).__propsTest = { scene, camera, controls, renderer, lamp, neon }

    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener('resize', onResize)
      controls.dispose()
      for (const prop of props) prop.dispose()
      room.geometry.dispose()
      roomMaterial.dispose()
      envTexture.dispose()
      pmrem.dispose()
      bloom.dispose()
      composer.dispose()
      renderer.dispose()
      renderer.domElement.remove()
    }
  }, [])

  return <div ref={hostRef} style={{ position: 'fixed', inset: 0, background: '#000' }} />
}
