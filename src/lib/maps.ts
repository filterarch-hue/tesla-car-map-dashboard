import type {
  ManeuverType,
  NavigationStep,
  Place,
  RouteSummary,
} from '../types';

export type LatLng = google.maps.LatLngLiteral;

/** Map Google's maneuver strings onto our icon set. */
export function toManeuver(googleManeuver?: string): ManeuverType {
  switch (googleManeuver) {
    case 'turn-left':
    case 'turn-sharp-left':
    case 'ramp-left':
    case 'fork-left':
    case 'roundabout-left':
      return 'left';
    case 'turn-right':
    case 'turn-sharp-right':
    case 'ramp-right':
    case 'fork-right':
    case 'roundabout-right':
      return 'right';
    case 'turn-slight-left':
      return 'slight-left';
    case 'turn-slight-right':
      return 'slight-right';
    case 'uturn-left':
    case 'uturn-right':
      return 'uturn';
    case 'merge':
      return 'merge';
    default:
      return 'straight';
  }
}

/** Strip the HTML that Google returns in step instructions. */
export function stripHtml(html: string): string {
  const el = document.createElement('div');
  el.innerHTML = html;
  return el.textContent ?? el.innerText ?? '';
}

/** Format a "HH:mm น." arrival label from a duration in seconds. */
export function etaLabelFromNow(durationSeconds: number): string {
  const arrival = new Date(Date.now() + durationSeconds * 1000);
  const hh = arrival.getHours().toString().padStart(2, '0');
  const mm = arrival.getMinutes().toString().padStart(2, '0');
  return `${hh}:${mm} น.`;
}

