import { useRef, useMemo, useState, useEffect, Suspense } from 'react'
import { Canvas, useFrame, useLoader, useThree } from '@react-three/fiber'
import { OrbitControls, ContactShadows, Center } from '@react-three/drei'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import * as THREE from 'three'
import { addFitColors, FIT_COLORS } from '../lib/fit'
import { makePullable } from '../cloth/pullable'

/* ─────────────────────────────────────────────────────────────────────────
   Dressed Avatar Model — loads dressed .glb with vertex colours
   ───────────────────────────────────────────────────────────────────────── */
// At rest the garment is shown exactly as it was draped. It only moves when the
// shopper pulls it (`pull`), and then returns to that drape.
// `fitView` shows how tight or loose it is instead of its own colour.
function DressedModel({ url, fitView, pull, onFit, onPullState }) {
  const gltf = useLoader(GLTFLoader, url)
  const meshRef = useRef()

  // Gentle idle rotation, held still while the shopper handles the fabric
  useFrame((_, delta) => {
    if (meshRef.current && !pull) {
      meshRef.current.rotation.y += delta * 0.12
    }
  })

  // Use the GLB's own texture (product photo) or vertex colours (skin + flat
  // t-shirt colouring fallback) depending on what the backend produced.
  const { scene: enhancedScene, garments, body } = useMemo(() => {
    const scene = gltf.scene.clone(true)
    const garments = []
    let body = null

    scene.traverse((child) => {
      if (child.isMesh) {
        // The GLB carries no normals; without them cloth and skin show their triangles.
        child.geometry.computeVertexNormals()

        const textureMap = child.material?.map || null
        const hasVertexColors = !!child.geometry?.attributes?.color

        if (textureMap) {
          // Textured garment (Phase 4: product photo). Double-sided: thin
          // garment meshes can fold slightly on themselves (e.g. a subtle
          // scan-noise pinch at the collar) -- single-sided rendering shows
          // that as a see-through gap to whatever's behind the canvas.
          child.material = new THREE.MeshStandardMaterial({
            map: textureMap,
            roughness: 1,  // matt: a sheen greys dark cotton
            metalness: 0.0,
            envMapIntensity: 0.6,
            side: THREE.DoubleSide,
          })
        } else if (hasVertexColors) {
          // Flat-colour garment fallback (no product photo available)
          child.material = new THREE.MeshStandardMaterial({
            vertexColors: true,
            roughness: 0.6,
            metalness: 0.02,
            envMapIntensity: 0.7,
            side: THREE.DoubleSide,
          })
        } else {
          // Skin-coloured PBR material (body mesh)
          child.material = new THREE.MeshStandardMaterial({
            color: new THREE.Color('#c8a88e'),
            roughness: 0.55,
            metalness: 0.05,
            envMapIntensity: 0.8,
          })
        }

        const report = child.userData.fit
        if (report && child.geometry.attributes._fit) {
          const fade = addFitColors(child.material)
          // A garment that does not go on is shown as a see-through red shape
          // over the body, so nobody takes it for a picture of how it is worn.
          if (report.state === 'no') {
            child.material.transparent = true
            child.material.opacity = 0.72
          }
          garments.push({ mesh: child, report, fade })
        } else if (!textureMap && !body) {
          body = child
        }

        child.castShadow = true
        child.receiveShadow = true
      }
    })

    return { scene, garments, body }
  }, [gltf])

  useEffect(() => { onFit?.(garments.map((g) => g.report)) }, [garments, onFit])

  // Fade between the fabric and the fit colours
  useFrame((_, delta) => {
    for (const { fade } of garments) fade(fitView, delta)
  })

  return (
    <Center>
      <group ref={meshRef}>
        <primitive object={enhancedScene} />
        {pull && body && <PullFabric garments={garments} body={body} onState={onPullState} />}
      </group>
    </Center>
  )
}

/* ─────────────────────────────────────────────────────────────────────────
   Pulling the fabric — press on a garment and drag it; anywhere else still turns
   the model. The cloth is prepared when the shopper first asks for it, so it adds
   nothing to the time until the try-on shows.
   ───────────────────────────────────────────────────────────────────────── */
const plain = (mesh) => ({
  pos: mesh.geometry.attributes.position.array.slice(),
  index: mesh.geometry.index.array.slice(),
  fit: mesh.geometry.attributes._fit?.array.slice(),
})

