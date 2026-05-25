import React, { useState, useRef, useEffect } from 'react';
import { Coordinates } from '../../types';
import { MapPin, Eye } from 'lucide-react';

interface WorkerLocationDisplayProps {
  address: string;
  coordinates?: Coordinates;
  isPaid: boolean;
  t: (key: string) => string;
}

// Approximate radius map using Leaflet
// Shows a ~500m radius circle so worker knows the area but not the exact address
const ApproximateMap: React.FC<{ coordinates: Coordinates }> = ({ coordinates }) => {
  const [showMap, setShowMap] = useState(false);
  const mapDivRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<any>(null);

  // Slightly offset the center by a small random amount for privacy
  const offsetLat = coordinates.lat + (Math.random() - 0.5) * 0.002;
  const offsetLng = coordinates.lng + (Math.random() - 0.5) * 0.002;

  useEffect(() => {
    if (!showMap) return;

    const initMap = () => {
      const L = (window as any).L;
      if (!L || !mapDivRef.current || mapRef.current) return;

      const map = L.map(mapDivRef.current, {
        center: [offsetLat, offsetLng],
        zoom: 14,
        scrollWheelZoom: false,
      });

      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '© OpenStreetMap contributors',
      }).addTo(map);

      // Fix default marker icon
      delete L.Icon.Default.prototype._getIconUrl;
      L.Icon.Default.mergeOptions({
        iconRetinaUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon-2x.png',
        iconUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon.png',
        shadowUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-shadow.png',
      });

      // Add a purple circle of ~500m radius representing approximate area
      L.circle([offsetLat, offsetLng], {
        color: '#a855f7',
        fillColor: '#c084fc',
        fillOpacity: 0.25,
        radius: 350,
      }).addTo(map);

      // Add marker
      L.marker([offsetLat, offsetLng]).addTo(map);

      mapRef.current = map;
    };

    if ((window as any).L) {
      setTimeout(initMap, 50);
    } else {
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
    }

    return () => {
      if (mapRef.current) {
        mapRef.current.remove();
        mapRef.current = null;
      }
    };
  }, [showMap]);

  if (!showMap) {
    return (
      <button
        onClick={() => setShowMap(true)}
        className="w-full h-32 bg-gradient-to-br from-purple-50 to-blue-50 border-2 border-dashed border-purple-200 rounded-xl flex flex-col items-center justify-center gap-2 hover:border-purple-400 transition-all group"
      >
        <div className="w-10 h-10 bg-purple-100 rounded-full flex items-center justify-center group-hover:bg-purple-200 transition">
          <Eye className="w-5 h-5 text-purple-600" />
        </div>
        <p className="text-sm font-bold text-purple-700">Ver zona aproximada</p>
        <p className="text-xs text-purple-400">Radio ~500m — dirección exacta al aceptar</p>
      </button>
    );
  }

  return (
    <div className="space-y-2">
      <div className="relative rounded-xl overflow-hidden border border-gray-200" style={{ height: '200px' }}>
        <div ref={mapDivRef} style={{ width: '100%', height: '100%', zIndex: 1 }} />
        {/* Privacy banner */}
        <div className="absolute top-2 left-2 right-2 bg-white/90 backdrop-blur-sm rounded-lg px-3 py-1.5 text-center z-[1000] border border-slate-200 shadow-sm">
          <p className="text-xs font-bold text-gray-700">📍 Zona aproximada — ~500m de radio</p>
        </div>
      </div>
      <p className="text-xs text-gray-400 text-center">La dirección exacta se revelará una vez que aceptes el trabajo</p>
    </div>
  );
};

const WorkerLocationDisplay: React.FC<WorkerLocationDisplayProps> = ({ address, coordinates, isPaid, t }) => {
  const parts = address ? address.split(' | Notes: ') : [];
  const baseAddress = parts[0] || '';
  const notes = parts.length > 1 ? parts[1] : '';

  if (!isPaid) {
    // Show approximate map with radius circle
    return (
      <div className="space-y-3">
        <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 flex items-center gap-2">
          <MapPin className="w-4 h-4 text-amber-600 flex-shrink-0" />
          <p className="text-xs text-amber-700 font-medium">
            Dirección exacta disponible después de que el cliente pague
          </p>
        </div>
        {coordinates && <ApproximateMap coordinates={coordinates} />}
      </div>
    );
  }

  // Job is paid — show full address as text (no map)
  return (
    <div className="bg-green-50 border border-green-200 rounded-xl p-4 space-y-2">
      <div className="flex items-start gap-2">
        <div className="w-8 h-8 bg-green-100 rounded-full flex items-center justify-center flex-shrink-0 mt-0.5">
          <MapPin className="w-4 h-4 text-green-600" />
        </div>
        <div>
          <p className="text-xs font-bold text-green-600 uppercase tracking-wider mb-1">Dirección del trabajo</p>
          <p className="text-sm font-bold text-gray-900">{baseAddress || t('no_location_provided')}</p>
          {notes && <p className="text-xs text-gray-500 mt-1">Notas: {notes}</p>}
        </div>
      </div>
      {/* Link to open in maps app */}
      {baseAddress && (() => {
        // Build a proper geo URI with lat/lng if available so Maps opens the pin directly
        const geoUri = coordinates
          ? `geo:${coordinates.lat},${coordinates.lng}?q=${coordinates.lat},${coordinates.lng}(${encodeURIComponent(baseAddress)})`
          : `geo:0,0?q=${encodeURIComponent(baseAddress)}`;
        // Fallback for iOS / desktop — uses universal maps link
        const universalLink = coordinates
          ? `https://maps.apple.com/?ll=${coordinates.lat},${coordinates.lng}&q=${encodeURIComponent(baseAddress)}`
          : `https://maps.apple.com/?q=${encodeURIComponent(baseAddress)}`;
        return (
          <button
            onClick={() => {
              // On Android/mobile, geo: URI triggers the system "Open with" dialog
              // On iOS, maps.apple.com also triggers the OS dialog
              const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent);
              window.open(isIOS ? universalLink : geoUri, '_blank');
            }}
            className="flex items-center gap-2 text-xs font-bold text-green-700 hover:text-green-900 mt-2 bg-green-100 px-3 py-2 rounded-lg w-fit"
          >
            <MapPin className="w-3 h-3" />
            Abrir en Mapa
          </button>
        );
      })()}
    </div>
  );
};

export default WorkerLocationDisplay;