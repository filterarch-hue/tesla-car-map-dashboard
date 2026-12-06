import type { LucideIcon } from 'lucide-react';

/** Top-level UI mode driving which overlays are visible. */
export type AppMode = 'normal' | 'navigation';

/** Map camera modes. */
export type MapDimension = '2D' | '3D';
export type MapOrientation = 'north' | 'heading';

export type GearState = 'P' | 'R' | 'N' | 'D';

/** A single turn-by-turn maneuver. */
export type ManeuverType =
  | 'left'
  | 'right'
  | 'straight'
  | 'slight-left'
  | 'slight-right'
  | 'uturn'
  | 'merge'
  | 'arrive';

export interface NavigationStep {
  maneuver: ManeuverType;
  /** Main instruction, e.g. "เลี้ยวซ้ายเข้าสู่ ถนนสุขุมวิท". */
  instruction: string;
  /** Distance to the maneuver, pre-formatted, e.g. "500 ม.". */
  distanceLabel: string;
}

export interface RouteSummary {
  etaLabel: string; // "10:52 น."
  remainingDistanceLabel: string; // "12.4 กม."
  remainingTimeLabel: string; // "22 นาที"
}

export interface QuickAction {
  id: string;
  label: string; // Thai label, e.g. "บ้าน"
  icon: LucideIcon;
  /** Saved destination for one-tap routing. */
  destination: google.maps.LatLngLiteral;
}

/** A destination resolved from search or a quick tile. */
export interface Place {
  name: string;
  location: google.maps.LatLngLiteral;
}

export interface MediaTrack {
  title: string;
  artist: string;
  isPlaying: boolean;
  /** 0..1 progress through the track. */
  progress: number;
}

export interface VehicleStatus {
  gear: GearState;
  cabinTemp: number; // °C
  locked: boolean;
  batteryPct: number; // 0..100
  timeLabel: string; // "10:30 น."
}
