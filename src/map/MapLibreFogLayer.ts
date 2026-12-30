import type { CustomLayerInterface, CustomRenderMethodInput, Map as MLMap } from 'maplibre-gl';
import { haversineMeters } from '../utils/routeTimeline';

export type WebGLFogMode = 'pixel' | 'clouds';

const MAX_SEGMENT_JUMP_METERS = 150;
const SAMPLE_STEP_METERS = 10;
const BLOB_RADIUS_METERS = 30;
const EARTH_CIRCUMFERENCE_M = 40_075_016.686;

const BLOB_VS = `#version 300 es
precision highp float;
uniform mat4 u_matrix;
in vec2 a_corner;
in vec3 a_inst; // x, y (mercator relative to origin), radius (mercator)
out vec2 v_uv;
void main() {
  v_uv = a_corner;
  vec2 p = a_inst.xy + a_corner * a_inst.z;
  gl_Position = u_matrix * vec4(p, 0.0, 1.0);
}`;

const BLOB_FS = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 o;
void main() {
  float d = length(v_uv);
  if (d > 1.0) discard;
  float a = 1.0 - smoothstep(0.42, 1.0, d);
  o = vec4(a, a, a, a);
}`;

const POLY_VS = `#version 300 es
precision highp float;
uniform mat4 u_matrix;
in vec2 a_pos;
void main() {
  gl_Position = u_matrix * vec4(a_pos, 0.0, 1.0);
}`;

const POLY_FS = `#version 300 es
precision highp float;
out vec4 o;
void main() {
  o = vec4(1.0, 1.0, 1.0, 1.0);
}`;

const FOG_VS = `#version 300 es
precision highp float;
uniform mat4 u_matrix;
uniform float u_mpu;
in vec2 a_pos;
out vec2 v_world;
void main() {
  v_world = a_pos * u_mpu;
  gl_Position = u_matrix * vec4(a_pos, 0.0, 1.0);
}`;

const FOG_FS = `#version 300 es
precision highp float;
uniform sampler2D u_mask;
uniform vec2 u_viewport;
uniform float u_time;
uniform float u_opacity;
uniform float u_pixel;
uniform float u_mode; // 0.0 = pixel (Bayer purple RPG), 1.0 = sunlit clouds
uniform vec2 u_seed;
in vec2 v_world;
out vec4 o;

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
    mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x),
    f.y
  );
}
float fbm(vec2 p) {
  float v = 0.0, a = 0.5;
  for (int i = 0; i < 4; i++) {
    v += a * noise(p);
    p = p * 2.03 + vec2(17.1, 9.2);
    a *= 0.5;
  }
  return v;
}
float bayer4(vec2 p) {
  ivec2 q = ivec2(mod(p, 4.0));
  int idx = q.x + q.y * 4;
  float m[16] = float[16](0., 8., 2., 10., 12., 4., 14., 6., 3., 11., 1., 9., 15., 7., 13., 5.);
  return (m[idx] + 0.5) / 16.0;
}

