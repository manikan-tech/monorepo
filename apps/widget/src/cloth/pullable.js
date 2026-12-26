import ClothWorker from './worker?worker&inline'
import { createCloth } from './cloth'

/**
 * Makes one garment mesh pullable. The simulation runs in a worker, so turning the
 * model stays smooth on a slow phone. A shop whose security policy blocks inline
 * workers gets the same cloth on the main thread.
 *
 * mesh: the garment's THREE.Mesh. scene: createCloth's argument.
 */
export function makePullable(mesh, scene) {
  const position = mesh.geometry.attributes.position
  const normal = mesh.geometry.attributes.normal
  const restPosition = position.array.slice()
  const restNormal = normal.array.slice()
  let worker = null
  let cloth = null
  let ready = false
  let disposed = false
  let waiting = false          // one request to the worker at a time
  let moving = false
  let holding = false
  let by = null
  let room = null
  let spare = { positions: new Float32Array(restPosition.length), normals: new Float32Array(restNormal.length) }

  const show = (positions, normals) => {
    position.array.set(positions); normal.array.set(normals)
    position.needsUpdate = true; normal.needsUpdate = true
    mesh.geometry.computeBoundingSphere()
  }
  const settle = () => { show(restPosition, restNormal); moving = false }

  const started = new Promise((resolve) => {
    const onMain = () => {
      worker?.terminate(); worker = null
      setTimeout(() => {
        if (disposed) return
        cloth = createCloth(scene); ready = true; waiting = false; resolve()
      }, 0)
    }
    try {
      worker = new ClothWorker()
      worker.onerror = (e) => { e.preventDefault?.(); if (!cloth) onMain() }
      worker.onmessage = ({ data }) => {
        if (data.type === 'ready') { ready = true; resolve(); return }
        waiting = false
        room = data.room
        spare = data
        if (disposed) return
        if (data.moving || holding) show(data.positions, data.normals)
        else settle()
      }
      worker.postMessage({ type: 'setup', scene })
    } catch {
      onMain()
    }
  })

  return {
    mesh,
    started,
    get ready() { return ready },
    get moving() { return moving },
    get room() { return holding ? room : null },
    grab(vertex) {
      holding = true; moving = true; by = [0, 0, 0]; room = null
      if (cloth) cloth.grab(vertex)
      else worker.postMessage({ type: 'grab', vertex })
    },
    pull(x, y, z) { by = [x, y, z] },
    release() {
      if (!holding) return
      holding = false; by = null
      if (cloth) cloth.release()
      else worker?.postMessage({ type: 'release' })
    },
    frame(dt) {
      if (!ready || !moving) return
      if (cloth) {
        if (by) cloth.pull(...by)
        const more = cloth.step(dt)
        room = cloth.room()
        if (more || holding) show(cloth.positions, cloth.normals)
        else settle()
      } else if (!waiting) {
        waiting = true
        const { positions, normals } = spare
        worker.postMessage({ type: 'step', dt, by, positions, normals }, [positions.buffer, normals.buffer])
      }
    },
    dispose() {
      disposed = true
      worker?.terminate()
      settle()
    },
  }
}
