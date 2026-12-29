import React, { useState, useEffect, useRef, useCallback } from 'react';
import { Coordinates } from '../../types';
import {
  isCoordinateAddress,
  isPlaceholderLocation,
  locationFallbackFromProfile,
  mapViewsMatch,
  nominatimReverseUrl,
  nominatimSearchUrl,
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

const LocationPicker: React.FC<LocationPickerProps> = ({
  initialCoordinates,
  initialAddress,
  onLocationSelect,
  t,
}) => {
  const mapRef = useRef<any>(null);
  const mapDivRef = useRef<HTMLDivElement>(null);
  const reverseTimerRef = useRef<number | null>(null);
  const programmaticMoveRef = useRef(false);
  const userEditedRef = useRef(false);
  const locatingRef = useRef(true);
  const notesRef = useRef('');
  const coordsRef = useRef<Coordinates | null>(usableSavedCoordinates(initialCoordinates) || null);
  const addressRef = useRef('');
  const reverseSeqRef = useRef(0);
  const searchSeqRef = useRef(0);
  const userMovedMapRef = useRef(false);
  const leafletLoadedRef = useRef(false);

  const savedAddress = usableSavedAddress(initialAddress);
  const savedCoords = usableSavedCoordinates(initialCoordinates);
  const [address, setAddress] = useState(savedAddress);
  const [notes, setNotes] = useState(initialAddress?.includes(' | Notes: ') ? (initialAddress.split(' | Notes: ')[1] || '') : '');
  const [coords, setCoords] = useState<Coordinates | null>(savedCoords || null);
  const [loadingAddress, setLoadingAddress] = useState(false);
  const [locating, setLocating] = useState(true);
  const [locationHint, setLocationHint] = useState('');
  const [mapReady, setMapReady] = useState(false);

  notesRef.current = notes;
  coordsRef.current = coords;
  addressRef.current = address;

  const emitLocation = useCallback((nextAddress: string, nextCoords: Coordinates) => {
    const finalAddress = notesRef.current ? `${nextAddress} | Notes: ${notesRef.current}` : nextAddress;
    onLocationSelect(finalAddress, nextCoords);
  }, [onLocationSelect]);

  const readMapCenter = useCallback((): Coordinates | null => {
    const map = mapRef.current;
    if (!map) return coordsRef.current;
    const center = map.getCenter();
    return { lat: center.lat, lng: center.lng };
  }, []);

  const syncPinCoordinates = useCallback((nextCoords?: Coordinates) => {
    const pin = nextCoords || readMapCenter();
    if (!pin) return null;
    setCoords(pin);
    coordsRef.current = pin;
    if (
      userMovedMapRef.current
      && (!addressRef.current.trim() || isPlaceholderLocation(addressRef.current) || isCoordinateAddress(addressRef.current))
    ) {
      const pending = `${pin.lat.toFixed(5)}, ${pin.lng.toFixed(5)}`;
      setAddress(pending);
      addressRef.current = pending;
    }
    emitLocation(addressRef.current, pin);
    return pin;
  }, [emitLocation, readMapCenter]);

  const reverseGeocode = useCallback(async (c: Coordinates, overwriteAddress: boolean) => {
    const seq = ++reverseSeqRef.current;
    setLoadingAddress(true);
    try {
      const res = await fetch(nominatimReverseUrl(c), { headers: { 'Accept-Language': 'es' } });
      const data = await res.json();
      if (seq !== reverseSeqRef.current) return;
      const pin = readMapCenter() || c;
      const addr = data.display_name || `${pin.lat.toFixed(5)}, ${pin.lng.toFixed(5)}`;
      if (overwriteAddress && !userEditedRef.current) {
        setAddress(addr);
        addressRef.current = addr;
        emitLocation(addr, pin);
      } else {
        emitLocation(addressRef.current || addr, pin);
      }
    } catch {
      if (seq !== reverseSeqRef.current) return;
      const pin = readMapCenter() || c;
      const fallback = `${pin.lat.toFixed(5)}, ${pin.lng.toFixed(5)}`;
      if (overwriteAddress && !userEditedRef.current) {
        setAddress(fallback);
        addressRef.current = fallback;
        emitLocation(fallback, pin);
      } else {
        emitLocation(addressRef.current || fallback, pin);
      }
    } finally {
      if (seq === reverseSeqRef.current) setLoadingAddress(false);
    }
  }, [emitLocation, readMapCenter]);

  const scheduleReverseGeocode = useCallback((c: Coordinates, overwriteAddress: boolean) => {
    if (reverseTimerRef.current) window.clearTimeout(reverseTimerRef.current);
    reverseTimerRef.current = window.setTimeout(() => {
      reverseGeocode(c, overwriteAddress);
    }, REVERSE_GEOCODE_MS);
  }, [reverseGeocode]);

  const moveMapTo = useCallback((next: Coordinates, zoom = 16) => {
    const map = mapRef.current;
    if (!map) return;
    const current = map.getCenter();
    const currentZoom = map.getZoom();
    if (mapViewsMatch({ lat: current.lat, lng: current.lng }, next, currentZoom, zoom)) {
      programmaticMoveRef.current = false;
      syncPinCoordinates(next);
      return;
    }
    programmaticMoveRef.current = true;
    map.setView([next.lat, next.lng], zoom);
  }, [syncPinCoordinates]);

  const applyCoordinates = useCallback((next: Coordinates, nextAddress?: string, fromUserEdit = false) => {
    setCoords(next);
    coordsRef.current = next;
    if (typeof nextAddress === 'string') {
      setAddress(nextAddress);
      addressRef.current = nextAddress;
      emitLocation(nextAddress, next);
    } else {
      emitLocation(addressRef.current, next);
      scheduleReverseGeocode(next, true);
    }
    if (fromUserEdit) userEditedRef.current = true;
    moveMapTo(next);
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
        applyCoordinates(fallback.coordinates, fallback.address || undefined);
      } else if (fallback.address) {
        emitLocation(fallback.address, coordsRef.current || DEFAULT_CENTER);
      }
      setLocationHint(t('location fallback saved'));
    } else if (!userEditedRef.current) {
      setAddress('');
      addressRef.current = '';
      setLocationHint(t('location fallback empty'));
    }
  }, [applyCoordinates, emitLocation, initialAddress, initialCoordinates, t]);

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
  }, [applyCoordinates, applyFallback, t]);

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
        scrollWheelZoom: false,
        dragging: true,
        tap: true,
        touchZoom: true,
      });

      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '© OpenStreetMap contributors',
      }).addTo(map);

      map.on('dragstart', () => {
        programmaticMoveRef.current = false;
        userEditedRef.current = true;
        userMovedMapRef.current = true;
      });

      map.on('move', () => {
        syncPinCoordinates();
      });

      map.on('moveend', () => {
        const pin = syncPinCoordinates();
        if (!pin) return;
        if (programmaticMoveRef.current) {
          programmaticMoveRef.current = false;
          return;
        }
        if (locatingRef.current) return;
        userEditedRef.current = false;
        scheduleReverseGeocode(pin, true);
      });

      mapRef.current = map;
      programmaticMoveRef.current = false;
      setMapReady(true);
      window.setTimeout(() => map.invalidateSize(), 80);
      requestCurrentLocation(false);
    };

    if ((window as any).L) {
      setTimeout(initMap, 50);
      return () => {
        if (reverseTimerRef.current) window.clearTimeout(reverseTimerRef.current);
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
      if (mapRef.current) {
        mapRef.current.remove();
        mapRef.current = null;
      }
    };
  }, []);

  const geocodeTypedAddress = async () => {
    const trimmed = addressRef.current.trim();
    if (!trimmed || isPlaceholderLocation(trimmed)) return;
    const seq = ++searchSeqRef.current;
    setLoadingAddress(true);
    try {
      const center = readMapCenter() || DEFAULT_CENTER;
      const res = await fetch(nominatimSearchUrl(trimmed, center), { headers: { 'Accept-Language': 'es' } });
      const data = await res.json();
      if (seq !== searchSeqRef.current) return;
      const hit = Array.isArray(data) ? data[0] : null;
      if (!hit) {
        setLocationHint(t('address not found'));
        return;
      }
      const next = { lat: Number(hit.lat), lng: Number(hit.lon) };
      userEditedRef.current = true;
      setLocationHint('');
      applyCoordinates(next, trimmed, true);
    } catch {
      if (seq !== searchSeqRef.current) return;
      setLocationHint(t('address not found'));
    } finally {
      if (seq === searchSeqRef.current) setLoadingAddress(false);
    }
  };

  const handleAddressChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const value = e.target.value;
    userEditedRef.current = true;
    setAddress(value);
    addressRef.current = value;
    setLocationHint('');
    const pin = readMapCenter() || coordsRef.current;
    if (pin) emitLocation(value, pin);
  };

  const handleAddressKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    e.stopPropagation();
    void geocodeTypedAddress();
  };

  const handleNotesChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const newNotes = e.target.value;
    setNotes(newNotes);
    notesRef.current = newNotes;
    const pin = readMapCenter() || coords;
    if (address && pin) {
      const finalAddress = newNotes ? `${address} | Notes: ${newNotes}` : address;
      onLocationSelect(finalAddress, pin);
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex gap-2">
        <input
          type="text"
          value={isPlaceholderLocation(address) ? '' : address}
          onChange={handleAddressChange}
          onKeyDown={handleAddressKeyDown}
          placeholder={t('enter job address')}
          className="flex-1 p-3 bg-white border border-slate-300 rounded-lg focus:ring-2 focus:ring-purple-500 focus:outline-none text-sm text-slate-900"
          aria-label={t('job_location')}
        />
        <button
          type="button"
          onClick={() => void geocodeTypedAddress()}
          className="px-3 py-2 bg-purple-600 text-white text-sm font-semibold rounded-lg hover:bg-purple-700"
        >
          {t('search_location')}
        </button>
      </div>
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
