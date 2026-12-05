import * as THREE from 'three'

/**
 * Roughness for a polished steel bearing: mirror-smooth overall, with faint
 * swirl marks from polishing, a few hairline scratches and a smudge or two.
 * The marks turn with the ball while the reflections stay put, which is what
 * reads as rolling on a chrome surface.
 */
function paintSteelRoughness(): THREE.CanvasTexture {
  const w = 512
  const h = 256
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')!
  // Roughness = 1 × texel, so 255 is fully rough. Base ≈ 0.05.
  ctx.fillStyle = 'rgb(13,13,13)'
  ctx.fillRect(0, 0, w, h)

  // Polishing swirls: long faint arcs
  ctx.lineWidth = 1
  for (let i = 0; i < 120; i++) {
    const v = 18 + Math.random() * 14
    ctx.strokeStyle = `rgba(${v},${v},${v},0.6)`
    ctx.beginPath()
    const cx = Math.random() * w
    const cy = Math.random() * h
    const r = 20 + Math.random() * 120
    const a = Math.random() * Math.PI * 2
    ctx.arc(cx, cy, r, a, a + 0.4 + Math.random() * 0.8)
    ctx.stroke()
  }

  // Smudges where it has been handled
  for (let i = 0; i < 5; i++) {
    const x = Math.random() * w
    const y = h * (0.2 + Math.random() * 0.6)
    const r = 14 + Math.random() * 22
    const g = ctx.createRadialGradient(x, y, 0, x, y, r)
    g.addColorStop(0, 'rgba(70,70,70,0.55)')
    g.addColorStop(1, 'rgba(70,70,70,0)')
    ctx.fillStyle = g
    ctx.fillRect(x - r, y - r, r * 2, r * 2)
  }

  // Hairline scratches
  for (let i = 0; i < 70; i++) {
    const v = 60 + Math.random() * 70
    ctx.strokeStyle = `rgba(${v},${v},${v},0.8)`
    ctx.lineWidth = 0.5 + Math.random() * 0.6
    const x = Math.random() * w
    const y = Math.random() * h
    const a = Math.random() * Math.PI
    const l = 4 + Math.random() * 24
    ctx.beginPath()
    ctx.moveTo(x, y)
    ctx.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l)
    ctx.stroke()
  }

  const t = new THREE.CanvasTexture(canvas)
  t.anisotropy = 4
  return t
}

/**
 * A photo-studio light rig: a dome that is bright overhead and fades to a dark
 * floor, one big softbox for the key light, a long strip light for the rim and
 * a warm bounce card. Metal looks like metal only when it has something bright
 * to reflect.
 */
function buildStudio(): THREE.Scene {
  const scene = new THREE.Scene()
  const dome = new THREE.Mesh(
    new THREE.SphereGeometry(20, 48, 24),
    new THREE.ShaderMaterial({
      side: THREE.BackSide,
      vertexShader: /* glsl */ `
        varying vec3 vDir;
        void main() {
          vDir = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        varying vec3 vDir;
        void main() {
          float y = vDir.y;
          vec3 top = vec3(0.55, 0.58, 0.64);
          vec3 horizon = vec3(0.16, 0.15, 0.15);
          vec3 floorCol = vec3(0.015, 0.015, 0.02);
          vec3 c = y > 0.0 ? mix(horizon, top, pow(y, 0.6)) : mix(horizon, floorCol, pow(-y, 0.35));
          gl_FragColor = vec4(c, 1.0);
        }`
    })
  )
  scene.add(dome)

  const panel = (w: number, h: number, color: THREE.Color, pos: THREE.Vector3): void => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide }))
    m.position.copy(pos)
    m.lookAt(0, 0, 0)
    scene.add(m)
  }
  panel(7, 5, new THREE.Color(5, 5, 5.2), new THREE.Vector3(5, 9, 6))          // key softbox, matches the key light
  panel(1.2, 9, new THREE.Color(3, 3.2, 3.6), new THREE.Vector3(-9, 4, -3))     // rim strip
  panel(5, 3, new THREE.Color(0.9, 0.6, 0.35), new THREE.Vector3(-4, 1, 9))     // warm bounce card
  panel(3, 3, new THREE.Color(2.2, 2.2, 2.4), new THREE.Vector3(0, 12, -2))     // top fill
  return scene
}

