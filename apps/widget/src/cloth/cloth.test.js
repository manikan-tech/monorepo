import test from 'node:test'
import assert from 'node:assert/strict'
import { createCloth, createOutfit } from './cloth.js'

/** An upright tube, faces looking outwards. */
function tube(radius, low, high, rows, around) {
  const pos = [], index = []
  for (let j = 0; j <= rows; j++) {
    for (let i = 0; i < around; i++) {
      const a = (2 * Math.PI * i) / around
      pos.push(radius * Math.sin(a), low + ((high - low) * j) / rows, radius * Math.cos(a))
      if (j < rows) {
        const k = j * around + i, n = j * around + ((i + 1) % around)
        index.push(k, n, n + around, k, n + around, k + around)
      }
    }
  }
  return { pos: Float32Array.from(pos), index: Uint32Array.from(index) }
}
const BODY = tube(0.15, 0, 1, 60, 60)
const front = (mesh) => {          // the vertex in the middle of the front
  let best = 0
  for (let i = 0; i < mesh.pos.length / 3; i++) {
    const far = (k) => Math.abs(mesh.pos[3 * k]) + Math.abs(mesh.pos[3 * k + 1] - 0.5) - mesh.pos[3 * k + 2]
    if (far(i) < far(best)) best = i
  }
  return best
}
function pullForward(radius) {
  const garment = tube(radius, 0.25, 0.75, 50, 100)
  const cloth = createCloth({ garment, body: BODY, kind: 'pants' })
  cloth.grab(front(garment))
  for (let i = 0; i < 90; i++) { cloth.pull(0, 0, 0.3 * Math.min(i / 30, 1)); cloth.step(1 / 60) }
  return { garment, cloth, room: cloth.room() }
}

test('a loose garment comes further off the body than a close one, and stops when it is taut', () => {
  // a band of cloth round a 30 cm wide body can be pulled 4 cm off with 6 mm of
  // room all round, and 20 cm off with 5 cm, before it is taut
  const close = pullForward(0.156).room
  const loose = pullForward(0.2).room
  assert.ok(close > 0.03 && close < 0.055, `close-fitting cloth came ${close} m off`)
  assert.ok(loose > 0.12 && loose < 0.21, `loose cloth came ${loose} m off`)
})

test('cloth never passes through the body', () => {
  const { cloth, garment } = pullForward(0.18)
  cloth.release()
  cloth.grab(front(garment))
  for (let i = 0; i < 60; i++) { cloth.pull(0, 0, -0.3); cloth.step(1 / 60) }        // pushed at the body
  for (let i = 0; i < cloth.positions.length; i += 3) {
    assert.ok(Math.hypot(cloth.positions[i], cloth.positions[i + 2]) > 0.148)
  }
})

test('let go, it returns to exactly the drape it started from and goes to sleep', () => {
  const { cloth, garment } = pullForward(0.18)
  cloth.release()
  let frames = 0
  while (cloth.step(1 / 60) && frames < 600) frames++
  assert.ok(frames < 300, `still moving after ${frames} frames`)
  assert.deepEqual(cloth.positions, garment.pos)
  assert.equal(cloth.step(1 / 60), false)
  assert.equal(cloth.room(), null)
})

test('a garment worn on top stays outside the one below', () => {
  const inner = tube(0.17, 0, 0.6, 40, 80)
  const garment = tube(0.18, 0.4, 0.9, 50, 100)
  const cloth = createCloth({ garment, body: BODY, kind: 'tshirt', under: inner })
  cloth.grab(front(garment))
  for (let i = 0; i < 60; i++) { cloth.pull(0, 0, -0.2); cloth.step(1 / 60) }
  for (let i = 0; i < cloth.positions.length; i += 3) {
    if (cloth.positions[i + 1] < 0.6) assert.ok(Math.hypot(cloth.positions[i], cloth.positions[i + 2]) > 0.17)
  }
})

test('trousers pulled outwards push the shirt over them along, and both come back', () => {
  const trousers = { ...tube(0.18, 0, 0.6, 50, 100), kind: 'pants' }
  const shirt = { ...tube(0.2, 0.4, 0.9, 50, 100), kind: 'tshirt' }
  const outfit = createOutfit({ garments: [shirt, trousers], body: BODY })
  const at = front({ pos: trousers.pos.map((v, i) => (i % 3 === 1 ? v + 0.12 : v)) })       // just below the hem
  outfit.grab(1, at)
  for (let i = 0; i < 80; i++) { outfit.pull(0, 0.05, 0.3 * Math.min(i / 30, 1)); outfit.step(1 / 60) }
  const [top, below] = outfit.cloths.map((c) => c.positions)
  // the furthest trousers and shirt points in front, in the band both cover
  const reach = (p) => { let z = 0; for (let i = 0; i < p.length; i += 3) if (p[i + 1] > 0.42 && p[i + 1] < 0.5) z = Math.max(z, p[i + 2]); return z }
  assert.ok(reach(below) > 0.2, `the trousers only came to ${reach(below)}`)
  assert.ok(reach(top) > reach(below), `shirt ${reach(top)}, trousers ${reach(below)}`)
  outfit.release()
  let frames = 0
  while (outfit.step(1 / 60).some(Boolean) && frames < 600) frames++
  assert.ok(frames < 300, `still moving after ${frames} frames`)
  assert.deepEqual(top, shirt.pos)
  assert.deepEqual(below, trousers.pos)
})
