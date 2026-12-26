/* How a garment fits, as the body service measured it (services-python/body-service/app/fit.py).
   Every garment mesh carries a value per point: 0 touches without stretch, -1 is as
   far as the fabric gives, below that it will not go on, +1 is very loose. */
import * as THREE from 'three'

// Red to blue with green for "right": the steps also differ in lightness, for
// shoppers who see red and green alike.
export const FIT_COLORS = [
  [-1.0, '#c81e3a'],
  [-0.55, '#f0662f'],
  [-0.2, '#f7c948'],
  [0.08, '#4fbf7a'],
  [0.35, '#35b3a8'],
  [1.0, '#2f62c9'],
]
const FIT_OPACITY = 0.55
export const TOO_TIGHT = '#d3122e'

const f = (x) => x.toFixed(3)
const rgb = (hex) => {
  const c = new THREE.Color(hex)      // linear, as the shader works
  return `vec3(${f(c.r)}, ${f(c.g)}, ${f(c.b)})`
}
const ramp = FIT_COLORS.slice(1).map(([at, hex], i) =>
  `c = mix(c, ${rgb(hex)}, smoothstep(${f(FIT_COLORS[i][0])}, ${f(at)}, v));`).join('\n    ')

/**
 * Lets a garment material fade between its own fabric and the fit colours, and
 * shade the parts red that are tighter than the fabric can give.
 * With the fit colours the garment turns see-through, so the body shows under it.
 * `solid` is how opaque it is in its own fabric.
 * Returns the fade: call it every frame with whether the fit colours should show.
 */
export function addFitColors(mesh, solid = 1) {
  const { material } = mesh
  // Only the cloth nearest to the viewer is seen through, never the garment's own
  // back or folds: this hidden copy fills the depth first.
  const front = new THREE.Mesh(mesh.geometry, new THREE.MeshBasicMaterial({
    colorWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1,
  }))
  front.raycast = () => {}
  front.renderOrder = mesh.renderOrder - 0.5
  front.material.transparent = true          // drawn in order with the garments, after the body
  mesh.add(front)
  let clear = null
  const uniforms = { uFit: { value: 0 } }
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms)
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float _fit;\nvarying float vFit;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvFit = _fit;')
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
  varying float vFit;
  uniform float uFit;
  vec3 fitColor(float v) {
    vec3 c = ${rgb(FIT_COLORS[0][1])};
    ${ramp}
    return c;
  }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
  float tooTight = smoothstep(-0.35, -1.25, vFit) * (1.0 - uFit);
  diffuseColor.rgb = mix(diffuseColor.rgb, ${rgb(TOO_TIGHT)}, 0.85 * tooTight);
  diffuseColor.rgb = mix(diffuseColor.rgb, fitColor(vFit), uFit);`)
  }
  material.customProgramCacheKey = () => 'manikan-fit'
  return function fade(show, delta) {
    const goal = show ? 1 : 0
    const next = THREE.MathUtils.damp(uniforms.uFit.value, goal, 9, delta)
    const now = uniforms.uFit.value = Math.abs(next - goal) < 0.004 ? goal : next
    material.opacity = solid + (FIT_OPACITY - solid) * now
    if (clear !== material.opacity < 1) {
      clear = material.opacity < 1
      material.transparent = clear
      material.forceSinglePass = true
      material.needsUpdate = true
      front.visible = clear
    }
    mesh.castShadow = !show && solid === 1    // no shadow of the garment on the body it lets through
    return now
  }
}

const ZONES = {
  waist: 'Waist', hips: 'Hips', thighs: 'Thighs', calves: 'Calves',
  chest: 'Chest', 'upper arms': 'Upper arms',
}
const PLURAL = new Set(['hips', 'thighs', 'calves', 'upper arms'])
export const zoneName = (zone) => ZONES[zone] || zone

/** "4 cm of room", "2 cm of stretch", "28 cm too small" for one zone. */
export function zoneText({ state, ease_cm: ease }) {
  const cm = Math.round(Math.abs(ease))
  if (state === 'no') return `${Math.max(cm, 1)} cm too small`
  if (ease < 0) return cm < 1 ? 'Close to the body' : `Stretches ${cm} cm`
  return cm < 1 ? 'Close to the body' : `${cm} cm of room`
}

/** The sentence for a garment that does not go on, or null. */
export function wontGoOn(report) {
  if (report?.state !== 'no') return null
  const worst = report.zones.filter((z) => z.state === 'no').sort((a, b) => b.stretch_pct - a.stretch_pct)[0]
  const cm = Math.max(Math.round(-worst.ease_cm), 1)
  const zone = zoneName(worst.zone).toLowerCase()
  return {
    title: report.size ? `Size ${report.size} won’t go on` : `This size won’t go on`,
    reason: `The ${zone} ${PLURAL.has(worst.zone) ? 'are' : 'is'} ${cm} cm smaller than yours, more than the fabric can stretch.`,
  }
}

export const STATE_TEXT = { good: 'Fits well', tight: 'Tight', loose: 'Loose', no: 'Won’t go on' }
