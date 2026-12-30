import L from 'leaflet';

export interface CloudConfig {
  fogOpacity: number;
  fogBrushMeters: number;
  featherSpread: number;
  cloudScale: number;
  contrast: number;
  lightStrength: number;
  shadowColor: string;
  highlightColor: string;
  minAlpha: number;
}

export const DEFAULT_CLOUD_CONFIG: CloudConfig = {
  fogOpacity: 1,
  fogBrushMeters: 40,
  featherSpread: 1.65,
  cloudScale: 2.2,
  contrast: 1,
  lightStrength: 1.9,
  shadowColor: '#afbed0',
  highlightColor: '#ffffff',
  minAlpha: 0.96,
};

export type FogStyle = 'clouds' | 'pixel';

export interface FogOverlayOptions extends L.LayerOptions, Partial<CloudConfig> {
  padding?: number;
  fogStyle?: FogStyle;
}

/** 4x4 ordered Bayer threshold matrix normalized to (0, 1) for retro pixel-art fog dithering */
const BAYER_4X4 = [
  [1 / 17, 9 / 17, 3 / 17, 11 / 17],
  [13 / 17, 5 / 17, 15 / 17, 7 / 17],
  [4 / 17, 12 / 17, 2 / 17, 10 / 17],
  [16 / 17, 8 / 17, 14 / 17, 6 / 17],
];

const PIXEL_BLOCK_SIZE = 4;

interface IndexedPath {
  points: L.LatLng[];
  bounds: L.LatLngBounds;
}

const MAX_SEGMENT_JUMP_METERS = 150;
const CLOUD_TILE_SIZE = 256;

let cachedFbm: Float32Array | null = null;
let cachedTileKey = '';
let cachedCloudTile: HTMLCanvasElement | null = null;

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean;
  const num = parseInt(full, 16);
  if (Number.isNaN(num)) return [202, 214, 228];
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

function getBaseFbm(): Float32Array {
  if (cachedFbm) return cachedFbm;

  const size = CLOUD_TILE_SIZE;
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

  cachedFbm = fbm;
  return fbm;
}

/**
 * Renders a 100% seamless tileable 256x256 procedural cloud texture using the cached fBm noise
 * and customizable contrast, lighting, colors, and alpha range.
 */
function getCloudTileCanvas(cfg: CloudConfig): HTMLCanvasElement {
  const key = `${cfg.contrast}|${cfg.lightStrength}|${cfg.shadowColor}|${cfg.highlightColor}|${cfg.minAlpha}`;
  if (cachedCloudTile && cachedTileKey === key) return cachedCloudTile;

  const size = CLOUD_TILE_SIZE;
  const fbm = getBaseFbm();
  const canvas = cachedCloudTile || document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const data = img.data;

  const [sr, sg, sb] = hexToRgb(cfg.shadowColor);
  const [hr, hg, hb] = hexToRgb(cfg.highlightColor);
  const minA = Math.max(0.05, Math.min(1, cfg.minAlpha));
  const maxA = Math.min(1, minA + (1 - minA) * 0.85 + 0.1);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const v = fbm[y * size + x];
      const sx = (x - 4 + size) % size;
      const sy = (y - 4 + size) % size;
      const light = Math.max(-0.25, Math.min(0.25, (v - fbm[sy * size + sx]) * cfg.lightStrength));

      const centered = (v - 0.5) * cfg.contrast + 0.5;
      const puff = Math.max(0, Math.min(1, (centered - 0.25) / 0.55 + light));

      const r = Math.round(sr + puff * (hr - sr));
      const g = Math.round(sg + puff * (hg - sg));
      const b = Math.round(sb + puff * (hb - sb));
      const alpha = Math.round((minA + Math.max(0, Math.min(1, centered)) * (maxA - minA)) * 255);

      const idx = (y * size + x) * 4;
      data[idx] = Math.max(0, Math.min(255, r));
      data[idx + 1] = Math.max(0, Math.min(255, g));
      data[idx + 2] = Math.max(0, Math.min(255, b));
      data[idx + 3] = Math.max(0, Math.min(255, alpha));
    }
  }

  ctx.putImageData(img, 0, 0);
  cachedCloudTile = canvas;
  cachedTileKey = key;
  return canvas;
}

