/* ─────────────────────────────────────────────────────────────────────────
   Cloth the shopper can pull, on top of a finished drape.

   The drape from the server is the resting state: gravity, folds and contact are
   already in it. Only the *movement away* from it is simulated, so the garment
   returns to exactly that picture when it is let go, and nothing runs until then.

   About 1100 points spread over the garment are simulated; their movement is laid
   over the full mesh, which keeps every baked fold. The points are held by
     - threads that cannot get longer than the cloth between two points (a fold
       can open, the cloth cannot stretch beyond its fabric),
     - a pull towards the resting shape, stronger where the garment sits tight,
     - the body, as a distance field, so cloth never passes through skin.

   Plain arrays in and out, no three.js: it runs in a worker, on the main thread
   and in node. Units are metres and seconds.
   ───────────────────────────────────────────────────────────────────────── */

const POINTS = 1100
const CELL = 0.014
const SKIN = 0.004            // closest the cloth comes to the skin, unless it rests closer
const GRAB_RADIUS = 0.055
const FABRIC = {
  // stretch: how much longer a thread may get. bend: how far a pull spreads.
  tshirt: { stretch: 1.05, hold: 45, bend: 2200, damp: 4.5 },
  pants: { stretch: 1.01, hold: 70, bend: 4200, damp: 5.5 },
}

/** Vertices at the same place are one point of the cloth (a mesh is split along its seams). */
function weld(pos) {
  const n = pos.length / 3
  const id = new Int32Array(n)
  const seen = new Map()
  const first = []
  for (let i = 0; i < n; i++) {
    const key = `${Math.round(pos[3 * i] * 1e5)},${Math.round(pos[3 * i + 1] * 1e5)},${Math.round(pos[3 * i + 2] * 1e5)}`
    let k = seen.get(key)
    if (k === undefined) { k = first.length; seen.set(key, k); first.push(i) }
    id[i] = k
  }
  const p = new Float64Array(first.length * 3)
  first.forEach((v, k) => { for (let c = 0; c < 3; c++) p[3 * k + c] = pos[3 * v + c] })
  return { id, p }
}

/** Neighbours of every point along the mesh, as one flat list. */
function neighbours(count, index, id) {
  const pairs = new Set()
  for (let t = 0; t < index.length; t += 3) {
    for (let e = 0; e < 3; e++) {
      const a = id[index[t + e]]
      const b = id[index[t + ((e + 1) % 3)]]
      if (a !== b) { pairs.add(a * count + b); pairs.add(b * count + a) }
    }
  }
  const start = new Int32Array(count + 1)
  for (const k of pairs) start[Math.floor(k / count) + 1]++
  for (let i = 0; i < count; i++) start[i + 1] += start[i]
  const fill = start.slice()
  const list = new Int32Array(pairs.size)
  for (const k of pairs) list[fill[Math.floor(k / count)]++] = k % count
  return { start, list }
}

const between = (p, a, b) => Math.hypot(p[3 * a] - p[3 * b], p[3 * a + 1] - p[3 * b + 1], p[3 * a + 2] - p[3 * b + 2])

/** Distance along the cloth from some points, up to `limit`. Returns the points reached. */
function spread(p, near, sources, limit, dist, owner) {
  const heap = []
  const push = (d, v) => {
    let i = heap.length
    heap.push([d, v])
    while (i > 0) {
      const up = (i - 1) >> 1
      if (heap[up][0] <= d) break
      heap[i] = heap[up]; heap[up] = [d, v]; i = up
    }
  }
  const pop = () => {
    const top = heap[0]
    const last = heap.pop()
    if (heap.length) {
      let i = 0
      for (;;) {
        let c = 2 * i + 1
        if (c >= heap.length) break
        if (c + 1 < heap.length && heap[c + 1][0] < heap[c][0]) c++
        if (heap[c][0] >= last[0]) break
        heap[i] = heap[c]; i = c
      }
      heap[i] = last
    }
    return top
  }
  const reached = []
  sources.forEach((v, k) => { dist[v] = 0; if (owner) owner[v] = k; push(0, v) })
  while (heap.length) {
    const [d, v] = pop()
    if (d > dist[v]) continue
    reached.push(v)
    for (let e = near.start[v]; e < near.start[v + 1]; e++) {
      const w = near.list[e]
      const next = d + between(p, v, w)
      if (next <= limit && next < dist[w]) {
        dist[w] = next
        if (owner) owner[w] = owner[v]
        push(next, w)
      }
    }
  }
  return reached
}

