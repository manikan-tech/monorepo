import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";

/* A small studio for one garment: it floats, turns slowly until the shopper takes it,
   and draws nothing while it is off screen. Loaded on demand, so the product page
   itself does not carry three.js. */

const FOV = 28;
const MAX_ZOOM = 6;
const FLOAT_HEIGHT = 0.008; // metres
const IDLE_TURN = 0.35; // radians a second

type Options = {
  reducedMotion: boolean;
  /** Load the sharper pictures when the shopper zooms in. */
  allowHd: boolean;
  onInteract?: () => void;
  /** The graphics driver dropped the page; the drawing is gone. */
  onLost?: () => void;
};

export type ProductScene = {
  show(url: string): Promise<void>;
  zoomBy(factor: number): void;
  reset(): void;
  dispose(): void;
};

function softShadow(): THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial> {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 128;
  const ctx = canvas.getContext("2d")!;
  const fade = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  fade.addColorStop(0, "rgba(30,24,20,0.42)");
  fade.addColorStop(0.45, "rgba(30,24,20,0.16)");
  fade.addColorStop(1, "rgba(30,24,20,0)");
  ctx.fillStyle = fade;
  ctx.fillRect(0, 0, 128, 128);
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(1, 1),
    new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(canvas), transparent: true, depthWrite: false }),
  );
  mesh.rotation.x = -Math.PI / 2;
  return mesh;
}

function disposeModel(model: THREE.Object3D) {
  model.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.geometry.dispose();
    const material = mesh.material as THREE.MeshStandardMaterial;
    material.map?.dispose();
    material.normalMap?.dispose();
    material.dispose();
  });
}