export const FogOverlayLayer = L.Layer.extend({
  options: {
    padding: 0.4,
    fogStyle: 'clouds' as FogStyle,
    ...DEFAULT_CLOUD_CONFIG,
  },

  initialize: function (geojsonData: any, options?: FogOverlayOptions) {
    this._geojsonData = geojsonData;
    this._paths = [] as IndexedPath[];
    this._liveTrail = [] as L.LatLng[];
    L.setOptions(this, options);
    this._preprocessPaths();
  },

  _refreshPattern: function () {
    if (!this._ctx) return;
    const cfg: CloudConfig = {
      fogOpacity: this.options.fogOpacity ?? DEFAULT_CLOUD_CONFIG.fogOpacity,
      fogBrushMeters: this.options.fogBrushMeters ?? DEFAULT_CLOUD_CONFIG.fogBrushMeters,
      featherSpread: this.options.featherSpread ?? DEFAULT_CLOUD_CONFIG.featherSpread,
      cloudScale: this.options.cloudScale ?? DEFAULT_CLOUD_CONFIG.cloudScale,
      contrast: this.options.contrast ?? DEFAULT_CLOUD_CONFIG.contrast,
      lightStrength: this.options.lightStrength ?? DEFAULT_CLOUD_CONFIG.lightStrength,
      shadowColor: this.options.shadowColor ?? DEFAULT_CLOUD_CONFIG.shadowColor,
      highlightColor: this.options.highlightColor ?? DEFAULT_CLOUD_CONFIG.highlightColor,
      minAlpha: this.options.minAlpha ?? DEFAULT_CLOUD_CONFIG.minAlpha,
    };
    const pattern = this._ctx.createPattern(getCloudTileCanvas(cfg), 'repeat');
    if (pattern && typeof pattern.setTransform === 'function' && typeof DOMMatrix !== 'undefined') {
      pattern.setTransform(new DOMMatrix().scale(cfg.cloudScale));
    }
    this._cloudPattern = pattern;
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
    this._refreshPattern();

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
    const brushMeters = this.options.fogBrushMeters ?? DEFAULT_CLOUD_CONFIG.fogBrushMeters;
    return Math.max(4, Math.min(64, brushMeters / Math.max(0.1, metersPerPixel)));
  },

  _redraw: function () {
    const ctx = this._ctx;
    const bounds = this._bounds;
    if (!bounds) return;

    if (this.options.fogStyle === 'pixel') {
      this._redrawPixelFog();
      return;
    }

    const min = bounds.min!;
    const bSize = bounds.getSize();

    ctx.clearRect(min.x, min.y, bSize.x, bSize.y);
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = this.options.fogOpacity ?? DEFAULT_CLOUD_CONFIG.fogOpacity;
    ctx.fillStyle = this._cloudPattern || '#e2e8f0';
    ctx.fillRect(min.x, min.y, bSize.x, bSize.y);

    const hasPaths = this._paths.length > 0;
    const hasLive = this._liveTrail.length > 0;
    if (!hasPaths && !hasLive) return;

    const brushPx = this._computeBrushPx();
    const spread = Math.max(1, this.options.featherSpread ?? DEFAULT_CLOUD_CONFIG.featherSpread);
    const midMult = 1 + (spread - 1) * 0.48;
    const viewGeoBounds = this._map.getBounds().pad(this.options.padding + 0.1);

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

    ctx.globalCompositeOperation = 'destination-out';
    ctx.strokeStyle = 'rgba(0,0,0,1)';
    ctx.fillStyle = 'rgba(0,0,0,1)';
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';

    const featherPasses =
      spread <= 1.02
        ? [{ widthMult: 1.0, alpha: 1.0 }]
        : [
            { widthMult: spread, alpha: 0.26 },
            { widthMult: midMult, alpha: 0.52 },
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

  /**
   * Renders a retro pixel-art deep indigo-purple Fog of War with world-locked 4x4 Bayer
   * ordered dithering along cleared edges so the map underneath stays faintly visible in the fog.
   */
  _redrawPixelFog: function () {
    const ctx = this._ctx as CanvasRenderingContext2D;
    const bounds = this._bounds as L.Bounds;
    const min = bounds.min!;
    const bSize = bounds.getSize();

    const block = PIXEL_BLOCK_SIZE;
    const lowW = Math.max(1, Math.ceil(bSize.x / block));
    const lowH = Math.max(1, Math.ceil(bSize.y / block));

    if (!this._pixelCanvas) {
      this._pixelCanvas = document.createElement('canvas');
      this._pixelCtx = this._pixelCanvas.getContext('2d', { willReadFrequently: true })!;
    }
    const pCanvas = this._pixelCanvas as HTMLCanvasElement;
    const pCtx = this._pixelCtx as CanvasRenderingContext2D;

    if (pCanvas.width !== lowW || pCanvas.height !== lowH) {
      pCanvas.width = lowW;
      pCanvas.height = lowH;
    }

    // 1. Build low-res fog mask (alpha 255 = full fog, 0 = cleared, intermediate = dither band)
    pCtx.globalCompositeOperation = 'source-over';
    pCtx.globalAlpha = 1;
    pCtx.fillStyle = '#ffffff';
    pCtx.fillRect(0, 0, lowW, lowH);

    const hasPaths = this._paths.length > 0;
    const hasLive = this._liveTrail.length > 0;

    if (hasPaths || hasLive) {
      const brushPx = this._computeBrushPx() / block;
      const viewGeoBounds = this._map.getBounds().pad(this.options.padding + 0.1);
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

      pCtx.globalCompositeOperation = 'destination-out';
      pCtx.strokeStyle = 'rgba(0,0,0,1)';
      pCtx.fillStyle = 'rgba(0,0,0,1)';
      pCtx.lineJoin = 'round';
      pCtx.lineCap = 'round';

      // Multi-ring soft gradient so Bayer dithering produces a rich chunky retro edge
      const passes = [
        { widthMult: 2.0, alpha: 0.22 },
        { widthMult: 1.65, alpha: 0.34 },
        { widthMult: 1.32, alpha: 0.52 },
        { widthMult: 1.0, alpha: 1.0 },
      ];

      if (visiblePaths.length > 0) {
        pCtx.beginPath();
        for (const pts of visiblePaths) {
          if (pts.length === 0) continue;
          let prevLL = pts[0];
          let pt = this._map.latLngToLayerPoint(prevLL);
          pCtx.moveTo((pt.x - min.x) / block, (pt.y - min.y) / block);

          for (let i = 1; i < pts.length; i++) {
            const currLL = pts[i];
            const currPt = this._map.latLngToLayerPoint(currLL);
            const lx = (currPt.x - min.x) / block;
            const ly = (currPt.y - min.y) / block;
            if (prevLL.distanceTo(currLL) > MAX_SEGMENT_JUMP_METERS) {
              pCtx.moveTo(lx, ly);
            } else {
              pCtx.lineTo(lx, ly);
            }
            prevLL = currLL;
          }
        }
        for (const pass of passes) {
          pCtx.globalAlpha = pass.alpha;
          pCtx.lineWidth = Math.max(1.5, brushPx * pass.widthMult);
          pCtx.stroke();
        }
      }

      if (hasLive) {
        const lastPt = this._map.latLngToLayerPoint(this._liveTrail[this._liveTrail.length - 1]);
        const lx = (lastPt.x - min.x) / block;
        const ly = (lastPt.y - min.y) / block;
        const baseR = Math.max(brushPx * 0.9, 4);
        for (const pass of passes) {
          pCtx.globalAlpha = pass.alpha;
          pCtx.beginPath();
          pCtx.arc(lx, ly, baseR * pass.widthMult, 0, Math.PI * 2);
          pCtx.fill();
        }
      }
    }

    // 2. Apply world-locked 4x4 Bayer dithering + retro indigo-purple checkerboard texture
    const img = pCtx.getImageData(0, 0, lowW, lowH);
    const data = img.data;
    const worldOffsetX = Math.floor(min.x / block);
    const worldOffsetY = Math.floor(min.y / block);

    for (let y = 0; y < lowH; y++) {
      const wy = y + worldOffsetY;
      const bayerRow = BAYER_4X4[((wy % 4) + 4) % 4];
      const rowOffset = y * lowW * 4;

      for (let x = 0; x < lowW; x++) {
        const idx = rowOffset + x * 4;
        const mask = data[idx + 3] / 255;

        if (mask <= 0.02) {
          data[idx + 3] = 0;
          continue;
        }

        const wx = x + worldOffsetX;
        const threshold = bayerRow[((wx % 4) + 4) % 4];

        if (mask > threshold) {
          // Subtle 2x2 retro purple checkerboard texture (lets unexplored roads show faintly underneath)
          const checker = ((wx & 1) ^ (wy & 1)) === 0;
          data[idx] = checker ? 52 : 66; // R (#342754 / #423368)
          data[idx + 1] = checker ? 39 : 51; // G
          data[idx + 2] = checker ? 84 : 104; // B
          data[idx + 3] = 216; // ~85% opacity so buildings/roads faintly show through
        } else {
          data[idx + 3] = 0;
        }
      }
    }

    pCtx.putImageData(img, 0, 0);

    // 3. Blit onto the main Leaflet canvas with nearest-neighbor scaling for razor-sharp pixels
    ctx.clearRect(min.x, min.y, bSize.x, bSize.y);
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(pCanvas, 0, 0, lowW, lowH, min.x, min.y, lowW * block, lowH * block);
    ctx.imageSmoothingEnabled = true;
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
    this._refreshPattern();
    if (this._map) this._redraw();
  },
});