/** Signed distance to the body (positive outside) on a grid round the garment. */
function bodyField(garment, pos, index) {
  const lo = [Infinity, Infinity, Infinity]
  const hi = [-Infinity, -Infinity, -Infinity]
  for (let i = 0; i < garment.length; i++) {
    lo[i % 3] = Math.min(lo[i % 3], garment[i]); hi[i % 3] = Math.max(hi[i % 3], garment[i])
  }
  for (let c = 0; c < 3; c++) { lo[c] -= 0.12; hi[c] += 0.12 }
  const n = [0, 1, 2].map((c) => Math.ceil((hi[c] - lo[c]) / CELL) + 1)

  // the skin as points with a direction: corners and middles of its faces
  const verts = pos.length / 3
  const faces = index.length / 3
  const sp = new Float32Array((verts + faces) * 3)
  const sn = new Float32Array((verts + faces) * 3)
  sp.set(pos)
  for (let f = 0; f < faces; f++) {
    const [a, b, c] = [3 * index[3 * f], 3 * index[3 * f + 1], 3 * index[3 * f + 2]]
    const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2]
    const vx = pos[c] - pos[a], vy = pos[c + 1] - pos[a + 1], vz = pos[c + 2] - pos[a + 2]
    const m = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx]
    for (let k = 0; k < 3; k++) {
      sp[3 * (verts + f) + k] = (pos[a + k] + pos[b + k] + pos[c + k]) / 3
      sn[3 * (verts + f) + k] = m[k]
      sn[a + k] += m[k]; sn[b + k] += m[k]; sn[c + k] += m[k]
    }
  }
  for (let i = 0; i < sn.length; i += 3) {
    const l = Math.hypot(sn[i], sn[i + 1], sn[i + 2]) || 1
    sn[i] /= l; sn[i + 1] /= l; sn[i + 2] /= l
  }

  const [nx, ny, nz] = n
  const best = new Int32Array(nx * ny * nz).fill(-1)
  const far = new Float32Array(best.length).fill(Infinity)
  const offer = (cell, x, y, z, s) => {
    const dx = lo[0] + x * CELL - sp[3 * s], dy = lo[1] + y * CELL - sp[3 * s + 1], dz = lo[2] + z * CELL - sp[3 * s + 2]
    const d = dx * dx + dy * dy + dz * dz
    if (d < far[cell]) { far[cell] = d; best[cell] = s }
  }
  for (let s = 0; s < sp.length / 3; s++) {
    const x = Math.round((sp[3 * s] - lo[0]) / CELL)
    const y = Math.round((sp[3 * s + 1] - lo[1]) / CELL)
    const z = Math.round((sp[3 * s + 2] - lo[2]) / CELL)
    if (x >= 0 && y >= 0 && z >= 0 && x < nx && y < ny && z < nz) offer(x + nx * (y + ny * z), x, y, z, s)
  }
  // hand the nearest skin point on from cell to cell, there and back, twice
  const steps = [[1, 1], [-1, -1], [1, 1], [-1, -1]]
  for (const [dir] of steps) {
    for (let k = 0; k < nz; k++) {
      const z = dir > 0 ? k : nz - 1 - k
      for (let j = 0; j < ny; j++) {
        const y = dir > 0 ? j : ny - 1 - j
        for (let i = 0; i < nx; i++) {
          const x = dir > 0 ? i : nx - 1 - i
          const cell = x + nx * (y + ny * z)
          const px = x - dir, py = y - dir, pz = z - dir
          const okx = px >= 0 && px < nx, oky = py >= 0 && py < ny, okz = pz >= 0 && pz < nz
          let s
          if (okx && (s = best[cell - dir]) >= 0) offer(cell, x, y, z, s)
          if (oky && (s = best[cell - dir * nx]) >= 0) offer(cell, x, y, z, s)
          if (okz && (s = best[cell - dir * nx * ny]) >= 0) offer(cell, x, y, z, s)
          if (okx && oky && (s = best[cell - dir * (1 + nx)]) >= 0) offer(cell, x, y, z, s)
          if (oky && okz && (s = best[cell - dir * (nx + nx * ny)]) >= 0) offer(cell, x, y, z, s)
          if (okx && okz && (s = best[cell - dir * (1 + nx * ny)]) >= 0) offer(cell, x, y, z, s)
        }
      }
    }
  }
  const value = new Float32Array(best.length)
  for (let z = 0, cell = 0; z < nz; z++) {
    for (let y = 0; y < ny; y++) {
      for (let x = 0; x < nx; x++, cell++) {
        const s = best[cell]
        if (s < 0) { value[cell] = 1; continue }
        const dx = lo[0] + x * CELL - sp[3 * s], dy = lo[1] + y * CELL - sp[3 * s + 1], dz = lo[2] + z * CELL - sp[3 * s + 2]
        const along = dx * sn[3 * s] + dy * sn[3 * s + 1] + dz * sn[3 * s + 2]
        const d = Math.sqrt(far[cell])
        const t = Math.min(Math.max((d - 0.015) / 0.025, 0), 1)
        value[cell] = along * (1 - t) + (along < 0 ? -d : d) * t
      }
    }
  }

  // [distance, direction away from the body] at a place, by linear interpolation
  const out = new Float64Array(4)
  return function at(x, y, z) {
    const gx = Math.min(Math.max((x - lo[0]) / CELL, 0), nx - 1.001)
    const gy = Math.min(Math.max((y - lo[1]) / CELL, 0), ny - 1.001)
    const gz = Math.min(Math.max((z - lo[2]) / CELL, 0), nz - 1.001)
    const i = gx | 0, j = gy | 0, k = gz | 0
    const a = gx - i, b = gy - j, c = gz - k
    const o = i + nx * (j + ny * k), Y = nx, Z = nx * ny
    const v0 = value[o], v1 = value[o + 1], v2 = value[o + Y], v3 = value[o + Y + 1]
    const v4 = value[o + Z], v5 = value[o + Z + 1], v6 = value[o + Z + Y], v7 = value[o + Z + Y + 1]
    const x0 = v0 + (v1 - v0) * a, x1 = v2 + (v3 - v2) * a, x2 = v4 + (v5 - v4) * a, x3 = v6 + (v7 - v6) * a
    const y0 = x0 + (x1 - x0) * b, y1 = x2 + (x3 - x2) * b
    out[0] = y0 + (y1 - y0) * c
    const dx = ((v1 - v0) * (1 - b) + (v3 - v2) * b) * (1 - c) + ((v5 - v4) * (1 - b) + (v7 - v6) * b) * c
    const dy = (x1 - x0) * (1 - c) + (x3 - x2) * c
    const dz = y1 - y0
    const l = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1
    out[1] = dx / l; out[2] = dy / l; out[3] = dz / l
    return out
  }
}

