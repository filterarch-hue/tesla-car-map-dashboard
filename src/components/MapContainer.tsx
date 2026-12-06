import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Compass } from 'lucide-react';
import {
  GoogleMap,
  useJsApiLoader,
  Polyline,
  MarkerF,
  TrafficLayer,
} from '@react-google-maps/api';
import type { MapDimension, MapOrientation } from '../types';
import type { LatLng } from '../lib/maps';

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
}

/** Chase-cam camera parameters (driver-style perspective). */
const CHASE_TILT = 60;
const CHASE_ZOOM = 20;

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

// Route ribbon: fades from NEAR (opacity high, near the car) to FAR (low).
const RIBBON_COLOR = '#3b82f6';
const RIBBON_WEIGHT = 14; // px — roughly the car's width
const RIBBON_NEAR = 0.7;
const RIBBON_FAR = 0.35;
const RIBBON_SEGMENTS = 8;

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

export default function MapContainer({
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
}: MapContainerProps) {
  const mapRef = useRef<google.maps.Map | null>(null);
  const followRef = useRef(follow);
  followRef.current = follow;
  const [mapHeading, setMapHeading] = useState(0);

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
      map.setTilt(tiltFor(dimension));
      map.setHeading(orientation === 'heading' ? heading : 0);
      // Dragging the map drops follow so the user can explore the route freely.
      map.addListener('dragstart', () => {
        if (followRef.current) onUserPan?.();
      });
      // Track rotation so we can show a "reset to north" compass.
      map.addListener('heading_changed', () =>
        setMapHeading(map.getHeading() ?? 0)
      );
      onMapReady?.(map);
    },
    // Init-only; live updates handled by the effects below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  const onUnmount = useCallback(() => {
    mapRef.current = null;
  }, []);

  // 2D/3D toggle (chase mode uses a steeper tilt).
  useEffect(() => {
    mapRef.current?.setTilt(tiltFor(dimension));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dimension, chase]);

  // Snap to chase zoom when entering navigation.
  useEffect(() => {
    if (chase) mapRef.current?.setZoom(CHASE_ZOOM);
  }, [chase]);

  // Declutter labels while navigating. NOTE: on a vector map (Map ID) Google
  // ignores runtime `styles`; this only takes effect on the raster fallback.
  // For vector maps, hide POIs in the Cloud console map style instead.
  useEffect(() => {
    mapRef.current?.setOptions({
      styles: minimalLabels ? MINIMAL_STYLE : GOOGLE_MAPS_MAP_ID ? undefined : DARK_STYLE,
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

  // Heading-up mode: follow the live vehicle heading continuously.
  useEffect(() => {
    if (orientation === 'heading') {
      mapRef.current?.setHeading(heading);
      setMapHeading(heading);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [heading]);

  // Keep the camera on the vehicle while following (zoom/tilt stay user-set).
  useEffect(() => {
    if (userLocation && follow) mapRef.current?.panTo(userLocation);
  }, [userLocation, follow]);

  // Fit the whole route into view while previewing alternatives.
  useEffect(() => {
    const m = mapRef.current;
    if (!m || !previewPaths || previewPaths.length === 0) return;
    const bounds = new google.maps.LatLngBounds();
    previewPaths.forEach((r) => r.path.forEach((pt) => bounds.extend(pt)));
    m.setTilt(0);
    m.fitBounds(bounds, { top: 80, bottom: 260, left: 60, right: 60 });
  }, [previewPaths]);

  // Build the route ribbon as fading segments from the car's position forward.
  const ribbon = useMemo(() => {
    if (!routeGeom || routeGeom.length < 2) return [];
    const start = userLocation ? nearestIndex(routeGeom, userLocation) : 0;
    const ahead = routeGeom.slice(start);
    if (ahead.length < 2) return [];
    const per = Math.ceil((ahead.length - 1) / RIBBON_SEGMENTS);
    const segs: { path: LatLng[]; opacity: number }[] = [];
    for (let s = 0; s < RIBBON_SEGMENTS; s++) {
      const a = s * per;
      const b = Math.min(a + per, ahead.length - 1);
      if (a >= b) break;
      const t = RIBBON_SEGMENTS > 1 ? s / (RIBBON_SEGMENTS - 1) : 0;
      segs.push({
        path: ahead.slice(a, b + 1),
        opacity: RIBBON_NEAR + (RIBBON_FAR - RIBBON_NEAR) * t,
      });
    }
    return segs;
  }, [routeGeom, userLocation]);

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
      center={center}
      zoom={zoom}
      onLoad={onLoad}
      onUnmount={onUnmount}
      options={{
        disableDefaultUI: true,
        clickableIcons: false,
        keyboardShortcuts: false,
        gestureHandling: 'greedy',
        tilt: dimension === '3D' ? 45 : 0,
        heading: orientation === 'heading' ? heading : 0,
        // Vector map (Map ID) + dark color scheme, or raster fallback + dark style.
        ...(GOOGLE_MAPS_MAP_ID
          ? {
              mapId: GOOGLE_MAPS_MAP_ID,
              colorScheme: google.maps.ColorScheme.DARK,
            }
          : { styles: DARK_STYLE }),
      }}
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
      {ribbon.map((seg, i) => (
        <Polyline
          key={i}
          path={seg.path}
          options={{
            strokeColor: RIBBON_COLOR,
            strokeOpacity: seg.opacity,
            strokeWeight: RIBBON_WEIGHT,
            clickable: false,
            zIndex: 1,
          }}
        />
      ))}
      {userLocation && !hideVehicleMarker && (
        <MarkerF
          position={userLocation}
          icon={vehicleIcon(heading)}
          zIndex={999}
        />
      )}
    </GoogleMap>
  );

  return (
    <>
      {mapNode}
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