function PullFabric({ garments, body, onState }) {
  const { gl, camera } = useThree()
  const cloths = useRef([])
  const shown = useRef(null)

  useEffect(() => {
    // a garment that does not go on has nothing to pull
    const worn = garments.filter((g) => g.report.state !== 'no')
    const parts = worn.map((g) => plain(g.mesh))
    const upper = worn.findIndex((g) => g.report.category !== 'pants')
    const lower = worn.findIndex((g) => g.report.category === 'pants')
    const both = upper >= 0 && lower >= 0
    const skin = plain(body)
    const made = worn.map((g, i) => makePullable(g.mesh, {
      garment: parts[i],
      body: skin,
      kind: g.report.category,
      under: both && i === upper ? parts[lower].pos : undefined,
      over: both && i === lower ? parts[upper].pos : undefined,
    }))
    cloths.current = made
    let current = true
    onState?.({ ready: false })
    Promise.all(made.map((c) => c.started)).then(() => current && onState?.({ ready: true }))
    return () => {
      current = false
      made.forEach((c) => c.dispose())
      cloths.current = []
      onState?.(null)
    }
  }, [garments, body, onState])

  useEffect(() => {
    const canvas = gl.domElement
    const area = canvas.parentElement
    const ray = new THREE.Raycaster()
    const pointer = new THREE.Vector2()
    const plane = new THREE.Plane()
    const start = new THREE.Vector3()
    const hand = new THREE.Vector3()
    const toViewer = new THREE.Vector3()
    let held = null

    const aim = (e) => {
      const box = canvas.getBoundingClientRect()
      pointer.set(((e.clientX - box.left) / box.width) * 2 - 1, 1 - ((e.clientY - box.top) / box.height) * 2)
      ray.setFromCamera(pointer, camera)
    }
    const hitCloth = (e) => {
      if (!cloths.current.length || !cloths.current.every((c) => c.ready)) return null
      aim(e)
      const hit = ray.intersectObjects([...cloths.current.map((c) => c.mesh), body], false)[0]
      const cloth = hit && cloths.current.find((c) => c.mesh === hit.object)
      return cloth ? { cloth, hit } : null
    }
    const down = (e) => {
      if (held || e.button > 0) return
      const found = hitCloth(e)
      if (!found) return
      // taken before the orbit controls see it, so the model stays still
      e.stopPropagation(); e.preventDefault()
      const { cloth, hit } = found
      start.copy(hit.point)
      camera.getWorldDirection(toViewer).negate()
      plane.setFromNormalAndCoplanarPoint(toViewer, start)
      held = { id: e.pointerId, cloth }
      canvas.setPointerCapture?.(e.pointerId)
      cloth.grab(hit.face.a)
      canvas.style.cursor = 'grabbing'
    }
    const move = (e) => {
      if (!held) {
        if (e.pointerType === 'mouse' && !e.buttons) canvas.style.cursor = hitCloth(e) ? 'grab' : ''
        return
      }
      if (e.pointerId !== held.id) return
      e.stopPropagation()
      aim(e)
      if (!ray.ray.intersectPlane(plane, hand)) return
      // the hand also comes towards the viewer, so cloth seen from the front lifts off the body
      hand.addScaledVector(toViewer, 0.45 * hand.distanceTo(start))
      const inverse = held.cloth.mesh.matrixWorld.clone().invert()
      hand.applyMatrix4(inverse).sub(start.clone().applyMatrix4(inverse))
      held.cloth.pull(hand.x, hand.y, hand.z)
    }
    const up = (e) => {
      if (!held || e.pointerId !== held.id) return
      held.cloth.release()
      held = null
      canvas.style.cursor = ''
    }
    area.addEventListener('pointerdown', down, true)
    area.addEventListener('pointermove', move, true)
    window.addEventListener('pointerup', up, true)
    window.addEventListener('pointercancel', up, true)
    return () => {
      held?.cloth.release()
      canvas.style.cursor = ''
      area.removeEventListener('pointerdown', down, true)
      area.removeEventListener('pointermove', move, true)
      window.removeEventListener('pointerup', up, true)
      window.removeEventListener('pointercancel', up, true)
    }
  }, [gl, camera, body])

  useFrame((_, delta) => {
    let room = null
    for (const c of cloths.current) {
      c.frame(delta)
      if (c.room != null) room = c.room
    }
    const cm = room == null ? null : Math.round(room * 100)
    if (cm !== shown.current && cloths.current.every((c) => c.ready)) {
      shown.current = cm
      onState?.({ ready: true, cm })
    }
  })

  return null
}

/* ─────────────────────────────────────────────────────────────────────────
   Loading Spinner (Three.js fallback)
   ───────────────────────────────────────────────────────────────────────── */
function LoadingFallback() {
  const ref = useRef()
  useFrame((state) => {
    if (ref.current) {
      ref.current.rotation.y = state.clock.elapsedTime * 0.6
      ref.current.position.y = Math.sin(state.clock.elapsedTime * 0.8) * 0.05
    }
  })
  return (
    <mesh ref={ref}>
      <icosahedronGeometry args={[0.4, 1]} />
      <meshStandardMaterial
        color="#6366f1"
        emissive="#4f46e5"
        emissiveIntensity={0.2}
        wireframe
        transparent
        opacity={0.6}
      />
    </mesh>
  )
}

/* ─────────────────────────────────────────────────────────────────────────
   TryOnViewer — 3D scene for dressed avatar visualization
   ───────────────────────────────────────────────────────────────────────── */
const LEGEND = `linear-gradient(90deg, ${FIT_COLORS.map(([at, hex]) => `${hex} ${Math.round((at + 1) * 50)}%`).join(', ')})`