/** Which of `points` lie within `reach` of any of `others`. */
function close(points, others, reach) {
  const hit = new Uint8Array(points.length / 3)
  if (!others?.length) return hit
  const key = (x, y, z) => `${Math.floor(x / reach)},${Math.floor(y / reach)},${Math.floor(z / reach)}`
  const cells = new Map()
  for (let i = 0; i < others.length; i += 3) {
    const k = key(others[i], others[i + 1], others[i + 2])
    if (!cells.has(k)) cells.set(k, [])
    cells.get(k).push(i)
  }
  for (let i = 0; i < hit.length; i++) {
    const [x, y, z] = [points[3 * i], points[3 * i + 1], points[3 * i + 2]]
    for (let c = 0; c < 27 && !hit[i]; c++) {
      const list = cells.get(key(x + ((c % 3) - 1) * reach, y + ((((c / 3) | 0) % 3) - 1) * reach, z + (((c / 9) | 0) - 1) * reach))
      if (list?.some((o) => Math.hypot(others[o] - x, others[o + 1] - y, others[o + 2] - z) < reach)) hit[i] = 1
    }
  }
  return hit
}

/**
 * How far the garment underneath stands off the middle of the body, by height and
 * direction, as it is right now. The garment on top may not come inside it.
 */
function createShell(inner, outer) {
  let low = Infinity, high = -Infinity
  for (let i = 1; i < outer.length; i += 3) low = Math.min(low, outer[i])
  for (let i = 1; i < inner.pos.length; i += 3) high = Math.max(high, inner.pos[i])
  low -= 0.2; high += 0.1
  let cx = 0, cz = 0, m = 0
  for (let i = 0; i < inner.pos.length; i += 3) {
    if (inner.pos[i + 1] > low + 0.2) { cx += inner.pos[i]; cz += inner.pos[i + 2]; m++ }
  }
  cx /= m || 1; cz /= m || 1
  const AROUND = 160, UP = 0.012
  const rows = Math.max(Math.ceil((high - low) / UP), 1) + 1
  const raw = new Float32Array(rows * AROUND), wide = new Float32Array(rows * AROUND)
  const turn = AROUND / (2 * Math.PI)
  const mark = (x, y, z) => {
    const j = Math.round((y - low) / UP)
    if (j < 0 || j >= rows) return
    const dx = x - cx, dz = z - cz
    const i = (Math.round(Math.atan2(dx, dz) * turn) + AROUND) % AROUND
    const d = Math.sqrt(dx * dx + dz * dz)
    if (d > raw[j * AROUND + i]) raw[j * AROUND + i] = d
  }
  const out = new Float64Array(4)
  return {
    update(pos) {
      raw.fill(0)
      const index = inner.index
      for (let i = 0; i < pos.length; i += 3) if (pos[i + 1] > low) mark(pos[i], pos[i + 1], pos[i + 2])
      for (let t = 0; t < index.length; t += 3) {
        const a = 3 * index[t], b = 3 * index[t + 1], c = 3 * index[t + 2]
        if (pos[a + 1] > low) mark((pos[a] + pos[b] + pos[c]) / 3, (pos[a + 1] + pos[b + 1] + pos[c + 1]) / 3, (pos[a + 2] + pos[b + 2] + pos[c + 2]) / 3)
      }
      for (let j = 0; j < rows; j++) {          // close the holes between the points
        for (let i = 0; i < AROUND; i++) {
          let d = 0
          for (let k = Math.max(j - 1, 0); k <= Math.min(j + 1, rows - 1); k++) {
            const o = k * AROUND
            d = Math.max(d, raw[o + i], raw[o + (i + 1) % AROUND], raw[o + (i + AROUND - 1) % AROUND])
          }
          wide[j * AROUND + i] = d
        }
      }
    },
    /** [how far outside the garment below, direction outwards x and z], or null beside it. */
    at(x, y, z) {
      const gy = (y - low) / UP
      if (gy < 0 || gy >= rows - 1) return null
      const dx = x - cx, dz = z - cz
      const ga = ((Math.atan2(dx, dz) * turn) + AROUND) % AROUND
      const j = gy | 0, i = ga | 0, b = gy - j, a = ga - i
      const o = j * AROUND, n = (i + 1) % AROUND
      const v0 = wide[o + i % AROUND], v1 = wide[o + n], v2 = wide[o + AROUND + i % AROUND], v3 = wide[o + AROUND + n]
      if (!v0 || !v1 || !v2 || !v3) return null
      const d = Math.sqrt(dx * dx + dz * dz) || 1e-6
      out[0] = d - ((v0 + (v1 - v0) * a) * (1 - b) + (v2 + (v3 - v2) * a) * b)
      out[1] = dx / d; out[2] = dz / d
      return out
    },
  }
}

