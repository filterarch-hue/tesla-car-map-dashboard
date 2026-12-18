import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import type { LatLng } from '../lib/maps';
import type { Pose } from '../lib/followCamera';

interface CarOverlay3DProps {
  map: google.maps.Map | null;
  position: LatLng | null;
  /** Heading in degrees (0 = north), clockwise. */
  heading: number;
  visible: boolean;
  /** Smoothed pose written by the follow camera; preferred over the raw fix. */
  poseRef?: React.MutableRefObject<Pose | null>;
}

/**
 * Optional real car model. Drop a glTF/GLB at `public/models/car.glb` (e.g. a
 * Honda Accord G10) and it is used automatically; otherwise the primitive sedan
 * below is drawn. Tweak these if an imported model faces the wrong way / scale.
 */
const MODEL_URL = '/models/car.glb';
/** Base car length in metres at REF_ZOOM (screen size is kept ~constant). */
const MODEL_TARGET_LENGTH = 15;
/** Zoom at which the car renders at its base size; other zooms compensate. */
const REF_ZOOM = 20;
const MODEL_YAW = 180; // extra Z-rotation (deg): this model faces -Y, flip to +Y
const MODEL_STAND_UP = true; // most glTF cars are Y-up; rotate them to our Z-up

/**
 * Rotate a loaded model into our frame (Z-up, front +Y), then scale it to a
 * real car size and drop it centred on the ground, regardless of the file's
 * native units/orientation.
 */
function fitModel(model: THREE.Object3D): THREE.Group {
  const pivot = new THREE.Group();
  if (MODEL_STAND_UP) model.rotation.x = Math.PI / 2;
  pivot.add(model);
  // Yaw on the pivot so it is always a clean rotation about the vertical (Z)
  // axis, independent of the stand-up tilt applied to the model.
  pivot.rotation.z = (MODEL_YAW * Math.PI) / 180;
  pivot.updateMatrixWorld(true);

  const box = new THREE.Box3().setFromObject(pivot);
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  const maxHoriz = Math.max(size.x, size.y) || 1;
  const s = MODEL_TARGET_LENGTH / maxHoriz;

  pivot.scale.setScalar(s);
  pivot.position.set(-center.x * s, -center.y * s, -box.min.z * s);
  return pivot;
}

/**
 * Stylised sedan (Accord-G10-ish proportions) built from primitives — the
 * always-available fallback. Front points +Y (north) at heading 0; Z is up.
 */
function buildSedan(): THREE.Group {
  const g = new THREE.Group();

  const paint = new THREE.MeshPhongMaterial({
    color: 0xf1f5f9, // bright silver/white so it pops on the dark map
    specular: 0xffffff,
    shininess: 110,
  });
  const glass = new THREE.MeshPhongMaterial({ color: 0x1e293b, shininess: 140 });
  const tire = new THREE.MeshPhongMaterial({ color: 0x0c0c0f });
  const rim = new THREE.MeshPhongMaterial({ color: 0x9ca3af, shininess: 120 });
  const head = new THREE.MeshPhongMaterial({
    color: 0xffffff,
    emissive: 0x8899aa,
  });
  const tail = new THREE.MeshPhongMaterial({ color: 0xef4444, emissive: 0x661111 });

  // Lower body.
  const body = new THREE.Mesh(new THREE.BoxGeometry(1.85, 4.9, 0.7), paint);
  body.position.z = 0.75;
  g.add(body);

  // Hood + trunk slabs (slightly narrower, lower) for a car-like taper.
  const hood = new THREE.Mesh(new THREE.BoxGeometry(1.7, 1.4, 0.25), paint);
  hood.position.set(0, 1.55, 1.12);
  g.add(hood);
  const trunk = new THREE.Mesh(new THREE.BoxGeometry(1.7, 1.1, 0.28), paint);
  trunk.position.set(0, -1.7, 1.12);
  g.add(trunk);

  // Greenhouse (cabin) — shorter, set back for a fastback feel.
  const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.62, 2.3, 0.62), paint);
  cabin.position.set(0, -0.1, 1.5);
  g.add(cabin);
  const windows = new THREE.Mesh(new THREE.BoxGeometry(1.66, 2.0, 0.5), glass);
  windows.position.set(0, -0.1, 1.52);
  g.add(windows);

  // Wheels (tire + rim disc) at the four corners.
  const tireGeo = new THREE.CylinderGeometry(0.36, 0.36, 0.26, 22);
  const rimGeo = new THREE.CylinderGeometry(0.19, 0.19, 0.28, 12);
  const corners: [number, number][] = [
    [0.95, 1.55],
    [-0.95, 1.55],
    [0.95, -1.55],
    [-0.95, -1.55],
  ];
  for (const [x, y] of corners) {
    const t = new THREE.Mesh(tireGeo, tire);
    t.rotation.z = Math.PI / 2;
    t.position.set(x, y, 0.36);
    g.add(t);
    const r = new THREE.Mesh(rimGeo, rim);
    r.rotation.z = Math.PI / 2;
    r.position.set(x, y, 0.36);
    g.add(r);
  }

  // Head/tail lights.
  for (const x of [0.6, -0.6]) {
    const h = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.12, 0.2), head);
    h.position.set(x, 2.45, 0.85);
    g.add(h);
    const tl = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.12, 0.22), tail);
    tl.position.set(x, -2.45, 0.95);
    g.add(tl);
  }

  // Scale-up so the car reads clearly on a tilted chase-cam view.
  g.scale.setScalar(2.2);
  return g;
}