export default function TryOnViewer({ modelUrl, isLoading, onFit, notice }) {
  const [fitView, setFitView] = useState(false)
  const [pull, setPull] = useState(false)
  const [pulling, setPulling] = useState(null)        // { ready, cm } while the fabric can be pulled
  const [reports, setReports] = useState([])

  const showFit = useMemo(() => (r) => { setReports(r); onFit?.(r) }, [onFit])
  const measured = !!modelUrl && !isLoading && reports.length > 0
  const wearable = measured && reports.some((r) => r.state !== 'no')

  let hint = 'Drag to rotate · Scroll to zoom'
  if (pull && wearable) {
    hint = !pulling?.ready ? 'Preparing the fabric…'
      : pulling.cm != null ? `${pulling.cm} cm away from your body`
        : 'Grab the garment and pull · Drag beside it to rotate'
  }

  return (
    <div className="tryon-viewer-container">
      {/* Loading overlay */}
      {isLoading && (
        <div className="tryon-loading-overlay">
          <div className="tryon-loading-spinner" />
          <p className="tryon-loading-text">Generating try-on…</p>
        </div>
      )}

      {/* Status badge */}
      {!measured && (
        <div className="tryon-status-badge">
          <div className={`tryon-status-dot ${modelUrl ? 'active' : ''}`} />
          <span>{modelUrl ? '3D Try-On Ready' : 'Generating…'}</span>
        </div>
      )}

      {/* Fabric or fit colours, and the fabric in the hand */}
      {measured && (
        <div className="tryon-tools" id="tryon-view-tools">
          <div className="tryon-switch" role="group" aria-label="What the garment shows">
            <button type="button" className={fitView ? '' : 'active'} aria-pressed={!fitView} onClick={() => setFitView(false)}>Fabric</button>
            <button type="button" className={fitView ? 'active' : ''} aria-pressed={fitView} onClick={() => setFitView(true)} id="tryon-fit-map">Fit map</button>
          </div>
          {wearable && (
            <button type="button" className={`tryon-pull ${pull ? 'active' : ''}`} aria-pressed={pull} onClick={() => setPull(!pull)} id="tryon-pull">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M18 11V7a2 2 0 0 0-4 0M14 10V5a2 2 0 0 0-4 0v5M10 10.5V7a2 2 0 0 0-4 0v7" />
                <path d="M18 9a2 2 0 0 1 4 0v5a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.9-6-2.3L2.4 16a2 2 0 0 1 2.8-2.8L7 15" />
              </svg>
              Pull fabric
            </button>
          )}
        </div>
      )}

      {notice}

      {measured && fitView && (
        <div className="tryon-legend">
          <div className="tryon-legend-bar" style={{ background: LEGEND }} />
          <div className="tryon-legend-text"><span>Too tight</span><span>Right</span><span>Loose</span></div>
        </div>
      )}

      {/* Orbit hint */}
      {modelUrl && !isLoading && (
        <div className={`tryon-orbit-hint ${pulling?.cm != null ? 'is-reading' : ''}`}>
          <span>{hint}</span>
        </div>
      )}

      <Canvas
        // Three.js r184 deprecated PCFSoftShadowMap. R3F's `percentage`
        // preset selects the supported PCFShadowMap implementation.
        shadows="percentage"
        camera={{ position: [0, 0.5, 2.5], fov: 45, near: 0.1, far: 100 }}
        gl={{ antialias: true, toneMapping: THREE.NoToneMapping }}
        style={{ background: 'transparent' }}
      >
        {/* White light that adds up to about pi on a surface facing the viewer,
            so with no tone mapping a garment shows the colour of its product. */}
        <ambientLight intensity={1.0} />
        <directionalLight
          position={[2.5, 5, 5]}
          intensity={2.3}
          castShadow
          shadow-mapSize={[2048, 2048]}
          shadow-normalBias={0.02}
          shadow-camera-far={50}
          shadow-camera-left={-5}
          shadow-camera-right={5}
          shadow-camera-top={5}
          shadow-camera-bottom={-5}
        />
        <directionalLight position={[-3, 4, -3]} intensity={0.6} />

        {/* Model */}
        <Suspense fallback={<LoadingFallback />}>
          {modelUrl
            ? <DressedModel url={modelUrl} fitView={fitView} pull={pull && !isLoading} onFit={showFit} onPullState={setPulling} />
            : <LoadingFallback />}
        </Suspense>

        {/* Ground */}
        <ContactShadows
          position={[0, -1, 0]}
          opacity={0.4}
          scale={8}
          blur={2.5}
          far={4}
          color="#000000"
        />
        <gridHelper
          args={[10, 20, '#2a2d45', '#1a1d30']}
          position={[0, -1, 0]}
        />

        {/* Controls */}
        <OrbitControls
          enablePan={false}
          minDistance={1}
          maxDistance={6}
          minPolarAngle={Math.PI * 0.15}
          maxPolarAngle={Math.PI * 0.75}
          enableDamping
          dampingFactor={0.05}
        />
      </Canvas>
    </div>
  )
}
