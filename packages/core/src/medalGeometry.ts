/**
 * Pure 2D geometry builders for the Field Atlas Medallion silhouettes.
 * Kept framework-free so both @shopify/react-native-skia and unit tests can consume them.
 */

export type Point2D = [number, number];

/**
 * Generates vertices for a regular N-sided polygon centered at (cx, cy).
 * Used for Silver's faceted compass octagon and Legend's inner filigree accents.
 */
export function regularPolygonPoints(
  cx: number,
  cy: number,
  radius: number,
  sides: number,
  rotationRad = -Math.PI / 2,
): Point2D[] {
  const pts: Point2D[] = [];
  for (let i = 0; i < sides; i++) {
    const angle = rotationRad + (i * 2 * Math.PI) / sides;
    pts.push([cx + Math.cos(angle) * radius, cy + Math.sin(angle) * radius]);
  }
  return pts;
}

/**
 * Generates vertices for a scalloped cartographer's wax seal / sunburst medallion.
 * Used for Gold (16-lobe smooth scallop) and Legend (12-point compass rosette).
 */
export function starburstPoints(
  cx: number,
  cy: number,
  outerRadius: number,
  innerRadius: number,
  lobes: number,
  rotationRad = -Math.PI / 2,
): Point2D[] {
  const pts: Point2D[] = [];
  const total = lobes * 2;
  for (let i = 0; i < total; i++) {
    const r = i % 2 === 0 ? outerRadius : innerRadius;
    const angle = rotationRad + (i * Math.PI) / lobes;
    pts.push([cx + Math.cos(angle) * r, cy + Math.sin(angle) * r]);
  }
  return pts;
}

/**
 * Generates a heraldic faceted shield outline centered at (cx, cy) fitting inside `radius`.
 * Used for Platinum's diamond-cut crest.
 */
export function shieldPoints(cx: number, cy: number, radius: number): Point2D[] {
  const w = radius * 0.88;
  const topY = cy - radius * 0.86;
  const shoulderY = cy - radius * 0.62;
  const waistY = cy + radius * 0.12;
  const lowerY = cy + radius * 0.58;
  const tipY = cy + radius * 0.96;

  return [
    [cx, cy - radius * 0.96], // Crown peak
    [cx + w * 0.58, topY],
    [cx + w, shoulderY],
    [cx + w * 0.92, waistY],
    [cx + w * 0.56, lowerY],
    [cx, tipY], // Bottom point
    [cx - w * 0.56, lowerY],
    [cx - w * 0.92, waistY],
    [cx - w, shoulderY],
    [cx - w * 0.58, topY],
  ];
}

/**
 * Generates a subtle 4-point cardinal compass diamond centered at (cx, cy).
 */
export function diamondPoints(cx: number, cy: number, rx: number, ry: number): Point2D[] {
  return [
    [cx, cy - ry],
    [cx + rx, cy],
    [cx, cy + ry],
    [cx - rx, cy],
  ];
}