/**
 * Force an object to render on top of the map's 3D buildings by disabling depth
 * testing on all its materials (so tall buildings never occlude the car).
 */
function makeOnTop(obj: THREE.Object3D): void {
  obj.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.material) return;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const m of mats) {
      m.depthTest = false;
      m.depthWrite = false;
    }
    mesh.renderOrder = 999;
  });
}

export default function CarOverlay3D({
  map,
  position,
  heading,
  visible,
  poseRef,
}: CarOverlay3DProps) {
  const posRef = useRef<LatLng | null>(position);
  const headingRef = useRef(heading);
  const apiRef = useRef<{ redraw: () => void } | null>(null);

  posRef.current = position;
  headingRef.current = heading;

  useEffect(() => {
    if (!map || !visible || typeof google.maps.WebGLOverlayView !== 'function') {
      return;
    }

    const overlay = new google.maps.WebGLOverlayView();
    let renderer: THREE.WebGLRenderer | null = null;
    let scene: THREE.Scene | null = null;
    let camera: THREE.PerspectiveCamera | null = null;
    const car = new THREE.Group();
    const bodyHolder = new THREE.Group(); // holds the car model (swappable)

    overlay.onAdd = () => {
      scene = new THREE.Scene();
      camera = new THREE.PerspectiveCamera();
      scene.add(new THREE.AmbientLight(0xffffff, 0.9));
      const sun = new THREE.DirectionalLight(0xffffff, 1.2);
      sun.position.set(10, -20, 40);
      scene.add(sun);

      // Car body. Primitive fallback shows until a glTF loads.
      const sedan = buildSedan();
      makeOnTop(sedan);
      bodyHolder.add(sedan);
      car.add(bodyHolder);
      scene.add(car);

      // Try to upgrade to a real glTF model if one is provided.
      // The model is meshopt-compressed, so wire the (bundled) decoder.
      const loader = new GLTFLoader();
      loader.setMeshoptDecoder(MeshoptDecoder);
      loader.load(
        MODEL_URL,
        (gltf) => {
          bodyHolder.clear(); // drop the primitive sedan
          const model = fitModel(gltf.scene);
          makeOnTop(model);
          bodyHolder.add(model);
          overlay.requestRedraw();
        },
        undefined,
        () => {
          /* no model file — keep the primitive sedan */
        }
      );
    };

    overlay.onRemove = () => {
      /* nothing to tear down beyond the renderer disposed below */
    };

    overlay.onContextRestored = ({ gl }) => {
      renderer = new THREE.WebGLRenderer({
        canvas: gl.canvas as HTMLCanvasElement,
        context: gl,
        ...gl.getContextAttributes(),
      });
      renderer.autoClear = false;
    };

    overlay.onDraw = ({ transformer }) => {
      const p = poseRef?.current?.pos ?? posRef.current;
      if (!p || !renderer || !scene || !camera) return;
      const matrix = transformer.fromLatLngAltitude({
        lat: p.lat,
        lng: p.lng,
        altitude: 0,
      });
      camera.projectionMatrix.fromArray(matrix);
      // Keep a roughly constant on-screen size: the map scales by 2^zoom, so
      // counter-scale the model by 2^(REF_ZOOM - zoom) (clamped).
      const zoom = map.getZoom() ?? REF_ZOOM;
      const k = Math.min(6, Math.max(0.6, Math.pow(2, REF_ZOOM - zoom)));
      car.scale.setScalar(k);
      car.rotation.z = -((poseRef?.current?.heading ?? headingRef.current) * Math.PI) / 180;
      renderer.render(scene, camera);
      renderer.resetState();
    };

    overlay.setMap(map);
    apiRef.current = { redraw: () => overlay.requestRedraw() };

    return () => {
      overlay.setMap(null);
      renderer?.dispose();
      apiRef.current = null;
    };
  }, [map, visible, poseRef]);

  // Re-render the overlay whenever the pose changes.
  useEffect(() => {
    apiRef.current?.redraw();
  }, [position, heading]);

  return null;
}
