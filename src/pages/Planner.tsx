import React, { useEffect, useState, useRef } from 'react';
import { useAppStore } from '../store/useAppStore';
import { TopNav } from '../components/TopNav';
import { MapContainer, type PolygonAction } from '../components/MapContainer';
import { Sidebar } from '../components/Sidebar';
import { Toolbar } from '../components/Toolbar';
import { PreferencesModal } from '../components/PreferencesModal';
import { AboutModal } from '../components/AboutModal';
import { GapFillBar } from '../components/GapFillBar';
import { Loader } from '../components/Loader';
import { RouteTimeline } from '../components/RouteTimeline';
import { useRouteTimeline } from '../hooks/useRouteTimeline';
import { useTranslation } from 'react-i18next';
import { useMutation } from '@tanstack/react-query';
import { fetchRoadNetwork } from '../api/overpass';
import { usePostHog } from 'posthog-js/react';

export const Planner: React.FC = () => {
  const sportMode = useAppStore(state => state.sportMode);
  const setSportMode = useAppStore(state => state.setSportMode);
  const bufferMeters = useAppStore(state => state.bufferMeters);
  const safetyPreference = useAppStore(state => state.safetyPreference);
  const closeLoop = useAppStore(state => state.closeLoop);
  const { t } = useTranslation();
  const posthog = usePostHog();

  const [isDoneMode, setIsDoneMode] = useState(false);
  const [routeData, setRouteData] = useState<{
    path: { lat: number; lng: number }[];
    distanceKm: number;
    newDistanceKm?: number;
    repeatedDistanceKm?: number;
    neighborhoodName: string | null;
  }>({
    path: [],
    distanceKm: 0,
    neighborhoodName: null,
  });

  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isAboutOpen, setIsAboutOpen] = useState(false);
  const [gapFillCenter, setGapFillCenter] = useState<{ lat: number; lng: number } | null>(null);
  const [gapFillTargetKm, setGapFillTargetKm] = useState<number>(5);
  const [isDrawingPolygon, setIsDrawingPolygon] = useState(false);
  const [draftVertexCount, setDraftVertexCount] = useState(0);
  const [hasDrawnPolygon, setHasDrawnPolygon] = useState(false);
  const [polygonAction, setPolygonAction] = useState<PolygonAction | null>(null);
  const [planningState, setPlanningState] = useState<{
    active: boolean;
    polygon: { lat: number; lng: number }[] | null;
    roads: any | null;
  }>({ active: false, polygon: null, roads: null });
  const [loader, setLoader] = useState({ isLoading: false, title: '', subtitle: '' });
  const [stravaPaths, setStravaPaths] = useState<any>(null);
  const [showStravaPaths, setShowStravaPaths] = useState(false);

  const timeline = useRouteTimeline(routeData.path);

  const currentPolygonBounds = useRef<{ lat: number, lng: number }[] | null>(null);
  const currentNeighborhoodNameRef = useRef<string | null>(null);
  const lastOverpassDataRef = useRef<any>(null);
  const lastFetchKeyRef = useRef<string>('');
  const lastGapFillRef = useRef<{ startPoint: { lat: number; lng: number }; targetDistanceKm: number } | null>(null);
  const workerRef = useRef<Worker | null>(null);

  const roadNetworkMutation = useMutation({
    mutationFn: ({ polygon, mode, bufferMeters, safety }: any) =>
      fetchRoadNetwork(polygon, mode, bufferMeters, safety)
  });



  useEffect(() => {
    workerRef.current = new Worker(new URL('../workers/optimizer.worker.ts', import.meta.url), { type: 'module' });

    workerRef.current.onmessage = (e) => {
      const { type, path, distance, newDistance, repeatedDistance, message, code, rawInput } = e.data;
      const activeMode = rawInput?.mode || useAppStore.getState().sportMode;
      if (type === 'success') {
        setRouteData({
          path,
          distanceKm: distance,
          newDistanceKm: rawInput?.avoidCompleted ? newDistance : undefined,
          repeatedDistanceKm: rawInput?.avoidCompleted ? repeatedDistance : undefined,
          neighborhoodName: currentNeighborhoodNameRef.current
        });
        setLoader({ isLoading: false, title: '', subtitle: '' });
        setPlanningState({ active: false, polygon: null, roads: null });
        setIsDoneMode(true);
        posthog.capture('route_generated', {
          sport_mode: activeMode,
          distance_km: distance,
          neighborhood_name: currentNeighborhoodNameRef.current,
          buffer_meters: bufferMeters,
          safety_preference: safetyPreference,
          waypoint_count: path.length,
        });
      } else if (type === 'error') {
        const displayMsg = code === 'ALL_COMPLETED' ? t('planner.allCompleted') : (t('planner.errorGeneration') + ' ' + message);
        alert(displayMsg);
        setLoader({ isLoading: false, title: '', subtitle: '' });
        setPlanningState({ active: false, polygon: null, roads: null });
        posthog.capture('route_generation_failed', {
          sport_mode: activeMode,
          buffer_meters: bufferMeters,
          safety_preference: safetyPreference,
          error_message: message,
        });
      }
    };

    return () => {
      workerRef.current?.terminate();
    };
  }, []);

  const handlePolygonDrawn = (bounds: { lat: number, lng: number }[], neighborhoodName: string | null) => {
    currentPolygonBounds.current = bounds;
    currentNeighborhoodNameRef.current = neighborhoodName;
    setHasDrawnPolygon(true);
    setIsDrawingPolygon(false);
    setDraftVertexCount(0);
  };

  const handlePolygonDeleted = () => {
    currentPolygonBounds.current = null;
    currentNeighborhoodNameRef.current = null;
    lastOverpassDataRef.current = null;
    lastFetchKeyRef.current = '';
    lastGapFillRef.current = null;
    setHasDrawnPolygon(false);
    setDraftVertexCount(0);
    setRouteData({ path: [], distanceKm: 0, neighborhoodName: null });
    setIsDoneMode(false);
  };

  const dispatchPolygonAction = (type: PolygonAction['type']) => {
    setPolygonAction((prev) => ({ type, nonce: (prev?.nonce ?? 0) + 1 }));
  };

  const extractActivityPaths = () => {
    const activityPaths: [number, number][][] = [];
    if (stravaPaths?.features) {
      for (const f of stravaPaths.features) {
        const coords = f?.geometry?.coordinates;
        if (f?.geometry?.type === 'LineString' && Array.isArray(coords)) {
          activityPaths.push(coords.map(([lng, lat]: [number, number]) => [lat, lng]));
        } else if (f?.geometry?.type === 'MultiLineString' && Array.isArray(coords)) {
          for (const line of coords) {
            if (Array.isArray(line)) {
              activityPaths.push(line.map(([lng, lat]: [number, number]) => [lat, lng]));
            }
          }
        }
      }
    }
    return activityPaths;
  };

  const generateRouteForPolygon = async (
    polygon: { lat: number; lng: number }[],
    mode: 'bike' | 'walk',
    overrides?: {
      bufferMeters?: number;
      avoidCompleted?: boolean;
      closeLoop?: boolean;
    }
  ) => {
    const effBuffer = overrides?.bufferMeters ?? useAppStore.getState().bufferMeters;
    const effAvoid = overrides?.avoidCompleted ?? useAppStore.getState().avoidCompleted;
    const effCloseLoop = overrides?.closeLoop ?? useAppStore.getState().closeLoop;
    const effSafety = useAppStore.getState().safetyPreference;

    const fetchKey = `${mode}:${effBuffer}:${effSafety}:${polygon.length}:${polygon[0]?.lat.toFixed(4)}`;
    const canReuseRoads = lastOverpassDataRef.current && lastFetchKeyRef.current === fetchKey;

    setLoader({
      isLoading: true,
      title: t('planner.generatingRoute'),
      subtitle: mode === 'bike' ? t('planner.analyzingBike') : t('planner.analyzingWalk')
    });
    setPlanningState({
      active: true,
      polygon,
      roads: canReuseRoads ? lastOverpassDataRef.current : null,
    });

    try {
      let overpassData = lastOverpassDataRef.current;
      if (!canReuseRoads) {
        overpassData = await roadNetworkMutation.mutateAsync({
          polygon,
          mode,
          bufferMeters: effBuffer,
          safety: effSafety
        });
        lastOverpassDataRef.current = overpassData;
        lastFetchKeyRef.current = fetchKey;
        setPlanningState({ active: true, polygon, roads: overpassData });
      }

      const activityPaths = effAvoid ? extractActivityPaths() : [];

      if (lastGapFillRef.current) {
        workerRef.current?.postMessage({
          requestType: 'gap_fill',
          overpassData,
          polygon,
          startPoint: lastGapFillRef.current.startPoint,
          targetDistanceKm: lastGapFillRef.current.targetDistanceKm,
          mode,
          bufferMeters: effBuffer,
          safety: effSafety,
          avoidCompleted: effAvoid,
          closeLoop: effCloseLoop,
          activityPaths
        });
      } else {
        workerRef.current?.postMessage({
          overpassData,
          polygon,
          mode,
          bufferMeters: effBuffer,
          safety: effSafety,
          avoidCompleted: effAvoid,
          closeLoop: effCloseLoop,
          activityPaths
        });
      }
    } catch (err: any) {
      alert(t('planner.errorGeneration') + ' ' + err.message);
      setLoader({ isLoading: false, title: '', subtitle: '' });
      setPlanningState({ active: false, polygon: null, roads: null });
    }
  };

  const handleGenerate = async () => {
    if (isDoneMode) {
      // Start over
      setIsDoneMode(false);
      setRouteData({ path: [], distanceKm: 0, neighborhoodName: null });
      currentPolygonBounds.current = null;
      currentNeighborhoodNameRef.current = null;
      lastOverpassDataRef.current = null;
      lastFetchKeyRef.current = '';
      lastGapFillRef.current = null;
      setHasDrawnPolygon(false);
      return;
    }

    if (!currentPolygonBounds.current) {
      alert(t('planner.errorNoArea'));
      return;
    }

    lastGapFillRef.current = null;
    await generateRouteForPolygon(currentPolygonBounds.current, sportMode);
  };

  const handleSportSwitch = async (newMode: 'bike' | 'walk') => {
    if (newMode === sportMode) return;
    posthog.capture('sport_mode_changed', {
      from_mode: sportMode,
      to_mode: newMode,
      context: 'preview_switch',
    });
    setSportMode(newMode);
    if (currentPolygonBounds.current) {
      await generateRouteForPolygon(currentPolygonBounds.current, newMode);
    }
  };

  const handlePreviewTweak = async (overrides: {
    bufferMeters?: number;
    avoidCompleted?: boolean;
    closeLoop?: boolean;
  }) => {
    if (!currentPolygonBounds.current) return;
    const activeMode = useAppStore.getState().sportMode;
    await generateRouteForPolygon(currentPolygonBounds.current, activeMode, overrides);
  };

  const handleOpenGapFill = () => {
    setIsDrawingPolygon(false);
    const map = (window as any).map;
    const center = map ? map.getCenter() : { lat: 41.3874, lng: 2.1686 };
    setGapFillCenter({ lat: center.lat, lng: center.lng });
  };

  const handleGenerateGapFill = async ({
    startPoint,
    targetDistanceKm,
  }: {
    startPoint: { lat: number; lng: number };
    targetDistanceKm: number;
  }) => {
    setGapFillCenter(null);
    const activeMode = useAppStore.getState().sportMode;
    // Realistic loop footprint radius (~L / 3.5, with small margin so the solver can explore cleanly)
    const fetchRadiusKm = Math.max(0.5, Math.min(4.2, targetDistanceKm / 3.0));
    // Build a 16-vertex circular polygon of fetchRadiusKm around startPoint
    const latDeg = fetchRadiusKm / 111.32;
    const lngDeg = fetchRadiusKm / (111.32 * Math.cos((startPoint.lat * Math.PI) / 180));
    const circlePoly: { lat: number; lng: number }[] = [];
    for (let i = 0; i < 16; i++) {
      const angle = (i / 16) * Math.PI * 2;
      circlePoly.push({
        lat: startPoint.lat + Math.sin(angle) * latDeg,
        lng: startPoint.lng + Math.cos(angle) * lngDeg,
      });
    }

    currentPolygonBounds.current = circlePoly;
    currentNeighborhoodNameRef.current = `${targetDistanceKm} km ${t('gapFill.toolbarButton')}`;
    lastGapFillRef.current = { startPoint, targetDistanceKm };

    await generateRouteForPolygon(circlePoly, activeMode, {
      bufferMeters: 0,
      avoidCompleted: true,
      closeLoop,
    });
  };


  return (
    <>
      <TopNav 
        onOpenAbout={() => setIsAboutOpen(true)}
        onStravaPathsFetched={setStravaPaths}
        stravaPaths={stravaPaths}
        showStravaPaths={showStravaPaths}
        setShowStravaPaths={setShowStravaPaths}
      />
      
      <div className="flex-1 relative w-full h-full bg-gray-200 overflow-hidden">
        <MapContainer 
          onPolygonDrawn={handlePolygonDrawn}
          onPolygonDeleted={handlePolygonDeleted}
          setGlobalLoader={(l, t, s) => setLoader({ isLoading: l, title: t || '', subtitle: s || '' })}
          currentPolylineData={routeData.path}
          timelineDistanceKm={timeline.timelineDistanceKm}
          isSharedView={false}
          isDoneMode={isDoneMode}
          stravaPaths={stravaPaths}
          showStravaPaths={showStravaPaths}
          gapFillCenter={gapFillCenter}
          gapFillRadiusKm={gapFillTargetKm}
          onGapFillCenterChange={setGapFillCenter}
          isDrawingPolygon={isDrawingPolygon}
          onDrawingStateChange={setIsDrawingPolygon}
          polygonAction={polygonAction}
          onDraftVertexCountChange={setDraftVertexCount}
          isPlanning={planningState.active}
          planningPolygon={planningState.polygon}
          planningRoads={planningState.roads}
        />

        <div className="absolute inset-0 pointer-events-none p-4 md:p-6 z-[1000] flex items-start gap-4">
          <Sidebar 
            onPreviewToggle={timeline.togglePreview}
            isPreviewing={timeline.isOpen}
            isSharedView={false}
            isDoneMode={isDoneMode}
            currentDistanceKm={routeData.distanceKm}
            newDistanceKm={routeData.newDistanceKm}
            repeatedDistanceKm={routeData.repeatedDistanceKm}
            currentNeighborhoodName={routeData.neighborhoodName}
            currentPathData={routeData.path}
            onReset={handleGenerate}
            onSportChange={handleSportSwitch}
            onTweakRegenerate={handlePreviewTweak}
          />
          <Toolbar 
            onOpenSettings={() => setIsSettingsOpen(true)}
            onOpenGapFill={handleOpenGapFill}
            onGenerate={handleGenerate}
            isDoneMode={isDoneMode}
            isGapFillOpen={Boolean(gapFillCenter)}
            isDrawingPolygon={isDrawingPolygon}
            draftVertexCount={draftVertexCount}
            hasDrawnPolygon={hasDrawnPolygon}
            onStartDrawing={() => {
              setGapFillCenter(null);
              setIsDrawingPolygon(true);
            }}
            onPolygonAction={dispatchPolygonAction}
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

      <PreferencesModal isOpen={isSettingsOpen} onClose={() => setIsSettingsOpen(false)} />
      <GapFillBar
        isOpen={Boolean(gapFillCenter)}
        center={gapFillCenter}
        targetDistanceKm={gapFillTargetKm}
        onTargetDistanceChange={setGapFillTargetKm}
        onCenterChange={setGapFillCenter}
        onClose={() => setGapFillCenter(null)}
        onGenerate={() => {
          if (gapFillCenter) {
            handleGenerateGapFill({
              startPoint: gapFillCenter,
              targetDistanceKm: gapFillTargetKm,
            });
          }
        }}
      />
      <AboutModal isOpen={isAboutOpen} onClose={() => setIsAboutOpen(false)} />
      <Loader {...loader} nonBlocking={planningState.active} />
    </>
  );
};
