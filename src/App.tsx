import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Home,
  Briefcase,
  Fuel,
  UtensilsCrossed,
  LocateFixed,
  Map as MapIcon,
  Bluetooth,
  HeartPulse,
  ClipboardList,
  ThermometerSun,
} from 'lucide-react';
import MapContainer from './components/MapContainer';
import RightSidebar from './components/RightSidebar';
import SpeedometerOverlay from './components/SpeedometerOverlay';
import NavigationCard from './components/NavigationCard';
import SettingsMenu from './components/SettingsMenu';
import RoutePreview from './components/RoutePreview';
import SearchPanel from './components/SearchPanel';
import NavHeaderBar from './components/NavHeaderBar';
import NavSidebar from './components/NavSidebar';
import NavMapControls from './components/NavMapControls';
import CarOverlay3D from './components/CarOverlay3D';
import ObdDebugPanel from './components/ObdDebugPanel';
import Mode22Panel from './components/Mode22Panel';
import BatteryCard from './components/BatteryCard';
import UpdateBanner from './components/UpdateBanner';
import CarAlert from './components/CarAlert';
import CarReportScreen from './components/CarReportScreen';
import { useGeolocation } from './hooks/useGeolocation';
import { useObd } from './hooks/useObd';
import { useHealthMonitor } from './hooks/useHealthMonitor';
import { useCarCloud } from './hooks/useCarCloud';
import { useMode22 } from './hooks/useMode22';
import { useOta } from './hooks/useOta';
import { useWakeLock } from './hooks/useWakeLock';
import { speak, stopSpeaking } from './lib/voice';
import {
  loadPlaces,
  savePlace,
  loadActiveDestination,
  saveActiveDestination,
  loadShowMap,
  saveShowMap,
  loadHome,
  saveHome,
  type HomeScreen,
} from './lib/storage';
import {
  distanceMeters,
  distanceToPath,
  parseDirections,
  pathToLiterals,
  pointAlongPath,
  requestRoute,
  routeOptions,
  routePath,
  type LatLng,
  type ParsedRoute,
} from './lib/maps';
import type { Pose } from './lib/followCamera';
import type {
  AppMode,
  MapDimension,
  MapOrientation,
  Place,
  QuickAction,
  VehicleStatus,
} from './types';

// --- Mock data (vehicle + media; routes/search are live) -------------------

const QUICK_ACTIONS: QuickAction[] = [
  { id: 'home', label: 'บ้าน', icon: Home, destination: { lat: 13.7466, lng: 100.5347 } }, // Ari
  { id: 'work', label: 'ที่ทำงาน', icon: Briefcase, destination: { lat: 13.7273, lng: 100.5241 } }, // Sathon
  { id: 'fuel', label: 'ปั๊มน้ำมัน', icon: Fuel, destination: { lat: 13.7401, lng: 100.5501 } }, // Asok
  { id: 'food', label: 'ร้านอาหาร', icon: UtensilsCrossed, destination: { lat: 13.7233, lng: 100.5686 } }, // Thonglor
];

// Fallback origin when GPS is unavailable (desktop browser / no permission).
const FALLBACK_ORIGIN: LatLng = { lat: 13.7367, lng: 100.5331 };

// --------------------------------------------------------------------------

