// Roles, not raw hex, are used everywhere else. Values from the validated reference palette.
export const STATUS = {
  good: '#0aac23',
  warning: '#fbb315',
  serious: '#f18a59',
  critical: '#dc3c3d',
  neutral: '#9c9c9c',
  info: '#257de0',
};

// Sequential single-hue ramp (blue 100 -> 700) for surge magnitude.
export const SURGE_RAMP = ['#cce3fd', '#9dc8f7', '#6aabf1', '#338ced', '#2370cd', '#1757ac', '#0e3d7e'];
export const SURGE_MAX = 3.0;

/** 1.0x -> lightest step, SURGE_MAX -> darkest. */
export function surgeColor(multiplier: number): string {
  const t = Math.max(0, Math.min(1, (multiplier - 1) / (SURGE_MAX - 1)));
  return SURGE_RAMP[Math.round(t * (SURGE_RAMP.length - 1))];
}
