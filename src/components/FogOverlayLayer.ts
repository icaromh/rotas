import L from 'leaflet';

export interface FogOverlayOptions extends L.LayerOptions {
  fogOpacity?: number;
  fogBrushMeters?: number;
  padding?: number;
}

interface IndexedPath {
  points: L.LatLng[];
  bounds: L.LatLngBounds;
}

const MAX_SEGMENT_JUMP_METERS = 150;
const CLOUD_TILE_SIZE = 256;

let cachedCloudTile: HTMLCanvasElement | null = null;

/**
 * Generates a 100% seamless, tileable 256x256 procedural cloud texture using periodic
 * multi-octave fBm value noise with subtle sunlit top-left highlights and cool sky-slate shadows.
 * Computed once and cached in memory (~5 ms).
 */
function getCloudTileCanvas(): HTMLCanvasElement {
  if (cachedCloudTile) return cachedCloudTile;

  const size = CLOUD_TILE_SIZE;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const data = img.data;

  // Deterministic periodic hash in [0, 1]
  const hash2D = (ix: number, iy: number, period: number, seed: number) => {
    const x = ((ix % period) + period) % period;
    const y = ((iy % period) + period) % period;
    let h = (x * 374761393 + y * 668265263 + seed * 1442695041) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
  };

  const smooth = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);

  const periodicNoise = (x: number, y: number, period: number, seed: number) => {
    const fx = (x / size) * period;
    const fy = (y / size) * period;
    const ix = Math.floor(fx);
    const iy = Math.floor(fy);
    const tx = smooth(fx - ix);
    const ty = smooth(fy - iy);

    const n00 = hash2D(ix, iy, period, seed);
    const n10 = hash2D(ix + 1, iy, period, seed);
    const n01 = hash2D(ix, iy + 1, period, seed);
    const n11 = hash2D(ix + 1, iy + 1, period, seed);

    const nx0 = n00 + (n10 - n00) * tx;
    const nx1 = n01 + (n11 - n01) * tx;
    return nx0 + (nx1 - nx0) * ty;
  };

  const fbm = new Float32Array(size * size);
  const octaves = [
    { period: 4, amp: 0.48, seed: 11 },
    { period: 8, amp: 0.26, seed: 29 },
    { period: 16, amp: 0.14, seed: 53 },
    { period: 32, amp: 0.08, seed: 97 },
    { period: 64, amp: 0.04, seed: 131 },
  ];

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let v = 0;
      for (const o of octaves) {
        v += periodicNoise(x, y, o.period, o.seed) * o.amp;
      }
      fbm[y * size + x] = v;
    }
  }

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const v = fbm[y * size + x];
      // Subtle top-left directional sunlight shading for fluffy 3D cloud puffs
      const sx = (x - 4 + size) % size;
      const sy = (y - 4 + size) % size;
      const light = Math.max(-0.18, Math.min(0.18, (v - fbm[sy * size + sx]) * 1.4));

      // Blend from soft cool sky-slate (#c8d6e5) in cloud troughs to bright sunlit white (#ffffff)
      const puff = Math.max(0, Math.min(1, (v - 0.25) / 0.55 + light));
      const r = Math.round(202 + puff * 53);
      const g = Math.round(214 + puff * 41);
      const b = Math.round(228 + puff * 27);
      // Thicker cloud puffs are more opaque; thin wisps are slightly translucent
      const alpha = Math.round((0.78 + Math.max(0, Math.min(1, v)) * 0.18) * 255);

      const idx = (y * size + x) * 4;
      data[idx] = Math.min(255, r);
      data[idx + 1] = Math.min(255, g);
      data[idx + 2] = Math.min(255, b);
      data[idx + 3] = Math.min(255, alpha);
    }
  }

  ctx.putImageData(img, 0, 0);
  cachedCloudTile = canvas;
  return canvas;
}

/**
 * FogOverlayLayer — Mobile-optimized Leaflet Cloud "Fog of War" canvas layer.
 *
 * Optimizations for mobile phones (iOS Safari / Android Chrome):
 *  - Seamless 256x256 procedural cloud pattern tiled in world/layer coordinates via `createPattern`.
 *  - Multi-pass soft feathered `destination-out` cutouts (fast on iOS Safari, no slow blur filters).
 *  - Mirrors L.Renderer's zoom-animation pipeline (CSS transform during zoom, single redraw on moveend).
 *  - Per-activity L.LatLngBounds viewport culling + 2x capped DPR + >150m GPS jump breaking.
 */
