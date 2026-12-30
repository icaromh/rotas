import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { COLORS, type BboxTuple, type PolygonGeometry } from '@rotas/core';

type ShareTheme = 'paper' | 'dark';

export interface WebShareCityInput {
  divisionName: string;
  countryFlag: string;
  countryName: string;
  coveredMeters: number;
  totalMeters: number;
  explorerLevel: number;
  geometry?: PolygonGeometry;
  bbox?: BboxTuple;
  coveredSegments?: [[number, number], [number, number]][];
  uncoveredSegments?: [[number, number], [number, number]][];
}

interface Props {
  city: WebShareCityInput;
  onClose: () => void;
}

const CARD_W = 1080;
const CARD_H = 1920;

function extractRings(geometry?: PolygonGeometry): [number, number][][] {
  if (!geometry) return [];
  if (geometry.type === 'Polygon') {
    return (geometry.coordinates as [number, number][][]) || [];
  }
  const out: [number, number][][] = [];
  for (const poly of (geometry.coordinates as [number, number][][][]) || []) {
    for (const ring of poly) out.push(ring);
  }
  return out;
}

function drawCityShareCard(
  canvas: HTMLCanvasElement,
  city: WebShareCityInput,
  theme: ShareTheme,
  labels: { streetsExplored: string; explorerLevel: string; tagline: string },
): void {
  canvas.width = CARD_W;
  canvas.height = CARD_H;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const isDark = theme === 'dark';
  const bg = isDark ? COLORS.bgInk : COLORS.bgCanvas;
  const cardBg = isDark ? '#24231F' : COLORS.bgSurface;
  const ink = isDark ? '#F7F4EE' : COLORS.textPrimary;
  const subInk = isDark ? '#B3AEA4' : COLORS.textSecondary;
  const border = isDark ? '#383630' : COLORS.borderSubtle;
  const unvisitedColor = isDark ? 'rgba(255,255,255,0.14)' : 'rgba(28,27,24,0.13)';
  const exploredColor = isDark ? '#5CB874' : COLORS.brandPrimary;

  // Background
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, CARD_W, CARD_H);

  // Subtle decorative border
  ctx.strokeStyle = border;
  ctx.lineWidth = 4;
  ctx.strokeRect(42, 42, CARD_W - 84, CARD_H - 84);

  // Header text
  ctx.fillStyle = subInk;
  ctx.font = '700 34px system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'left';
  const subtitle = city.countryName ? `${city.countryFlag}  ${city.countryName.toUpperCase()}` : '';
  if (subtitle) ctx.fillText(subtitle, 96, 155);

  ctx.fillStyle = ink;
  ctx.font = '800 78px system-ui, -apple-system, sans-serif';
  ctx.fillText(city.divisionName, 96, 250, CARD_W - 192);

  // Map frame
  const mapX = 84;
  const mapY = 310;
  const mapW = CARD_W - 168;
  const mapH = 1040;

  ctx.fillStyle = cardBg;
  ctx.beginPath();
  ctx.roundRect(mapX, mapY, mapW, mapH, 40);
  ctx.fill();
  ctx.strokeStyle = border;
  ctx.lineWidth = 3;
  ctx.stroke();

  // Compute projection from bbox or rings
  const rings = extractRings(city.geometry);
  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLng = Infinity;
  let maxLng = -Infinity;

  if (city.bbox) {
    [minLat, minLng, maxLat, maxLng] = city.bbox;
  } else {
    for (const ring of rings) {
      for (const [lng, lat] of ring) {
        if (lat < minLat) minLat = lat;
        if (lat > maxLat) maxLat = lat;
        if (lng < minLng) minLng = lng;
        if (lng > maxLng) maxLng = lng;
      }
    }
  }

  if (Number.isFinite(minLat) && maxLat > minLat && maxLng > minLng) {
    const midLatRad = ((minLat + maxLat) * 0.5 * Math.PI) / 180;
    const cosLat = Math.max(0.2, Math.cos(midLatRad));
    const spanX = (maxLng - minLng) * cosLat;
    const spanY = maxLat - minLat;
    const pad = 64;
    const innerW = mapW - pad * 2;
    const innerH = mapH - pad * 2;
    const scale = Math.min(innerW / spanX, innerH / spanY);
    const offsetX = mapX + pad + (innerW - spanX * scale) * 0.5;
    const offsetY = mapY + pad + (innerH - spanY * scale) * 0.5;

    const project = (lat: number, lng: number): [number, number] => [
      offsetX + (lng - minLng) * cosLat * scale,
      offsetY + (maxLat - lat) * scale,
    ];

    ctx.save();
    // Clip to city boundary polygon when available
    if (rings.length > 0) {
      ctx.beginPath();
      for (const ring of rings) {
        if (ring.length < 2) continue;
        const [sx, sy] = project(ring[0][1], ring[0][0]);
        ctx.moveTo(sx, sy);
        for (let i = 1; i < ring.length; i++) {
          const [px, py] = project(ring[i][1], ring[i][0]);
          ctx.lineTo(px, py);
        }
        ctx.closePath();
      }
      ctx.clip();
    }

    // Draw unvisited street network (capped to keep render < 30ms)
    const uncovered = city.uncoveredSegments ?? [];
    if (uncovered.length > 0) {
      ctx.strokeStyle = unvisitedColor;
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      const step = uncovered.length > 18_000 ? Math.ceil(uncovered.length / 18_000) : 1;
      for (let i = 0; i < uncovered.length; i += step) {
        const [a, b] = uncovered[i];
        const [x1, y1] = project(a[0], a[1]);
        const [x2, y2] = project(b[0], b[1]);
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
      }
      ctx.stroke();
    }

    // Draw explored streets in lush green
    const covered = city.coveredSegments ?? [];
    if (covered.length > 0) {
      ctx.strokeStyle = exploredColor;
      ctx.lineWidth = 4.6;
      ctx.lineCap = 'round';
      ctx.beginPath();
      const step = covered.length > 18_000 ? Math.ceil(covered.length / 18_000) : 1;
      for (let i = 0; i < covered.length; i += step) {
        const [a, b] = covered[i];
        const [x1, y1] = project(a[0], a[1]);
        const [x2, y2] = project(b[0], b[1]);
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
      }
      ctx.stroke();
    }
    ctx.restore();

    // Draw crisp gold city boundary outline
    if (rings.length > 0) {
      ctx.strokeStyle = COLORS.rewardGold;
      ctx.lineWidth = 5;
      ctx.beginPath();
      for (const ring of rings) {
        if (ring.length < 2) continue;
        const [sx, sy] = project(ring[0][1], ring[0][0]);
        ctx.moveTo(sx, sy);
        for (let i = 1; i < ring.length; i++) {
          const [px, py] = project(ring[i][1], ring[i][0]);
          ctx.lineTo(px, py);
        }
        ctx.closePath();
      }
      ctx.stroke();
    }
  }

  // Stats card footer
  const pct = city.totalMeters > 0 ? (city.coveredMeters / city.totalMeters) * 100 : 0;
  const statsY = 1410;

  ctx.fillStyle = ink;
  ctx.font = '800 96px system-ui, -apple-system, sans-serif';
  ctx.fillText(`${pct.toFixed(1)}%`, 96, statsY + 86);

  ctx.fillStyle = subInk;
  ctx.font = '700 32px system-ui, -apple-system, sans-serif';
  ctx.fillText(labels.streetsExplored.toUpperCase(), 96, statsY + 136);

  ctx.textAlign = 'right';
  ctx.fillStyle = ink;
  ctx.font = '800 44px system-ui, -apple-system, sans-serif';
  ctx.fillText(
    `${(city.coveredMeters / 1000).toFixed(1)} / ${(city.totalMeters / 1000).toFixed(1)} km`,
    CARD_W - 96,
    statsY + 64,
  );

  ctx.fillStyle = COLORS.rewardGold;
  ctx.font = '800 34px system-ui, -apple-system, sans-serif';
  ctx.fillText(labels.explorerLevel, CARD_W - 96, statsY + 122);

  // Progress bar
  const barX = 96;
  const barY = statsY + 185;
  const barW = CARD_W - 192;
  const barH = 24;
  ctx.fillStyle = isDark ? 'rgba(255,255,255,0.12)' : COLORS.bgSurfaceMuted;
  ctx.beginPath();
  ctx.roundRect(barX, barY, barW, barH, 12);
  ctx.fill();

  ctx.fillStyle = exploredColor;
  ctx.beginPath();
  ctx.roundRect(barX, barY, Math.max(24, (barW * Math.min(100, pct)) / 100), barH, 12);
  ctx.fill();

  // Brand watermark
  ctx.textAlign = 'left';
  ctx.fillStyle = subInk;
  ctx.font = '600 30px system-ui, -apple-system, sans-serif';
  ctx.fillText(labels.tagline, 96, CARD_H - 96);

  ctx.textAlign = 'right';
  ctx.fillStyle = ink;
  ctx.font = '800 36px system-ui, -apple-system, sans-serif';
  ctx.fillText('rotas.cc', CARD_W - 96, CARD_H - 96);
}

