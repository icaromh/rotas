import L from 'leaflet';

export interface FogOverlayOptions extends L.LayerOptions {
  fogColor?: string;
  fogOpacity?: number;
  fogBrushMeters?: number;
  padding?: number;
}

interface IndexedPath {
  points: L.LatLng[];
  bounds: L.LatLngBounds;
}

const MAX_SEGMENT_JUMP_METERS = 150;

/**
 * FogOverlayLayer — Mobile-optimized Leaflet "Fog of War" canvas layer.
 *
 * Optimizations for mobile phones (iOS Safari / Android Chrome):
 *  - Mirrors L.Renderer's zoom-animation pipeline (CSS transform during zoom, single redraw on moveend).
 *  - Per-activity L.LatLngBounds viewport culling (skips tracks outside the visible screen).
 *  - Caps canvas DPR to 2x so 3x Retina iPhones stay smooth without memory spikes.
 *  - Breaks strokes on >150m GPS pauses/jumps so pocket-locks never carve fake lines.
 *  - Supports an ephemeral live GPS trail (`setLiveTrail`) without recording/saving workouts.
 */
export const FogOverlayLayer = L.Layer.extend({
  options: {
    padding: 0.1,
    fogColor: '#000000',
    fogOpacity: 0.8,
    fogBrushMeters: 38,
  },

  initialize: function (geojsonData: any, options?: FogOverlayOptions) {
    this._geojsonData = geojsonData;
    this._paths = [] as IndexedPath[];
    this._liveTrail = [] as L.LatLng[];
    L.setOptions(this, options);
    this._preprocessPaths();
  },

  _preprocessPaths: function () {
    this._paths = [];
    if (!this._geojsonData?.features) return;

    const addLine = (coords: number[][]) => {
      if (!Array.isArray(coords) || coords.length === 0) return;
      const points = coords.map((c) => L.latLng(c[1], c[0]));
      const bounds = L.latLngBounds(points);
      if (bounds.isValid()) {
        this._paths.push({ points, bounds });
      }
    };

    for (const feature of this._geojsonData.features) {
      const geom = feature?.geometry;
      if (!geom) continue;
      if (geom.type === 'LineString') {
        addLine(geom.coordinates);
      } else if (geom.type === 'MultiLineString' && Array.isArray(geom.coordinates)) {
        for (const line of geom.coordinates) {
          addLine(line);
        }
      }
    }
  },

  onAdd: function (map: L.Map) {
    this._map = map;

    this._canvas = document.createElement('canvas');
    this._canvas.style.pointerEvents = 'none';
    this._ctx = this._canvas.getContext('2d')!;

    const pane = this.getPane();
    if (pane) pane.appendChild(this._canvas);

    map.on('zoomanim', this._onAnimZoom, this);
    map.on('zoom', this._onZoom, this);
    map.on('moveend', this._update, this);
    map.on('resize', this._update, this);

    this._update();
    return this;
  },

  onRemove: function (map: L.Map) {
    if (this._canvas?.parentNode) {
      this._canvas.parentNode.removeChild(this._canvas);
    }
    map.off('zoomanim', this._onAnimZoom, this);
    map.off('zoom', this._onZoom, this);
    map.off('moveend', this._update, this);
    map.off('resize', this._update, this);
    return this;
  },

  _onAnimZoom: function (ev: any) {
    this._updateTransform(ev.center, ev.zoom);
  },

  _onZoom: function () {
    this._updateTransform(this._map.getCenter(), this._map.getZoom());
  },

  _updateTransform: function (center: L.LatLng, zoom: number) {
    if (!this._center || this._zoom === undefined) return;
    const scale = this._map.getZoomScale(zoom, this._zoom);
    const viewHalf = this._map.getSize().multiplyBy(0.5 + this.options.padding);
    const currentCenterPoint = this._map.project(this._center, zoom);
    const topLeftOffset = viewHalf
      .multiplyBy(-1)
      .add(currentCenterPoint)
      .subtract((this._map as any)._getNewPixelOrigin(center, zoom));

    if (L.Browser.any3d) {
      L.DomUtil.setTransform(this._canvas, topLeftOffset, scale);
    } else {
      L.DomUtil.setPosition(this._canvas, topLeftOffset);
    }
  },

  _update: function () {
    if (!this._map) return;
    if ((this._map as any)._animatingZoom && this._bounds) return;

    const p = this.options.padding;
    const size = this._map.getSize();
    const min = this._map.containerPointToLayerPoint(size.multiplyBy(-p)).round();
    const bounds = new L.Bounds(min, min.add(size.multiplyBy(1 + p * 2)).round());

    this._bounds = bounds;
    this._center = this._map.getCenter();
    this._zoom = this._map.getZoom();

    const bSize = bounds.getSize();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    L.DomUtil.setPosition(this._canvas, bounds.min!);

    this._canvas.width = Math.round(dpr * bSize.x);
    this._canvas.height = Math.round(dpr * bSize.y);
    this._canvas.style.width = bSize.x + 'px';
    this._canvas.style.height = bSize.y + 'px';

    const ctx = this._ctx;
    ctx.setTransform(dpr, 0, 0, dpr, -dpr * bounds.min!.x, -dpr * bounds.min!.y);

    this._redraw();
  },

  _computeBrushPx: function (): number {
    const centerLat = this._center ? this._center.lat : 41.38;
    const zoom = this._zoom ?? 15;
    const metersPerPixel =
      (156543.03392 * Math.cos((centerLat * Math.PI) / 180)) / Math.pow(2, zoom);
    const brushMeters = this.options.fogBrushMeters ?? 38;
    return Math.max(4, Math.min(48, brushMeters / Math.max(0.1, metersPerPixel)));
  },

  _redraw: function () {
    const ctx = this._ctx;
    const bounds = this._bounds;
    if (!bounds) return;

    const min = bounds.min!;
    const bSize = bounds.getSize();

    // 1. Fill game-style dark fog veil
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = this.options.fogColor;
    ctx.globalAlpha = this.options.fogOpacity;
    ctx.fillRect(min.x, min.y, bSize.x, bSize.y);

    const hasPaths = this._paths.length > 0;
    const hasLive = this._liveTrail.length > 0;
    if (!hasPaths && !hasLive) return;

    const brushPx = this._computeBrushPx();
    const viewGeoBounds = this._map.getBounds().pad(this.options.padding + 0.1);

    // 2. Punch out explored paths & live GPS trail
    ctx.globalCompositeOperation = 'destination-out';
    ctx.globalAlpha = 1;
    ctx.strokeStyle = 'rgba(0,0,0,1)';
    ctx.fillStyle = 'rgba(0,0,0,1)';
    ctx.lineWidth = brushPx;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';

    const strokePoints = (pts: L.LatLng[]) => {
      if (pts.length === 0) return;
      let prevLL = pts[0];
      let pt = this._map.latLngToLayerPoint(prevLL);
      ctx.moveTo(pt.x, pt.y);

      for (let i = 1; i < pts.length; i++) {
        const currLL = pts[i];
        const currPt = this._map.latLngToLayerPoint(currLL);
        if (prevLL.distanceTo(currLL) > MAX_SEGMENT_JUMP_METERS) {
          ctx.moveTo(currPt.x, currPt.y);
        } else {
          ctx.lineTo(currPt.x, currPt.y);
        }
        prevLL = currLL;
      }
    };

    if (hasPaths) {
      ctx.beginPath();
      for (const item of this._paths as IndexedPath[]) {
        // Viewport bbox culling for mobile performance
        if (!viewGeoBounds.intersects(item.bounds)) continue;
        strokePoints(item.points);
      }
      ctx.stroke();
    }

    if (hasLive) {
      if (this._liveTrail.length >= 2) {
        ctx.beginPath();
        strokePoints(this._liveTrail);
        ctx.stroke();
      }
      const lastPt = this._map.latLngToLayerPoint(this._liveTrail[this._liveTrail.length - 1]);
      ctx.beginPath();
      ctx.arc(lastPt.x, lastPt.y, Math.max(brushPx * 0.85, 12), 0, Math.PI * 2);
      ctx.fill();
    }
  },

  setGeoJSON: function (geojsonData: any) {
    this._geojsonData = geojsonData;
    this._preprocessPaths();
    if (this._map) this._update();
  },

  setLiveTrail: function (trail: { lat: number; lng: number }[]) {
    this._liveTrail = trail.map((p) => L.latLng(p.lat, p.lng));
    if (this._map) this._update();
  },

  setOptions: function (options: FogOverlayOptions) {
    L.setOptions(this, options);
    if (this._map) this._update();
  },
});