export const FogOverlayLayer = L.Layer.extend({
  options: {
    padding: 0.4,
    fogOpacity: 0.92,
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
    this._cloudPattern = this._ctx.createPattern(getCloudTileCanvas(), 'repeat');

    const pane = this.getPane();
    if (pane) pane.appendChild(this._canvas);

    map.on('zoomanim', this._onAnimZoom, this);
    map.on('zoom', this._onZoom, this);
    map.on('move', this._onMove, this);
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
    map.off('move', this._onMove, this);
    map.off('moveend', this._update, this);
    map.off('resize', this._update, this);
    return this;
  },

  /**
   * During continuous pan/scroll: keep 0-cost panning while inside the pre-padded cloud
   * buffer, and synchronously re-center & redraw the cloud canvas BEFORE the viewport edge
   * ever exposes uncovered map tiles.
   */
  _onMove: function () {
    if (!this._map || !this._bounds || (this._map as any)._animatingZoom) return;
    const size = this._map.getSize();
    const viewMin = this._map.containerPointToLayerPoint(L.point(0, 0));
    const viewMax = this._map.containerPointToLayerPoint(size);
    const margin = 24;
    if (
      viewMin.x < this._bounds.min!.x + margin ||
      viewMin.y < this._bounds.min!.y + margin ||
      viewMax.x > this._bounds.max!.x - margin ||
      viewMax.y > this._bounds.max!.y - margin
    ) {
      this._update();
    }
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

    // 1. Clear canvas & fill with seamless tiled cloud layer
    ctx.clearRect(min.x, min.y, bSize.x, bSize.y);
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = this.options.fogOpacity ?? 0.92;
    ctx.fillStyle = this._cloudPattern || '#e2e8f0';
    ctx.fillRect(min.x, min.y, bSize.x, bSize.y);

    const hasPaths = this._paths.length > 0;
    const hasLive = this._liveTrail.length > 0;
    if (!hasPaths && !hasLive) return;

    const brushPx = this._computeBrushPx();
    const viewGeoBounds = this._map.getBounds().pad(this.options.padding + 0.1);

    // Collect visible paths once for multi-pass soft feathering
    const visiblePaths: L.LatLng[][] = [];
    if (hasPaths) {
      for (const item of this._paths as IndexedPath[]) {
        if (!viewGeoBounds.intersects(item.bounds)) continue;
        visiblePaths.push(item.points);
      }
    }
    if (hasLive && this._liveTrail.length >= 2) {
      visiblePaths.push(this._liveTrail);
    }

    const traceAllPaths = () => {
      ctx.beginPath();
      for (const pts of visiblePaths) {
        if (pts.length === 0) continue;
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
      }
    };

    // 2. Multi-pass soft feathered cutouts so clouds gently part around explored streets
    ctx.globalCompositeOperation = 'destination-out';
    ctx.strokeStyle = 'rgba(0,0,0,1)';
    ctx.fillStyle = 'rgba(0,0,0,1)';
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';

    const featherPasses = [
      { widthMult: 1.75, alpha: 0.26 },
      { widthMult: 1.35, alpha: 0.52 },
      { widthMult: 1.0, alpha: 1.0 },
    ];

    if (visiblePaths.length > 0) {
      traceAllPaths();
      for (const pass of featherPasses) {
        ctx.globalAlpha = pass.alpha;
        ctx.lineWidth = brushPx * pass.widthMult;
        ctx.stroke();
      }
    }

    if (hasLive) {
      const lastPt = this._map.latLngToLayerPoint(this._liveTrail[this._liveTrail.length - 1]);
      const baseR = Math.max(brushPx * 0.85, 12);
      for (const pass of featherPasses) {
        ctx.globalAlpha = pass.alpha;
        ctx.beginPath();
        ctx.arc(lastPt.x, lastPt.y, baseR * pass.widthMult, 0, Math.PI * 2);
        ctx.fill();
      }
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