/** Metres between two lat/lng points (haversine). */
export function distanceMeters(a: LatLng, b: LatLng): number {
  const R = 6371000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/** Initial bearing (deg, 0 = north) from point a to point b. */
export function bearing(a: LatLng, b: LatLng): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const toDeg = (r: number) => (r * 180) / Math.PI;
  const y = Math.sin(toRad(b.lng - a.lng)) * Math.cos(toRad(b.lat));
  const x =
    Math.cos(toRad(a.lat)) * Math.sin(toRad(b.lat)) -
    Math.sin(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.cos(toRad(b.lng - a.lng));
  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}

export interface PathPoint {
  pos: LatLng;
  heading: number;
  /** True once `dist` exceeds the total path length. */
  done: boolean;
}

/** Position + heading at `dist` metres along a polyline. */
export function pointAlongPath(path: LatLng[], dist: number): PathPoint {
  if (path.length === 0) return { pos: { lat: 0, lng: 0 }, heading: 0, done: true };
  let acc = 0;
  for (let i = 0; i < path.length - 1; i++) {
    const a = path[i];
    const b = path[i + 1];
    const seg = distanceMeters(a, b);
    if (acc + seg >= dist) {
      const t = seg === 0 ? 0 : (dist - acc) / seg;
      return {
        pos: {
          lat: a.lat + (b.lat - a.lat) * t,
          lng: a.lng + (b.lng - a.lng) * t,
        },
        heading: bearing(a, b),
        done: false,
      };
    }
    acc += seg;
  }
  const last = path[path.length - 1];
  const prev = path[path.length - 2] ?? last;
  return { pos: last, heading: bearing(prev, last), done: true };
}

/** overview_path (LatLng objects) -> plain literals. */
export function pathToLiterals(path: google.maps.LatLng[]): LatLng[] {
  return path.map((p) => ({ lat: p.lat(), lng: p.lng() }));
}

/** Detailed route geometry (every step's path concatenated) for one route. */
export function routePath(
  result: google.maps.DirectionsResult,
  routeIndex = 0
): LatLng[] {
  const legs = result.routes[routeIndex]?.legs ?? [];
  return legs.flatMap((l) => l.steps.flatMap((s) => pathToLiterals(s.path)));
}

export interface RouteOption {
  index: number;
  durationText: string;
  distanceText: string;
  summary: string;
}

/** One-line summaries for each alternative route (for the preview picker). */
export function routeOptions(
  result: google.maps.DirectionsResult
): RouteOption[] {
  return result.routes.map((r, index) => {
    const leg = r.legs[0];
    return {
      index,
      durationText:
        leg?.duration_in_traffic?.text ?? leg?.duration?.text ?? '',
      distanceText: leg?.distance?.text ?? '',
      summary: r.summary ?? '',
    };
  });
}

/** Shortest distance (metres) from a point to a polyline's vertices. */
export function distanceToPath(point: LatLng, path: LatLng[]): number {
  let min = Infinity;
  for (const p of path) {
    const d = distanceMeters(point, p);
    if (d < min) min = d;
  }
  return min;
}

export interface ParsedRoute {
  steps: NavigationStep[];
  /** end_location of each step, aligned with `steps`, for progress tracking. */
  stepEnds: LatLng[];
  /** distance in metres of each step, aligned with `steps`. */
  stepMeters: number[];
  /** total remaining distance of the whole leg, metres. */
  totalMeters: number;
  summary: RouteSummary;
}

/** Turn one route of a DirectionsResult into the shapes our UI consumes. */
export function parseDirections(
  result: google.maps.DirectionsResult,
  routeIndex = 0
): ParsedRoute | null {
  const leg = result.routes[routeIndex]?.legs[0];
  if (!leg) return null;

  const steps: NavigationStep[] = leg.steps.map((s) => ({
    maneuver: toManeuver(s.maneuver),
    instruction: stripHtml(s.instructions),
    distanceLabel: s.distance?.text ?? '',
  }));

  const stepEnds: LatLng[] = leg.steps.map((s) => ({
    lat: s.end_location.lat(),
    lng: s.end_location.lng(),
  }));

  const stepMeters = leg.steps.map((s) => s.distance?.value ?? 0);
  const totalMeters = leg.distance?.value ?? 0;

  // Prefer traffic-aware duration when the request returned it.
  const durationSec =
    leg.duration_in_traffic?.value ?? leg.duration?.value ?? 0;
  const durationText = leg.duration_in_traffic?.text ?? leg.duration?.text ?? '';

  const summary: RouteSummary = {
    etaLabel: etaLabelFromNow(durationSec),
    remainingDistanceLabel: leg.distance?.text ?? '',
    remainingTimeLabel: durationText,
  };

  return { steps, stepEnds, stepMeters, totalMeters, summary };
}

/** Promise wrapper around DirectionsService (traffic-aware ETA). */
export function requestRoute(
  origin: LatLng,
  destination: LatLng
): Promise<google.maps.DirectionsResult> {
  const service = new google.maps.DirectionsService();
  return service.route({
    origin,
    destination,
    travelMode: google.maps.TravelMode.DRIVING,
    provideRouteAlternatives: true,
    drivingOptions: {
      departureTime: new Date(),
      trafficModel: google.maps.TrafficModel.BEST_GUESS,
    },
  });
}

/** Promise wrapper around Geocoder (fallback search when Places is off). */
export function geocode(
  query: string
): Promise<google.maps.GeocoderResult[]> {
  const geocoder = new google.maps.Geocoder();
  return geocoder
    .geocode({ address: query, region: 'th' })
    .then((r) => r.results)
    .catch(() => []);
}

/** A normalised search result the search panel can render + resolve. */
export interface Suggestion {
  id: string;
  title: string;
  subtitle: string;
  resolve: () => Promise<Place | null>;
}

function geocodeSuggestions(query: string): Promise<Suggestion[]> {
  return geocode(query).then((geo) =>
    geo.map((r, i) => {
      const [head, ...rest] = r.formatted_address.split(',');
      return {
        id: r.place_id ?? String(i),
        title: head,
        subtitle: rest.join(',').trim(),
        resolve: async () => ({
          name: r.formatted_address,
          location: {
            lat: r.geometry.location.lat(),
            lng: r.geometry.location.lng(),
          },
        }),
      };
    })
  );
}

/**
 * Rich place search using the Places API (New) AutocompleteSuggestion, biased
 * to the current location. Falls back to the Geocoder when Places (New) isn't
 * enabled for the project.
 */
export async function searchSuggestions(
  input: string,
  bias?: LatLng
): Promise<Suggestion[]> {
  const places = google.maps.places;
  if (places?.AutocompleteSuggestion) {
    try {
      const { suggestions } =
        await places.AutocompleteSuggestion.fetchAutocompleteSuggestions({
          input,
          language: 'th',
          region: 'th',
          ...(bias
            ? { locationBias: { center: bias, radius: 30000 } }
            : {}),
        });
      const mapped: Suggestion[] = suggestions
        .filter((s) => s.placePrediction)
        .map((s) => {
          const p = s.placePrediction!;
          return {
            id: p.placeId,
            title: p.mainText?.text ?? p.text.text,
            subtitle: p.secondaryText?.text ?? '',
            resolve: async () => {
              const place = p.toPlace();
              await place.fetchFields({
                fields: ['location', 'displayName', 'formattedAddress'],
              });
              const loc = place.location;
              if (!loc) return null;
              return {
                name: place.displayName ?? place.formattedAddress ?? '',
                location: { lat: loc.lat(), lng: loc.lng() },
              };
            },
          };
        });
      if (mapped.length) return mapped;
    } catch {
      /* Places (New) not enabled — fall through to the geocoder. */
    }
  }
  return geocodeSuggestions(input);
}
