import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { TopNav } from '../components/TopNav';
import { MapContainer } from '../components/MapContainer';
import { useAppStore } from '../store/useAppStore';

export const LiveExplore: React.FC = () => {
  const { t } = useTranslation();
  const liveExplore = useAppStore((state) => state.liveExplore);
  const setLiveExplore = useAppStore((state) => state.setLiveExplore);
  const setFogMode = useAppStore((state) => state.setFogMode);

  const [stravaPaths, setStravaPaths] = useState<any>(null);
  const [showStravaPaths, setShowStravaPaths] = useState(true);

  // Automatically enable Fog of War while on the standalone Live Explore screen
  useEffect(() => {
    setFogMode(true);
    return () => {
      setLiveExplore(false);
    };
  }, [setFogMode, setLiveExplore]);

  const handleToggleLive = () => {
    const next = !liveExplore;
    if (next) {
      setFogMode(true);
      setShowStravaPaths(true);
    }
    setLiveExplore(next);
  };

  return (
    <>
      <TopNav
        onStravaPathsFetched={setStravaPaths}
        stravaPaths={stravaPaths}
        showStravaPaths={showStravaPaths}
        setShowStravaPaths={setShowStravaPaths}
      />

      <div className="flex-1 relative w-full h-full bg-gray-200 overflow-hidden">
        <MapContainer
          onPolygonDrawn={() => {}}
          onPolygonDeleted={() => {}}
          setGlobalLoader={() => {}}
          currentPolylineData={[]}
          timelineDistanceKm={null}
          isSharedView={true}
          isDoneMode={false}
          stravaPaths={stravaPaths}
          showStravaPaths={showStravaPaths}
        />

        {/* Standalone Live GPS Bottom HUD */}
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-[1002] w-[92%] max-w-sm pointer-events-auto">
          <div className="bg-white/95 backdrop-blur-md shadow-2xl border border-gray-200/80 rounded-3xl p-4 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <span
                className={`w-3 h-3 rounded-full shrink-0 ${
                  liveExplore ? 'bg-blue-500 animate-pulse' : 'bg-gray-300'
                }`}
              />
              <div className="flex flex-col min-w-0">
                <span className="text-sm font-extrabold text-gray-900 truncate">
                  {liveExplore ? t('activities.liveExploreActive') : t('activities.liveExplore')}
                </span>
                <span className="text-[11px] text-gray-500 truncate">
                  {t('activities.liveExploreHelp')}
                </span>
              </div>
            </div>

            <button
              type="button"
              id="live-explore-toggle-btn"
              onClick={handleToggleLive}
              className={`px-4 py-2 rounded-full text-xs font-extrabold transition-colors shrink-0 cursor-pointer shadow-xs ${
                liveExplore
                  ? 'bg-red-600 hover:bg-red-700 text-white'
                  : 'bg-[#4a6b46] hover:bg-[#3d593a] text-white'
              }`}
            >
              {liveExplore ? t('sidebar.actions.stop') : t('live.start')}
            </button>
          </div>
        </div>
      </div>
    </>
  );
};
