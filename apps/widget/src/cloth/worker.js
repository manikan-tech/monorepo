import { createCloth } from './cloth'

/* One garment per worker. Every answer hands its buffers over, and the page hands
   them back with the next request, so nothing is allocated while cloth moves. */
let cloth = null

self.onmessage = ({ data }) => {
  if (data.type === 'setup') {
    cloth = createCloth(data.scene)
    self.postMessage({ type: 'ready' })
  } else if (data.type === 'grab') {
    cloth?.grab(data.vertex)
  } else if (data.type === 'release') {
    cloth?.release()
  } else if (data.type === 'step') {
    if (data.by) cloth.pull(...data.by)
    const moving = cloth.step(data.dt)
    const { positions, normals } = data
    positions.set(cloth.positions)
    normals.set(cloth.normals)
    self.postMessage({ type: 'moved', moving, room: cloth.room(), positions, normals },
      [positions.buffer, normals.buffer])
  }
}
