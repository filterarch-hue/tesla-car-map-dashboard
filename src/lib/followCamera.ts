import { distanceMeters, type LatLng } from './maps';

export interface Pose {
  pos: LatLng;
  heading: number;
}

/** Jumps longer than this (m) are teleports (first fix, tunnel exit): snap. */
const SNAP_METERS = 250;
const MIN_MS = 250;
const MAX_MS = 2500;

/** Signed shortest turn from a to b, in degrees (-180..180]. */
export function shortestTurn(a: number, b: number): number {
  return ((((b - a) % 360) + 540) % 360) - 180;
}

/**
 * Turns sparse GPS fixes (about 1 per second) into continuous motion: each new
 * fix becomes a target that is reached at constant speed over the time the
 * previous fix took to arrive. The car is drawn about one fix behind reality,
 * which is what makes the movement even instead of jump-and-wait.
 */
export class PoseSmoother {
  private from: Pose | null = null;
  private to: Pose | null = null;
  private startedAt = 0;
  private duration = 1000;
  private lastFixAt = 0;

  setTarget(pose: Pose, now: number): void {
    const cur = this.at(now);
    if (!cur || distanceMeters(cur.pos, pose.pos) > SNAP_METERS) {
      this.from = this.to = pose;
      this.duration = 0;
    } else {
      const gap = this.lastFixAt ? now - this.lastFixAt : 1000;
      this.from = cur;
      this.to = pose;
      // A little longer than the gap, so a slightly late fix causes no stop.
      this.duration = Math.min(MAX_MS, Math.max(MIN_MS, gap * 1.1));
    }
    this.startedAt = now;
    this.lastFixAt = now;
  }

  at(now: number): Pose | null {
    if (!this.from || !this.to) return null;
    const t =
      this.duration > 0
        ? Math.min(1, Math.max(0, (now - this.startedAt) / this.duration))
        : 1;
    const { from, to } = this;
    return {
      pos: {
        lat: from.pos.lat + (to.pos.lat - from.pos.lat) * t,
        lng: from.pos.lng + (to.pos.lng - from.pos.lng) * t,
      },
      heading: (from.heading + shortestTurn(from.heading, to.heading) * t + 360) % 360,
    };
  }

  moving(now: number): boolean {
    return !!this.to && now - this.startedAt < this.duration;
  }
}