void main() {
  vec2 uv = gl_FragCoord.xy / u_viewport;
  float reveal = texture(u_mask, uv).r;
  float fogAmt = smoothstep(0.08, 0.84, 1.0 - reveal);
  vec2 w = v_world + u_seed;

  if (u_mode < 0.5) {
    // 16-bit Bayer-dithered purple RPG fog (inspired by Desbrava / bike-fog)
    vec2 block = floor(gl_FragCoord.xy / u_pixel);
    float th = bayer4(block);
    float vis = step(th, fogAmt);

    float n = fbm(w / 150.0 + vec2(u_time * 0.018, u_time * 0.007));
    float n2 = fbm(w / 60.0 - vec2(u_time * 0.03, -u_time * 0.01));
    vec3 deep = vec3(0.16, 0.13, 0.31);
    vec3 mid = vec3(0.33, 0.28, 0.58);
    vec3 light = vec3(0.67, 0.62, 0.93);
    float cloud = smoothstep(0.42, 0.78, n * 0.75 + n2 * 0.35);
    vec3 col = mix(deep, mid, smoothstep(0.25, 0.7, n));
    col = mix(col, light, cloud * 0.6);
    col = floor(col * 7.0 + th * 0.95) / 7.0;

    // Subtle twinkling sparkles when zoomed in
    float mpp = length(fwidth(v_world));
    vec2 cell = floor(w / 26.0);
    float h = hash(cell);
    vec2 f = (fract(w / 26.0) - 0.5) * 26.0;
    float twinkle = step(0.955, h) * max(0.0, sin(u_time * 2.6 + h * 60.0));
    float star = twinkle * step(abs(f.x) + abs(f.y), 1.8 * mpp) * step(mpp, 2.5);
    col = mix(col, vec3(1.0, 0.97, 0.86), star);

    float alpha = vis * u_opacity * mix(0.84, 0.94, cloud);
    // Warm golden glow along revealed frontier
    float glow = (1.0 - vis) * smoothstep(0.02, 0.5, fogAmt) * 0.42;
    vec3 glowCol = vec3(1.0, 0.85, 0.5);
    vec3 rgb = col * alpha + glowCol * glow * (1.0 - alpha);
    float a = alpha + glow * (1.0 - alpha);
    o = vec4(rgb, a);
  } else {
    // High-contrast atmospheric Fog of War: deep slate mist over unexplored areas
    // so cleared bright streets/blocks stand out unmistakably at a glance.
    vec2 drift = vec2(u_time * 0.008, u_time * 0.004);
    vec2 warp = vec2(
      fbm(w / 320.0 + drift),
      fbm(w / 320.0 + vec2(5.2, 1.3) - drift * 0.6)
    );
    float n = fbm(w / 240.0 + warp * 0.65 + drift);
    float detail = fbm(w / 95.0 - warp * 0.35);
    float mist = clamp(n * 0.72 + detail * 0.28, 0.0, 1.0);

    vec3 deepMist = vec3(0.208, 0.259, 0.349);   // #354259 (deep twilight slate)
    vec3 lightMist = vec3(0.325, 0.396, 0.510);  // #536582 (soft slate-blue mist)
    vec3 col = mix(deepMist, lightMist, smoothstep(0.25, 0.75, mist));

    // Crisp subtle frontier highlight where cleared territory meets the fog
    float edgeBand = smoothstep(0.02, 0.22, fogAmt) * (1.0 - smoothstep(0.22, 0.68, fogAmt));
    col = mix(col, vec3(0.88, 0.92, 0.98), edgeBand * 0.32);

    float alpha = fogAmt * mix(0.78, 0.86, mist);
    o = vec4(col * alpha, alpha);
  }
}`;

function compileProgram(gl: WebGL2RenderingContext, vs: string, fs: string): WebGLProgram {
  const make = (type: number, src: string) => {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
      throw new Error(`[MapLibreFogLayer] shader error: ${gl.getShaderInfoLog(s)}`);
    }
    return s;
  };
  const prog = gl.createProgram()!;
  gl.attachShader(prog, make(gl.VERTEX_SHADER, vs));
  gl.attachShader(prog, make(gl.FRAGMENT_SHADER, fs));
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    throw new Error(`[MapLibreFogLayer] link error: ${gl.getProgramInfoLog(prog)}`);
  }
  return prog;
}

function lngLatToMerc(lng: number, lat: number): { x: number; y: number } {
  const clamped = Math.max(-85.051129, Math.min(85.051129, lat));
  const sin = Math.sin((clamped * Math.PI) / 180);
  return {
    x: (lng + 180) / 360,
    y: 0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI),
  };
}

function metersPerMercUnit(lat: number): number {
  return EARTH_CIRCUMFERENCE_M * Math.cos((lat * Math.PI) / 180);
}

/** M' = M * T(ox, oy) computed in float64 to preserve street-level precision */
function translatedMatrix(m: ArrayLike<number>, ox: number, oy: number): Float32Array {
  const out = new Float32Array(16);
  for (let i = 0; i < 16; i++) out[i] = m[i];
  for (let r = 0; r < 4; r++) {
    out[12 + r] = m[r] * ox + m[4 + r] * oy + m[12 + r];
  }
  return out;
}

const STRIDE = 3;

/**
 * Simple ear-clipping triangulation for a 2D polygon ring `[lng, lat][]`.
 * Returns flat `[x0, y0, x1, y1, x2, y2, ...]` triangle vertices in Mercator space.
 */
function triangulateMercatorRing(
  ring: [number, number][],
  origin: { x: number; y: number },
): number[] {
  if (ring.length < 3) return [];
  const pts: { x: number; y: number }[] = [];
  const last = ring[ring.length - 1];
  const first = ring[0];
  const limit =
    ring.length > 3 && last[0] === first[0] && last[1] === first[1] ? ring.length - 1 : ring.length;

  for (let i = 0; i < limit; i++) {
    const m = lngLatToMerc(ring[i][0], ring[i][1]);
    pts.push({ x: m.x - origin.x, y: m.y - origin.y });
  }
  if (pts.length < 3) return [];

  // Ensure CCW orientation in Mercator (note: Mercator y increases southward, so check signed area)
  let area2 = 0;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    area2 += pts[j].x * pts[i].y - pts[i].x * pts[j].y;
  }
  if (area2 < 0) pts.reverse();

  const cross = (
    a: { x: number; y: number },
    b: { x: number; y: number },
    c: { x: number; y: number },
  ) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);

  const ptInTri = (
    p: { x: number; y: number },
    a: { x: number; y: number },
    b: { x: number; y: number },
    c: { x: number; y: number },
  ) => cross(a, b, p) >= -1e-12 && cross(b, c, p) >= -1e-12 && cross(c, a, p) >= -1e-12;

  const indices = pts.map((_, i) => i);
  const out: number[] = [];
  let guard = pts.length * pts.length;

  while (indices.length > 3 && guard-- > 0) {
    let clipped = false;
    for (let i = 0; i < indices.length; i++) {
      const i0 = indices[(i - 1 + indices.length) % indices.length];
      const i1 = indices[i];
      const i2 = indices[(i + 1) % indices.length];
      const a = pts[i0],
        b = pts[i1],
        c = pts[i2];
      if (cross(a, b, c) <= 1e-12) continue;

      let hasInside = false;
      for (let j = 0; j < indices.length; j++) {
        const idx = indices[j];
        if (idx === i0 || idx === i1 || idx === i2) continue;
        if (ptInTri(pts[idx], a, b, c)) {
          hasInside = true;
          break;
        }
      }
      if (hasInside) continue;

      out.push(a.x, a.y, b.x, b.y, c.x, c.y);
      indices.splice(i, 1);
      clipped = true;
      break;
    }
    if (!clipped) break;
  }

  if (indices.length === 3) {
    const a = pts[indices[0]],
      b = pts[indices[1]],
      c = pts[indices[2]];
    out.push(a.x, a.y, b.x, b.y, c.x, c.y);
  }
  return out;
}

export class MapLibreFogLayer implements CustomLayerInterface {
  readonly id = 'rotas-gpu-fog';
  readonly type = 'custom' as const;
  readonly renderingMode = '2d' as const;

  mode: WebGLFogMode = 'pixel';
  opacity = 0.88;
  enabled = true;

  private map: MLMap | null = null;
  private gl: WebGL2RenderingContext | null = null;
  private blobProg: WebGLProgram | null = null;
  private polyProg: WebGLProgram | null = null;
  private fogProg: WebGLProgram | null = null;
  private u: Record<string, WebGLUniformLocation | null> = {};
  private blobVao: WebGLVertexArrayObject | null = null;
  private polyVao: WebGLVertexArrayObject | null = null;
  private fogVao: WebGLVertexArrayObject | null = null;
  private instBuf: WebGLBuffer | null = null;
  private polyBuf: WebGLBuffer | null = null;
  private fogBuf: WebGLBuffer | null = null;
  private fbo: WebGLFramebuffer | null = null;
  private tex: WebGLTexture | null = null;
  private fbW = 0;
  private fbH = 0;

  private data = new Float32Array(STRIDE * 4096);
  private count = 0;
  private uploaded = 0;
  private capacityOnGpu = 0;
  private polyData = new Float32Array(0);
  private polyVertCount = 0;
  private polyDirty = false;
  private origin: { x: number; y: number } | null = null;
  private originLat = 41.3874;
  private geojsonData: any = null;
  private liveTrail: { lat: number; lng: number }[] = [];
  private readonly t0 = performance.now();
  private readonly seed: [number, number] = [Math.random() * 5000, Math.random() * 5000];

  constructor(mode: WebGLFogMode = 'pixel') {
    this.mode = mode;
  }

  private now(): number {
    return (performance.now() - this.t0) / 1000;
  }

  setMode(mode: WebGLFogMode): void {
    this.mode = mode;
    this.map?.triggerRepaint();
  }

  setData(geojson: any, liveTrail: { lat: number; lng: number }[] = []): void {
    this.geojsonData = geojson;
    this.liveTrail = liveTrail;
    this.rebuildInstances();
    this.map?.triggerRepaint();
  }

  private pushBlob(
    lng: number,
    lat: number,
    radiusMeters = BLOB_RADIUS_METERS,
    dedupeSet?: Set<string>,
  ): void {
    if (dedupeSet) {
      // ~6 m spatial grid deduplication so repeated walks over the same street stamp once
      const cellKey = `${Math.round(lat * 18_000)},${Math.round(lng * 18_000)}`;
      if (dedupeSet.has(cellKey)) return;
      dedupeSet.add(cellKey);
    }
    const m = lngLatToMerc(lng, lat);
    if (!this.origin) {
      this.origin = { x: m.x, y: m.y };
      this.originLat = lat;
    }
    const rMerc = radiusMeters / Math.max(1, metersPerMercUnit(lat));
    if ((this.count + 1) * STRIDE > this.data.length) {
      const next = new Float32Array(this.data.length * 2);
      next.set(this.data);
      this.data = next;
    }
    const off = this.count * STRIDE;
    this.data[off] = m.x - this.origin.x;
    this.data[off + 1] = m.y - this.origin.y;
    this.data[off + 2] = rMerc;
    this.count++;
  }

  private samplePolyline(coords: [number, number][], dedupeSet?: Set<string>): void {
    if (coords.length === 0) return;
    this.pushBlob(coords[0][0], coords[0][1], BLOB_RADIUS_METERS, dedupeSet);
    for (let i = 1; i < coords.length; i++) {
      const [lng1, lat1] = coords[i - 1];
      const [lng2, lat2] = coords[i];
      const dist = haversineMeters({ lat: lat1, lng: lng1 }, { lat: lat2, lng: lng2 });
      if (dist > MAX_SEGMENT_JUMP_METERS) {
        this.pushBlob(lng2, lat2, BLOB_RADIUS_METERS, dedupeSet);
        continue;
      }
      const steps = Math.max(1, Math.ceil(dist / SAMPLE_STEP_METERS));
      for (let s = 1; s <= steps; s++) {
        const t = s / steps;
        this.pushBlob(
          lng1 + (lng2 - lng1) * t,
          lat1 + (lat2 - lat1) * t,
          BLOB_RADIUS_METERS,
          dedupeSet,
        );
      }
    }
  }

  private rebuildInstances(): void {
    this.count = 0;
    this.uploaded = 0;
    this.origin = null;
    this.polyVertCount = 0;
    const polyCoords: number[] = [];
    const seenBlobCells = new Set<string>();

    const features = this.geojsonData?.features;
    if (Array.isArray(features)) {
      for (const f of features) {
        const geom = f?.geometry;
        if (!geom) continue;
        if (geom.type === 'LineString' && Array.isArray(geom.coordinates)) {
          this.samplePolyline(geom.coordinates, seenBlobCells);
        } else if (geom.type === 'MultiLineString' && Array.isArray(geom.coordinates)) {
          for (const line of geom.coordinates) {
            if (Array.isArray(line)) this.samplePolyline(line, seenBlobCells);
          }
        } else if (geom.type === 'Polygon' && Array.isArray(geom.coordinates?.[0])) {
          const ring = geom.coordinates[0] as [number, number][];
          if (!this.origin && ring.length > 0) {
            this.origin = lngLatToMerc(ring[0][0], ring[0][1]);
            this.originLat = ring[0][1];
          }
          if (this.origin) {
            polyCoords.push(...triangulateMercatorRing(ring, this.origin));
          }
        } else if (geom.type === 'MultiPolygon' && Array.isArray(geom.coordinates)) {
          for (const poly of geom.coordinates) {
            const ring = poly?.[0] as [number, number][] | undefined;
            if (!ring || ring.length === 0) continue;
            if (!this.origin) {
              this.origin = lngLatToMerc(ring[0][0], ring[0][1]);
              this.originLat = ring[0][1];
            }
            if (this.origin) {
              polyCoords.push(...triangulateMercatorRing(ring, this.origin));
            }
          }
        }
      }
    }

    this.polyData = new Float32Array(polyCoords);
    this.polyVertCount = Math.floor(polyCoords.length / 2);
    this.polyDirty = true;

    if (this.liveTrail.length > 0) {
      this.samplePolyline(this.liveTrail.map((p) => [p.lng, p.lat]));
      const last = this.liveTrail[this.liveTrail.length - 1];
      this.pushBlob(last.lng, last.lat, BLOB_RADIUS_METERS * 1.45);
    }

    // Ensure origin exists even with 0 activities so full fog still covers the map
    if (!this.origin && this.map) {
      const c = this.map.getCenter();
      this.origin = lngLatToMerc(c.lng, c.lat);
      this.originLat = c.lat;
    }
  }

  onAdd(map: MLMap, gl: WebGLRenderingContext | WebGL2RenderingContext): void {
    this.map = map;
    if (!('createVertexArray' in gl)) {
      console.warn('[MapLibreFogLayer] WebGL2 is required for GPU fog.');
      return;
    }
    this.gl = gl;

    this.blobProg = compileProgram(gl, BLOB_VS, BLOB_FS);
    this.polyProg = compileProgram(gl, POLY_VS, POLY_FS);
    this.fogProg = compileProgram(gl, FOG_VS, FOG_FS);

    this.u = {
      'blob.u_matrix': gl.getUniformLocation(this.blobProg, 'u_matrix'),
      'poly.u_matrix': gl.getUniformLocation(this.polyProg, 'u_matrix'),
      'fog.u_matrix': gl.getUniformLocation(this.fogProg, 'u_matrix'),
      'fog.u_mpu': gl.getUniformLocation(this.fogProg, 'u_mpu'),
      'fog.u_mask': gl.getUniformLocation(this.fogProg, 'u_mask'),
      'fog.u_viewport': gl.getUniformLocation(this.fogProg, 'u_viewport'),
      'fog.u_time': gl.getUniformLocation(this.fogProg, 'u_time'),
      'fog.u_opacity': gl.getUniformLocation(this.fogProg, 'u_opacity'),
      'fog.u_pixel': gl.getUniformLocation(this.fogProg, 'u_pixel'),
      'fog.u_mode': gl.getUniformLocation(this.fogProg, 'u_mode'),
      'fog.u_seed': gl.getUniformLocation(this.fogProg, 'u_seed'),
    };

    // Blob VAO (instanced quads)
    this.blobVao = gl.createVertexArray()!;
    gl.bindVertexArray(this.blobVao);

    const quadBuf = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
      gl.STATIC_DRAW,
    );
    const aCorner = gl.getAttribLocation(this.blobProg, 'a_corner');
    gl.enableVertexAttribArray(aCorner);
    gl.vertexAttribPointer(aCorner, 2, gl.FLOAT, false, 0, 0);

    this.instBuf = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.instBuf);
    const aInst = gl.getAttribLocation(this.blobProg, 'a_inst');
    gl.enableVertexAttribArray(aInst);
    gl.vertexAttribPointer(aInst, STRIDE, gl.FLOAT, false, STRIDE * 4, 0);
    gl.vertexAttribDivisor(aInst, 1);

    // Poly VAO (completed block triangles)
    this.polyVao = gl.createVertexArray()!;
    gl.bindVertexArray(this.polyVao);
    this.polyBuf = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.polyBuf);
    const aPolyPos = gl.getAttribLocation(this.polyProg, 'a_pos');
    gl.enableVertexAttribArray(aPolyPos);
    gl.vertexAttribPointer(aPolyPos, 2, gl.FLOAT, false, 0, 0);

    // Fog VAO
    this.fogVao = gl.createVertexArray()!;
    gl.bindVertexArray(this.fogVao);
    this.fogBuf = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.fogBuf);
    const aPos = gl.getAttribLocation(this.fogProg, 'a_pos');
    gl.enableVertexAttribArray(aPos);
    gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);

    this.fbo = gl.createFramebuffer()!;
    this.tex = gl.createTexture()!;
    this.fbW = 0;
    this.fbH = 0;
    this.uploaded = 0;
    this.capacityOnGpu = 0;

    if (!this.origin) {
      this.rebuildInstances();
    }
  }

  onRemove(_map: MLMap, gl: WebGLRenderingContext | WebGL2RenderingContext): void {
    if (this.blobProg) gl.deleteProgram(this.blobProg);
    if (this.polyProg) gl.deleteProgram(this.polyProg);
    if (this.fogProg) gl.deleteProgram(this.fogProg);
    if (this.instBuf) gl.deleteBuffer(this.instBuf);
    if (this.polyBuf) gl.deleteBuffer(this.polyBuf);
    if (this.fogBuf) gl.deleteBuffer(this.fogBuf);
    if (this.tex) gl.deleteTexture(this.tex);
    if (this.fbo) gl.deleteFramebuffer(this.fbo);
    this.gl = null;
    this.map = null;
  }

  private ensureTarget(gl: WebGL2RenderingContext): void {
    const w = Math.max(1, Math.floor(gl.drawingBufferWidth / 2));
    const h = Math.max(1, Math.floor(gl.drawingBufferHeight / 2));
    if (w === this.fbW && h === this.fbH) return;
    this.fbW = w;
    this.fbH = h;
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.tex, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  private upload(gl: WebGL2RenderingContext): void {
    if (this.uploaded === this.count || !this.instBuf) return;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.instBuf);
    if (this.capacityOnGpu < this.data.length || this.uploaded === 0) {
      gl.bufferData(gl.ARRAY_BUFFER, this.data, gl.DYNAMIC_DRAW);
      this.capacityOnGpu = this.data.length;
    } else {
      const from = this.uploaded * STRIDE;
      gl.bufferSubData(
        gl.ARRAY_BUFFER,
        from * 4,
        this.data,
        from,
        (this.count - this.uploaded) * STRIDE,
      );
    }
    this.uploaded = this.count;
  }

  prerender(
    glRaw: WebGLRenderingContext | WebGL2RenderingContext,
    args: CustomRenderMethodInput,
  ): void {
    if (!this.enabled || !this.gl || !this.blobProg || !this.blobVao) return;
    const gl = this.gl;
    if (!this.origin && this.map) {
      const c = this.map.getCenter();
      this.origin = lngLatToMerc(c.lng, c.lat);
      this.originLat = c.lat;
    }
    if (!this.origin) return;

    this.ensureTarget(gl);
    this.upload(gl);

    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    gl.viewport(0, 0, this.fbW, this.fbH);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.STENCIL_TEST);
    gl.disable(gl.CULL_FACE);
    gl.colorMask(true, true, true, true);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);

    if (this.count > 0 || this.polyVertCount > 0) {
      gl.enable(gl.BLEND);
      gl.blendEquation(gl.MAX);
      const m = translatedMatrix(
        args.defaultProjectionData.mainMatrix,
        this.origin.x,
        this.origin.y,
      );

      if (this.count > 0) {
        gl.useProgram(this.blobProg);
        gl.uniformMatrix4fv(this.u['blob.u_matrix'], false, m);
        gl.bindVertexArray(this.blobVao);
        gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, this.count);
        gl.bindVertexArray(null);
      }

      if (this.polyVertCount > 0 && this.polyProg && this.polyVao && this.polyBuf) {
        if (this.polyDirty) {
          gl.bindBuffer(gl.ARRAY_BUFFER, this.polyBuf);
          gl.bufferData(gl.ARRAY_BUFFER, this.polyData, gl.DYNAMIC_DRAW);
          this.polyDirty = false;
        }
        gl.useProgram(this.polyProg);
        gl.uniformMatrix4fv(this.u['poly.u_matrix'], false, m);
        gl.bindVertexArray(this.polyVao);
        gl.drawArrays(gl.TRIANGLES, 0, this.polyVertCount);
        gl.bindVertexArray(null);
      }

      gl.blendEquation(gl.FUNC_ADD);
    }

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, glRaw.drawingBufferWidth, glRaw.drawingBufferHeight);
  }

  render(
    _glRaw: WebGLRenderingContext | WebGL2RenderingContext,
    args: CustomRenderMethodInput,
  ): void {
    if (!this.enabled || !this.gl || !this.map || !this.fogProg || !this.fogVao || !this.origin) {
      return;
    }
    const gl = this.gl;
    const o = this.origin;

    const b = this.map.getBounds();
    const toRel = (lng: number, lat: number) => {
      const m = lngLatToMerc(lng, lat);
      return [m.x - o.x, m.y - o.y];
    };
    const [x0, y0] = toRel(b.getWest(), b.getNorth());
    const [x1, y1] = toRel(b.getEast(), b.getSouth());
    const padX = (x1 - x0) * 0.65;
    const padY = (y1 - y0) * 0.65;
    const ax = x0 - padX;
    const bx = x1 + padX;
    const ay = y0 - padY;
    const by = y1 + padY;

    gl.bindBuffer(gl.ARRAY_BUFFER, this.fogBuf);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([ax, ay, bx, ay, ax, by, ax, by, bx, ay, bx, by]),
      gl.DYNAMIC_DRAW,
    );

    gl.useProgram(this.fogProg);
    const m = translatedMatrix(args.defaultProjectionData.mainMatrix, o.x, o.y);
    const ratio = gl.drawingBufferWidth / Math.max(1, this.map.getCanvas().clientWidth);

    gl.uniformMatrix4fv(this.u['fog.u_matrix'], false, m);
    gl.uniform1f(this.u['fog.u_mpu'], metersPerMercUnit(this.originLat));
    gl.uniform2f(this.u['fog.u_viewport'], gl.drawingBufferWidth, gl.drawingBufferHeight);
    gl.uniform1f(this.u['fog.u_time'], this.now());
    gl.uniform1f(this.u['fog.u_opacity'], this.opacity);
    gl.uniform1f(this.u['fog.u_pixel'], Math.max(2, Math.round(3 * ratio)));
    gl.uniform1f(this.u['fog.u_mode'], this.mode === 'pixel' ? 0.0 : 1.0);
    gl.uniform2f(this.u['fog.u_seed'], this.seed[0], this.seed[1]);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.uniform1i(this.u['fog.u_mask'], 0);

    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.STENCIL_TEST);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.bindVertexArray(this.fogVao);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
    gl.bindVertexArray(null);
  }
}
