import ClothWorker from './worker?worker&inline'
import { createOutfit } from './cloth'

/**
 * Makes the worn garments pullable. The simulation runs in a worker, so turning the
 * model stays smooth on a slow phone. A shop whose security policy blocks inline
 * workers gets the same cloth on the main thread.
 *
 * meshes: the garments' THREE.Mesh, in the order of scene.garments.
 * scene: createOutfit's argument.
 */
export function makePullable(meshes, scene) {
  const parts = meshes.map((mesh) => {
    const { position, normal } = mesh.geometry.attributes
    return { mesh, position, normal, restPosition: position.array.slice(), restNormal: normal.array.slice(), away: false }
  })
  let worker = null
  let outfit = null
  let ready = false
  let disposed = false
  let waiting = false          // one request to the worker at a time
  let moving = false
  let holding = false
  let by = null
  let room = null
  let spare = parts.map((g) => ({ positions: new Float32Array(g.restPosition.length), normals: new Float32Array(g.restNormal.length) }))

  const show = (g, positions, normals) => {
    g.position.array.set(positions); g.normal.array.set(normals)
    g.position.needsUpdate = true; g.normal.needsUpdate = true
    g.mesh.geometry.computeBoundingSphere()
  }
  const showAll = (states, shapes) => {
    parts.forEach((g, i) => {
      if (states[i]) show(g, shapes[i].positions, shapes[i].normals)
      else if (g.away) show(g, g.restPosition, g.restNormal)
      g.away = states[i]
    })
    moving = holding || states.some(Boolean)
  }

  const started = new Promise((resolve) => {
    const onMain = () => {
      worker?.terminate(); worker = null
      setTimeout(() => {
        if (disposed) return
        outfit = createOutfit(scene); ready = true; waiting = false; resolve()
      }, 0)
    }
    try {
      worker = new ClothWorker()
      worker.onerror = (e) => { e.preventDefault?.(); if (!outfit) onMain() }
      worker.onmessage = ({ data }) => {
        if (data.type === 'ready') { ready = true; resolve(); return }
        waiting = false
        room = data.room
        spare = data.shapes
        if (!disposed) showAll(data.moving, data.shapes)
      }
      worker.postMessage({ type: 'setup', scene })
    } catch {
      onMain()
    }
  })

  return {
    meshes,
    started,
    get ready() { return ready },
    get room() { return holding ? room : null },
    grab(mesh, vertex) {
      const which = meshes.indexOf(mesh)
      holding = true; moving = true; by = [0, 0, 0]; room = null
      if (outfit) outfit.grab(which, vertex)
      else worker.postMessage({ type: 'grab', which, vertex })
    },
    pull(x, y, z) { by = [x, y, z] },
    release() {
      if (!holding) return
      holding = false; by = null
      if (outfit) outfit.release()
      else worker?.postMessage({ type: 'release' })
    },
    frame(dt) {
      if (!ready || !moving) return
      if (outfit) {
        if (by) outfit.pull(...by)
        const states = outfit.step(dt).slice()
        room = outfit.room()
        showAll(states, outfit.cloths)
      } else if (!waiting) {
        waiting = true
        worker.postMessage({ type: 'step', dt, by, shapes: spare }, spare.flatMap((s) => [s.positions.buffer, s.normals.buffer]))
      }
    },
    dispose() {
      disposed = true
      worker?.terminate()
      showAll(parts.map(() => false), [])
    },
  }
}
