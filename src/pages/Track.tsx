import React, { useEffect, useRef, useState } from 'react';
import * as maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { useTranslation } from 'react-i18next';
import { trackRoute } from '../router';

interface LiveTrackSnapshot {
  sport: 'bike' | 'walk';
  routeName: string | null;
  lat: number | null;
  lng: number | null;
  distanceKm: number;
  elapsedSec: number;
  isPaused: boolean;
  trail: [number, number][];
  updatedAt: string;
  expiresAt: string;
}

const STYLE_URL = 'https://basemaps.cartocdn.com/gl/voyager-gl-style/style.json';

function formatDuration(totalSec: number): string {
  const s = Math.max(0, Math.floor(totalSec));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return hrs > 0 ? `${hrs}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`;
}

export const Track: React.FC = () => {
  const { token } = trackRoute.useParams();
  const { t } = useTranslation();

  const [snapshot, setSnapshot] = useState<LiveTrackSnapshot | null>(null);
  const [status, setStatus] = useState<'loading' | 'active' | 'ended'>('loading');

  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const markerRef = useRef<maplibregl.Marker | null>(null);
  const hasCenteredRef = useRef(false);

  // Prevent indexing of live tracking pages
  useEffect(() => {
    const meta = document.createElement('meta');
    meta.name = 'robots';
    meta.content = 'noindex, nofollow, noarchive';
    document.head.appendChild(meta);
    return () => {
      document.head.removeChild(meta);
    };
  }, []);

  // Poll live tracking endpoint every 5 seconds
  useEffect(() => {
    let cancelled = false;

    const poll = async () => {
      try {
        const res = await fetch(`/api/live-track/${encodeURIComponent(token)}`, {
          cache: 'no-store',
          referrerPolicy: 'no-referrer',
        });
        if (cancelled) return;
        if (res.status === 404) {
          setStatus('ended');
          setSnapshot(null);
          return;
        }
        if (!res.ok) return;
        const data = (await res.json()) as LiveTrackSnapshot;
        if (!cancelled) {
          setSnapshot(data);
          setStatus('active');
        }
      } catch {
        // Keep last known position on transient network drop
      }
    };

    void poll();
    const id = window.setInterval(() => {
      void poll();
    }, 5000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [token]);

  // Initialize MapLibre once active
  useEffect(() => {
    if (status !== 'active' || !mapContainerRef.current || mapRef.current) return;

    const initialCenter: [number, number] = [2.1686, 41.3874];

    const map = new maplibregl.Map({
      container: mapContainerRef.current,
      style: STYLE_URL,
      center: initialCenter,
      zoom: 15.5,
      attributionControl: false,
    });

    map.on('load', () => {
      map.addSource('live-trail', {
        type: 'geojson',
        data: {
          type: 'Feature',
          properties: {},
          geometry: { type: 'LineString', coordinates: [] },
        },
      });
      map.addLayer({
        id: 'live-trail-line',
        type: 'line',
        source: 'live-trail',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': '#4a6b46',
          'line-width': 5,
          'line-opacity': 0.9,
        },
      });
    });

    const el = document.createElement('div');
    el.style.width = '20px';
    el.style.height = '20px';
    el.style.borderRadius = '9999px';
    el.style.background = '#2563eb';
    el.style.border = '3px solid #ffffff';
    el.style.boxShadow = '0 0 0 6px rgba(37, 99, 235, 0.25), 0 4px 12px rgba(0,0,0,0.25)';

    const marker = new maplibregl.Marker({ element: el }).setLngLat(initialCenter).addTo(map);
    mapRef.current = map;
    markerRef.current = marker;

    return () => {
      marker.remove();
      map.remove();
      mapRef.current = null;
      markerRef.current = null;
      hasCenteredRef.current = false;
    };
  }, [status]);

  // Update marker & trail when snapshot arrives
  useEffect(() => {
    const map = mapRef.current;
    const marker = markerRef.current;
    if (!map || !marker || !snapshot) return;

    if (snapshot.lng != null && snapshot.lat != null) {
      const coord: [number, number] = [snapshot.lng, snapshot.lat];
      marker.setLngLat(coord);
      if (!hasCenteredRef.current) {
        hasCenteredRef.current = true;
        map.jumpTo({ center: coord, zoom: 16 });
      } else {
        map.easeTo({ center: coord, duration: 800 });
      }
    }

    const src = map.getSource('live-trail') as maplibregl.GeoJSONSource | undefined;
    if (src && snapshot.trail.length >= 2) {
      src.setData({
        type: 'Feature',
        properties: {},
        geometry: { type: 'LineString', coordinates: snapshot.trail },
      });
    }
  }, [snapshot]);

  if (status === 'ended') {
    return (
      <div className="flex flex-col items-center justify-center h-full w-full bg-[#f6f4ee] px-6 text-center">
        <div className="max-w-sm rounded-3xl bg-white p-8 shadow-sm border border-[#e7e2d7]">
          <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-[#f6f4ee] text-[#4a6b46] text-xl font-bold">
            ✓
          </div>
          <h1 className="text-xl font-bold text-[#1c1917] mb-2">{t('liveTrack.endedTitle')}</h1>
          <p className="text-sm text-[#57534e]">{t('liveTrack.endedBody')}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="relative h-full w-full bg-[#f6f4ee]">
      <div ref={mapContainerRef} className="h-full w-full" />

      {/* Top status bar */}
      <div className="pointer-events-none absolute top-4 left-4 right-4 flex justify-center">
        <div className="pointer-events-auto flex items-center gap-2.5 rounded-full bg-[#f6f4ee]/95 backdrop-blur-md px-4 py-2 shadow-md border border-[#e7e2d7]">
          <span
            className={`h-2.5 w-2.5 rounded-full ${
              snapshot?.isPaused ? 'bg-[#ea580c]' : 'bg-[#4a6b46] animate-pulse'
            }`}
          />
          <span className="text-sm font-semibold text-[#1c1917]">
            {status === 'loading'
              ? t('liveTrack.connecting')
              : snapshot?.isPaused
                ? t('liveTrack.pausedBanner')
                : t('liveTrack.liveNow')}
          </span>
        </div>
      </div>

      {/* Bottom stats card */}
      {snapshot && (
        <div className="pointer-events-none absolute bottom-6 left-4 right-4 flex justify-center">
          <div className="pointer-events-auto w-full max-w-md rounded-3xl bg-[#f6f4ee]/95 backdrop-blur-md p-5 shadow-lg border border-[#e7e2d7]">
            <div className="flex items-baseline justify-between mb-1">
              <div className="text-3xl font-extrabold tracking-tight text-[#1c1917] tabular-nums">
                {formatDuration(snapshot.elapsedSec)}
              </div>
              <div className="text-xl font-bold text-[#4a6b46] tabular-nums">
                {snapshot.distanceKm.toFixed(2)} km
              </div>
            </div>
            <div className="flex items-center justify-between text-xs text-[#57534e]">
              <span>
                {snapshot.routeName ||
                  (snapshot.sport === 'bike' ? t('sidebar.sport.bike') : t('sidebar.sport.walk'))}
              </span>
              <span>{t('liveTrack.autoUpdates')}</span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