export function createProductScene(host: HTMLElement, options: Options): ProductScene {
  // Asked for here, not by three.js: a browser with 3D switched off then gets the photos
  // quietly instead of a list of errors.
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("webgl2", {
    alpha: true, antialias: true, depth: true, stencil: false, powerPreference: "high-performance",
  });
  if (!context) throw new Error("This browser has no 3D graphics");
  const renderer = new THREE.WebGLRenderer({ canvas, context, antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.shadowMap.enabled = true;
  canvas.style.cssText = "display:block;width:100%;height:100%;outline:none;cursor:grab";
  host.appendChild(canvas);

  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  const room = new RoomEnvironment();
  const environment = pmrem.fromScene(room, 0.04);
  room.dispose();
  pmrem.dispose();
  scene.environment = environment.texture;
  scene.environmentIntensity = 0.42;

  // The lights stay with the camera, like a studio where the garment turns, so the
  // back is lit as well as the front.
  const camera = new THREE.PerspectiveCamera(FOV, 1, 0.02, 30);
  scene.add(camera);
  const key = new THREE.DirectionalLight("#fff6ea", 2);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  key.shadow.radius = 5;
  key.shadow.bias = -0.0004;
  key.shadow.normalBias = 0.004;
  const rim = new THREE.DirectionalLight("#e8f0ff", 0.9);
  scene.add(key, key.target, rim, rim.target);

  const stand = new THREE.Group();
  const shadow = softShadow();
  shadow.visible = false;
  scene.add(stand, shadow);

  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.07;
  controls.rotateSpeed = 0.8;
  controls.zoomToCursor = true;
  controls.minPolarAngle = Math.PI * 0.2;
  controls.maxPolarAngle = Math.PI * 0.72;
  // A page has to stay scrollable: the wheel zooms only once the shopper has taken
  // hold of the product, and a vertical swipe on a phone still scrolls the page.
  controls.enableZoom = window.matchMedia("(pointer: coarse)").matches;
  canvas.style.touchAction = "pan-y";

  const half = new THREE.Vector3(0.25, 0.5, 0.2);
  let fitDistance = 3;
  let model: THREE.Object3D | null = null;
  let wantedUrl = "";
  let touched = false;
  let hdStarted = false;
  let visible = true;
  let frame = 0;
  let last = 0;
  let clock = 0;
  let zoomTo: number | null = null;
  let homing = false;
  let disposed = false;
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);

  const distance = () => camera.position.distanceTo(controls.target);

  function fit(keepView: boolean) {
    const tan = Math.tan(THREE.MathUtils.degToRad(FOV / 2));
    const radius = Math.hypot(half.x, half.z);
    const zoom = keepView ? fitDistance / distance() : 1;
    fitDistance = Math.max(half.y / tan, radius / tan / camera.aspect) * 1.14 + half.z;
    controls.minDistance = fitDistance / MAX_ZOOM;
    controls.maxDistance = fitDistance * 1.25;
    const direction = camera.position.clone().sub(controls.target);
    if (!keepView || direction.lengthSq() === 0) {
      controls.target.set(0, 0, 0);
      direction.set(0, 0.06, 1);
    }
    camera.position.copy(controls.target).addScaledVector(direction.normalize(), fitDistance / zoom);
  }

  function resize() {
    const { clientWidth: w, clientHeight: h } = host;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    fit(!!model);
    wake();
  }

  async function sharpen() {
    if (hdStarted || !options.allowHd || !model) return;
    hdStarted = true;
    const current = model;
    const folder = wantedUrl.slice(0, wantedUrl.lastIndexOf("/") + 1);
    const textures = new THREE.TextureLoader();
    const jobs: Promise<void>[] = [];
    current.traverse((o) => {
      const material = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined;
      const file = material?.userData.hd as string | undefined;
      if (!material || !file) return;
      jobs.push(
        textures.loadAsync(folder + file).then((sharp) => {
          if (current !== model || disposed) return sharp.dispose();
          sharp.flipY = false;
          sharp.colorSpace = THREE.SRGBColorSpace;
          sharp.anisotropy = 8;
          material.map?.dispose();
          material.map = sharp;
          wake();
        }),
      );
    });
    await Promise.allSettled(jobs);
  }

  function draw(now: number) {
    frame = 0;
    if (disposed) return;
    const dt = Math.min((now - last) / 1000, 0.05);
    last = now;
    clock += dt;

    if (model && !options.reducedMotion) {
      const lift = Math.sin(clock * 1.3) * FLOAT_HEIGHT;
      stand.position.y = lift;
      shadow.scale.set(half.x * 3.4 * (1 + lift * 4), half.z * 3.6 * (1 + lift * 4), 1);
      if (!touched) stand.rotation.y += IDLE_TURN * dt;
    }

    if (homing) {
      const turn = Math.atan2(Math.sin(stand.rotation.y), Math.cos(stand.rotation.y));
      stand.rotation.y = turn * Math.exp(-dt * 7);
      controls.target.multiplyScalar(Math.exp(-dt * 7));
      const home = new THREE.Vector3(0, 0.06, 1).normalize().multiplyScalar(fitDistance);
      camera.position.lerp(home, 1 - Math.exp(-dt * 7));
      if (camera.position.distanceTo(home) < 0.004) homing = false;
    } else if (zoomTo !== null) {
      const d = distance();
      const next = THREE.MathUtils.lerp(d, zoomTo, 1 - Math.exp(-dt * 9));
      camera.position.sub(controls.target).setLength(next).add(controls.target);
      if (Math.abs(next - zoomTo) < 0.002) zoomTo = null;
    }
    // Zooming to the cursor moves the target; keep it on the garment.
    controls.target.clamp(half.clone().negate(), half);
    controls.update();
    if (model && distance() < fitDistance * 0.75) void sharpen();

    camera.updateMatrixWorld();
    key.position.set(-1.5, 1.7, 1.9).applyQuaternion(camera.quaternion).setLength(3);
    rim.position.set(2, 1.4, -2).applyQuaternion(camera.quaternion);
    renderer.render(scene, camera);
    if (visible && !document.hidden) frame = requestAnimationFrame(draw);
  }

  function wake() {
    if (frame || disposed || !visible || document.hidden) return;
    last = performance.now();
    frame = requestAnimationFrame(draw);
  }

  function take() {
    homing = false;
    zoomTo = null;
    controls.enableZoom = true;
    canvas.style.cursor = "grabbing";
    if (!touched) options.onInteract?.();
    touched = true;
  }
  const letGo = () => { canvas.style.cursor = "grab"; };
  const leave = (e: PointerEvent) => { if (e.pointerType === "mouse") controls.enableZoom = false; };
  controls.addEventListener("start", take);
  controls.addEventListener("end", letGo);
  canvas.addEventListener("pointerleave", leave);
  const lost = () => { if (!disposed) options.onLost?.(); };
  canvas.addEventListener("webglcontextlost", lost);
  document.addEventListener("visibilitychange", wake);
  const sizes = new ResizeObserver(resize);
  sizes.observe(host);
  const sight = new IntersectionObserver(([entry]) => {
    visible = !!entry?.isIntersecting;
    wake();
  });
  sight.observe(host);
  resize();

  return {
    async show(url) {
      wantedUrl = url;
      const next = (await loader.loadAsync(url)).scene;
      if (disposed || wantedUrl !== url) return disposeModel(next); // another colour was picked meanwhile

      const box = new THREE.Box3().setFromObject(next);
      box.getSize(half).multiplyScalar(0.5);
      next.position.sub(box.getCenter(new THREE.Vector3()));
      next.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh) return;
        mesh.castShadow = mesh.receiveShadow = true;
        const material = mesh.material as THREE.MeshStandardMaterial;
        if (material.map) material.map.anisotropy = 8;
        if (material.normalMap) material.normalMap.anisotropy = 4;
        // The inside of a garment is in its own shade.
        material.onBeforeCompile = (shader) => {
          shader.fragmentShader = shader.fragmentShader.replace(
            "#include <color_fragment>",
            "#include <color_fragment>\nif (!gl_FrontFacing) diffuseColor.rgb *= 0.5;",
          );
        };
      });

      if (model) {
        stand.remove(model);
        disposeModel(model);
      }
      const first = !model;
      model = next;
      hdStarted = false;
      stand.add(next);
      const reach = Math.max(half.y, Math.hypot(half.x, half.z)) * 1.1;
      Object.assign(key.shadow.camera, { left: -reach, right: reach, top: reach, bottom: -reach, near: 0.5, far: 6 });
      key.shadow.camera.updateProjectionMatrix();
      shadow.position.y = -half.y - 0.045;
      shadow.scale.set(half.x * 3.4, half.z * 3.6, 1);
      shadow.visible = true;
      fit(!first);
      wake();
    },
    zoomBy(factor) {
      const from = zoomTo ?? distance();
      take();
      letGo();
      zoomTo = THREE.MathUtils.clamp(from / factor, controls.minDistance, controls.maxDistance);
      wake();
    },
    reset() {
      zoomTo = null;
      homing = true;
      wake();
    },
    dispose() {
      disposed = true;
      cancelAnimationFrame(frame);
      sizes.disconnect();
      sight.disconnect();
      document.removeEventListener("visibilitychange", wake);
      canvas.removeEventListener("pointerleave", leave);
      canvas.removeEventListener("webglcontextlost", lost);
      controls.dispose();
      if (model) disposeModel(model);
      shadow.geometry.dispose();
      shadow.material.map?.dispose();
      shadow.material.dispose();
      environment.dispose();
      renderer.dispose();
      canvas.remove();
    },
  };
}
