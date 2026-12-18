import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Compass } from 'lucide-react';
import {
  GoogleMap,
  useJsApiLoader,
  Polyline,
  TrafficLayer,
} from '@react-google-maps/api';
import type { MapDimension, MapOrientation } from '../types';
import type { LatLng } from '../lib/maps';
import { PoseSmoother, type Pose } from '../lib/followCamera';

/**
 * Google Maps JS API key from Vite env (VITE_GOOGLE_MAPS_API_KEY in .env.local).
 * An optional Map ID (VITE_GOOGLE_MAPS_MAP_ID) enables Google's vector maps,
 * required for tilt (3D) + heading rotation. Style the Map ID dark in the Cloud
 * console; we request the dark color scheme below so it actually renders dark.
 */
const GOOGLE_MAPS_API_KEY = import.meta.env.VITE_GOOGLE_MAPS_API_KEY ?? '';
const GOOGLE_MAPS_MAP_ID = import.meta.env.VITE_GOOGLE_MAPS_MAP_ID ?? '';

interface MapContainerProps {
  dimension: MapDimension;
  orientation: MapOrientation;
  /** Vehicle heading in degrees (0 = north). Used when orientation === 'heading'. */
  heading?: number;
  center?: LatLng;
  zoom?: number;
  /** Live vehicle position; drawn as a marker and followed by the camera. */
  userLocation?: LatLng | null;
  /** Detailed route geometry to render as a fading ribbon ahead of the car. */
  routeGeom?: LatLng[];
  /** Alternative routes to show during the preview step (before navigating). */
  previewPaths?: { path: LatLng[]; selected: boolean }[] | null;
  /** Overlay live traffic colours on the roads. */
  traffic?: boolean;
  /** Hide the flat 2D vehicle marker (e.g. when the 3D car overlay is active). */
  hideVehicleMarker?: boolean;
  /** Hide POI/transit labels (used while navigating to reduce clutter). */
  minimalLabels?: boolean;
  /** Navigation chase-cam: steeper tilt + closer zoom following the vehicle. */
  chase?: boolean;
  /** Keep the camera locked to the vehicle. Turned off when the user pans. */
  follow?: boolean;
  /** Fired when the user drags the map (so the caller can stop following). */
  onUserPan?: () => void;
  /** Called once the map instance is ready (so App can drive geocoding etc.). */
  onMapReady?: (map: google.maps.Map) => void;
  /** Receives the smoothed vehicle pose every frame (read by the 3D car). */
  poseRef?: React.MutableRefObject<Pose | null>;
}

/** Chase-cam camera parameters (driver-style perspective). */
const CHASE_TILT = 60;
// 18 (was 20): shows further ahead and needs far fewer map tiles per km, so the
// map streams less data and the head unit draws less.
const CHASE_ZOOM = 18;
/** Camera frame budget: an even 30 fps beats an uneven 40-60 on the head unit. */
const FRAME_MS = 1000 / 30;

// Stable libraries array (must not change identity between renders).
const MAP_LIBRARIES: 'places'[] = ['places'];

// Default: central Bangkok, RHD market.
const DEFAULT_CENTER: LatLng = { lat: 13.7367, lng: 100.5331 };

const CONTAINER_STYLE: React.CSSProperties = {
  position: 'absolute',
  inset: 0,
  width: '100%',
  height: '100%',
};

/**
 * Raster fallback dark style (only used when NO Map ID is set — vector maps
 * ignore inline styles and are styled in the Cloud console instead). POI icons
 * and transit are toned down here for a minimalist dashboard.
 */
const DARK_STYLE: google.maps.MapTypeStyle[] = [
  { elementType: 'geometry', stylers: [{ color: '#0a0a0b' }] },
  { elementType: 'labels.text.stroke', stylers: [{ color: '#0a0a0b' }] },
  { elementType: 'labels.text.fill', stylers: [{ color: '#9ca3af' }] },
  { featureType: 'poi', stylers: [{ visibility: 'off' }] },
  { featureType: 'transit', stylers: [{ visibility: 'off' }] },
  { featureType: 'road', elementType: 'geometry', stylers: [{ color: '#1f2937' }] },
  { featureType: 'road', elementType: 'geometry.stroke', stylers: [{ color: '#111827' }] },
  { featureType: 'road.highway', elementType: 'geometry', stylers: [{ color: '#374151' }] },
  { featureType: 'road', elementType: 'labels.text.fill', stylers: [{ color: '#9ca3af' }] },
  { featureType: 'water', elementType: 'geometry', stylers: [{ color: '#0b1220' }] },
];

