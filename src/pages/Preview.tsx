import React, { useEffect, useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useAppStore } from '../store/useAppStore';
import { TopNav } from '../components/TopNav';
import { MapContainer } from '../components/MapContainer';
import { Sidebar } from '../components/Sidebar';
import { RouteTimeline } from '../components/RouteTimeline';
import { useRouteTimeline } from '../hooks/useRouteTimeline';
import { decodeRoute } from '../utils/routeSharing';
import { previewRoute } from '../router';
import { usePostHog } from 'posthog-js/react';

export const Preview: React.FC = () => {
  const { t } = useTranslation();
  const { route, r, name, mode, distance } = previewRoute.useSearch();

  const setSportMode = useAppStore((state) => state.setSportMode);
  const posthog = usePostHog();
  const attemptedAppHandoffRef = useRef(false);

  const isIosBrowser = useMemo(() => {
    if (typeof navigator === 'undefined') return false;
    return /iPhone|iPad|iPod/i.test(navigator.userAgent);
  }, []);

  const appDeepLink = useMemo(() => {
    if (typeof window === 'undefined') return null;
    const params = new URLSearchParams(window.location.search);
    const raw = params.get('route') || params.get('r') || route || r;
    if (!raw) return null;
    const out = new URLSearchParams();
    out.set('route', raw);
    if (name) out.set('name', name);
    if (mode) out.set('mode', mode);
    if (distance) out.set('distance', distance);
    return `rotas://preview?${out.toString()}`;
  }, [route, r, name, mode, distance]);

  const routeData = useMemo(() => {
    const params = new URLSearchParams(window.location.search);
    const rawRouteParam = params.get('route') || params.get('r') || route || r;
    if (!rawRouteParam) {
      return {
        path: [] as { lat: number; lng: number }[],
        distanceKm: 0,
        neighborhoodName: null as string | null,
      };
    }
    try {
      const decodedPoints = decodeRoute(rawRouteParam);
      if (decodedPoints.length > 0) {
        return {
          path: decodedPoints,
          distanceKm: parseFloat(distance || '0'),
          neighborhoodName: name || null,
        };
      }
    } catch (err) {
      console.error('Failed to decode shared route', err);
      posthog.captureException(err);
    }
    return {
      path: [] as { lat: number; lng: number }[],
      distanceKm: 0,
      neighborhoodName: null as string | null,
    };
  }, [route, r, name, distance, posthog]);

  const timeline = useRouteTimeline(routeData.path);

  // On iOS Safari, attempt to hand off shared route links directly to the installed Rotas app via rotas://
  useEffect(() => {
    if (!isIosBrowser || !appDeepLink || attemptedAppHandoffRef.current) return;
    attemptedAppHandoffRef.current = true;
    const timer = window.setTimeout(() => {
      window.location.href = appDeepLink;
    }, 150);
    return () => window.clearTimeout(timer);
  }, [isIosBrowser, appDeepLink]);

  useEffect(() => {
    if (routeData.path.length === 0) return;
    if (mode === 'bike' || mode === 'walk') {
      setSportMode(mode);
    }
    posthog.capture('shared_route_viewed', {
      sport_mode: mode,
      distance_km: routeData.distanceKm,
      neighborhood_name: routeData.neighborhoodName,
      waypoint_count: routeData.path.length,
    });
  }, [routeData, mode, posthog, setSportMode]);

  return (
    <>
      <TopNav />

      <div className="flex-1 relative w-full h-full bg-gray-200 overflow-hidden">
        <MapContainer
          onPolygonDrawn={() => {}}
          onPolygonDeleted={() => {}}
          setGlobalLoader={() => {}}
          currentPolylineData={routeData.path}
          timelineDistanceKm={timeline.timelineDistanceKm}
          isSharedView={true}
          isDoneMode={true}
        />

        <div className="absolute inset-0 pointer-events-none p-4 md:p-6 z-[1000] flex items-start gap-4">
          <Sidebar
            onPreviewToggle={timeline.togglePreview}
            isPreviewing={timeline.isOpen}
            isSharedView={true}
            isDoneMode={true}
            currentDistanceKm={routeData.distanceKm}
            currentNeighborhoodName={routeData.neighborhoodName}
            currentPathData={routeData.path}
          />
        </div>

        {isIosBrowser && appDeepLink && (
          <div className="absolute top-3 left-1/2 -translate-x-1/2 z-[1100]">
            <a
              href={appDeepLink}
              className="inline-flex items-center gap-2 rounded-full bg-[#2f4c2c] px-4 py-2 text-sm font-semibold text-white shadow-lg active:opacity-90"
            >
              {t('preview.openInApp')}
            </a>
          </div>
        )}

        <RouteTimeline
          isOpen={timeline.isOpen}
          isPlaying={timeline.isPlaying}
          currentKm={timeline.currentKm}
          totalKm={timeline.totalKm}
          speed={timeline.speed}
          onTogglePlay={timeline.togglePlay}
          onSeek={timeline.seek}
          onCycleSpeed={timeline.cycleSpeed}
          onClose={timeline.close}
        />
      </div>
    </>
  );
};
