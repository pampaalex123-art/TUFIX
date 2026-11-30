import React, { useEffect, useState } from 'react';
import { apiUrl, authorizedJsonHeaders } from '../../utils/api';

type KycSlot = 'id' | 'selfie' | 'idBack';

interface AdminKycImageProps {
  uid: string;
  slot: KycSlot;
  alt: string;
  emptyLabel: string;
}

/**
 * Loads a short-lived signed URL from the admin API. The profile document
 * never contains the image bytes, and the browser does not read Storage directly.
 */
const AdminKycImage: React.FC<AdminKycImageProps> = ({ uid, slot, alt, emptyLabel }) => {
  const [url, setUrl] = useState<string | null>(null);
  const [phase, setPhase] = useState<'loading' | 'ready' | 'empty' | 'error'>('loading');

  useEffect(() => {
    let cancelled = false;
    setPhase('loading');
    setUrl(null);
    (async () => {
      try {
        const response = await fetch(apiUrl('/api/admin/kyc-url'), {
          method: 'POST',
          headers: await authorizedJsonHeaders(),
          body: JSON.stringify({ uid, slot }),
        });
        if (cancelled) return;
        if (response.status === 404) {
          setPhase('empty');
          return;
        }
        if (!response.ok) {
          setPhase('error');
          return;
        }
        const data = await response.json();
        if (typeof data.url !== 'string' || !data.url) {
          setPhase('empty');
          return;
        }
        setUrl(data.url);
        setPhase('ready');
      } catch {
        if (!cancelled) setPhase('error');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [uid, slot]);

  if (phase === 'loading') {
    return <p className="text-sm text-slate-500">Cargando documento…</p>;
  }
  if (phase === 'ready' && url) {
    return <img src={url} alt={alt} className="w-full rounded-lg border shadow-sm" />;
  }
  if (phase === 'error') {
    return <p className="text-sm text-red-600">No se pudo abrir el documento.</p>;
  }
  return <p className="text-black opacity-50 italic">{emptyLabel}</p>;
};

export default AdminKycImage;