export const CityShareModal: React.FC<Props> = ({ city, onClose }) => {
  const { t } = useTranslation();
  const [theme, setTheme] = useState<ShareTheme>('paper');
  const [sharing, setSharing] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    drawCityShareCard(canvas, city, theme, {
      streetsExplored: t('shareCard.streetsExplored'),
      explorerLevel: t('progress.explorerLevel', { level: city.explorerLevel }),
      tagline: t('shareCard.tagline'),
    });
  }, [city, theme, t]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const handleShareOrDownload = async () => {
    const canvas = canvasRef.current;
    if (!canvas || sharing) return;
    setSharing(true);
    try {
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob((b) => resolve(b), 'image/png'),
      );
      if (!blob) throw new Error('PNG export failed');

      const slug = city.divisionName
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '');
      const filename = `rotas-${slug || 'city'}-progress.png`;

      if (typeof File !== 'undefined' && navigator.share) {
        const file = new File([blob], filename, { type: 'image/png' });
        if (navigator.canShare?.({ files: [file] })) {
          await navigator.share({
            files: [file],
            title: t('shareCard.dialogTitle', { city: city.divisionName }),
          });
          return;
        }
      }

      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err: any) {
      if (err?.name !== 'AbortError') {
        alert(t('shareCard.error'));
      }
    } finally {
      setSharing(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[10000] flex items-end md:items-center justify-center bg-ink/60 backdrop-blur-xs p-0 md:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={t('shareCard.title')}
      onClick={onClose}
    >
      <div
        className="w-full md:max-w-md max-h-[92vh] bg-canvas text-ink rounded-t-3xl md:rounded-3xl border border-border-subtle shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 pt-4 pb-3 border-b border-border-subtle shrink-0">
          <h2 className="text-base font-extrabold text-ink">{t('shareCard.title')}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('common.close')}
            className="w-8 h-8 rounded-full bg-surface-muted hover:bg-border-subtle text-ink flex items-center justify-center font-bold cursor-pointer"
          >
            ✕
          </button>
        </div>

        <div className="p-4 flex flex-col items-center gap-4 overflow-y-auto">
          {/* Theme Switcher */}
          <div className="grid grid-cols-2 gap-1.5 bg-surface-muted p-1 rounded-2xl border border-border-subtle w-full">
            {(
              [
                ['paper', t('shareCard.themePaper')],
                ['dark', t('shareCard.themeDark')],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setTheme(id)}
                className={`py-1.5 px-3 rounded-xl text-xs font-extrabold transition-all cursor-pointer ${
                  theme === id ? 'bg-surface text-ink shadow-xs' : 'text-ink-secondary'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {/* 9:16 Live Canvas Preview */}
          <canvas
            ref={canvasRef}
            className="w-full max-w-[270px] aspect-[9/16] rounded-2xl shadow-lg border border-border-subtle"
          />

          <button
            type="button"
            disabled={sharing}
            onClick={() => void handleShareOrDownload()}
            className="w-full py-3 px-5 rounded-full bg-brand hover:bg-[#324c37] text-white text-sm font-extrabold shadow-md disabled:opacity-50 transition-colors cursor-pointer"
          >
            {sharing ? '…' : t('shareCard.shareButton')}
          </button>
        </div>
      </div>
    </div>
  );
};
