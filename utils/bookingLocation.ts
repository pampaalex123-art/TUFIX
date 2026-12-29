import type { Coordinates } from '../types';

const PLACEHOLDER_LOCATIONS = new Set([
  'new city',
  'new city, nc',
  'new city,nc',
  'new city nc',
]);

export function isPlaceholderLocation(value: unknown): boolean {
  if (typeof value !== 'string') return true;
  const normalized = value.trim().toLowerCase().replace(/\s+/g, ' ');
  if (!normalized) return true;
  if (PLACEHOLDER_LOCATIONS.has(normalized)) return true;
  return normalized.startsWith('new city');
}

export function usableSavedAddress(location: unknown): string {
  if (typeof location !== 'string') return '';
  const trimmed = location.split(' | Notes: ')[0].trim();
  return isPlaceholderLocation(trimmed) ? '' : trimmed;
}

export function usableSavedCoordinates(coordinates: unknown): Coordinates | undefined {
  if (!coordinates || typeof coordinates !== 'object') return undefined;
  const lat = Number((coordinates as Coordinates).lat);
  const lng = Number((coordinates as Coordinates).lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return undefined;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return undefined;
  return { lat, lng };
}

export type LocationFallback = {
  address: string;
  coordinates?: Coordinates;
  source: 'saved' | 'empty';
};

/** Used when device geolocation is denied or unavailable. Never returns a placeholder like "New city". */
export function locationFallbackFromProfile(profile: {
  location?: unknown;
  coordinates?: unknown;
}): LocationFallback {
  const address = usableSavedAddress(profile.location);
  const coordinates = usableSavedCoordinates(profile.coordinates);
  if (address || coordinates) {
    return { address, coordinates, source: 'saved' };
  }
  return { address: '', source: 'empty' };
}

export function shouldApplyAutofillAddress(currentAddress: string, userEdited: boolean): boolean {
  if (userEdited) return false;
  return !currentAddress.trim() || isPlaceholderLocation(currentAddress);
}

const SEARCH_VIEWBOX_DELTA = 0.35;

export function nominatimReverseUrl(coordinates: Coordinates): string {
  return `https://nominatim.openstreetmap.org/reverse?lat=${coordinates.lat}&lon=${coordinates.lng}&format=json`;
}

/** Explicit address search only. Limited to Bolivia and biased toward the current map center. */
export function nominatimSearchUrl(query: string, center?: Coordinates): string {
  const params = new URLSearchParams({
    format: 'json',
    limit: '1',
    countrycodes: 'bo',
    q: query.trim(),
  });
  if (center) {
    const left = center.lng - SEARCH_VIEWBOX_DELTA;
    const right = center.lng + SEARCH_VIEWBOX_DELTA;
    const top = center.lat + SEARCH_VIEWBOX_DELTA;
    const bottom = center.lat - SEARCH_VIEWBOX_DELTA;
    params.set('viewbox', `${left},${top},${right},${bottom}`);
    params.set('bounded', '0');
  }
  return `https://nominatim.openstreetmap.org/search?${params.toString()}`;
}

export function isCoordinateAddress(value: unknown): boolean {
  return typeof value === 'string' && /^-?\d+\.\d+,\s*-?\d+\.\d+$/.test(value.trim());
}

export function mapViewsMatch(
  current: Coordinates,
  next: Coordinates,
  currentZoom: number,
  nextZoom: number,
): boolean {
  return (
    Math.abs(current.lat - next.lat) < 1e-7
    && Math.abs(current.lng - next.lng) < 1e-7
    && currentZoom === nextZoom
  );
}