/** Extra-minimal labels for navigation (raster fallback only). */
const MINIMAL_STYLE: google.maps.MapTypeStyle[] = [
  ...DARK_STYLE,
  { featureType: 'poi', stylers: [{ visibility: 'off' }] },
  { featureType: 'transit', stylers: [{ visibility: 'off' }] },
  { featureType: 'administrative', elementType: 'labels', stylers: [{ visibility: 'off' }] },
  { featureType: 'road', elementType: 'labels.icon', stylers: [{ visibility: 'off' }] },
];

/**
 * Directional navigation chevron (Google-style blue arrow) that rotates to the
 * vehicle heading — reads as a "3D" car puck on the tilted map.
 */
function vehicleIcon(heading: number): google.maps.Symbol {
  return {
    // Arrowhead pointing up (north) at rotation 0; rotated to heading below.
    path: 'M 0,-14 L 9,11 L 0,5 L -9,11 Z',
    fillColor: '#2563eb',
    fillOpacity: 1,
    strokeColor: '#ffffff',
    strokeWeight: 2,
    rotation: heading,
    scale: 1.5,
    anchor: new google.maps.Point(0, 0),
  };
}

// Route ribbon: one solid line. (It used to be 8 overlays rebuilt on every fix.)
const RIBBON_COLOR = '#3b82f6';
const RIBBON_WEIGHT = 14; // px — roughly the car's width
const RIBBON_OPACITY = 0.75;
const RIBBON_OPTIONS: google.maps.PolylineOptions = {
  strokeColor: RIBBON_COLOR,
  strokeOpacity: RIBBON_OPACITY,
  strokeWeight: RIBBON_WEIGHT,
  clickable: false,
  zIndex: 1,
};
/** Trim the driven part only once per this many route points. */
const RIBBON_TRIM_STEP = 5;

/** Nearest vertex index on the path to `p` (coarse Euclidean is fine here). */
function nearestIndex(path: LatLng[], p: LatLng): number {
  let best = Infinity;
  let idx = 0;
  for (let i = 0; i < path.length; i++) {
    const dx = path[i].lat - p.lat;
    const dy = path[i].lng - p.lng;
    const d = dx * dx + dy * dy;
    if (d < best) {
      best = d;
      idx = i;
    }
  }
  return idx;
}

