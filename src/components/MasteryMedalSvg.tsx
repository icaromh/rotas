import React, { useId } from 'react';
import {
  diamondPoints,
  getTierVisuals,
  regularPolygonPoints,
  shieldPoints,
  starburstPoints,
  type MasteryIconName,
  type MasteryTier,
  type Point2D,
} from '@rotas/core';

interface Props {
  tier: MasteryTier;
  icon: MasteryIconName;
  size?: number;
  className?: string;
}

function pointsToSvg(pts: Point2D[]): string {
  return pts.map(([x, y]) => `${x.toFixed(2)},${y.toFixed(2)}`).join(' ');
}

function TrackGlyph({ icon, color, size }: { icon: MasteryIconName; color: string; size: number }) {
  const common = {
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: color,
    strokeWidth: 2,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
  };

  switch (icon) {
    case 'footsteps-outline':
      return (
        <svg {...common}>
          <path d="M4 16v-2.38C4 11.5 2.97 10.5 3 8c.03-2.72 1.49-6 4.5-6C9.37 2 10 3.8 10 5.5c0 3.11-2 5.66-2 8.68V16a2 2 0 1 1-4 0Z" />
          <path d="M20 20v-2.38c0-2.12 1.03-3.12 1-5.62-.03-2.72-1.49-6-4.5-6C14.63 6 14 7.8 14 9.5c0 3.11 2 5.66 2 8.68V20a2 2 0 1 0 4 0Z" />
        </svg>
      );
    case 'flame':
      return (
        <svg {...common}>
          <path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z" />
        </svg>
      );
    case 'ribbon-outline':
      return (
        <svg {...common}>
          <circle cx="12" cy="8" r="6" />
          <path d="M15.477 12.89 17 22l-5-3-5 3 1.523-9.11" />
        </svg>
      );
    case 'map-outline':
      return (
        <svg {...common}>
          <polygon points="3 6 9 3 15 6 21 3 21 18 15 21 9 18 3 21" />
          <line x1="9" y1="3" x2="9" y2="18" />
          <line x1="15" y1="6" x2="15" y2="21" />
        </svg>
      );
    case 'globe-outline':
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="9" />
          <path d="M3.6 9h16.8" />
          <path d="M3.6 15h16.8" />
          <path d="M11.5 3a17 17 0 0 0 0 18" />
          <path d="M12.5 3a17 17 0 0 1 0 18" />
        </svg>
      );
    case 'trophy-outline':
      return (
        <svg {...common}>
          <path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6" />
          <path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18" />
          <path d="M4 22h16" />
          <path d="M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22" />
          <path d="M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22" />
          <path d="M18 2H6v7a6 6 0 0 0 12 0V2Z" />
        </svg>
      );
    case 'paw-outline':
      return (
        <svg {...common}>
          <circle cx="11" cy="4" r="2" />
          <circle cx="18" cy="8" r="2" />
          <circle cx="20" cy="16" r="2" />
          <path d="M9 10a5 5 0 0 1 5 5v3.5a3.5 3.5 0 0 1-6.84 1.045Q6.52 17.48 4.46 16.84A3.5 3.5 0 0 1 5.5 10Z" />
        </svg>
      );
  }
}

/**
 * Web Field Atlas Medallion renderer mirroring apps/mobile's Skia MasteryMedal.
 * Uses the exact shared geometry builders from `@rotas/core`.
 */
export const MasteryMedalSvg: React.FC<Props> = ({ tier, icon, size = 64, className = '' }) => {
  const uid = useId();
  const vis = getTierVisuals(tier);
  const cx = 50;
  const cy = 50;
  const iconSize = Math.round(size * 0.36);

  const renderShape = () => {
    switch (tier) {
      case 'locked':
        return (
          <>
            <circle
              cx={cx}
              cy={cy}
              r={43}
              fill={vis.metalMid}
              stroke={vis.border}
              strokeWidth={3}
              strokeDasharray="6 4"
            />
            <circle cx={cx} cy={cy} r={35} fill="none" stroke={vis.rimDark} strokeWidth={1.2} />
          </>
        );
      case 'bronze':
        return (
          <>
            <circle
              cx={cx}
              cy={cy}
              r={44}
              fill={`url(#grad-${uid})`}
              stroke={vis.rimLight}
              strokeWidth={2.5}
            />
            <circle
              cx={cx}
              cy={cy}
              r={36}
              fill="none"
              stroke={vis.rimLight}
              strokeWidth={1.5}
              strokeDasharray="3 3"
              opacity={0.75}
            />
          </>
        );
      case 'silver': {
        const outer = pointsToSvg(regularPolygonPoints(cx, cy, 45, 8));
        const inner = pointsToSvg(regularPolygonPoints(cx, cy, 36, 8));
        return (
          <>
            <polygon
              points={outer}
              fill={`url(#grad-${uid})`}
              stroke={vis.rimLight}
              strokeWidth={2.5}
              strokeLinejoin="round"
            />
            <polygon
              points={inner}
              fill="none"
              stroke={vis.rimLight}
              strokeWidth={1.4}
              opacity={0.7}
            />
          </>
        );
      }
      case 'gold': {
        const seal = pointsToSvg(starburstPoints(cx, cy, 46, 39, 16));
        return (
          <>
            <polygon
              points={seal}
              fill={`url(#grad-${uid})`}
              stroke={vis.rimLight}
              strokeWidth={2}
              strokeLinejoin="round"
            />
            <circle
              cx={cx}
              cy={cy}
              r={33}
              fill="none"
              stroke={vis.rimLight}
              strokeWidth={1.6}
              opacity={0.85}
            />
          </>
        );
      }
      case 'platinum': {
        const shield = pointsToSvg(shieldPoints(cx, cy, 45));
        const facet = pointsToSvg(diamondPoints(cx, cy, 26, 30));
        return (
          <>
            <polygon
              points={shield}
              fill={`url(#grad-${uid})`}
              stroke={vis.rimLight}
              strokeWidth={2.4}
              strokeLinejoin="round"
            />
            <polygon
              points={facet}
              fill="none"
              stroke={vis.rimLight}
              strokeWidth={1.3}
              opacity={0.6}
            />
          </>
        );
      }
      case 'legend': {
        const rosette = pointsToSvg(starburstPoints(cx, cy, 47, 36, 12));
        const ring = pointsToSvg(regularPolygonPoints(cx, cy, 31, 12));
        return (
          <>
            <polygon
              points={rosette}
              fill={`url(#grad-${uid})`}
              stroke="#F5B841"
              strokeWidth={2.2}
              strokeLinejoin="round"
            />
            <polygon points={ring} fill="none" stroke="#F5B841" strokeWidth={1.4} opacity={0.8} />
          </>
        );
      }
    }
  };

  return (
    <div
      className={`relative inline-flex items-center justify-center shrink-0 select-none ${className}`}
      style={{ width: size, height: size }}
    >
      <svg
        viewBox="0 0 100 100"
        width={size}
        height={size}
        aria-hidden="true"
        className="drop-shadow-sm"
      >
        <defs>
          <linearGradient id={`grad-${uid}`} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor={vis.metalLight} />
            <stop offset="52%" stopColor={vis.metalMid} />
            <stop offset="100%" stopColor={vis.metalDark} />
          </linearGradient>
        </defs>
        {renderShape()}
      </svg>
      <span className="absolute inset-0 flex items-center justify-center pointer-events-none">
        <TrackGlyph icon={icon} color={vis.text} size={iconSize} />
      </span>
    </div>
  );
};
