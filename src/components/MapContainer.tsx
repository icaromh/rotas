import React, { useEffect, useRef, useState } from 'react';
import { AlertModal } from './AlertModal';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import 'leaflet-draw/dist/leaflet.draw.css';
import 'leaflet-draw';
import osmtogeojson from 'osmtogeojson';
import { useTranslation } from 'react-i18next';
import { useMutation } from '@tanstack/react-query';
import { fetchNeighborhoods } from '../api/overpass';
import { useAppStore } from '../store/useAppStore';
import { buildCumulativeDistances, slicePathAtDistance } from '../utils/routeTimeline';
import { FogOverlayLayer, DEFAULT_CLOUD_CONFIG } from './FogOverlayLayer';
import { useLiveExplore } from '../hooks/useLiveExplore';
import { createPixelExplorerIcon, getMapTileUrl } from '../utils/mapThemes';

// Fix Leaflet's default icon paths for Vite
import icon from 'leaflet/dist/images/marker-icon.png';
import iconShadow from 'leaflet/dist/images/marker-shadow.png';
import iconRetina from 'leaflet/dist/images/marker-icon-2x.png';

let DefaultIcon = L.icon({
  iconUrl: icon,
  shadowUrl: iconShadow,
  iconRetinaUrl: iconRetina,
  iconSize: [25, 41],
  iconAnchor: [12, 41],
  popupAnchor: [1, -34],
  tooltipAnchor: [16, -28],
  shadowSize: [41, 41]
});
L.Marker.prototype.options.icon = DefaultIcon;

// Fix Leaflet-Draw "type is not defined" ReferenceError in ES modules/strict mode
const defaultPrecision = { km: 2, ha: 2, m: 0, mi: 2, ac: 2, yd: 0, ft: 0, nm: 2 };
if (L.GeometryUtil) {
  (L.GeometryUtil as any).readableArea = function (area: number, isMetric?: any, precision?: any): string {
    const p = L.Util.extend({}, defaultPrecision, precision);
    let areaStr: string;

    if (isMetric) {
      let units = ['ha', 'm'];
      const type = typeof isMetric;
      if (type === 'string') units = [isMetric];
      else if (type !== 'boolean') units = isMetric;

      if (area >= 1000000 && units.indexOf('km') !== -1) {
        areaStr = L.GeometryUtil.formattedNumber((area * 0.000001) as any, p.km) + ' km²';
      } else if (area >= 10000 && units.indexOf('ha') !== -1) {
        areaStr = L.GeometryUtil.formattedNumber((area * 0.0001) as any, p.ha) + ' ha';
      } else {
        areaStr = L.GeometryUtil.formattedNumber(area as any, p.m) + ' m²';
      }
    } else {
      const areaYards = area / 0.836127;
      if (areaYards >= 3097600) {
        areaStr = L.GeometryUtil.formattedNumber((areaYards / 3097600) as any, p.mi) + ' mi²';
      } else if (areaYards >= 4840) {
        areaStr = L.GeometryUtil.formattedNumber((areaYards / 4840) as any, p.ac) + ' acres';
      } else {
        areaStr = L.GeometryUtil.formattedNumber(areaYards as any, p.yd) + ' yd²';
      }
    }
    return areaStr;
  };
}

const MAX_AREA_KM2 = 4;

interface Props {
  onPolygonDrawn: (bounds: any, neighborhoodName: string | null) => void;
  onPolygonDeleted: () => void;
  setGlobalLoader: (loading: boolean, title?: string, sub?: string) => void;
  currentPolylineData: { lat: number, lng: number }[];
  timelineDistanceKm: number | null;
  isSharedView: boolean;
  isDoneMode: boolean;
  stravaPaths?: any;
  showStravaPaths?: boolean;
  gapFillCenter?: { lat: number; lng: number } | null;
  gapFillRadiusKm?: number;
  onGapFillCenterChange?: (pos: { lat: number; lng: number }) => void;
}

