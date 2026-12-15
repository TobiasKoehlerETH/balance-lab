import * as THREE from 'three'

/** How many dimples cover the ball (a golf ball has about 330) */
const DIMPLES = 332
/** Dimple depth as a share of the radius; deeper than real so they read at game size */
const DIMPLE_DEPTH = 0.022
/** Grid of the ball mesh: fine enough for several vertices across each dimple */
const BALL_SEGMENTS = 256
const BALL_RINGS = 160

/**
 * A golf-style ball with real dimples in the surface. Dimple centres are
 * spread evenly over the sphere (a Fibonacci lattice) and every vertex near
 * one is pushed in to a shallow round cup. Shaded from the geometry itself,
 * the dimples catch the light as the ball turns, with no seams or pinched
 * poles a texture would have.
 */
export function createDimpledBallGeometry(radius: number): THREE.BufferGeometry {
  const centres: THREE.Vector3[] = []
  const golden = Math.PI * (3 - Math.sqrt(5))
  for (let i = 0; i < DIMPLES; i++) {
    const y = 1 - ((i + 0.5) / DIMPLES) * 2
    const r = Math.sqrt(1 - y * y)
    const a = i * golden
    centres.push(new THREE.Vector3(Math.cos(a) * r, y, Math.sin(a) * r))
  }
  // Cup radius from the spacing: each dimple owns 4π/N of the sphere
  const spacing = Math.sqrt((4 * Math.PI) / DIMPLES)
  const cup = spacing * 0.46
  const cosCup = Math.cos(cup)

  // An indexed sphere grid shares its vertices, so smooth normals come for free
  const geo = new THREE.SphereGeometry(1, BALL_SEGMENTS, BALL_RINGS)
  const pos = geo.attributes.position as THREE.BufferAttribute
  const v = new THREE.Vector3()
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i).normalize()
    let best = -1
    for (let k = 0; k < centres.length; k++) {
      const c = centres[k]
      const d = v.x * c.x + v.y * c.y + v.z * c.z
      if (d > best) best = d
    }
    let depth = 0
    if (best > cosCup) {
      const t = Math.acos(Math.min(1, best)) / cup
      depth = DIMPLE_DEPTH * (1 - t * t)
    }
    v.multiplyScalar(radius * (1 - depth))
    pos.setXYZ(i, v.x, v.y, v.z)
  }
  geo.computeVertexNormals()
  // The grid repeats a vertex on the seam and at each pole: give the copies one normal
  const nrm = geo.attributes.normal as THREE.BufferAttribute
  const row = BALL_SEGMENTS + 1
  const n = new THREE.Vector3()
  const m = new THREE.Vector3()
  for (let r = 0; r <= BALL_RINGS; r++) {
    const a = r * row
    const b = a + BALL_SEGMENTS
    n.fromBufferAttribute(nrm, a).add(m.fromBufferAttribute(nrm, b)).normalize()
    nrm.setXYZ(a, n.x, n.y, n.z)
    nrm.setXYZ(b, n.x, n.y, n.z)
  }
  for (const r of [0, BALL_RINGS]) {
    const y = r === 0 ? 1 : -1
    for (let i = 0; i < row; i++) nrm.setXYZ(r * row + i, 0, y, 0)
  }
  return geo
}

/** Glossy white coating over the dimples: soft studio reflections, a sharp clear-coat highlight. */
export function createDimpledBallMaterial(envMap: THREE.Texture): THREE.MeshPhysicalMaterial {
  return new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(0.74, 0.74, 0.72),
    metalness: 0,
    roughness: 0.42,
    envMap,
    envMapIntensity: 0.75,
    clearcoat: 0.6,
    clearcoatRoughness: 0.12
  })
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
