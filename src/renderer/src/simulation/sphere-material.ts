import * as THREE from 'three'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'

const TEX_W = 1024
const TEX_H = 512

/**
 * Equirectangular albedo for a lacquered red ball: subtle mottling, a seam around
 * the equator and two white marks. The marks and seam rotate with the ball while
 * the specular highlight stays put, which is what reads as "rolling".
 */
function paintBallTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas')
  canvas.width = TEX_W
  canvas.height = TEX_H
  const ctx = canvas.getContext('2d')!

  const base = ctx.createLinearGradient(0, 0, 0, TEX_H)
  base.addColorStop(0, '#b3201a')
  base.addColorStop(0.5, '#c42a1f')
  base.addColorStop(1, '#9c1a15')
  ctx.fillStyle = base
  ctx.fillRect(0, 0, TEX_W, TEX_H)

  // Low-frequency mottling so the surface isn't a flat CG colour
  for (let i = 0; i < 260; i++) {
    const x = Math.random() * TEX_W
    const y = Math.random() * TEX_H
    const r = 10 + Math.random() * 60
    const g = ctx.createRadialGradient(x, y, 0, x, y, r)
    const dark = Math.random() < 0.5
    g.addColorStop(0, dark ? 'rgba(60,0,0,0.10)' : 'rgba(255,120,100,0.07)')
    g.addColorStop(1, 'rgba(0,0,0,0)')
    ctx.fillStyle = g
    ctx.fillRect(x - r, y - r, r * 2, r * 2)
  }

  // Equator seam
  ctx.fillStyle = 'rgba(40,0,0,0.75)'
  ctx.fillRect(0, TEX_H / 2 - 3, TEX_W, 6)
  ctx.fillStyle = 'rgba(255,200,190,0.25)'
  ctx.fillRect(0, TEX_H / 2 + 3, TEX_W, 1)

  // Two white marks on opposite sides; stretch horizontally so they stay round on the sphere
  for (const u of [0.25, 0.75]) {
    const cx = u * TEX_W
    const cy = TEX_H * 0.32
    const lat = ((cy / TEX_H) - 0.5) * Math.PI
    ctx.save()
    ctx.translate(cx, cy)
    ctx.scale(1 / Math.cos(lat), 1)
    ctx.beginPath()
    ctx.arc(0, 0, 42, 0, Math.PI * 2)
    ctx.fillStyle = '#f3ede4'
    ctx.fill()
    ctx.beginPath()
    ctx.arc(0, 0, 18, 0, Math.PI * 2)
    ctx.fillStyle = '#b3201a'
    ctx.fill()
    ctx.restore()
  }

  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.anisotropy = 4
  return texture
}

/** Fine scuffs only visible in the clear-coat reflection. */
function paintRoughness(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas')
  canvas.width = 256
  canvas.height = 128
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = 'rgb(70,70,70)'
  ctx.fillRect(0, 0, 256, 128)
  ctx.strokeStyle = 'rgba(200,200,200,0.35)'
  ctx.lineWidth = 0.6
  for (let i = 0; i < 90; i++) {
    const x = Math.random() * 256
    const y = Math.random() * 128
    const a = Math.random() * Math.PI
    const l = 3 + Math.random() * 14
    ctx.beginPath()
    ctx.moveTo(x, y)
    ctx.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l)
    ctx.stroke()
  }
  return new THREE.CanvasTexture(canvas)
}

/** Studio reflections, prefiltered once at startup. */
export function createEnvironment(renderer: THREE.WebGLRenderer): THREE.Texture {
  const pmrem = new THREE.PMREMGenerator(renderer)
  const env = pmrem.fromScene(new RoomEnvironment(), 0.04).texture
  pmrem.dispose()
  return env
}

export function createBallMaterial(envMap: THREE.Texture): THREE.MeshPhysicalMaterial {
  return new THREE.MeshPhysicalMaterial({
    map: paintBallTexture(),
    roughnessMap: paintRoughness(),
    roughness: 0.45,
    metalness: 0,
    clearcoat: 1,
    clearcoatRoughness: 0.06,
    envMap,
    envMapIntensity: 0.9
  })
}

export function createMeteorMaterial(envMap: THREE.Texture): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color: 0x2a2624,
    roughness: 0.85,
    metalness: 0.15,
    flatShading: true,
    emissive: new THREE.Color(1.0, 0.28, 0.04),
    emissiveIntensity: 0,
    envMap,
    envMapIntensity: 0.4
  })
}
