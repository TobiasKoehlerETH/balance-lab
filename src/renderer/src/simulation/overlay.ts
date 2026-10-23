import * as THREE from 'three'

const vertexShader = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`

// Vignette, film grain and the red "danger" edge glow in one cheap pass,
// drawn inside the canvas instead of as extra full-screen DOM layers.
const fragmentShader = /* glsl */ `
uniform float uTime;
uniform float uDanger;
uniform float uFlash;
uniform vec2 uAspect;
varying vec2 vUv;

float hash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

void main() {
  vec2 c = (vUv - 0.5) * uAspect;
  float r = length(c);
  float vignette = smoothstep(0.45, 1.05, r);
  float grain = hash(gl_FragCoord.xy + fract(uTime) * 97.0) - 0.5;

  vec3 col = vec3(0.0);
  float alpha = vignette * 0.55;

  float danger = uDanger * smoothstep(0.35, 0.95, r);
  col = mix(col, vec3(0.9, 0.08, 0.04), danger);
  alpha = max(alpha, danger * 0.6);

  col += vec3(1.0, 0.85, 0.7) * uFlash;
  alpha = max(alpha, uFlash * 0.5);

  gl_FragColor = vec4(col + grain * 0.06, alpha + abs(grain) * 0.05);
}
`

export class Overlay {
  readonly mesh: THREE.Mesh
  readonly uniforms = {
    uTime: { value: 0 },
    uDanger: { value: 0 },
    uFlash: { value: 0 },
    uAspect: { value: new THREE.Vector2(1, 1) }
  }

  constructor() {
    const material = new THREE.ShaderMaterial({
      vertexShader,
      fragmentShader,
      uniforms: this.uniforms,
      transparent: true,
      depthTest: false,
      depthWrite: false
    })
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material)
    this.mesh.frustumCulled = false
    this.mesh.renderOrder = 999
  }

  setAspect(aspect: number): void {
    this.uniforms.uAspect.value.set(aspect, 1)
  }
}