/**
 * garment: { pos, index, fit? } body: { pos, index }, as in the GLB.
 * under: { pos, index } of a garment worn below this one. over: points of one on top.
 */
export function createCloth({ garment, body, kind, under, over }) {
  const fabric = FABRIC[kind] || FABRIC.tshirt
  const rest = Float32Array.from(garment.pos)
  const fineCount = rest.length / 3
  const { id, p } = weld(rest)
  const count = p.length / 3
  const near = neighbours(count, garment.index, id)
  const field = bodyField(rest, body.pos, body.index)
  let floor = Infinity
  for (let i = 1; i < body.pos.length; i += 3) floor = Math.min(floor, body.pos[i])

  // ── the simulated points, evenly spread ──
  let area = 0
  for (let t = 0; t < garment.index.length; t += 3) {
    const [a, b, c] = [id[garment.index[t]], id[garment.index[t + 1]], id[garment.index[t + 2]]]
    const s1 = between(p, a, b), s2 = between(p, b, c), s3 = between(p, c, a), s = (s1 + s2 + s3) / 2
    area += Math.sqrt(Math.max(s * (s - s1) * (s - s2) * (s - s3), 0))
  }
  const gap = Math.sqrt(area / POINTS) * 0.88
  const taken = new Uint8Array(count)
  const scratch = new Float64Array(count).fill(Infinity)
  const points = []
  for (let i = 0, v = 0; i < count; i++) {
    v = (v + 7919) % count                   // a fixed shuffle: the same garment always behaves the same
    if (count % 7919 === 0) v = i
    if (taken[v]) continue
    points.push(v)
    for (const w of spread(p, near, [v], gap, scratch)) { taken[w] = 1; scratch[w] = Infinity }
  }
  const n = points.length
  const owner = new Int32Array(count).fill(-1)
  const all = new Float64Array(count).fill(Infinity)
  spread(p, near, points, Infinity, all, owner)

  const fitOf = new Float64Array(count)
  if (garment.fit) for (let i = 0; i < fineCount; i++) fitOf[id[i]] = garment.fit[i]

  // ── threads between points that touch ──
  const linked = Array.from({ length: n }, () => new Set())
  for (let v = 0; v < count; v++) {
    for (let e = near.start[v]; e < near.start[v + 1]; e++) {
      const a = owner[v], b = owner[near.list[e]]
      if (a >= 0 && b >= 0 && a !== b) { linked[a].add(b); linked[b].add(a) }
    }
  }
  const facing = new Float64Array(3 * count)
  for (let t = 0; t < garment.index.length; t += 3) {
    const [a, b, c] = [3 * id[garment.index[t]], 3 * id[garment.index[t + 1]], 3 * id[garment.index[t + 2]]]
    const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2]
    const vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2]
    const m = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx]
    for (const k of [a, b, c]) for (let j = 0; j < 3; j++) facing[k + j] += m[j]
  }
  for (let i = 0; i < facing.length; i += 3) {
    const l = Math.hypot(facing[i], facing[i + 1], facing[i + 2]) || 1
    for (let j = 0; j < 3; j++) facing[i + j] /= l
  }
  /** Length of the cloth from a to b: the straight line, bent onto the surface at its
      middle, and each half again. Mesh edges zigzag and would read up to 40 % long. */
  const along = (a, b, patch, depth) => {
    const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2, mz = (a[2] + b[2]) / 2
    if (!depth) return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])
    let v = 0, least = Infinity
    for (const w of patch) {
      const d = (p[3 * w] - mx) ** 2 + (p[3 * w + 1] - my) ** 2 + (p[3 * w + 2] - mz) ** 2
      if (d < least) { least = d; v = 3 * w }
    }
    const lift = (p[v] - mx) * facing[v] + (p[v + 1] - my) * facing[v + 1] + (p[v + 2] - mz) * facing[v + 2]
    const m = [mx + lift * facing[v], my + lift * facing[v + 1], mz + lift * facing[v + 2]]
    return along(a, m, patch, depth - 1) + along(m, b, patch, depth - 1)
  }
  const A = [], B = [], longest = []
  for (let a = 0; a < n; a++) {
    const reached = spread(p, near, [points[a]], gap * 2.6, scratch)
    for (const b of linked[a]) {
      if (b < a) continue
      const [pa, pb] = [3 * points[a], 3 * points[b]]
      const length = along([p[pa], p[pa + 1], p[pa + 2]], [p[pb], p[pb + 1], p[pb + 2]], reached, 2)
      A.push(a); B.push(b)
      // cloth that is already stretched round the body has no stretch left to give
      const tight = Math.min(Math.max(-(fitOf[points[a]] + fitOf[points[b]]) / 2, 0), 1)
      longest.push(length * (1 + (fabric.stretch - 1) * (1 - tight)))
    }
    for (const w of reached) scratch[w] = Infinity
  }
  const edges = A.length
  const ea = Int32Array.from(A), eb = Int32Array.from(B), max = Float64Array.from(longest)
  const degree = new Float64Array(n)
  for (let e = 0; e < edges; e++) { degree[ea[e]]++; degree[eb[e]]++ }

  // ── how the movement of the points is laid over the full mesh ──
  const wStart = new Int32Array(count + 1)
  const wPoint = [], wValue = []
  const reach = gap * 1.9
  for (let v = 0; v < count; v++) {
    if (owner[v] >= 0) {
      const mine = [owner[v], ...linked[owner[v]]]
      const w = mine.map((k) => {
        const d = between(p, v, points[k]) / reach
        return d < 1 ? (1 - d * d) ** 2 : 0
      })
      const sum = w.reduce((s, x) => s + x, 0)
      mine.forEach((k, j) => { if (w[j] > 0.004 * sum) { wPoint.push(k); wValue.push(w[j]) } })
      let kept = 0
      for (let j = wStart[v]; j < wValue.length; j++) kept += wValue[j]
      for (let j = wStart[v]; j < wValue.length; j++) wValue[j] /= kept
    }
    wStart[v + 1] = wPoint.length
  }
  const wp = Int32Array.from(wPoint), ww = Float32Array.from(wValue)

  // ── resting state of the points ──
  const r = new Float64Array(3 * n)
  points.forEach((v, k) => { for (let c = 0; c < 3; c++) r[3 * k + c] = p[3 * v + c] })
  const x = r.slice(), before = r.slice(), v = new Float64Array(3 * n)
  const below = close(r, over, 0.04)
  const shell = under ? createShell(under, rest) : null
  shell?.update(under.pos)
  // where the two rest closer than this, they may stay that close
  const clearance = (at, i) => {
    const s = shell?.at(at[3 * i], at[3 * i + 1], at[3 * i + 2])
    return s ? Math.min(s[0], 0.004) : 0.004
  }
  const overInner = Float64Array.from({ length: n }, (_, k) => clearance(r, k))
  const fineOverInner = Float32Array.from({ length: count }, (_, i) => clearance(p, i))
  const margin = new Float64Array(n), hold = new Float64Array(n)
  for (let k = 0; k < n; k++) {
    const d = field(r[3 * k], r[3 * k + 1], r[3 * k + 2])[0]
    margin[k] = Math.min(d, SKIN)
    const tight = Math.min(Math.max(-fitOf[points[k]], 0), 1.5)
    hold[k] = fabric.hold * (1 + 6 * tight) * (below[k] ? 8 : 1)
  }
  const fineMargin = new Float32Array(count)
  for (let i = 0; i < count; i++) {
    const d = field(p[3 * i], p[3 * i + 1], p[3 * i + 2])[0]
    fineMargin[i] = Math.min(d, SKIN)
  }

  const force = new Float64Array(3 * n)
  const positions = rest.slice()
  const moved = new Float32Array(3 * count)
  const normals = new Float32Array(rest.length)
  let grabbed = null
  let awake = false
  let substeps = 8

  function substep(h) {
    // pull towards the resting shape, and towards the movement of the neighbours.
    // In the hand the garment follows easily, let go it falls back smartly
    const ease = grabbed ? 0.4 : 1
    for (let k = 0; k < n; k++) {
      const s = ease * hold[k]
      for (let c = 3 * k; c < 3 * k + 3; c++) force[c] = -s * (x[c] - r[c]) - fabric.damp * v[c]
    }
    for (let e = 0; e < edges; e++) {
      const a = 3 * ea[e], b = 3 * eb[e]
      const ka = 1 / degree[ea[e]], kb = 1 / degree[eb[e]]
      for (let c = 0; c < 3; c++) {
        const f = fabric.bend * ((x[b + c] - r[b + c]) - (x[a + c] - r[a + c])) + 14 * (v[b + c] - v[a + c])
        force[a + c] += f * ka; force[b + c] -= f * kb
      }
    }
    if (grabbed) {
      for (const g of grabbed.points) {
        for (let c = 0; c < 3; c++) {
          const i = 3 * g.k + c
          const f = 7000 * (g.from[c] + grabbed.by[c] - x[i]) - 110 * v[i]
          force[i] += grabbed.grip * g.w * Math.min(Math.max(f, -900), 900)
        }
      }
    }
    for (let i = 0; i < 3 * n; i++) {
      v[i] += h * force[i]
      v[i] = v[i] > 4 ? 4 : v[i] < -4 ? -4 : v[i]
      before[i] = x[i]
      x[i] += h * v[i]
    }
    for (let round = 0; round < 6; round++) {
      for (let q = 0; q < edges; q++) {
        const e = round & 1 ? edges - 1 - q : q
        const a = 3 * ea[e], b = 3 * eb[e]
        const dx = x[b] - x[a], dy = x[b + 1] - x[a + 1], dz = x[b + 2] - x[a + 2]
        const d2 = dx * dx + dy * dy + dz * dz
        if (d2 > max[e] * max[e]) {
          const d = Math.sqrt(d2), s = 0.5 * (d - max[e]) / d
          x[a] += s * dx; x[a + 1] += s * dy; x[a + 2] += s * dz
          x[b] -= s * dx; x[b + 1] -= s * dy; x[b + 2] -= s * dz
        }
      }
    }
    if (grabbed) {
      // The hand gives way when the cloth round it is taut. Without this a strong
      // pull would stretch the threads faster than they can hand it on.
      let taut = 0
      for (const e of grabbed.threads) {
        const a = 3 * ea[e], b = 3 * eb[e]
        taut = Math.max(taut, Math.hypot(x[a] - x[b], x[a + 1] - x[b + 1], x[a + 2] - x[b + 2]) / max[e])
      }
      grabbed.grip = Math.min(Math.max(grabbed.grip * (taut > 1.03 ? 0.93 : 1.04), 0.004), 1)
    }
    for (let k = 0; k < n; k++) {
      const i = 3 * k
      const q = field(x[i], x[i + 1], x[i + 2])
      const deep = margin[k] - q[0]
      if (deep > 0) {
        x[i] += deep * q[1]; x[i + 1] += deep * q[2]; x[i + 2] += deep * q[3]
        // cloth on skin rubs: part of the sliding is lost
        const mx = x[i] - before[i], my = x[i + 1] - before[i + 1], mz = x[i + 2] - before[i + 2]
        const out = mx * q[1] + my * q[2] + mz * q[3]
        x[i] -= 0.12 * (mx - out * q[1]); x[i + 1] -= 0.12 * (my - out * q[2]); x[i + 2] -= 0.12 * (mz - out * q[3])
      }
      const s = shell?.at(x[i], x[i + 1], x[i + 2])
      if (s && s[0] < overInner[k]) {
        const push = overInner[k] - s[0]
        x[i] += push * s[1]; x[i + 2] += push * s[2]
        x[i] -= 0.1 * (x[i] - before[i] - push * s[1]); x[i + 2] -= 0.1 * (x[i + 2] - before[i + 2] - push * s[2])
      }
      if (x[i + 1] < floor) x[i + 1] = floor
    }
    for (let i = 0; i < 3 * n; i++) v[i] = (x[i] - before[i]) / h
  }

  function layOver() {
    for (let i = 0; i < count; i++) {
      let ux = 0, uy = 0, uz = 0
      for (let j = wStart[i]; j < wStart[i + 1]; j++) {
        const k = 3 * wp[j], w = ww[j]
        ux += w * (x[k] - r[k]); uy += w * (x[k + 1] - r[k + 1]); uz += w * (x[k + 2] - r[k + 2])
      }
      if (ux * ux + uy * uy + uz * uz > 1e-8) {
        const q = field(p[3 * i] + ux, p[3 * i + 1] + uy, p[3 * i + 2] + uz)
        const deep = fineMargin[i] - q[0]
        if (deep > 0) { ux += deep * q[1]; uy += deep * q[2]; uz += deep * q[3] }
      }
      const s = shell?.at(p[3 * i] + ux, p[3 * i + 1] + uy, p[3 * i + 2] + uz)
      if (s && s[0] < fineOverInner[i] - 1e-6) { const push = fineOverInner[i] - s[0]; ux += push * s[1]; uz += push * s[2] }
      moved[3 * i] = ux; moved[3 * i + 1] = uy; moved[3 * i + 2] = uz
    }
    for (let i = 0; i < fineCount; i++) {
      const k = 3 * id[i]
      positions[3 * i] = rest[3 * i] + moved[k]
      positions[3 * i + 1] = rest[3 * i + 1] + moved[k + 1]
      positions[3 * i + 2] = rest[3 * i + 2] + moved[k + 2]
    }
    // the same normals three.js would compute
    normals.fill(0)
    const index = garment.index
    for (let t = 0; t < index.length; t += 3) {
      const a = 3 * index[t], b = 3 * index[t + 1], c = 3 * index[t + 2]
      const ux = positions[c] - positions[b], uy = positions[c + 1] - positions[b + 1], uz = positions[c + 2] - positions[b + 2]
      const vx = positions[a] - positions[b], vy = positions[a + 1] - positions[b + 1], vz = positions[a + 2] - positions[b + 2]
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx
      normals[a] += nx; normals[a + 1] += ny; normals[a + 2] += nz
      normals[b] += nx; normals[b + 1] += ny; normals[b + 2] += nz
      normals[c] += nx; normals[c + 1] += ny; normals[c + 2] += nz
    }
    for (let i = 0; i < normals.length; i += 3) {
      const l = Math.sqrt(normals[i] * normals[i] + normals[i + 1] * normals[i + 1] + normals[i + 2] * normals[i + 2]) || 1
      normals[i] /= l; normals[i + 1] /= l; normals[i + 2] /= l
    }
  }

  return {
    stats: { points: n, edges, vertices: count },
    positions,
    normals,
    /** Take hold of the cloth at a vertex of the mesh. */
    grab(vertex) {
      const from = id[vertex]
      const list = []
      const reached = spread(p, near, [from], GRAB_RADIUS, scratch)
      for (let k = 0; k < n; k++) {
        const d = scratch[points[k]] / GRAB_RADIUS
        if (d < 1) list.push({ k, w: (1 - d * d) ** 2 })
      }
      for (const w of reached) scratch[w] = Infinity
      if (!list.length) list.push({ k: owner[from], w: 1 })
      for (const g of list) g.from = [x[3 * g.k], x[3 * g.k + 1], x[3 * g.k + 2]]
      list.sort((a, b) => b.w - a.w)
      const held = new Set(list.map((g) => g.k))
      const threads = []
      for (let e = 0; e < edges; e++) if (held.has(ea[e]) || held.has(eb[e])) threads.push(e)
      grabbed = { points: list, threads, by: [0, 0, 0], grip: 1 }
      awake = true
    },
    /** How far the hand has moved since grab(). */
    pull(dx, dy, dz) {
      if (!grabbed) return
      const l = Math.hypot(dx, dy, dz), s = l > 0.6 ? 0.6 / l : 1
      grabbed.by = [dx * s, dy * s, dz * s]
    },
    release() { grabbed = null },
    /** Distance from the skin to the cloth in the hand, in metres. */
    room() {
      if (!grabbed) return null
      const k = 3 * grabbed.points[0].k
      return Math.max(field(x[k], x[k + 1], x[k + 2])[0], 0)
    },
    /** The garment below has moved to `pos`; wakes this one where it is pushed. */
    follow(pos) {
      shell.update(pos)
      for (let k = 0; k < n && !awake; k++) {
        const s = shell.at(x[3 * k], x[3 * k + 1], x[3 * k + 2])
        if (s && s[0] < overInner[k] - 5e-4) awake = true
      }
    },
    /** Move on by dt. Returns false once the garment is back at rest. */
    step(dt) {
      if (!awake) return false
      const began = now()
      const h = Math.min(dt, 1 / 30) / substeps
      for (let i = 0; i < substeps; i++) substep(h)
      if (!grabbed) {
        let off = 0, fast = 0
        for (let i = 0; i < 3 * n; i++) { off = Math.max(off, Math.abs(x[i] - r[i])); fast = Math.max(fast, Math.abs(v[i])) }
        if (off < 4e-4 && fast < 0.01) { x.set(r); v.fill(0); awake = false }
      }
      layOver()
      // a slow phone takes fewer, larger steps rather than a lower frame rate
      const took = now() - began
      if (took > 14 && substeps > 4) substeps--
      return awake
    },
  }
}

