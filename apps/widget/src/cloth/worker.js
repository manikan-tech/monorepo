import { createOutfit } from './cloth'

/* The whole outfit in one worker, so its garments can push each other. Every answer
   hands its buffers over, and the page hands them back with the next request, so
   nothing is allocated while cloth moves. */
let outfit = null

self.onmessage = ({ data }) => {
  if (data.type === 'setup') {
    outfit = createOutfit(data.scene)
    self.postMessage({ type: 'ready' })
  } else if (data.type === 'grab') {
    outfit?.grab(data.which, data.vertex)
  } else if (data.type === 'release') {
    outfit?.release()
  } else if (data.type === 'step') {
    if (data.by) outfit.pull(...data.by)
    const moving = outfit.step(data.dt).slice()
    const { shapes } = data
    outfit.cloths.forEach((cloth, i) => {
      if (!moving[i]) return
      shapes[i].positions.set(cloth.positions)
      shapes[i].normals.set(cloth.normals)
    })
    self.postMessage({ type: 'moved', moving, room: outfit.room(), shapes },
      shapes.flatMap((s) => [s.positions.buffer, s.normals.buffer]))
  }
}
