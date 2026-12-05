// Roles, not raw hex, are used everywhere else.
export const STATUS = {
  good: '#16a34a',
  warning: '#d97706',
  serious: '#ea580c',
  critical: '#dc2626',
  neutral: '#94a3b8',
  info: '#1a56db',
  brand: '#1a56db',
  ink: '#0f172a',
};

// Sequential single-hue ramp (blue 100 -> 700) for surge magnitude.
export const SURGE_RAMP = ['#dbe6fb', '#b4cbf6', '#86aaef', '#5787e6', '#2f66dc', '#1d4fc0', '#163c91'];
export const SURGE_MAX = 3.0;

/** 1.0x -> lightest step, SURGE_MAX -> darkest. */
export function surgeColor(multiplier: number): string {
  const t = Math.max(0, Math.min(1, (multiplier - 1) / (SURGE_MAX - 1)));
  return SURGE_RAMP[Math.round(t * (SURGE_RAMP.length - 1))];
}
