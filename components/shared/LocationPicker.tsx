import React, { useState, useEffect, useRef, useCallback } from 'react';
import { Coordinates } from '../../types';
import {
  isPlaceholderLocation,
  locationFallbackFromProfile,
  shouldApplyAutofillAddress,
  usableSavedAddress,
  usableSavedCoordinates,
} from '../../utils/bookingLocation';

interface LocationPickerProps {
  initialCoordinates?: Coordinates;
  initialAddress?: string;
  onLocationSelect: (address: string, coordinates: Coordinates) => void;
  t: (key: string) => string;
}

const DEFAULT_CENTER: Coordinates = { lat: -17.7833, lng: -63.1821 }; // Santa Cruz de la Sierra
const REVERSE_GEOCODE_MS = 700;
const SEARCH_GEOCODE_MS = 600;

const LocationPicker: React.FC<LocationPickerProps> = ({
  initialCoordinates,
  initialAddress,
  onLocationSelect,
  t,
}) => {
  const mapRef = useRef<any>(null);
  const mapDivRef = useRef<HTMLDivElement>(null);
  const reverseTimerRef = useRef<number | null>(null);
  const searchTimerRef = useRef<number | null>(null);
  const skipReverseRef = useRef(false);
  const userEditedRef = useRef(false);
  const locatingRef = useRef(true);
  const notesRef = useRef('');
  const coordsRef = useRef<Coordinates | null>(usableSavedCoordinates(initialCoordinates) || null);
  const addressRef = useRef('');
  const currentLocationRef = useRef<Coordinates | null>(null);

  const savedAddress = usableSavedAddress(initialAddress);
  const savedCoords = usableSavedCoordinates(initialCoordinates);
  const [address, setAddress] = useState(savedAddress);
  const [notes, setNotes] = useState(initialAddress?.includes(' | Notes: ') ? (initialAddress.split(' | Notes: ')[1] || '') : '');
  const [coords, setCoords] = useState<Coordinates | null>(savedCoords || null);
  const [loadingAddress, setLoadingAddress] = useState(false);
  const [locating, setLocating] = useState(true);
  const [locationHint, setLocationHint] = useState('');
  const [mapReady, setMapReady] = useState(false);
  const [hasCurrentLocation, setHasCurrentLocation] = useState(false);
  const leafletLoadedRef = useRef(false);

  notesRef.current = notes;
  coordsRef.current = coords;
  addressRef.current = address;

  const emitLocation = useCallback((nextAddress: string, nextCoords: Coordinates) => {
    const finalAddress = notesRef.current ? `${nextAddress} | Notes: ${notesRef.current}` : nextAddress;
    onLocationSelect(finalAddress, nextCoords);
  }, [onLocationSelect]);

  const reverseGeocode = useCallback(async (c: Coordinates, overwriteAddress: boolean) => {
    setLoadingAddress(true);
    try {
      const res = await fetch(
        `https://nominatim.openstreetmap.org/reverse?lat=${c.lat}&lon=${c.lng}&format=json`,
        { headers: { 'Accept-Language': 'es' } },
      );
      const data = await res.json();
      const addr = data.display_name || `${c.lat.toFixed(5)}, ${c.lng.toFixed(5)}`;
      if (overwriteAddress) {
        setAddress(addr);
        addressRef.current = addr;
        emitLocation(addr, c);
      } else {
        emitLocation(addressRef.current || addr, c);
      }
    } catch {
      const fallback = `${c.lat.toFixed(5)}, ${c.lng.toFixed(5)}`;
      if (overwriteAddress) {
        setAddress(fallback);
        addressRef.current = fallback;
        emitLocation(fallback, c);
      } else {
        emitLocation(addressRef.current || fallback, c);
      }
    } finally {
      setLoadingAddress(false);
    }
  }, [emitLocation]);

  const scheduleReverseGeocode = useCallback((c: Coordinates, overwriteAddress: boolean) => {
    if (reverseTimerRef.current) window.clearTimeout(reverseTimerRef.current);
    reverseTimerRef.current = window.setTimeout(() => {
      reverseGeocode(c, overwriteAddress);
    }, REVERSE_GEOCODE_MS);
  }, [reverseGeocode]);

  const moveMapTo = useCallback((next: Coordinates, zoom = 16) => {
    const map = mapRef.current;
    if (!map) return;
    skipReverseRef.current = true;
    map.setView([next.lat, next.lng], zoom);
  }, []);

  const applyCoordinates = useCallback((next: Coordinates, nextAddress?: string, fromUserEdit = false) => {
    setCoords(next);
    coordsRef.current = next;
    moveMapTo(next);
    if (typeof nextAddress === 'string') {
      setAddress(nextAddress);
      addressRef.current = nextAddress;
      emitLocation(nextAddress, next);
    } else {
      scheduleReverseGeocode(next, true);
    }
    if (fromUserEdit) userEditedRef.current = true;
  }, [emitLocation, moveMapTo, scheduleReverseGeocode]);

  const applyFallback = useCallback(() => {
    const fallback = locationFallbackFromProfile({
      location: initialAddress,
      coordinates: initialCoordinates,
    });
    if (fallback.source === 'saved') {
      if (fallback.address && shouldApplyAutofillAddress(addressRef.current, userEditedRef.current)) {
        setAddress(fallback.address);
        addressRef.current = fallback.address;
      }
      if (fallback.coordinates) {
        setCoords(fallback.coordinates);
        coordsRef.current = fallback.coordinates;
        moveMapTo(fallback.coordinates, 15);
        if (fallback.address) emitLocation(fallback.address, fallback.coordinates);
        else scheduleReverseGeocode(fallback.coordinates, true);
      }
      setLocationHint(t('location fallback saved'));
    } else if (!userEditedRef.current) {
      setAddress('');
      addressRef.current = '';
      setLocationHint(t('location fallback empty'));
    }
  }, [emitLocation, initialAddress, initialCoordinates, moveMapTo, scheduleReverseGeocode, t]);

  const requestCurrentLocation = useCallback((fromButton = false) => {
    if (!navigator.geolocation) {
      setLocating(false);
      locatingRef.current = false;
      if (!fromButton) applyFallback();
      else setLocationHint(t('location fallback empty'));
      return;
    }
    locatingRef.current = true;
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const userCoords = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        currentLocationRef.current = userCoords;
        setHasCurrentLocation(true);
        locatingRef.current = false;
        setLocating(false);
        if (!fromButton && userEditedRef.current) {
          return;
        }
        if (fromButton) userEditedRef.current = false;
        setLocationHint('');
        applyCoordinates(userCoords);
      },
      () => {
        locatingRef.current = false;
        setLocating(false);
        if (!fromButton) applyFallback();
        else setLocationHint(t('location permission denied'));
      },
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 30000 },
    );
  }, [applyCoordinates, applyFallback, moveMapTo, t]);

  useEffect(() => {
    if (leafletLoadedRef.current) return;
    leafletLoadedRef.current = true;

    const initMap = () => {
      const L = (window as any).L;
      if (!L || !mapDivRef.current || mapRef.current) return;

      const center = savedCoords || DEFAULT_CENTER;
      const map = L.map(mapDivRef.current, {
        center: [center.lat, center.lng],
        zoom: savedCoords ? 15 : 13,
        scrollWheelZoom: true,
        dragging: true,
        tap: true,
        touchZoom: true,
      });

      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '© OpenStreetMap contributors',
      }).addTo(map);

      map.on('moveend', () => {
        const nextCenter = map.getCenter();
        const nextCoords: Coordinates = { lat: nextCenter.lat, lng: nextCenter.lng };
        setCoords(nextCoords);
        coordsRef.current = nextCoords;
        if (skipReverseRef.current) {
          skipReverseRef.current = false;
          return;
        }
        if (locatingRef.current) return;
        userEditedRef.current = false;
        scheduleReverseGeocode(nextCoords, true);
      });

      mapRef.current = map;
      skipReverseRef.current = true;
      setMapReady(true);
      window.setTimeout(() => map.invalidateSize(), 80);
      requestCurrentLocation(false);
    };

    if ((window as any).L) {
      setTimeout(initMap, 50);
      return () => {
        if (reverseTimerRef.current) window.clearTimeout(reverseTimerRef.current);
        if (searchTimerRef.current) window.clearTimeout(searchTimerRef.current);
        if (mapRef.current) {
          mapRef.current.remove();
          mapRef.current = null;
        }
      };
    }

    if (!document.getElementById('leaflet-css')) {
      const link = document.createElement('link');
      link.id = 'leaflet-css';
      link.rel = 'stylesheet';
      link.href = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css';
      document.head.appendChild(link);
    }

    if (!document.getElementById('leaflet-js')) {
      const script = document.createElement('script');
      script.id = 'leaflet-js';
      script.src = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js';
      script.onload = () => setTimeout(initMap, 50);
      document.head.appendChild(script);
    } else {
      const existingScript = document.getElementById('leaflet-js') as HTMLScriptElement;
      existingScript.addEventListener('load', () => setTimeout(initMap, 50));
    }

    return () => {
      if (reverseTimerRef.current) window.clearTimeout(reverseTimerRef.current);
      if (searchTimerRef.current) window.clearTimeout(searchTimerRef.current);
      if (mapRef.current) {
        mapRef.current.remove();
        mapRef.current = null;
      }
    };
  }, []);

  const geocodeTypedAddress = async (query: string) => {
    const trimmed = query.trim();
    if (!trimmed || isPlaceholderLocation(trimmed)) return;
    setLoadingAddress(true);
    try {
      const res = await fetch(
        `https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(trimmed)}`,
        { headers: { 'Accept-Language': 'es' } },
      );
      const data = await res.json();
      const hit = Array.isArray(data) ? data[0] : null;
      if (!hit) {
        setLocationHint(t('address not found'));
        return;
      }
      const next = { lat: Number(hit.lat), lng: Number(hit.lon) };
      const label = typeof hit.display_name === 'string' ? hit.display_name : trimmed;
      userEditedRef.current = true;
      setLocationHint('');
      applyCoordinates(next, label, true);
    } catch {
      setLocationHint(t('address not found'));
    } finally {
      setLoadingAddress(false);
    }
  };

  const handleAddressChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const value = e.target.value;
    userEditedRef.current = true;
    setAddress(value);
    addressRef.current = value;
    setLocationHint('');
    if (coordsRef.current) emitLocation(value, coordsRef.current);
    if (searchTimerRef.current) window.clearTimeout(searchTimerRef.current);
    searchTimerRef.current = window.setTimeout(() => {
      geocodeTypedAddress(value);
    }, SEARCH_GEOCODE_MS);
  };

  const handleNotesChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const newNotes = e.target.value;
    setNotes(newNotes);
    notesRef.current = newNotes;
    if (address && coords) {
      const finalAddress = newNotes ? `${address} | Notes: ${newNotes}` : address;
      onLocationSelect(finalAddress, coords);
    }
  };

  return (
    <div className="space-y-3">
      <input
        type="text"
        value={isPlaceholderLocation(address) ? '' : address}
        onChange={handleAddressChange}
        placeholder={t('enter job address')}
        className="w-full p-3 bg-white border border-slate-300 rounded-lg focus:ring-2 focus:ring-purple-500 focus:outline-none text-sm text-slate-900"
        aria-label={t('job_location')}
      />
      {loadingAddress || locating ? (
        <p className="text-xs text-slate-500 italic">{locating ? t('getting_your_location') : t('getting address')}</p>
      ) : null}
      {locationHint ? (
        <p className="text-sm text-amber-700">{locationHint}</p>
      ) : null}

      <input
        type="text"
        value={notes}
        onChange={handleNotesChange}
        className="w-full p-3 bg-slate-100 border-transparent rounded-lg focus:ring-2 focus:ring-purple-500 focus:outline-none text-sm text-slate-900"
        placeholder={t('location_notes_placeholder')}
      />

      <div className="rounded-xl overflow-hidden border border-slate-200 shadow-sm relative" style={{ height: 280 }}>
        {!mapReady && (
          <div className="absolute inset-0 flex items-center justify-center bg-slate-100 z-10">
            <div className="flex flex-col items-center gap-2">
              <div className="w-6 h-6 border-2 border-purple-500 border-t-transparent rounded-full animate-spin" />
              <p className="text-xs text-slate-400">{t('loading_map')}</p>
            </div>
          </div>
        )}
        <div ref={mapDivRef} style={{ width: '100%', height: '100%' }} />
        <div className="pointer-events-none absolute inset-0 z-[500] flex items-center justify-center">
          <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" className="w-10 h-10 -mt-8 drop-shadow" aria-hidden="true">
            <path fill="#7c3aed" d="M12 2c-3.87 0-7 3.13-7 7 0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7zm0 9.5A2.5 2.5 0 1 1 12 6a2.5 2.5 0 0 1 0 5.5z" />
          </svg>
        </div>
        <button
          type="button"
          onClick={() => requestCurrentLocation(true)}
          className="absolute top-3 right-3 z-[600] bg-white text-purple-700 text-xs font-semibold px-3 py-2 rounded-lg shadow border border-purple-100"
        >
          {t('use_current_location')}
        </button>
      </div>

      <p className="text-xs text-slate-500">{t('map drag hint')}</p>
    </div>
  );
};

export default LocationPicker;
