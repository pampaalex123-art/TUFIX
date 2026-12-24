import React, { useEffect, useRef, useState } from 'react';

interface VideoSplashProps {
  onComplete: () => void;
}

const VideoSplash: React.FC<VideoSplashProps> = ({ onComplete }) => {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [offline, setOffline] = useState(false);
  const [fadeOut, setFadeOut] = useState(false);
  const [isMuted, setIsMuted] = useState(false); // Try playing unmuted by default
  const doneRef = useRef(false);

  const finish = () => {
    if (doneRef.current) return;
    doneRef.current = true;
    setFadeOut(true);
    setTimeout(() => onComplete(), 600);
  };

  const toggleMute = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (videoRef.current) {
      const nextMuted = !videoRef.current.muted;
      videoRef.current.muted = nextMuted;
      setIsMuted(nextMuted);
    }
  };

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') finish();
    };
    window.addEventListener('keydown', onKey);
    const goOffline = () => setOffline(true);
    const goOnline  = () => setOffline(false);
    window.addEventListener('offline', goOffline);
    window.addEventListener('online',  goOnline);

    const hardFallback = setTimeout(() => finish(), 12000);

    const video = videoRef.current;
    if (!video) { clearTimeout(hardFallback); finish(); return; }

    const tryPlay = () => {
      // Force match initial state
      video.muted = isMuted;
      video.play().catch(() => {
        // If unmuted autoplay fails due to browser autoplay policies, fallback to muted autoplay
        video.muted = true;
        setIsMuted(true);
        video.play().catch(() => {
          clearTimeout(hardFallback);
          finish();
        });
      });
    };

    video.addEventListener('canplay', tryPlay, { once: true });
    video.addEventListener('ended',   () => { clearTimeout(hardFallback); finish(); }, { once: true });
    video.addEventListener('error',   () => { clearTimeout(hardFallback); finish(); }, { once: true });

    // If video hasn't started within 5s, just proceed to app
    const quickFallback = setTimeout(() => {
      if (!video.currentTime || video.paused) finish();
    }, 5000);

    return () => {
      clearTimeout(hardFallback);
      clearTimeout(quickFallback);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('offline', goOffline);
      window.removeEventListener('online',  goOnline);
    };
  }, []);

  return (
    <div style={{
      position: 'fixed', inset: 0, zIndex: 9999,
      background: '#ffffff',
      opacity: fadeOut ? 0 : 1,
      transition: 'opacity 0.6s ease',
      overflow: 'hidden',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
    }}>
      <button
        type="button"
        onClick={finish}
        style={{
          position: 'absolute',
          top: 16,
          right: 16,
          zIndex: 30,
          backgroundColor: 'rgba(15, 23, 42, 0.75)',
          color: '#ffffff',
          border: 'none',
          borderRadius: 999,
          padding: '8px 14px',
          fontSize: 13,
          fontWeight: 700,
          cursor: 'pointer',
        }}
      >
        {(() => {
          try {
            const raw = localStorage.getItem('language');
            return raw && JSON.parse(raw) === 'en' ? 'Skip' : 'Saltar';
          } catch {
            return 'Saltar';
          }
        })()}
      </button>

      {/* Only show offline banner when device truly has no internet */}
      {offline && (
        <div style={{
          position: 'absolute', top: 0, left: 0, right: 0, zIndex: 10,
          display: 'flex', alignItems: 'center', gap: 10,
          padding: '12px 20px',
          background: 'rgba(220,38,38,0.95)',
          animation: 'slideDown 0.35s ease',
          fontFamily: 'Inter, sans-serif',
        }}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <line x1="1" y1="1" x2="23" y2="23"/>
            <path d="M16.72 11.06A10.94 10.94 0 0 1 19 12.55"/>
            <path d="M5 12.55a10.94 10.94 0 0 1 5.17-2.39"/>
            <path d="M10.71 5.05A16 16 0 0 1 22.56 9"/>
            <path d="M1.42 9a15.91 15.91 0 0 1 4.7-2.88"/>
            <path d="M8.53 16.11a6 6 0 0 1 6.95 0"/>
            <line x1="12" y1="20" x2="12.01" y2="20"/>
          </svg>
          <div>
            <p style={{ color: '#fff', fontSize: 13, fontWeight: 700, margin: 0 }}>Sin conexión a internet</p>
            <p style={{ color: 'rgba(255,255,255,0.85)', fontSize: 11, margin: 0 }}>Tu red no está activa. Por favor volvé cuando tengas conexión.</p>
          </div>
        </div>
      )}

      <div style={{
        overflow: 'hidden',
        borderRadius: 16,
        boxShadow: '0 4px 32px rgba(0,0,0,0.12)',
        maxWidth: '100%',
        maxHeight: '100%',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        position: 'relative',
      }}>
        <video
          ref={videoRef}
          src="/WhatsApp%20Video%202026-05-16%20at%209.30.00%20PM.mp4"
          playsInline
          muted={isMuted}
          controls={false}
          preload="auto"
          onClick={() => {
            if (videoRef.current) {
              const nextMuted = !videoRef.current.muted;
              videoRef.current.muted = nextMuted;
              setIsMuted(nextMuted);
            }
          }}
          style={{
            maxWidth: '100%',
            maxHeight: '100%',
            width: 'auto',
            height: 'auto',
            transform: 'scale(1.07)',
            border: 'none',
            outline: 'none',
            cursor: 'pointer',
          }}
        />

        {/* Floating sound toggle button */}
        <button
          onClick={toggleMute}
          style={{
            position: 'absolute',
            bottom: 20,
            right: 20,
            zIndex: 20,
            backgroundColor: 'rgba(15, 23, 42, 0.75)',
            border: 'none',
            borderRadius: '50%',
            width: 44,
            height: 44,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            cursor: 'pointer',
            color: '#ffffff',
            backdropFilter: 'blur(8px)',
            boxShadow: '0 4px 12px rgba(0,0,0,0.15)',
            transition: 'transform 0.2s, background-color 0.2s',
          }}
          onMouseEnter={(e) => {
            e.currentTarget.style.backgroundColor = 'rgba(15, 23, 42, 0.9)';
            e.currentTarget.style.transform = 'scale(1.05)';
          }}
          onMouseLeave={(e) => {
            e.currentTarget.style.backgroundColor = 'rgba(15, 23, 42, 0.75)';
            e.currentTarget.style.transform = 'scale(1)';
          }}
        >
          {isMuted ? (
            <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={2.5} stroke="currentColor" style={{ width: 20, height: 20 }}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M17.25 9.75L19.5 12m0 0l2.25 2.25M19.5 12l2.25-2.25M19.5 12l-2.25 2.25m-10.5-6L4.5 9h-1.5v6h1.5l4.5 3.75V5.25z" />
            </svg>
          ) : (
            <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={2.5} stroke="currentColor" style={{ width: 20, height: 20 }}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M19.114 5.636a9 9 0 010 12.728M16.463 8.288a5.25 5.25 0 010 7.424M6.75 8.25l4.72-4.72a.75.75 0 011.28.53v15.88a.75.75 0 01-1.28.53l-4.72-4.72H4.51c-.88 0-1.704-.507-1.938-1.354A9.01 9.01 0 012.25 12c0-.83.112-1.633.322-2.396C2.806 8.756 3.63 8.25 4.51 8.25H6.75z" />
            </svg>
          )}
        </button>
      </div>

      <style>{`
        @keyframes slideDown {
          from { transform: translateY(-100%); }
          to   { transform: translateY(0); }
        }
      `}</style>
    </div>
  );
};

export default VideoSplash;