function MapContainer({
  dimension,
  orientation,
  heading = 0,
  center = DEFAULT_CENTER,
  zoom = 15,
  userLocation,
  routeGeom,
  previewPaths,
  traffic = false,
  hideVehicleMarker = false,
  minimalLabels = false,
  chase = false,
  follow = true,
  onUserPan,
  onMapReady,
  poseRef,
}: MapContainerProps) {
  const mapRef = useRef<google.maps.Map | null>(null);
  const followRef = useRef(follow);
  followRef.current = follow;
  const [mapHeading, setMapHeading] = useState(0);
  const [map, setMap] = useState<google.maps.Map | null>(null);
  // Start-up values only. Passing live values as props made the library call
  // setCenter/setOptions on every render, fighting the follow camera.
  const initialCenter = useRef(center).current;
  const smoother = useRef(new PoseSmoother()).current;
  const puckRef = useRef<HTMLDivElement | null>(null);
  const touchingRef = useRef(false);
  const kickRef = useRef<() => void>(() => {});
  const previewing = !!previewPaths && previewPaths.length > 0;

  const { isLoaded } = useJsApiLoader({
    id: 'google-map-script',
    googleMapsApiKey: GOOGLE_MAPS_API_KEY,
    language: 'th',
    region: 'TH',
    libraries: MAP_LIBRARIES,
    ...(GOOGLE_MAPS_MAP_ID ? { mapIds: [GOOGLE_MAPS_MAP_ID] } : {}),
  });

  const tiltFor = (d: MapDimension) =>
    d === '3D' ? (chase ? CHASE_TILT : 45) : 0;

  const onLoad = useCallback(
    (map: google.maps.Map) => {
      mapRef.current = map;
      setMap(map);
      map.setTilt(tiltFor(dimension));
      map.setHeading(orientation === 'heading' ? heading : 0);
      // Dragging the map drops follow so the user can explore the route freely.
      map.addListener('dragstart', () => {
        if (followRef.current) onUserPan?.();
      });
      // Track rotation so we can show a "reset to north" compass.
      // Whole degrees only: the follow camera turns the map many times a second.
      map.addListener('heading_changed', () =>
        setMapHeading(Math.round(map.getHeading() ?? 0))
      );
      onMapReady?.(map);
    },
    // Init-only; live updates handled by the effects below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  const onUnmount = useCallback(() => {
    mapRef.current = null;
    setMap(null);
  }, []);

  // 2D/3D toggle (chase mode uses a steeper tilt). The route preview is flat;
  // leaving it restores the tilt.
  useEffect(() => {
    if (!previewing) mapRef.current?.setTilt(tiltFor(dimension));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dimension, chase, previewing]);

  // Snap to chase zoom when entering navigation.
  useEffect(() => {
    if (chase) mapRef.current?.setZoom(CHASE_ZOOM);
  }, [chase]);

  // Declutter labels while navigating. NOTE: on a vector map (Map ID) Google
  // ignores runtime `styles`; this only takes effect on the raster fallback.
  // For vector maps, hide POIs in the Cloud console map style instead.
  useEffect(() => {
    if (GOOGLE_MAPS_MAP_ID) return;
    mapRef.current?.setOptions({
      styles: minimalLabels ? MINIMAL_STYLE : DARK_STYLE,
    });
  }, [minimalLabels]);

  // Orientation toggle: set heading when the mode changes (north-up resets to
  // 0 once; it does NOT re-force 0 on every heading update, so a user's
  // two-finger rotation persists in normal mode).
  useEffect(() => {
    mapRef.current?.setHeading(orientation === 'heading' ? heading : 0);
    setMapHeading(orientation === 'heading' ? heading : 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orientation]);

  // Each GPS fix becomes a target for the smoother; the loop below glides to it.
  useEffect(() => {
    if (!userLocation) return;
    smoother.setTarget({ pos: userLocation, heading }, performance.now());
    kickRef.current();
  }, [userLocation, heading, smoother]);

  // Follow camera: one moveCamera call per frame (centre and heading together).
  // It runs only while there is movement left to show, then sleeps.
  useEffect(() => {
    if (!map) return;
    const cameraOn = follow && !previewing;
    const marker = new google.maps.Marker({
      map: cameraOn || hideVehicleMarker ? null : map,
      zIndex: 999,
      clickable: false,
    });
    let raf = 0;
    let last = 0;

    const draw = (now: number) => {
      const pose = smoother.at(now);
      if (!pose) return;
      if (poseRef) poseRef.current = pose;
      if (cameraOn) {
        // Leave the camera alone during a pinch; it glides back afterwards.
        if (!touchingRef.current) {
          map.moveCamera({
            center: pose.pos,
            ...(orientation === 'heading' ? { heading: pose.heading } : {}),
          });
        }
        const puck = puckRef.current;
        if (puck) {
          const rel = pose.heading - (map.getHeading() ?? 0);
          puck.style.transform = `perspective(600px) rotateX(${map.getTilt() ?? 0}deg) rotateZ(${rel}deg)`;
        }
      } else if (!hideVehicleMarker) {
        marker.setPosition(pose.pos);
        marker.setIcon(vehicleIcon(pose.heading - (map.getHeading() ?? 0)));
      }
    };

    const frame = (now: number) => {
      raf = 0;
      const moving = smoother.moving(now);
      // Small tolerance so 60 Hz screens land on every second frame.
      if (!moving || now - last >= FRAME_MS - 4) {
        last = now;
        draw(now);
      }
      if (moving) raf = requestAnimationFrame(frame);
    };
    const kick = () => {
      if (!raf) raf = requestAnimationFrame(frame);
    };
    kickRef.current = kick;
    kick();
    // Rotating or tilting by hand must also turn the car arrow.
    const listeners = ['heading_changed', 'tilt_changed'].map((e) =>
      map.addListener(e, () => {
        if (!smoother.moving(performance.now())) draw(performance.now());
      })
    );

    return () => {
      if (raf) cancelAnimationFrame(raf);
      listeners.forEach((l) => l.remove());
      marker.setMap(null);
      kickRef.current = () => {};
    };
  }, [map, follow, previewing, orientation, hideVehicleMarker, smoother, poseRef]);

  // Fit the whole route into view while previewing alternatives.
  useEffect(() => {
    const m = mapRef.current;
    if (!m || !previewPaths || previewPaths.length === 0) return;
    const bounds = new google.maps.LatLngBounds();
    previewPaths.forEach((r) => r.path.forEach((pt) => bounds.extend(pt)));
    m.setTilt(0);
    m.fitBounds(bounds, { top: 80, bottom: 260, left: 60, right: 60 });
  }, [previewPaths]);

  // Where the remaining route starts, in coarse steps so the line is rebuilt
  // rarely instead of on every fix.
  const ribbonStart = useMemo(() => {
    if (!routeGeom || routeGeom.length < 2 || !userLocation) return 0;
    const i = nearestIndex(routeGeom, userLocation);
    return Math.floor(i / RIBBON_TRIM_STEP) * RIBBON_TRIM_STEP;
  }, [routeGeom, userLocation]);
  const ribbon = useMemo(
    () => (routeGeom ?? []).slice(ribbonStart),
    [routeGeom, ribbonStart]
  );

  // Stable object: a new one per render made the library re-apply tilt/heading.
  const mapOptions = useMemo<google.maps.MapOptions>(
    () => ({
      disableDefaultUI: true,
      clickableIcons: false,
      keyboardShortcuts: false,
      gestureHandling: 'greedy',
      isFractionalZoomEnabled: true,
      // Vector map (Map ID) + dark color scheme, or raster fallback + dark style.
      ...(GOOGLE_MAPS_MAP_ID
        ? {
            mapId: GOOGLE_MAPS_MAP_ID,
            colorScheme: isLoaded ? google.maps.ColorScheme.DARK : undefined,
          }
        : { styles: DARK_STYLE }),
    }),
    // The Maps script must be loaded before google.maps is read.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [isLoaded]
  );

  if (!isLoaded) {
    return (
      <div className="absolute inset-0 flex items-center justify-center bg-black text-zinc-600">
        กำลังโหลดแผนที่…
      </div>
    );
  }

  const mapNode = (
    <GoogleMap
      mapContainerStyle={CONTAINER_STYLE}
      center={initialCenter}
      zoom={zoom}
      onLoad={onLoad}
      onUnmount={onUnmount}
      options={mapOptions}
    >
      {traffic && <TrafficLayer />}
      {previewPaths?.map((r, i) => (
        <Polyline
          key={`prev-${i}`}
          path={r.path}
          options={{
            strokeColor: r.selected ? RIBBON_COLOR : '#64748b',
            strokeOpacity: r.selected ? 0.95 : 0.5,
            strokeWeight: r.selected ? 8 : 5,
            zIndex: r.selected ? 3 : 2,
            clickable: false,
          }}
        />
      ))}
      {ribbon.length > 1 && (
        <Polyline path={ribbon} options={RIBBON_OPTIONS} />
      )}
    </GoogleMap>
  );

  return (
    <>
      <div
        className="absolute inset-0"
        onTouchStart={() => {
          touchingRef.current = true;
        }}
        onTouchEnd={(e) => {
          if (e.touches.length === 0) {
            touchingRef.current = false;
            kickRef.current();
          }
        }}
        onTouchCancel={() => {
          touchingRef.current = false;
          kickRef.current();
        }}
      >
        {mapNode}
      </div>
      {/* While following, the car never leaves the screen centre, so it is a
          plain element that costs the map nothing. */}
      {follow && !previewing && !hideVehicleMarker && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <div ref={puckRef} style={{ width: 48, height: 48 }}>
            <svg viewBox="-16 -16 32 32" width="48" height="48">
              <path
                d="M 0,-14 L 9,11 L 0,5 L -9,11 Z"
                fill="#2563eb"
                stroke="#ffffff"
                strokeWidth="1.5"
              />
            </svg>
          </div>
        </div>
      )}
      {/* Compass: appears only when the map is rotated (normal mode); tap to
          reset to north — like a real map app. */}
      {!chase && Math.abs(((mapHeading + 180) % 360) - 180) > 1 && (
        <button
          onClick={() => {
            mapRef.current?.setHeading(0);
            setMapHeading(0);
          }}
          className="pointer-events-auto absolute bottom-4 left-4 z-10 flex h-14 w-14 items-center justify-center rounded-2xl border border-zinc-800 bg-zinc-900/80 shadow-panel backdrop-blur-md active:bg-zinc-800"
          style={{ transform: `rotate(${-mapHeading}deg)` }}
          aria-label="หันทิศเหนือ"
        >
          <Compass className="h-6 w-6 text-red-400" />
        </button>
      )}
    </>
  );
}

/** Memoised: OBD readings re-render App several times a second. */
export default memo(MapContainer);
