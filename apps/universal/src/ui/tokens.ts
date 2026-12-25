// Exact Business OS website design tokens (apps/business-app/src/app/globals.css
// and owner-dashboard.css). Shared by Android, iOS, tablet, and web.
export const colors = {
  background: '#fffaf7',
  foreground: '#342e30',
  surface: '#ffffff',
  surfaceSoft: '#fff9f5',
  surfaceStrong: '#fff5ed',
  muted: '#65738c',
  border: '#eee4dd',
  line: '#f1e8e2',
  primary: '#fe5105',
  primaryStart: '#ff8024',
  primaryEnd: '#ff4d00',
  primarySoft: '#fff0e6',
  selection: '#ffe0c7',
  primaryForeground: '#ffffff',
  accent: '#f49a5d',
  success: '#25744a',
  successSoft: '#e6f4ec',
  warning: '#8f5400',
  warningSoft: '#fff4e0',
  danger: '#d43d50',
  dangerSoft: '#fce8eb',
  info: '#2563eb',
  infoSoft: '#eff6ff',
  purple: '#7c3aed',
  purpleSoft: '#f5f3ff',
} as const;

export const donutColors = [
  '#88352b',
  '#bd5c3f',
  '#ff7820',
  '#ffb283',
] as const;

export const spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
} as const;

export const radii = {
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  pill: 999,
} as const;

export const desktopBreakpoint = 900;
