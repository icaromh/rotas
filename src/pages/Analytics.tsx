import React, { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import osmtogeojson from 'osmtogeojson';
import { useTranslation } from 'react-i18next';
import { TopNav } from '../components/TopNav';
import { AboutModal } from '../components/AboutModal';
import { Button } from '../components/ui/Button';
import { BikeIcon, WalkIcon } from '../components/icons';
import { FogOverlayLayer, DEFAULT_CLOUD_CONFIG } from '../components/FogOverlayLayer';
import { useAppStore } from '../store/useAppStore';
import { getMapTileUrl } from '../utils/mapThemes';
import { fetchOfficialBoundaries, fetchRoadNetwork } from '../api/overpass';
import {
  fetchCloudCoverage,
  saveCloudCoverage,
  type DivisionProgress,
} from '../api/auth';
import { buildActivitySegmentGrid } from '../utils/coverageMatcher';
import {
  computeDivisionCoverage,
  extractActivityPolylines,
  extractOuterRing,
} from '../utils/divisionCoverage';
import type { ActivityFeatureCollection } from '../utils/activityParser';

interface AnalyzedDivision extends DivisionProgress {
  geometry?: any;
  coveredSegments?: [[number, number], [number, number]][];
  uncoveredSegments?: [[number, number], [number, number]][];
  source?: 'osm' | 'overture';
}

const LOCAL_STORAGE_KEY = 'rotas_division_progress';
const MAX_DIVISIONS_PER_SCAN = 14;

function completionColor(pct: number): string {
  if (pct >= 80) return '#15803d'; // deep green
  if (pct >= 50) return '#22c55e'; // green
  if (pct >= 25) return '#84cc16'; // lime
  if (pct >= 5) return '#f59e0b';  // amber
  return '#94a3b8';                // slate gray (unexplored)
}

export const Analytics: React.FC = () => {
  const { t } = useTranslation();
  const user = useAppStore((state) => state.user);
  const sportMode = useAppStore((state) => state.sportMode);
  const setSportMode = useAppStore((state) => state.setSportMode);
  const stravaColor = useAppStore((state) => state.stravaColor);
  const stravaOpacity = useAppStore((state) => state.stravaOpacity);
  const fogMode = useAppStore((state) => state.fogMode);
  const mapTheme = useAppStore((state) => state.mapTheme);

  const [isAboutOpen, setIsAboutOpen] = useState(false);
  const [stravaPaths, setStravaPaths] = useState<ActivityFeatureCollection | null>(null);
  const [showStravaPaths, setShowStravaPaths] = useState(true);

  const [items, setItems] = useState<AnalyzedDivision[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [sortOrder, setSortOrder] = useState<'desc' | 'asc'>('desc');
  const [isScanning, setIsScanning] = useState(false);
  const [scanStatus, setScanStatus] = useState<string | null>(null);
  const [dataSource, setDataSource] = useState<'osm' | 'overture' | null>(null);
  const [error, setError] = useState<string | null>(null);

  const mapRef = useRef<HTMLDivElement>(null);
  const mapInstance = useRef<L.Map | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const currentTileUrlRef = useRef<string>('');
  const stravaLayerRef = useRef<L.GeoJSON | null>(null);
  const fogLayerRef = useRef<any>(null);
  const divisionLayerRef = useRef<L.LayerGroup | null>(null);
  const streetLayerRef = useRef<L.LayerGroup | null>(null);
  const hasFittedActivitiesRef = useRef(false);

  // Initialize Leaflet map
  useEffect(() => {
    if (!mapRef.current || mapInstance.current) return;

    const map = L.map(mapRef.current, { zoomControl: true }).setView([41.3874, 2.1686], 13);
    mapInstance.current = map;

    const tileUrl = getMapTileUrl(useAppStore.getState().mapTheme);
    currentTileUrlRef.current = tileUrl;

    tileLayerRef.current = L.tileLayer(tileUrl, {
      attribution: '&copy; OpenStreetMap contributors &copy; CARTO',
      subdomains: 'abcd',
      maxZoom: 20,
    }).addTo(map);

    return () => {
      map.remove();
      mapInstance.current = null;
      tileLayerRef.current = null;
      currentTileUrlRef.current = '';
    };
  }, []);

  // Switch basemap tiles ONLY when the tile URL actually changes
  useEffect(() => {
    const nextUrl = getMapTileUrl(mapTheme);
    if (tileLayerRef.current && nextUrl !== currentTileUrlRef.current) {
      currentTileUrlRef.current = nextUrl;
      tileLayerRef.current.setUrl(nextUrl);
    }
  }, [mapTheme]);

  // Load saved coverage from cloud or localStorage
  useEffect(() => {
    if (user) {
      fetchCloudCoverage()
        .then((rows) => {
          if (rows.length > 0) setItems(rows);
        })
        .catch(() => {});
    } else {
      try {
        const saved = localStorage.getItem(LOCAL_STORAGE_KEY);
        if (saved) setItems(JSON.parse(saved));
      } catch {
        // ignore
      }
    }
  }, [user]);

  // Render Strava/GPX tracks on map and auto-fit once on load
  useEffect(() => {
    const map = mapInstance.current;
    if (!map) return;

    if (stravaLayerRef.current) {
      map.removeLayer(stravaLayerRef.current);
      stravaLayerRef.current = null;
    }

    if (showStravaPaths && !fogMode && stravaPaths && stravaPaths.features?.length > 0) {
      stravaLayerRef.current = L.geoJSON(stravaPaths as any, {
        style: {
          color: stravaColor,
          weight: 2.5,
          opacity: Math.min(0.6, stravaOpacity),
        },
        interactive: false,
      }).addTo(map);

      if (!hasFittedActivitiesRef.current && stravaLayerRef.current.getBounds().isValid()) {
        hasFittedActivitiesRef.current = true;
        map.fitBounds(stravaLayerRef.current.getBounds(), { padding: [30, 30], maxZoom: 14 });
      }
    }
  }, [stravaPaths, showStravaPaths, fogMode, stravaColor, stravaOpacity]);

  // Fog of War overlay on Analytics map when fogMode is enabled
  useEffect(() => {
    const map = mapInstance.current;
    if (!map) return;

    if (!fogMode) {
      if (fogLayerRef.current) {
        map.removeLayer(fogLayerRef.current);
        fogLayerRef.current = null;
      }
      return;
    }

    const fogStyle = mapTheme === 'pixel' ? 'pixel' : 'clouds';

    if (!fogLayerRef.current) {
      fogLayerRef.current = new (FogOverlayLayer as any)(
        stravaPaths || { type: 'FeatureCollection', features: [] },
        { ...DEFAULT_CLOUD_CONFIG, fogStyle }
      ).addTo(map);
    } else {
      fogLayerRef.current.setOptions({ fogStyle });
      fogLayerRef.current.setGeoJSON(stravaPaths || { type: 'FeatureCollection', features: [] });
    }
  }, [fogMode, stravaPaths, mapTheme]);

  // Render colored neighborhood completion polygons + % badges on map
  useEffect(() => {
    const map = mapInstance.current;
    if (!map) return;

    if (divisionLayerRef.current) {
      map.removeLayer(divisionLayerRef.current);
      divisionLayerRef.current = null;
    }

    const withGeom = items.filter((it) => it.geometry);
    if (withGeom.length === 0) return;

    const group = L.layerGroup().addTo(map);
    divisionLayerRef.current = group;

    for (const item of withGeom) {
      const pct = item.totalMeters > 0 ? (item.coveredMeters / item.totalMeters) * 100 : 0;
      const color = completionColor(pct);
      const isSelected = `${item.divisionId}:${item.sport}` === selectedId;

      const geoLayer = L.geoJSON(item.geometry, {
        style: {
          color: isSelected ? '#111827' : color,
          weight: isSelected ? 3 : 2,
          fillColor: color,
          fillOpacity: isSelected ? 0.08 : 0.24,
        },
      }).addTo(group);

      geoLayer.bindTooltip(
        `<div style="font-weight:700">${item.divisionName}</div><div>${pct.toFixed(1)}% (${(
          item.coveredMeters / 1000
        ).toFixed(2)} / ${(item.totalMeters / 1000).toFixed(2)} km)</div>`,
        { sticky: true, className: 'custom-black-tooltip' }
      );

      geoLayer.on('click', () => {
        setSelectedId(`${item.divisionId}:${item.sport}`);
      });

      const bounds = geoLayer.getBounds();
      if (bounds.isValid()) {
        const center = bounds.getCenter();
        L.marker(center, {
          interactive: false,
          icon: L.divIcon({
            className: '',
            iconSize: [54, 22],
            iconAnchor: [27, 11],
            html: `<div style="display:flex;align-items:center;justify-content:center;background:${color};color:#ffffff;font-size:11px;font-weight:800;border-radius:999px;padding:1px 6px;box-shadow:0 2px 6px rgba(0,0,0,0.25);border:1.5px solid #ffffff;white-space:nowrap;">${pct.toFixed(
              0
            )}%</div>`,
          }),
        }).addTo(group);
      }
    }
  }, [items, selectedId]);

  // Render exact completed (emerald) vs uncompleted (coral-red) street segments for the selected neighborhood
  useEffect(() => {
    const map = mapInstance.current;
    if (!map) return;

    if (streetLayerRef.current) {
      map.removeLayer(streetLayerRef.current);
      streetLayerRef.current = null;
    }

    const selected = items.find((it) => `${it.divisionId}:${it.sport}` === selectedId);
    if (!selected || (!selected.coveredSegments?.length && !selected.uncoveredSegments?.length)) {
      return;
    }

    const group = L.layerGroup().addTo(map);
    streetLayerRef.current = group;

    const renderer = L.canvas({ padding: 0.5 });

    if (selected.uncoveredSegments?.length) {
      L.polyline(selected.uncoveredSegments as any, {
        renderer,
        color: '#ef4444',
        weight: 2.5,
        opacity: 0.55,
        interactive: false,
      }).addTo(group);
    }

    if (selected.coveredSegments?.length) {
      L.polyline(selected.coveredSegments as any, {
        renderer,
        color: '#16a34a',
        weight: 4,
        opacity: 0.95,
        interactive: false,
      }).addTo(group);
    }
  }, [items, selectedId]);

  const sortedItems = useMemo(() => {
    return [...items].sort((a, b) => {
      const pctA = a.totalMeters > 0 ? a.coveredMeters / a.totalMeters : 0;
      const pctB = b.totalMeters > 0 ? b.coveredMeters / b.totalMeters : 0;
      return sortOrder === 'desc' ? pctB - pctA : pctA - pctB;
    });
  }, [items, sortOrder]);

  const summary = useMemo(() => {
    let totalMeters = 0;
    let coveredMeters = 0;
    for (const item of items) {
      totalMeters += item.totalMeters;
      coveredMeters += item.coveredMeters;
    }
    const pct = totalMeters > 0 ? (coveredMeters / totalMeters) * 100 : 0;
    return { totalKm: totalMeters / 1000, coveredKm: coveredMeters / 1000, pct };
  }, [items]);

  const mergeAndPersist = (base: AnalyzedDivision[], incoming: AnalyzedDivision[]) => {
    const mergedMap = new Map<string, AnalyzedDivision>();
    for (const existing of base) {
      mergedMap.set(`${existing.divisionId}:${existing.sport}`, existing);
    }
    for (const next of incoming) {
      mergedMap.set(`${next.divisionId}:${next.sport}`, next);
    }
    const merged = Array.from(mergedMap.values());
    try {
      // Strip geometry & street segment arrays before saving to localStorage
      const serializable = merged.map(
        ({ geometry: _g, coveredSegments: _c, uncoveredSegments: _u, source: _s, ...rest }) => rest
      );
      localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(serializable));
    } catch {
      // ignore
    }
    return merged;
  };

  const handleAnalyzeMap = async () => {
    const map = mapInstance.current;
    if (!map) return;

    const polylines = extractActivityPolylines(stravaPaths);
    if (polylines.length === 0) {
      setError(t('coverage.noActivities'));
      return;
    }

    setIsScanning(true);
    setError(null);
    setScanStatus(t('coverage.fetchingAreas'));

    try {
      const bounds = map.getBounds();
      const bbox = `${bounds.getSouth()},${bounds.getWest()},${bounds.getNorth()},${bounds.getEast()}`;
      const { data, source } = await fetchOfficialBoundaries(bbox);
      setDataSource(source);
      const geojson: any =
        data && typeof data === 'object' && 'type' in data && data.type === 'FeatureCollection'
          ? data
          : osmtogeojson(data);

      const seenNames = new Set<string>();
      const features = Array.isArray(geojson?.features)
        ? geojson.features
            .filter((f: any) => {
              if (f?.geometry?.type !== 'Polygon' && f?.geometry?.type !== 'MultiPolygon') {
                return false;
              }
              const name = String(
                f?.properties?.name || f?.properties?.tags?.name || f?.properties?.['name:en'] || ''
              ).trim();
              if (!name || seenNames.has(name.toLowerCase())) return false;
              seenNames.add(name.toLowerCase());
              return true;
            })
            .slice(0, MAX_DIVISIONS_PER_SCAN)
        : [];

      if (features.length === 0) {
        setError(t('coverage.noAreasFound'));
        return;
      }

      const activityGrid = buildActivitySegmentGrid(polylines);
      const computed: AnalyzedDivision[] = [];
      let currentItems = [...items];

      for (let i = 0; i < features.length; i++) {
        const feature = features[i];
        const name =
          feature?.properties?.name ||
          feature?.properties?.tags?.name ||
          feature?.properties?.['name:en'] ||
          `Area ${i + 1}`;
        const divisionId = String(feature?.properties?.id || feature?.id || name);
        const subtype = String(feature?.properties?.subtype || 'neighborhood');
        const ring = extractOuterRing(feature.geometry);
        if (ring.length < 3) continue;

        setScanStatus(
          t('coverage.scanningProgress', { current: i + 1, total: features.length, name })
        );

        try {
          const roadData = await fetchRoadNetwork(ring, sportMode, 0, 'any', 'osm');
          const res = computeDivisionCoverage(ring, roadData, activityGrid, 15);
          if (res.totalMeters > 0) {
            const entry: AnalyzedDivision = {
              divisionId,
              divisionName: name,
              subtype,
              sport: sportMode,
              totalMeters: res.totalMeters,
              coveredMeters: res.coveredMeters,
              geometry: feature.geometry,
              coveredSegments: res.coveredSegments,
              uncoveredSegments: res.uncoveredSegments,
              source,
            };
            computed.push(entry);
            currentItems = mergeAndPersist(currentItems, [entry]);
            setItems(currentItems);
            if (computed.length === 1) {
              setSelectedId(`${entry.divisionId}:${entry.sport}`);
            }
          }
        } catch (err) {
          console.warn(`[Analytics] Skipping "${name}":`, err);
        }
      }

      if (computed.length === 0) {
        setError(t('coverage.noRoadsInAreas'));
      } else if (user) {
        await saveCloudCoverage(
          computed.map(
            ({ geometry: _g, coveredSegments: _c, uncoveredSegments: _u, source: _s, ...rest }) => rest
          )
        ).catch(() => {});
      }
    } catch (err: any) {
      setError(err?.message || t('coverage.scanFailed'));
    } finally {
      setIsScanning(false);
      setScanStatus(null);
    }
  };

  const handleFocusDivision = (item: AnalyzedDivision) => {
    setSelectedId(`${item.divisionId}:${item.sport}`);
    if (item.geometry && mapInstance.current) {
      const layer = L.geoJSON(item.geometry);
      if (layer.getBounds().isValid()) {
        mapInstance.current.fitBounds(layer.getBounds(), { padding: [40, 40], maxZoom: 15 });
      }
    }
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

      <div className="flex-1 flex flex-col-reverse md:flex-row overflow-hidden bg-gray-100">
        {/* Left / Bottom Analytics Panel */}
        <aside className="w-full md:w-96 h-[46vh] md:h-full bg-white border-t md:border-t-0 md:border-r border-gray-200 flex flex-col shrink-0 z-10 shadow-lg">
          <div className="p-4 border-b border-gray-100 flex flex-col gap-3 shrink-0 bg-[#f8f7f5]">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h1 className="text-lg font-extrabold text-gray-900">{t('coverage.title')}</h1>
                <p className="text-xs text-gray-500">{t('coverage.subtitle')}</p>
              </div>
              <div className="grid grid-cols-2 gap-1 p-1 bg-gray-200/70 rounded-xl shrink-0">
                <button
                  type="button"
                  onClick={() => setSportMode('bike')}
                  aria-label={t('preferences.sport.cycling')}
                  className={`p-1.5 rounded-lg transition-all cursor-pointer ${
                    sportMode === 'bike' ? 'bg-white text-gray-900 shadow-xs' : 'text-gray-500'
                  }`}
                >
                  <BikeIcon size={15} />
                </button>
                <button
                  type="button"
                  onClick={() => setSportMode('walk')}
                  aria-label={t('preferences.sport.walking')}
                  className={`p-1.5 rounded-lg transition-all cursor-pointer ${
                    sportMode === 'walk' ? 'bg-white text-gray-900 shadow-xs' : 'text-gray-500'
                  }`}
                >
                  <WalkIcon size={15} />
                </button>
              </div>
            </div>

            {items.length > 0 && (
              <div className="p-3 rounded-2xl bg-white border border-gray-200/80 flex flex-col gap-1.5">
                <div className="flex items-baseline justify-between">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-gray-500">
                    {t('coverage.overallTitle', { count: items.length })}
                  </span>
                  <span className="text-xl font-extrabold text-[#4a6b46] tabular-nums">
                    {summary.pct.toFixed(1)}%
                  </span>
                </div>
                <div className="w-full h-2 bg-gray-100 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-[#4a6b46] rounded-full transition-all duration-300"
                    style={{ width: `${Math.min(100, summary.pct)}%` }}
                  />
                </div>
                <div className="text-[11px] font-medium text-gray-500 tabular-nums">
                  {summary.coveredKm.toFixed(1)} km / {summary.totalKm.toFixed(1)} km
                </div>
              </div>
            )}

            <Button
              type="button"
              id="analytics-scan-btn"
              onClick={handleAnalyzeMap}
              disabled={isScanning}
              variant="primary"
              size="md"
              className="w-full justify-center bg-[#4a6b46] hover:bg-[#3d593a] text-white text-xs md:text-sm"
            >
              {isScanning ? (scanStatus || t('coverage.scanning')) : t('coverage.scanButton')}
            </Button>

            {dataSource && (
              <div className="flex items-center justify-between text-[11px] text-gray-500">
                <span>
                  {t('coverage.sourceLabel')}:{' '}
                  <strong className="text-gray-700">
                    {dataSource === 'osm' ? 'OpenStreetMap' : 'Overture Maps'}
                  </strong>
                </span>
                <span className="flex items-center gap-2">
                  <span className="flex items-center gap-1">
                    <span className="w-2.5 h-1 rounded-full bg-[#16a34a]" />
                    {t('coverage.completedStreets')}
                  </span>
                  <span className="flex items-center gap-1">
                    <span className="w-2.5 h-1 rounded-full bg-[#ef4444]" />
                    {t('coverage.remainingStreets')}
                  </span>
                </span>
              </div>
            )}

            {error && (
              <div className="p-2 rounded-xl bg-red-50 border border-red-200 text-xs font-medium text-red-700">
                {error}
              </div>
            )}
          </div>

          {/* Legend + Sortable Neighborhood List */}
          <div className="flex-1 overflow-y-auto p-4 flex flex-col gap-3 custom-scrollbar">
            <div className="flex items-center justify-between text-[10px] font-bold text-gray-500">
              <div className="flex items-center gap-2">
                <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-full bg-[#94a3b8]" />0%</span>
                <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-full bg-[#f59e0b]" />5%+</span>
                <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-full bg-[#84cc16]" />25%+</span>
                <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-full bg-[#22c55e]" />50%+</span>
                <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-full bg-[#15803d]" />80%+</span>
              </div>
              {sortedItems.length > 0 && (
                <button
                  type="button"
                  onClick={() => setSortOrder((s) => (s === 'desc' ? 'asc' : 'desc'))}
                  className="text-xs font-bold text-[#4a6b46] hover:underline cursor-pointer"
                >
                  {sortOrder === 'desc' ? t('coverage.sortHighest') : t('coverage.sortLowest')}
                </button>
              )}
            </div>

            {sortedItems.length > 0 ? (
              <div className="flex flex-col gap-2">
                {sortedItems.map((item) => {
                  const key = `${item.divisionId}:${item.sport}`;
                  const pct = item.totalMeters > 0 ? (item.coveredMeters / item.totalMeters) * 100 : 0;
                  const color = completionColor(pct);
                  const isSelected = key === selectedId;
                  return (
                    <button
                      key={key}
                      type="button"
                      onClick={() => handleFocusDivision(item)}
                      className={`text-left p-3 rounded-xl border transition-all cursor-pointer flex flex-col gap-1.5 ${
                        isSelected
                          ? 'border-[#4a6b46] bg-[#4a6b46]/5 shadow-xs'
                          : 'border-gray-100 bg-gray-50/70 hover:bg-gray-100/80'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-bold text-gray-900 truncate">
                          {item.divisionName}
                        </span>
                        <span
                          className="text-xs font-extrabold px-2 py-0.5 rounded-full text-white tabular-nums shrink-0"
                          style={{ backgroundColor: color }}
                        >
                          {pct.toFixed(1)}%
                        </span>
                      </div>
                      <div className="w-full h-1.5 bg-gray-200 rounded-full overflow-hidden">
                        <div
                          className="h-full rounded-full"
                          style={{ width: `${Math.min(100, pct)}%`, backgroundColor: color }}
                        />
                      </div>
                      <div className="flex justify-between text-[11px] text-gray-500 tabular-nums">
                        <span>
                          {(item.coveredMeters / 1000).toFixed(2)} / {(item.totalMeters / 1000).toFixed(2)} km
                        </span>
                        <span className="uppercase font-semibold">{item.sport}</span>
                      </div>
                    </button>
                  );
                })}
              </div>
            ) : (
              <p className="text-xs text-gray-500 text-center py-6">
                {t('coverage.emptyHint')}
              </p>
            )}
          </div>
        </aside>

        {/* Right / Top Interactive Heatmap Map */}
        <div className={`flex-1 relative min-h-[40vh] map-theme-${mapTheme}`}>
          <div ref={mapRef} className="absolute inset-0 z-0" />
        </div>
      </div>

      <AboutModal isOpen={isAboutOpen} onClose={() => setIsAboutOpen(false)} />
    </>
  );
};
