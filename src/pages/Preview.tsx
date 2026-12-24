import React, { useEffect, useState } from 'react';
import { useAppStore } from '../store/useAppStore';
import { TopNav } from '../components/TopNav';
import { MapContainer } from '../components/MapContainer';
import { Sidebar } from '../components/Sidebar';
import { AboutModal } from '../components/AboutModal';
import { RouteTimeline } from '../components/RouteTimeline';
import { useRouteTimeline } from '../hooks/useRouteTimeline';
import { decodeRoute } from '../utils/routeSharing';
import { previewRoute } from '../router';
import { usePostHog } from 'posthog-js/react';

export const Preview: React.FC = () => {
  const { route, name, mode, distance } = previewRoute.useSearch();

  const setSportMode = useAppStore(state => state.setSportMode);
  const posthog = usePostHog();

  const [routeData, setRouteData] = useState<{
    path: { lat: number; lng: number }[];
    distanceKm: number;
    neighborhoodName: string | null;
  }>({
    path: [],
    distanceKm: 0,
    neighborhoodName: null,
  });

  const [isAboutOpen, setIsAboutOpen] = useState(false);
  const timeline = useRouteTimeline(routeData.path);

  useEffect(() => {
    // TanStack Router might aggressively decode URI components, so we extract the raw param directly
    const rawRouteParam = new URLSearchParams(window.location.search).get('route') || route;

    if (rawRouteParam) {
      try {
        const decodedPoints = decodeRoute(rawRouteParam);
        if (decodedPoints.length > 0) {
          setRouteData({
            path: decodedPoints,
            distanceKm: parseFloat(distance || '0'),
            neighborhoodName: name || null
          });
          if (mode === 'bike' || mode === 'walk') {
            setSportMode(mode);
          }
          posthog.capture('shared_route_viewed', {
            sport_mode: mode,
            distance_km: parseFloat(distance || '0'),
            neighborhood_name: name || null,
            waypoint_count: decodedPoints.length,
          });
        }
      } catch (err) {
        console.error('Failed to decode shared route', err);
        posthog.captureException(err);
      }
    }
  }, [route, name, mode, distance]);


  return (
    <>
      <TopNav 
        onOpenAbout={() => setIsAboutOpen(true)}
      />
      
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

      <AboutModal isOpen={isAboutOpen} onClose={() => setIsAboutOpen(false)} />
    </>
  );
};
