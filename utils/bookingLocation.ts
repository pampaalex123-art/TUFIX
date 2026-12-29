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