export const MapContainer: React.FC<Props> = ({ 
  onPolygonDrawn, 
  onPolygonDeleted, 
  setGlobalLoader,
  currentPolylineData,
  timelineDistanceKm,
  isSharedView,
  isDoneMode,
  stravaPaths,
  showStravaPaths,
  gapFillCenter = null,
  gapFillRadiusKm = 2,
  onGapFillCenterChange,
}) => {
  const { t, i18n } = useTranslation();
  const mapRef = useRef<HTMLDivElement>(null);
  const mapInstance = useRef<L.Map | null>(null);
  const drawnItemsRef = useRef<L.FeatureGroup | null>(null);

  // AlertModal state — lifted above Leaflet event scope so it can trigger a React re-render
  const [isAlertOpen, setIsAlertOpen] = useState(false);
  const [alertMessage, setAlertMessage] = useState('');
  
  const stravaOpacity = useAppStore(state => state.stravaOpacity);
  const stravaColor = useAppStore(state => state.stravaColor);
  const fogMode = useAppStore(state => state.fogMode);
  const mapTheme = useAppStore(state => state.mapTheme);
  const sportMode = useAppStore(state => state.sportMode);
  const liveExplore = useAppStore(state => state.liveExplore);
  const setLiveExplore = useAppStore(state => state.setLiveExplore);
  const { position: livePosition, trail: liveTrail } = useLiveExplore(liveExplore);

  const neighborhoodsMutation = useMutation({ mutationFn: fetchNeighborhoods });
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const currentTileUrlRef = useRef<string>('');
  const pathLayerRef = useRef<L.Polyline | null>(null);
  const traveledPolylineRef = useRef<L.Polyline | null>(null);
  const remainingPolylineRef = useRef<L.Polyline | null>(null);
  const timelineMarkerRef = useRef<L.CircleMarker | L.Marker | null>(null);
  const cumulativeKmRef = useRef<number[]>([]);
  const stravaLayerRef = useRef<L.GeoJSON | null>(null);
  const stravaRendererRef = useRef<L.Canvas | null>(null);
  const fogLayerRef = useRef<any>(null);
  const liveMarkerRef = useRef<L.CircleMarker | L.Marker | null>(null);
  const hasCenteredLiveRef = useRef(false);
  const gapFillGroupRef = useRef<L.LayerGroup | null>(null);
  const gapFillActiveRef = useRef(false);
  const onGapFillCenterChangeRef = useRef(onGapFillCenterChange);
  onGapFillCenterChangeRef.current = onGapFillCenterChange;

  // Update Leaflet Draw Localization on language change
  useEffect(() => {
    L.drawLocal.draw.toolbar.actions.title = t('draw.cancel');
    L.drawLocal.draw.toolbar.actions.text = t('draw.cancel');
    L.drawLocal.draw.toolbar.finish.title = t('draw.finish');
    L.drawLocal.draw.toolbar.finish.text = t('draw.finish');
    L.drawLocal.draw.toolbar.undo.title = t('draw.deleteLastPoint');
    L.drawLocal.draw.toolbar.undo.text = t('draw.deleteLastPoint');
    L.drawLocal.draw.toolbar.buttons.polygon = t('draw.drawPolygon');
    
    L.drawLocal.draw.handlers.polygon.tooltip.start = t('draw.clickToStart');
    L.drawLocal.draw.handlers.polygon.tooltip.cont = t('draw.clickToContinue');
    L.drawLocal.draw.handlers.polygon.tooltip.end = t('draw.clickToEnd');

    // Manually update the draw button title if it exists
    const polyBtn = document.querySelector('.leaflet-draw-draw-polygon');
    if (polyBtn) polyBtn.setAttribute('title', t('draw.drawPolygon'));
  }, [i18n.language, t]);

  // Initialize Map
  useEffect(() => {
    if (!mapRef.current || mapInstance.current) return;

    const isMobile = window.innerWidth < 768;
    const map = L.map(mapRef.current, { zoomControl: false }).setView([41.3874, 2.1686], 16);
    mapInstance.current = map;
    (window as any).map = map;
    (window as any).L = L;

    const tileUrl = getMapTileUrl(useAppStore.getState().mapTheme);
    currentTileUrlRef.current = tileUrl;

    tileLayerRef.current = L.tileLayer(tileUrl, {
      attribution: '&copy; OpenStreetMap contributors &copy; CARTO',
      subdomains: 'abcd',
      maxZoom: 20
    }).addTo(map);

    // Locate Control
    const LocateControl = L.Control.extend({
      options: { position: isMobile ? 'topright' : 'bottomright' },
      onAdd: function () {
        const container = L.DomUtil.create('div', 'leaflet-bar leaflet-control leaflet-control-custom');
        container.style.backgroundColor = 'white';
        container.style.width = '34px';
        container.style.height = '34px';
        container.style.cursor = 'pointer';
        container.style.display = 'flex';
        container.style.alignItems = 'center';
        container.style.justifyContent = 'center';
        container.title = 'Minha Localização (GPS)';

        container.innerHTML = `<img src="/icons/gps-locate.svg" width="16" height="16" alt="Locate me" />`;

        container.onclick = function (e: Event) {
          e.stopPropagation();
          map.locate({ setView: true, maxZoom: 16 });
        }
        return container;
      }
    });
    map.addControl(new LocateControl());

    let userMarker: L.CircleMarker | null = null;
    map.on('locationfound', (e: L.LocationEvent) => {
      if (!userMarker) {
        userMarker = L.circleMarker(e.latlng, {
          radius: 8, color: '#ffffff', weight: 2, fillColor: '#3b82f6', fillOpacity: 1
        }).addTo(map);
      } else {
        userMarker.setLatLng(e.latlng);
      }
    });

    const drawnItems = new L.FeatureGroup();
    drawnItemsRef.current = drawnItems;
    map.addLayer(drawnItems);

    const drawControl = new L.Control.Draw({
      position: 'topleft',
      draw: {
        polyline: false,
        polygon: {
          allowIntersection: false,
          drawError: {
            color: '#e1e100',
            message: '<strong>Ops!<strong> Você não pode cruzar as linhas do polígono!'
          },
          shapeOptions: { color: '#1f2937', weight: 2, dashArray: '5, 5', fillOpacity: 0.2 }
        },
        circle: false, rectangle: false, circlemarker: false, marker: false
      },
      edit: { featureGroup: drawnItems, remove: true }
    });
    
    // Defer the toolbar attachment until the DOM container is ready
    setTimeout(() => {
      const drawToolsContainer = document.getElementById('draw-tools-container');
      if (drawToolsContainer && !isSharedView) {
        map.addControl(drawControl);
        drawToolsContainer.appendChild(drawControl.getContainer() as Node);

        // Magic Wand
        const magicWandControl = L.DomUtil.create('div', 'leaflet-control leaflet-draw');
        const magicWandToolbar = L.DomUtil.create('div', 'leaflet-draw-toolbar leaflet-bar', magicWandControl);
        const magicWandBtn = L.DomUtil.create('a', 'magic-wand-btn', magicWandToolbar);
        magicWandBtn.href = '#';
        magicWandBtn.title = 'Magic Wand: Select Neighborhood';
        magicWandBtn.style.backgroundImage = 'none';
        magicWandBtn.style.display = 'flex';
        magicWandBtn.style.alignItems = 'center';
        magicWandBtn.style.justifyContent = 'center';
        magicWandBtn.innerHTML = `<img src="/icons/magic-wand.svg" width="16" height="16" alt="Magic Wand" />`;
        drawToolsContainer.appendChild(magicWandControl);

        let activeNeighborhoodLayer: L.GeoJSON | null = null;
        let isLoadingNeighborhoods = false;

        // Cancel Draw Polygon if it is active
        const cancelDraw = () => {
          const cancelBtn = document.querySelector('.leaflet-draw-actions a[title="' + t('draw.cancel') + '"]') as HTMLElement;
          if (cancelBtn) {
            cancelBtn.click();
          } else {
            // Fallback: trigger Escape key to cancel Leaflet Draw
            window.dispatchEvent(new KeyboardEvent('keyup', { key: 'Escape' }));
          }
        };

        magicWandBtn.onclick = async (e) => {
          e.preventDefault();
          e.stopPropagation();

          if (isLoadingNeighborhoods) return;
          if (activeNeighborhoodLayer) {
            map.removeLayer(activeNeighborhoodLayer);
            activeNeighborhoodLayer = null;
            magicWandBtn.style.backgroundColor = '';
            return;
          }

          cancelDraw(); // Stop drawing when magic wand is activated

          isLoadingNeighborhoods = true;
          setGlobalLoader(true, t('neighborhood.searching'), t('neighborhood.fetching'));

          try {
            const bounds = map.getBounds();
            const bbox = `${bounds.getSouth()},${bounds.getWest()},${bounds.getNorth()},${bounds.getEast()}`;

            const data = await neighborhoodsMutation.mutateAsync(bbox);
            const geojson: any =
              data && typeof data === 'object' && 'type' in data && data.type === 'FeatureCollection'
                ? data
                : osmtogeojson(data);

            if (!Array.isArray(geojson?.features) || geojson.features.length === 0) {
              alert('No neighborhoods found in this area. Try moving or zooming out the map.');
              return;
            }

            activeNeighborhoodLayer = L.geoJSON(geojson, {
              style: { color: '#10b981', weight: 2, fillColor: '#10b981', fillOpacity: 0.2, dashArray: '5, 5' },
              filter: (feature) => feature.geometry.type !== 'Point' && feature.geometry.type !== 'MultiPoint',
              onEachFeature: (feature, layer) => {
                const name = feature?.properties?.name || feature?.properties?.tags?.name || feature?.properties?.['name:en'] || null;
                if (name) {
                  layer.bindTooltip(name, { className: 'custom-black-tooltip', sticky: true, direction: 'top', offset: [0, -10] });
                }
                layer.on('mouseover', function () {
                  if (layer instanceof L.Path) layer.setStyle({ fillOpacity: 0.5, weight: 3 });
                });
                layer.on('mouseout', function () {
                  activeNeighborhoodLayer!.resetStyle(layer as L.Path);
                });
                layer.on('click', function () {
                  drawnItems.clearLayers();
                  const clickedLayer = layer as any;
                  clickedLayer.setStyle({ color: '#1f2937', weight: 2, dashArray: '5, 5', fillOpacity: 0.2 });

                  let latlngs: any[] = clickedLayer.getLatLngs();
                  while (latlngs.length > 0 && Array.isArray(latlngs[0])) {
                    latlngs = latlngs.reduce((prev, current) => (prev.length > current.length) ? prev : current);
                  }

                  const mappedBounds = latlngs.map((ll: any) => ({ lat: ll.lat, lng: ll.lng }));
                  const newPolygon = L.polygon(latlngs, clickedLayer.options);
                  drawnItems.addLayer(newPolygon);

                  onPolygonDrawn(mappedBounds, name);

                  map.removeLayer(activeNeighborhoodLayer!);
                  activeNeighborhoodLayer = null;
                  magicWandBtn.style.backgroundColor = '';
                });
              }
            }).addTo(map);

            magicWandBtn.style.backgroundColor = '#e5e7eb';

            // Also zoom out a bit so it's easier to navigate the loaded neighborhoods on mobile
            if (activeNeighborhoodLayer.getBounds().isValid()) {
              map.fitBounds(activeNeighborhoodLayer.getBounds(), { padding: [10, 10] });
            }

          } catch (error) {
            console.error(error);
            alert('Failed to load neighborhoods from OpenStreetMap.');
          } finally {
            isLoadingNeighborhoods = false;
            setGlobalLoader(false);
          }
        };

        // If the user starts drawing manually, disable the Magic Wand selection
        map.on(L.Draw.Event.DRAWSTART, () => {
          if (activeNeighborhoodLayer) {
            map.removeLayer(activeNeighborhoodLayer);
            activeNeighborhoodLayer = null;
            magicWandBtn.style.backgroundColor = '';
          }
        });
      }
    }, 100);

    map.on(L.Draw.Event.CREATED, (e: any) => {
      const layerType = e.layerType;
      if (layerType === 'polygon') {
        drawnItems.clearLayers();
        const layer = e.layer as L.Polygon;
        const latlngs = layer.getLatLngs()[0] as L.LatLng[];
        const areaM2 = L.GeometryUtil.geodesicArea(latlngs);
        const areaKm2 = areaM2 / 1_000_000;

        if (areaKm2 > MAX_AREA_KM2) {
          setAlertMessage(t('map.polygonTooLarge', { areaKm2: areaKm2.toFixed(2), maxArea: MAX_AREA_KM2 }));
          setIsAlertOpen(true);
          return;
        }

        drawnItems.addLayer(layer);
        const bounds = latlngs.map(ll => ({ lat: ll.lat, lng: ll.lng }));
        onPolygonDrawn(bounds, null);
      }
    });

    map.on(L.Draw.Event.EDITED, (e: any) => {
      e.layers.eachLayer((layer: any) => {
        const latlngs = layer.getLatLngs()[0] as L.LatLng[];
        const areaM2 = L.GeometryUtil.geodesicArea(latlngs);
        const areaKm2 = areaM2 / 1_000_000;
        if (areaKm2 > MAX_AREA_KM2) {
          setAlertMessage(t('map.polygonEditedTooLarge'));
          setIsAlertOpen(true);
          drawnItems.clearLayers();
          onPolygonDeleted();
        } else {
          const bounds = latlngs.map(ll => ({ lat: ll.lat, lng: ll.lng }));
          // Note: using null for neighborhood name on manual edits
          onPolygonDrawn(bounds, null);
        }
      });
    });

    map.on(L.Draw.Event.DELETED, () => {
      onPolygonDeleted();
    });

    map.on('click', (e: L.LeafletMouseEvent) => {
      if (gapFillActiveRef.current && onGapFillCenterChangeRef.current) {
        onGapFillCenterChangeRef.current({ lat: e.latlng.lat, lng: e.latlng.lng });
      }
    });

  }, []);

  // Switch basemap tiles ONLY when the tile URL actually changes (Voyager <-> Dark Matter)
  useEffect(() => {
    const nextUrl = getMapTileUrl(mapTheme);
    if (tileLayerRef.current && nextUrl !== currentTileUrlRef.current) {
      currentTileUrlRef.current = nextUrl;
      tileLayerRef.current.setUrl(nextUrl);
    }
  }, [mapTheme]);

  // Handle currentPathData updates (Drawing the route polyline)
  useEffect(() => {
    cumulativeKmRef.current = buildCumulativeDistances(currentPolylineData);

    if (!mapInstance.current) return;
    const map = mapInstance.current;

    if (pathLayerRef.current) {
      map.removeLayer(pathLayerRef.current);
      pathLayerRef.current = null;
    }

    if (currentPolylineData.length > 0) {
      const latlngs = currentPolylineData.map(p => [p.lat, p.lng] as [number, number]);
      pathLayerRef.current = L.polyline(latlngs, {
        color: '#ef4444',
        weight: 4,
        opacity: 0.8,
        lineJoin: 'round'
      }).addTo(map);

      if (isSharedView) {
        pathLayerRef.current.setStyle({ color: '#10b981', weight: 6 }); // Green for shared
      }

      let paddingTopLeft: [number, number] = [50, 50];
      let paddingBottomRight: [number, number] = [50, 50];

      if (isDoneMode || isSharedView) {
        if (window.innerWidth < 768) {
          paddingBottomRight = [50, 350];
        } else {
          paddingTopLeft = [370, 50];
        }
      }

      map.fitBounds(pathLayerRef.current.getBounds(), { 
        paddingTopLeft, 
        paddingBottomRight 
      });
    }
  }, [currentPolylineData, isSharedView, isDoneMode]);

  // Handle Done mode logic (clearing map)
  useEffect(() => {
    if (!isDoneMode && !isSharedView) {
      if (drawnItemsRef.current) drawnItemsRef.current.clearLayers();
      if (pathLayerRef.current) {
        mapInstance.current?.removeLayer(pathLayerRef.current);
        pathLayerRef.current = null;
      }
      if (traveledPolylineRef.current) {
        mapInstance.current?.removeLayer(traveledPolylineRef.current);
        traveledPolylineRef.current = null;
      }
      if (remainingPolylineRef.current) {
        mapInstance.current?.removeLayer(remainingPolylineRef.current);
        remainingPolylineRef.current = null;
      }
      if (timelineMarkerRef.current) {
        mapInstance.current?.removeLayer(timelineMarkerRef.current);
        timelineMarkerRef.current = null;
      }
    }
  }, [isDoneMode, isSharedView]);

  // Handle Timeline Preview (Dark red = already traveled, Pinkish-red = remaining/upcoming)
  useEffect(() => {
    const map = mapInstance.current;
    if (!map) return;

    if (timelineDistanceKm === null || currentPolylineData.length === 0) {
      if (traveledPolylineRef.current) {
        map.removeLayer(traveledPolylineRef.current);
        traveledPolylineRef.current = null;
      }
      if (remainingPolylineRef.current) {
        map.removeLayer(remainingPolylineRef.current);
        remainingPolylineRef.current = null;
      }
      if (timelineMarkerRef.current) {
        map.removeLayer(timelineMarkerRef.current);
        timelineMarkerRef.current = null;
      }
      if (pathLayerRef.current) {
        pathLayerRef.current.setStyle({ opacity: 0.8 });
      }
      return;
    }

    // Hide the base polyline while timeline layers are displayed
    if (pathLayerRef.current) {
      pathLayerRef.current.setStyle({ opacity: 0 });
    }

    const slice = slicePathAtDistance(
      currentPolylineData,
      cumulativeKmRef.current,
      timelineDistanceKm
    );

    const remainingLatLngs = slice.remainingPath.map(p => [p.lat, p.lng] as [number, number]);
    const traveledLatLngs = slice.traveledPath.map(p => [p.lat, p.lng] as [number, number]);

    // Remaining route: pinkish-red underneath
    if (!remainingPolylineRef.current) {
      remainingPolylineRef.current = L.polyline(remainingLatLngs, {
        color: '#fb7185',
        weight: 4,
        opacity: 0.75,
        lineJoin: 'round',
      }).addTo(map);
    } else {
      remainingPolylineRef.current.setLatLngs(remainingLatLngs);
    }

    // Traveled route: darker red on top
    if (!traveledPolylineRef.current) {
      traveledPolylineRef.current = L.polyline(traveledLatLngs, {
        color: '#991b1b',
        weight: 5,
        opacity: 1,
        lineJoin: 'round',
      }).addTo(map);
    } else {
      traveledPolylineRef.current.setLatLngs(traveledLatLngs);
      traveledPolylineRef.current.bringToFront();
    }

    // Active position pin (pixel-art explorer sprite in Pixel RPG mode)
    if (slice.currentPosition) {
      const pinPos: [number, number] = [slice.currentPosition.lat, slice.currentPosition.lng];
      if (timelineMarkerRef.current) {
        map.removeLayer(timelineMarkerRef.current);
        timelineMarkerRef.current = null;
      }
      if (mapTheme === 'pixel') {
        timelineMarkerRef.current = L.marker(pinPos, {
          icon: createPixelExplorerIcon(sportMode),
          interactive: false,
          zIndexOffset: 1000,
        }).addTo(map);
      } else {
        timelineMarkerRef.current = L.circleMarker(pinPos, {
          color: '#ffffff',
          fillColor: '#991b1b',
          fillOpacity: 1,
          radius: 7,
          weight: 2.5,
        }).addTo(map);
      }
    }
  }, [timelineDistanceKm, currentPolylineData, mapTheme, sportMode]);

  // Handle Classic Strava Paths rendering (hidden when Fog of War is active)
  useEffect(() => {
    if (!mapInstance.current) return;
    const map = mapInstance.current;

    // Remove old layer
    if (stravaLayerRef.current) {
      map.removeLayer(stravaLayerRef.current);
      stravaLayerRef.current = null;
    }

    // Render new layer if we should show classic tracks (not in fogMode) and data exists
    if (showStravaPaths && !fogMode && stravaPaths && stravaPaths.features) {
      if (!stravaRendererRef.current) {
        stravaRendererRef.current = L.canvas({ pane: 'overlayPane' });
      }

      stravaLayerRef.current = L.geoJSON(stravaPaths, {
        renderer: stravaRendererRef.current,
        style: {
          color: stravaColor,
          weight: 3,
          opacity: 1, // We draw at full opacity to avoid overlapping line darkness
          lineJoin: 'round'
        }
      } as any).addTo(map);

      // Apply the user's selected opacity to the entire canvas container
      const container = (stravaRendererRef.current as any)._container as HTMLElement;
      if (container) {
        container.style.opacity = stravaOpacity.toString();
      }
    }
  }, [stravaPaths, showStravaPaths, fogMode]);

  // Handle Game-Style Fog of War overlay (clouds or retro Bayer-dithered purple pixel fog)
  useEffect(() => {
    const map = mapInstance.current;
    if (!map) return;

    const shouldShowFog = fogMode && (showStravaPaths || liveExplore);
    if (!shouldShowFog) {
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
  }, [fogMode, showStravaPaths, liveExplore, stravaPaths, mapTheme]);

  // Sync ephemeral live GPS trail into FogOverlayLayer & render live blue dot or pixel-art explorer
  useEffect(() => {
    const map = mapInstance.current;
    if (!map) return;

    if (fogLayerRef.current) {
      fogLayerRef.current.setLiveTrail(liveExplore ? liveTrail : []);
    }

    if (!liveExplore || !livePosition) {
      hasCenteredLiveRef.current = false;
      if (liveMarkerRef.current) {
        map.removeLayer(liveMarkerRef.current);
        liveMarkerRef.current = null;
      }
      return;
    }

    const pos: [number, number] = [livePosition.lat, livePosition.lng];
    if (liveMarkerRef.current) {
      map.removeLayer(liveMarkerRef.current);
      liveMarkerRef.current = null;
    }

    if (mapTheme === 'pixel') {
      liveMarkerRef.current = L.marker(pos, {
        icon: createPixelExplorerIcon(sportMode),
        interactive: false,
        zIndexOffset: 1000,
      }).addTo(map);
    } else {
      liveMarkerRef.current = L.circleMarker(pos, {
        radius: 8,
        color: '#ffffff',
        weight: 3,
        fillColor: '#2563eb',
        fillOpacity: 1,
      }).addTo(map);
    }

    if (!hasCenteredLiveRef.current) {
      hasCenteredLiveRef.current = true;
      map.setView(pos, Math.max(map.getZoom(), 16));
    }
  }, [liveExplore, livePosition, liveTrail, mapTheme, sportMode]);

  // Update Strava styles dynamically
  useEffect(() => {
    if (stravaLayerRef.current) {
      stravaLayerRef.current.setStyle({
        color: stravaColor,
        opacity: 1 // Keep paths fully opaque
      });
    }
    if (stravaRendererRef.current) {
      const container = (stravaRendererRef.current as any)._container as HTMLElement;
      if (container) {
        container.style.opacity = stravaOpacity.toString();
      }
    }
  }, [stravaColor, stravaOpacity]);

  // Handle interactive Gap-Fill concentric radius rings (2 km, 5 km, 10 km)
  useEffect(() => {
    const map = mapInstance.current;
    gapFillActiveRef.current = Boolean(gapFillCenter);
    if (!map) return;

    if (gapFillGroupRef.current) {
      map.removeLayer(gapFillGroupRef.current);
      gapFillGroupRef.current = null;
    }

    const container = map.getContainer();
    if (!gapFillCenter) {
      container.style.cursor = '';
      return;
    }

    container.style.cursor = 'crosshair';

    const group = L.layerGroup().addTo(map);
    gapFillGroupRef.current = group;

    // Realistic street-grid footprint radius for a closed loop of length L km is ~L / 3.5
    const loopToRadiusKm = (loopKm: number) => Math.max(0.4, Math.min(4.2, loopKm / 3.5));
    const presetsKm = [10, 5, 2];
    const activeRadiusKm = loopToRadiusKm(gapFillRadiusKm);
    let activeCircle: L.Circle | null = null;

    for (const loopKm of presetsKm) {
      const rKm = loopToRadiusKm(loopKm);
      const isSelected = loopKm === gapFillRadiusKm;
      const circle = L.circle([gapFillCenter.lat, gapFillCenter.lng], {
        radius: rKm * 1000,
        color: isSelected ? '#4a6b46' : '#6b7280',
        weight: isSelected ? 2.5 : 1.5,
        dashArray: isSelected ? undefined : '6, 6',
        fillColor: isSelected ? '#4a6b46' : 'transparent',
        fillOpacity: isSelected ? 0.12 : 0,
        interactive: false,
      }).addTo(group);

      if (isSelected) {
        activeCircle = circle;
      }

      // Label at the north edge of each loop ring
      const northLat = gapFillCenter.lat + rKm / 111.32;
      L.marker([northLat, gapFillCenter.lng], {
        interactive: false,
        icon: L.divIcon({
          className: '',
          iconSize: [58, 20],
          iconAnchor: [29, 10],
          html: `<div style="display:flex;align-items:center;justify-content:center;font-size:11px;font-weight:800;border-radius:999px;padding:1px 7px;white-space:nowrap;box-shadow:0 1px 4px rgba(0,0,0,0.18);${
            isSelected
              ? 'background:#4a6b46;color:#ffffff;'
              : 'background:rgba(255,255,255,0.92);color:#4b5563;border:1px solid #d1d5db;'
          }">~${loopKm} km</div>`,
        }),
      }).addTo(group);
    }

    // If user typed a custom distance not in [2, 5, 10], draw its active ring too
    if (!presetsKm.includes(gapFillRadiusKm)) {
      activeCircle = L.circle([gapFillCenter.lat, gapFillCenter.lng], {
        radius: activeRadiusKm * 1000,
        color: '#4a6b46',
        weight: 2.5,
        fillColor: '#4a6b46',
        fillOpacity: 0.12,
        interactive: false,
      }).addTo(group);
    }

    // Center start pin
    L.circleMarker([gapFillCenter.lat, gapFillCenter.lng], {
      radius: 8,
      color: '#ffffff',
      weight: 3,
      fillColor: '#4a6b46',
      fillOpacity: 1,
      interactive: false,
    }).addTo(group);

    if (activeCircle) {
      map.fitBounds(activeCircle.getBounds(), {
        paddingTopLeft: [40, 40],
        paddingBottomRight: [40, 180],
        maxZoom: 15,
      });
    }
  }, [gapFillCenter, gapFillRadiusKm]);

  return (
    <>
      <div className={`absolute inset-0 z-0 pointer-events-auto map-theme-${mapTheme}`}>
        <div className="w-full h-full" ref={mapRef} id="map-container" />
      </div>
      {liveExplore && (
        <div className="absolute top-3 left-1/2 -translate-x-1/2 z-[1001] pointer-events-auto">
          <div className="flex items-center gap-2 bg-gray-900/90 text-white text-xs font-bold px-3.5 py-2 rounded-full shadow-xl border border-white/15 backdrop-blur-md whitespace-nowrap">
            <span className="w-2.5 h-2.5 rounded-full bg-blue-400 animate-pulse" />
            <span>{t('activities.liveExploreActive')}</span>
            <button
              type="button"
              onClick={() => setLiveExplore(false)}
              className="ml-1 px-2 py-0.5 rounded-full bg-white/15 hover:bg-white/25 text-[11px] font-extrabold cursor-pointer"
            >
              {t('sidebar.actions.stop')}
            </button>
          </div>
        </div>
      )}
      <AlertModal
        isOpen={isAlertOpen}
        title={t('map.areaLimitTitle')}
        message={alertMessage}
        onClose={() => setIsAlertOpen(false)}
      />
    </>
  );
};