/**
 * Everything the shopper wears, moving together: the garment on top rides on the
 * one below. garments: [{ pos, index, fit?, kind }], body: { pos, index }.
 */
export function createOutfit({ garments, body }) {
  const upper = garments.findIndex((g) => g.kind !== 'pants')
  const lower = garments.findIndex((g) => g.kind === 'pants')
  const both = upper >= 0 && lower >= 0
  const cloths = garments.map((g, i) => createCloth({
    garment: g, body, kind: g.kind,
    under: both && i === upper ? garments[lower] : undefined,
    over: both && i === lower ? garments[upper].pos : undefined,
  }))
  const order = both ? [lower, upper] : garments.map((_, i) => i)
  const moving = garments.map(() => false)
  let held = null
  return {
    cloths,
    grab(which, vertex) { held = cloths[which]; held.grab(vertex) },
    pull(x, y, z) { held?.pull(x, y, z) },
    release() { held?.release(); held = null },
    room: () => held?.room() ?? null,
    /** Returns for every garment whether it is away from its rest. */
    step(dt) {
      for (const i of order) {
        const was = moving[i]
        moving[i] = cloths[i].step(dt)
        if (both && i === lower && (was || moving[i])) cloths[upper].follow(cloths[lower].positions)
      }
      return moving
    },
  }
}

const now = () => (typeof performance === 'undefined' ? Date.now() : performance.now())