/** Studio reflections, prefiltered once at startup. */
export function createEnvironment(renderer: THREE.WebGLRenderer): THREE.Texture {
  const pmrem = new THREE.PMREMGenerator(renderer)
  const studio = buildStudio()
  const env = pmrem.fromScene(studio, 0.02).texture
  studio.traverse((o) => {
    const mesh = o as THREE.Mesh
    mesh.geometry?.dispose()
    ;(mesh.material as THREE.Material | undefined)?.dispose()
  })
  pmrem.dispose()
  return env
}

/** Polished chrome-steel ball. Pass a live reflection probe as the envMap. */
export function createBallMaterial(envMap: THREE.Texture): THREE.MeshPhysicalMaterial {
  return new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(0.86, 0.87, 0.89),
    metalness: 1,
    roughness: 1,
    roughnessMap: paintSteelRoughness(),
    envMap,
    envMapIntensity: 1.15,
    // A thin coat adds the second, sharper highlight real bearings have
    clearcoat: 0.35,
    clearcoatRoughness: 0.02
  })
}

/** Rock texture (speckled basalt) and its lava-crack glow map, painted once. */
function paintMeteorMaps(): { map: THREE.CanvasTexture; glow: THREE.CanvasTexture } {
  const size = 256
  const rock = document.createElement('canvas')
  const lava = document.createElement('canvas')
  rock.width = rock.height = lava.width = lava.height = size
  const r = rock.getContext('2d')!
  const l = lava.getContext('2d')!
  r.fillStyle = '#3a3330'
  r.fillRect(0, 0, size, size)
  for (let i = 0; i < 900; i++) {
    const v = 30 + Math.floor(Math.random() * 50)
    r.fillStyle = `rgb(${v + 8},${v + 2},${v})`
    r.beginPath()
    r.arc(Math.random() * size, Math.random() * size, 1 + Math.random() * 5, 0, Math.PI * 2)
    r.fill()
  }
  l.fillStyle = '#000'
  l.fillRect(0, 0, size, size)
  // Branching cracks: random walks, bright core with a soft halo
  for (let c = 0; c < 14; c++) {
    let x = Math.random() * size
    let y = Math.random() * size
    let a = Math.random() * Math.PI * 2
    const pts: [number, number][] = [[x, y]]
    for (let k = 0; k < 14; k++) {
      a += (Math.random() - 0.5) * 1.2
      x += Math.cos(a) * 9
      y += Math.sin(a) * 9
      pts.push([x, y])
    }
    for (const [w, color] of [[7, 'rgba(255,90,10,0.35)'], [2.5, 'rgba(255,190,80,1)']] as const) {
      l.strokeStyle = color
      l.lineWidth = w
      l.lineCap = 'round'
      l.beginPath()
      l.moveTo(pts[0][0], pts[0][1])
      for (const [px, py] of pts) l.lineTo(px, py)
      l.stroke()
      r.strokeStyle = 'rgba(15,8,5,0.9)'
      r.lineWidth = 3
      r.beginPath()
      r.moveTo(pts[0][0], pts[0][1])
      for (const [px, py] of pts) r.lineTo(px, py)
      r.stroke()
    }
  }
  const map = new THREE.CanvasTexture(rock)
  map.colorSpace = THREE.SRGBColorSpace
  const glow = new THREE.CanvasTexture(lava)
  glow.colorSpace = THREE.SRGBColorSpace
  return { map, glow }
}

/** Lumpy basalt with glowing lava cracks; drive emissiveIntensity for how hot it is. */
export function createMeteorMaterial(envMap: THREE.Texture): THREE.MeshStandardMaterial {
  const { map, glow } = paintMeteorMaps()
  return new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map,
    roughness: 0.9,
    metalness: 0.05,
    flatShading: true,
    emissive: new THREE.Color(1.0, 0.55, 0.2),
    emissiveMap: glow,
    emissiveIntensity: 0,
    envMap,
    envMapIntensity: 0.4
  })
}