export default function App() {
  const [mode, setMode] = useState<AppMode>('normal');
  const [dimension, setDimension] = useState<MapDimension>('3D');
  const [orientation, setOrientation] = useState<MapOrientation>('north');
  const [searchOpen, setSearchOpen] = useState(false);
  // Map is hidden by default on the head unit until it's reliable; toggle in the
  // gear menu. When off, the app runs as a map-free dashboard (OBD/battery/PID).
  const [showMap, setShowMap] = useState(() => loadShowMap());
  const [trafficOn, setTrafficOn] = useState(true);
  // 3D car model is GPU-heavy; default to the smooth flat arrow on weak head
  // units, let the user opt into the 3D Accord.
  const [car3d, setCar3d] = useState(false);
  const [following, setFollowing] = useState(true);
  const [mapObj, setMapObj] = useState<google.maps.Map | null>(null);
  const poseRef = useRef<Pose | null>(null);
  const onUserPan = useCallback(() => setFollowing(false), []);

  const [directions, setDirections] =
    useState<google.maps.DirectionsResult | null>(null);
  const [route, setRoute] = useState<ParsedRoute | null>(null);
  const [stepIndex, setStepIndex] = useState(0);
  const [routeError, setRouteError] = useState<string | null>(null);
  const [destination, setDestination] = useState<LatLng | null>(null);
  const [voiceOn, setVoiceOn] = useState(true);
  const [rerouting, setRerouting] = useState(false);
  const [savedPlaces, setSavedPlaces] = useState<Record<string, LatLng>>(() =>
    loadPlaces()
  );
  const [toast, setToast] = useState<string | null>(null);
  const [routeGeom, setRouteGeom] = useState<LatLng[]>([]);
  const [previewResult, setPreviewResult] =
    useState<google.maps.DirectionsResult | null>(null);
  const [previewIndex, setPreviewIndex] = useState(0);
  const routePathRef = useRef<LatLng[]>([]);
  const offCountRef = useRef(0);
  const resumedRef = useRef(false);

  const [obdOpen, setObdOpen] = useState(false);
  const [mode22Open, setMode22Open] = useState(false);
  // Car health is the home screen by default (setting in the gear menu).
  const [home, setHome] = useState<HomeScreen>(() => loadHome());
  const [healthOpen, setHealthOpen] = useState(() => loadHome() === 'health');
  const [reportOpen, setReportOpen] = useState(false);
  // Mount the health iframe lazily, then keep it alive so its intro/state and
  // the data feed survive switching to the map and back.
  const [healthMounted, setHealthMounted] = useState(() => loadHome() === 'health');
  useEffect(() => {
    if (healthOpen) setHealthMounted(true);
  }, [healthOpen]);
  const healthFrameRef = useRef<HTMLIFrameElement | null>(null);
  /** OBD panel opened from the health screen -> return there on close. */
  const obdFromHealthRef = useRef(false);

  const gps = useGeolocation(true);
  // Auto-connect to the remembered dongle unless a manual OBD panel owns it.
  const obd = useObd(!obdOpen && !mode22Open);
  const mode22 = useMode22(obd);
  const ota = useOta();

  const closeMode22 = useCallback(async () => {
    await mode22.stop();
    setMode22Open(false);
  }, [mode22]);

  // --- Drive simulator (for testing without a real GPS device) -------------
  const [simulating, setSimulating] = useState(false);
  const [simPos, setSimPos] = useState<LatLng | null>(null);
  const [simSpeed, setSimSpeed] = useState(0);
  const [simHeading, setSimHeading] = useState<number | null>(null);
  const simPathRef = useRef<LatLng[]>([]);
  const simDistRef = useRef(0);

  // Effective vehicle telemetry: simulator > real GPS > static fallback.
  // Always non-null so the vehicle marker / 3D car has a place to render.
  const carPos = (simulating ? simPos : gps.position) ?? FALLBACK_ORIGIN;
  const origin = carPos;

  const [status, setStatus] = useState<VehicleStatus>({
    gear: 'D',
    cabinTemp: 23,
    locked: true,
    batteryPct: 82,
    timeLabel: '10:30 น.',
  });

  // Live clock in the status bar.
  useEffect(() => {
    const tick = () => {
      const now = new Date();
      const hh = now.getHours().toString().padStart(2, '0');
      const mm = now.getMinutes().toString().padStart(2, '0');
      setStatus((s) => ({ ...s, timeLabel: `${hh}:${mm} น.` }));
    };
    tick();
    const id = setInterval(tick, 15000);
    return () => clearInterval(id);
  }, []);

  // Walk the vehicle along the route while simulating (~14 m per 700 ms ≈ 72 km/h).
  useEffect(() => {
    if (!simulating) return;
    const TICK_MS = 700;
    const STEP_M = 14;
    const id = setInterval(() => {
      simDistRef.current += STEP_M;
      const { pos, heading, done } = pointAlongPath(
        simPathRef.current,
        simDistRef.current
      );
      setSimPos(pos);
      setSimHeading(heading);
      setSimSpeed(done ? 0 : (STEP_M / TICK_MS) * 3600); // m/ms -> km/h
      if (done) setSimulating(false);
    }, TICK_MS);
    return () => clearInterval(id);
  }, [simulating]);

  const toggleSimulate = useCallback(() => {
    if (simulating) {
      setSimulating(false);
      return;
    }
    // Follow the DETAILED step geometry (matches the rendered route line),
    // not the coarse overview_path which cuts corners.
    const legs = directions?.routes[0]?.legs;
    const detailed = legs?.flatMap((l) => l.steps.flatMap((s) => s.path)) ?? [];
    if (detailed.length < 2) return;
    simPathRef.current = pathToLiterals(detailed);
    simDistRef.current = 0;
    setStepIndex(0);
    setSimPos(simPathRef.current[0]);
    setSimulating(true);
  }, [simulating, directions]);

  // Commit a chosen route (index) and enter turn-by-turn navigation.
  const applyRoute = useCallback(
    (result: google.maps.DirectionsResult, index: number, dest: LatLng) => {
      const parsed = parseDirections(result, index);
      setDirections(result);
      setRoute(parsed);
      setStepIndex(0);
      setDestination(dest);
      saveActiveDestination(dest);
      routePathRef.current = routePath(result, index);
      setRouteGeom(routePathRef.current);
      offCountRef.current = 0;
      setPreviewResult(null);
      setFollowing(true);
      setOrientation('heading'); // forward-looking chase perspective
      setMode('navigation');
      setSearchOpen(false);
      if (parsed?.steps[0]) speak(`เริ่มนำทาง ${parsed.steps[0].instruction}`);
    },
    []
  );

  // Preview the route(s) to a destination before navigating.
  const previewRoute = useCallback(
    async (dest: LatLng) => {
      setRouteError(null);
      try {
        const result = await requestRoute(origin, dest);
        setPreviewResult(result);
        setPreviewIndex(0);
        setDestination(dest);
        setSearchOpen(false);
      } catch (e) {
        setRouteError(
          e instanceof Error ? e.message : 'ไม่สามารถคำนวณเส้นทางได้'
        );
      }
    },
    [origin]
  );

  // Compute + navigate immediately (used when resuming after a restart).
  const directStart = useCallback(
    async (dest: LatLng) => {
      try {
        const result = await requestRoute(origin, dest);
        applyRoute(result, 0, dest);
      } catch {
        /* ignore */
      }
    },
    [origin, applyRoute]
  );

  const startPreviewNav = useCallback(() => {
    if (previewResult && destination) {
      applyRoute(previewResult, previewIndex, destination);
    }
  }, [previewResult, previewIndex, destination, applyRoute]);

  const cancelPreview = useCallback(() => {
    setPreviewResult(null);
    setDestination(null);
  }, []);

  const cancelRoute = useCallback(() => {
    setDirections(null);
    setRoute(null);
    setStepIndex(0);
    setDestination(null);
    setPreviewResult(null);
    saveActiveDestination(null);
    routePathRef.current = [];
    setRouteGeom([]);
    setSimulating(false);
    setSimPos(null);
    stopSpeaking();
    setMode('normal');
  }, []);

  const onSelectPlace = useCallback(
    (place: Place) => previewRoute(place.location),
    [previewRoute]
  );

  const onQuickAction = useCallback(
    (id: string) => {
      const q = QUICK_ACTIONS.find((a) => a.id === id);
      if (q) previewRoute(savedPlaces[id] ?? q.destination);
    },
    [previewRoute, savedPlaces]
  );

  // Long-press a quick tile to save the current spot as that place.
  const onSavePlace = useCallback(
    (id: string) => {
      if (!carPos) return;
      savePlace(id, carPos);
      setSavedPlaces((p) => ({ ...p, [id]: carPos }));
      const label = QUICK_ACTIONS.find((a) => a.id === id)?.label ?? id;
      setToast(`บันทึกตำแหน่งปัจจุบันเป็น "${label}" แล้ว`);
      setTimeout(() => setToast(null), 2500);
    },
    [carPos]
  );

  // Advance the active step as the vehicle passes each maneuver point.
  useEffect(() => {
    if (mode !== 'navigation' || !route || !carPos) return;
    const end = route.stepEnds[stepIndex];
    if (end && distanceMeters(carPos, end) < 40) {
      setStepIndex((i) => Math.min(i + 1, route.steps.length - 1));
    }
  }, [carPos, mode, route, stepIndex]);

  // Speak each maneuver when it becomes active.
  useEffect(() => {
    if (mode !== 'navigation' || !voiceOn) return;
    const step = route?.steps[stepIndex];
    if (step) speak(`${step.instruction} อีก ${step.distanceLabel}`);
    // Announce only on step change, not on every position update.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stepIndex, mode, voiceOn]);

  // Auto-reroute when the vehicle strays from the route (real GPS only; the
  // simulator hugs the line so this stays quiet during simulation).
  useEffect(() => {
    if (mode !== 'navigation' || !destination || rerouting) return;
    if (routePathRef.current.length < 2 || !carPos) return;
    const off = distanceToPath(carPos, routePathRef.current) > 60;
    if (!off) {
      offCountRef.current = 0;
      return;
    }
    offCountRef.current += 1;
    if (offCountRef.current < 2) return;

    offCountRef.current = 0;
    setRerouting(true);
    if (voiceOn) speak('กำลังคำนวณเส้นทางใหม่');
    requestRoute(carPos, destination)
      .then((result) => {
        const parsed = parseDirections(result);
        setDirections(result);
        setRoute(parsed);
        setStepIndex(0);
        routePathRef.current = routePath(result);
        setRouteGeom(routePathRef.current);
      })
      .catch(() => {})
      .finally(() => setRerouting(false));
  }, [carPos, mode, destination, rerouting, voiceOn]);

  // Keep the head-unit screen awake while navigating.
  useWakeLock(mode === 'navigation');

  // Resume an interrupted route after a restart (e.g. head-unit power blip).
  useEffect(() => {
    if (resumedRef.current || !mapObj) return;
    resumedRef.current = true;
    const dest = loadActiveDestination();
    if (dest) directStart(dest);
  }, [mapObj, directStart]);

  // Background health reader (standard PIDs + hybrid block). Feeds both the
  // health screen and the battery card. While navigating it reads only the
  // safety values; it stops while a manual OBD panel owns the channel.
  const obdReady = obd.status.state === 'ready';
  const health = useHealthMonitor(obd, obdReady && !mode22Open && !obdOpen, mode === 'navigation');
  // In-car warnings (offline too), upload and cloud summaries.
  const carCloud = useCarCloud(health.reading, gps, simulating);
  const { dismissAlert } = carCloud;
  const alertOpen = !!carCloud.alert;

  // Steering-wheel / hardware keys, forwarded by the Android wrapper.
  useEffect(() => {
    window.onCarKey = (action) => {
      if (action === 'back') {
        if (alertOpen) dismissAlert();
        else if (reportOpen) setReportOpen(false);
        else if (healthOpen) setHealthOpen(false);
        else if (mode22Open) void closeMode22();
        else if (obdOpen) setObdOpen(false);
        else if (searchOpen) setSearchOpen(false);
        else if (mode === 'navigation') cancelRoute();
        else setHealthOpen(true); // back on the plain dashboard -> car health
      }
    };
    return () => {
      delete window.onCarKey;
    };
  }, [searchOpen, obdOpen, mode22Open, healthOpen, closeMode22, mode, cancelRoute, reportOpen, alertOpen, dismissAlert]);

  // Lock to landscape on the head unit (best-effort; native enforces it too).
  useEffect(() => {
    const orientation = screen.orientation as ScreenOrientation & {
      lock?: (o: string) => Promise<void>;
    };
    orientation.lock?.('landscape').catch(() => {});
  }, []);

  // Effective speed: OBD (true wheel speed) > simulator > real GPS > mock.
  const speed =
    obd.reading.speedKmh != null
      ? obd.reading.speedKmh
      : simulating
      ? simSpeed
      : gps.available
      ? gps.speedKmh
      : mode === 'navigation'
      ? 68
      : 0;

  // Heading for heading-up rotation: simulator > real GPS > default.
  const heading = simulating ? simHeading ?? 0 : gps.heading ?? 35;

  const currentStep = route?.steps[stepIndex] ?? null;
  const upcomingSteps = route?.steps.slice(stepIndex, stepIndex + 3) ?? [];
  const isNav = mode === 'navigation';
  const car3dActive = isNav && dimension === '3D' && car3d && !!mapObj;

  // Overall route progress (0..1) from remaining step distances.
  const progress = (() => {
    if (!route || route.totalMeters <= 0) return 0;
    const remaining = route.stepMeters
      .slice(stepIndex)
      .reduce((a, b) => a + b, 0);
    return Math.min(1, Math.max(0, 1 - remaining / route.totalMeters));
  })();

  const quickActions = useMemo(() => QUICK_ACTIONS, []);

  // Route alternatives to draw on the map during the preview step.
  const previewPaths = useMemo(() => {
    if (!previewResult) return null;
    return previewResult.routes.map((_, i) => ({
      path: routePath(previewResult, i),
      selected: i === previewIndex,
    }));
  }, [previewResult, previewIndex]);

  const toggleMap = () =>
    setShowMap((v) => {
      const next = !v;
      saveShowMap(next);
      return next;
    });

  const toggleHome = () =>
    setHome((h) => {
      const next: HomeScreen = h === 'health' ? 'map' : 'health';
      saveHome(next);
      return next;
    });

  // Push the latest snapshot + link state into the health iframe.
  const postHealth = useCallback(() => {
    const w = healthFrameRef.current?.contentWindow;
    if (!w) return;
    w.postMessage(
      {
        type: 'navidash-health',
        data: health.snapshot,
        busy: health.busy,
        error: health.error,
        obd: {
          state: obd.status.state,
          deviceName: obd.status.deviceName ?? obd.savedDevice?.name ?? null,
          paired: !!obd.savedDevice,
        },
        sentAt: Date.now(),
      },
      '*'
    );
  }, [health.snapshot, health.busy, health.error, obd.status, obd.savedDevice]);
  useEffect(() => {
    postHealth();
  }, [postHealth, healthMounted]);

  const toggleDimension = () =>
    setDimension((d) => (d === '3D' ? '2D' : '3D'));
  const toggleOrientation = () =>
    setOrientation((o) => (o === 'north' ? 'heading' : 'north'));

  // The follow camera in MapContainer takes over from here.
  const recenter = () => setFollowing(true);

  return (
    <div
      className={`relative h-full w-full overflow-hidden bg-black ${
        showMap ? 'map-live' : ''
      }`}
    >
      {showMap ? (
        <MapContainer
          dimension={dimension}
          orientation={orientation}
          heading={heading}
          center={origin}
          userLocation={carPos}
          routeGeom={routeGeom}
          previewPaths={previewPaths}
          traffic={isNav && trafficOn}
          minimalLabels={isNav}
          chase={isNav}
          follow={following}
          onUserPan={onUserPan}
          hideVehicleMarker={car3dActive}
          onMapReady={setMapObj}
          poseRef={poseRef}
        />
      ) : (
        /* Map hidden: a clean dark backdrop so the dashboard runs map-free. */
        <div className="absolute inset-0 bg-gradient-to-br from-zinc-950 via-black to-zinc-900" />
      )}

      {/* 3D car model (nav + 3D on the vector map) */}
      {showMap && (
        <CarOverlay3D
          map={mapObj}
          position={carPos}
          heading={heading}
          visible={car3dActive}
          poseRef={poseRef}
        />
      )}

      {/* Route error toast */}
      {routeError && (
        <div className="pointer-events-none absolute left-1/2 top-16 z-20 -translate-x-1/2 rounded-xl border border-red-500/40 bg-red-500/15 px-4 py-2 text-sm text-red-300 backdrop-blur-md">
          {routeError}
        </div>
      )}

      {rerouting && (
        <div className="pointer-events-none absolute left-1/2 top-16 z-20 -translate-x-1/2 rounded-xl border border-accent/40 bg-accent/15 px-4 py-2 text-sm text-accent-soft backdrop-blur-md">
          กำลังคำนวณเส้นทางใหม่…
        </div>
      )}

      {toast && (
        <div className="pointer-events-none absolute bottom-6 left-1/2 z-30 -translate-x-1/2 rounded-xl border border-zinc-700 bg-zinc-900/90 px-4 py-2 text-sm text-zinc-100 backdrop-blur-md">
          {toast}
        </div>
      )}

      {obdOpen && (
        <ObdDebugPanel
          obd={obd}
          onClose={() => {
            setObdOpen(false);
            if (obdFromHealthRef.current) setHealthOpen(true);
            obdFromHealthRef.current = false;
          }}
          onOpenMode22={() => setMode22Open(true)}
        />
      )}

      {mode22Open && (
        <Mode22Panel m22={mode22} obd={obd} onClose={() => void closeMode22()} />
      )}

      {/* OTA update banner (normal mode only — stays out of turn-by-turn) */}
      {!isNav && <UpdateBanner ota={ota} />}

      {isNav ? (
        /* ----- Navigation mode (reference layout) ----- */
        <>
          <NavHeaderBar
            status={status}
            onBack={cancelRoute}
            progress={progress}
            voiceOn={voiceOn}
            onToggleVoice={() => {
              setVoiceOn((v) => {
                if (v) stopSpeaking();
                return !v;
              });
            }}
            simulating={simulating}
            onToggleSimulate={toggleSimulate}
          />

          {currentStep && route && (
            <NavigationCard step={currentStep} route={route.summary} />
          )}

          {searchOpen ? (
            <SearchPanel
              onClose={() => setSearchOpen(false)}
              onSelect={onSelectPlace}
              bias={carPos}
              quickActions={quickActions}
              onQuickAction={onQuickAction}
              onSavePlace={onSavePlace}
            />
          ) : (
            <NavSidebar
              steps={upcomingSteps}
              onOpenSearch={() => setSearchOpen(true)}
              onCancelRoute={cancelRoute}
            />
          )}

          <NavMapControls
            dimension={dimension}
            orientation={orientation}
            trafficOn={trafficOn}
            car3d={car3d}
            following={following}
            onToggleDimension={toggleDimension}
            onToggleOrientation={toggleOrientation}
            onToggleTraffic={() => setTrafficOn((t) => !t)}
            onToggleCar3d={() => setCar3d((v) => !v)}
            onRecenter={recenter}
          />

          <SpeedometerOverlay speed={speed} limit={80} />
        </>
      ) : previewResult ? (
        /* ----- Route preview (pick a route, then start) ----- */
        <RoutePreview
          options={routeOptions(previewResult)}
          selectedIndex={previewIndex}
          onSelect={setPreviewIndex}
          onStart={startPreviewNav}
          onCancel={cancelPreview}
        />
      ) : (
        /* ----- Normal mode ----- */
        <>
          {searchOpen ? (
            <SearchPanel
              onClose={() => setSearchOpen(false)}
              onSelect={onSelectPlace}
              bias={carPos}
              quickActions={quickActions}
              onQuickAction={onQuickAction}
              onSavePlace={onSavePlace}
            />
          ) : (
            <RightSidebar
              status={status}
              onOpenSearch={() => setSearchOpen(true)}
            />
          )}

          {/* Rarely-used controls tucked into a gear menu (OBD + 2D/3D) */}
          <SettingsMenu
            dimension={dimension}
            mapOn={showMap}
            obdReady={obdReady}
            home={home}
            onToggleHome={toggleHome}
            onToggleMap={toggleMap}
            onToggleDimension={toggleDimension}
            onOpenObd={() => setObdOpen(true)}
            onOpenHealth={() => setHealthOpen(true)}
            onOpenReport={() => setReportOpen(true)}
            reportUnseen={carCloud.unseen > 0}
            onCheckUpdate={ota.recheck}
            updateAvailable={ota.phase === 'available'}
            appVersion={ota.current || __APP_VERSION__}
          />

          {/* Always-on HV battery card (polls 29-bit 202A in the background).
              Paused while a manual OBD/Mode 22 panel or search is open. */}
          <BatteryCard
            monitor={health}
            enabled={obdReady && !searchOpen && !mode22Open && !obdOpen}
          />

          {/* My-location only (pinch to zoom) — map mode only */}
          {showMap && (
            <button
              onClick={recenter}
              className="pointer-events-auto absolute bottom-4 right-4 flex h-14 w-14 items-center justify-center rounded-2xl border border-zinc-800 bg-zinc-900/80 text-accent-soft shadow-panel backdrop-blur-md active:bg-zinc-800"
              aria-label="ตำแหน่งของฉัน"
            >
              <LocateFixed className="h-6 w-6" />
            </button>
          )}
        </>
      )}

      {/* สุขภาพรถ — the home screen. Full-screen health dashboard (self-contained
          page in public/health, fed live OBD data over postMessage). Stays
          mounted once opened; hidden (not unmounted) while the map is shown. */}
      {healthMounted && (
        <div
          className={`absolute inset-0 z-50 bg-black ${healthOpen ? '' : 'hidden'}`}
          aria-hidden={!healthOpen}
        >
          <iframe
            ref={healthFrameRef}
            src="health/index.html"
            title="สุขภาพรถ"
            className="h-full w-full border-0"
            allow="autoplay"
            onLoad={postHealth}
          />
          <div className="pointer-events-auto absolute left-4 top-4 z-10 flex gap-2">
            <button
              onClick={() => setHealthOpen(false)}
              className="flex h-12 items-center gap-2 rounded-2xl border border-white/20 bg-black/55 px-3 text-white shadow-panel backdrop-blur-md active:bg-white/10"
              aria-label="แผนที่และเมนู"
            >
              <MapIcon className="h-5 w-5" />
              <span className="text-sm font-medium">แผนที่</span>
            </button>
            <button
              onClick={() => {
                obdFromHealthRef.current = true;
                setHealthOpen(false);
                setObdOpen(true);
              }}
              className="flex h-12 w-12 items-center justify-center rounded-2xl border border-white/20 bg-black/55 shadow-panel backdrop-blur-md active:bg-white/10"
              aria-label="OBD"
            >
              <Bluetooth
                className={`h-5 w-5 ${
                  obdReady
                    ? 'text-emerald-400'
                    : obd.status.state === 'connecting' || obd.status.state === 'init'
                    ? 'animate-pulse text-amber-300'
                    : 'text-zinc-300'
                }`}
              />
            </button>
            <button
              onClick={() => setReportOpen(true)}
              className="relative flex h-12 w-12 items-center justify-center rounded-2xl border border-white/20 bg-black/55 text-zinc-200 shadow-panel backdrop-blur-md active:bg-white/10"
              aria-label={carCloud.unseen ? 'สรุปสุขภาพรถ มีเรื่องใหม่' : 'สรุปสุขภาพรถ'}
            >
              <ClipboardList className="h-5 w-5" />
              {carCloud.unseen > 0 && <span className="absolute right-2 top-2 h-2.5 w-2.5 rounded-full bg-amber-400" />}
            </button>
          </div>
        </div>
      )}

      {/* Quick way back to car health from the map/dashboard */}
      {!healthOpen && !isNav && !obdOpen && !mode22Open && (
        <button
          onClick={() => setHealthOpen(true)}
          className="pointer-events-auto absolute left-20 top-4 z-20 flex h-12 items-center gap-2 rounded-2xl border border-zinc-800 bg-zinc-900/80 px-3 text-zinc-100 shadow-panel backdrop-blur-md active:bg-zinc-800"
          aria-label="สุขภาพรถ"
        >
          <HeartPulse className="h-5 w-5 text-emerald-400" />
          <span className="text-sm font-medium">สุขภาพรถ</span>
        </button>
      )}

      {reportOpen && <CarReportScreen cloud={carCloud} onClose={() => setReportOpen(false)} />}
      {carCloud.stillHot !== null && (
        <div
          className="pointer-events-none absolute left-1/2 top-4 z-[70] flex -translate-x-1/2 items-center gap-2 rounded-2xl bg-red-600 px-4 py-2 text-lg font-semibold text-white shadow-panel"
          role="status"
        >
          <ThermometerSun className="h-5 w-5" /> เครื่องยังร้อน {Math.round(carCloud.stillHot)}°C
        </div>
      )}
      {carCloud.alert && <CarAlert event={carCloud.alert} onClose={dismissAlert} />}
    </div>
  );
}
