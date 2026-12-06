import {
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  CornerUpLeft,
  CornerUpRight,
  Milestone,
  MapPin,
  type LucideIcon,
} from 'lucide-react';
import type { ManeuverType } from '../types';

export const MANEUVER_ICON: Record<ManeuverType, LucideIcon> = {
  left: ArrowLeft,
  right: ArrowRight,
  straight: ArrowUp,
  'slight-left': CornerUpLeft,
  'slight-right': CornerUpRight,
  uturn: Milestone,
  merge: Milestone,
  arrive: MapPin,
};

export function maneuverIcon(m: ManeuverType): LucideIcon {
  return MANEUVER_ICON[m] ?? ArrowUp;
}
