import type { ConsoleThemeConfig, ConsoleThemePresetId } from '../../shared/types.ts';

export const CONSOLE_THEME = {
  accent: '#FF5E00',
  accentHover: '#FF7A2E',
  accentSoft: '#FFF1E8',
  accentBorder: '#FFD7BF',
  accentGlow: 'rgba(255, 94, 0, 0.24)',
  accentGlowStrong: 'rgba(255, 94, 0, 0.36)',
  bg: '#F8F7F5',
  surface: '#FFFFFF',
  glass: '#FFFFFF',
  glassHover: '#F5F2EE',
  glassBorder: '#ECE9E4',
  text: '#18181B',
  muted: '#71717A',
  divider: '#EFECE7',
  modalOverlay: 'rgba(24, 24, 27, 0.48)',
  shadowCard: '0 2px 10px rgba(24, 24, 27, 0.04)',
  shadowModal: '0 24px 60px rgba(24, 24, 27, 0.18)',
} as const;

export const CONSOLE_CHART_COLORS = [
  '#FF5E00',
  '#18181B',
  '#FB923C',
  '#71717A',
  '#FDBA74',
  '#D4D4D8',
] as const;

export const DEFAULT_CONSOLE_THEME_CONFIG: ConsoleThemeConfig = {
  presetId: 'reztro_editorial',
  layoutStyle: 'sidebar',
  accentColor: '#FF5E00',
  bgColor: '#F8F7F5',
  surfaceColor: '#FFFFFF',
  subSurfaceColor: '#FAF8F5',
  sidebarBgColor: '#FFFFFF',
  textColor: '#18181B',
  cardRadius: 'rounded',
};

export interface ConsoleThemePreset {
  id: Exclude<ConsoleThemePresetId, 'custom'>;
  name: string;
  description: string;
  config: ConsoleThemeConfig;
}

export const CONSOLE_THEME_PRESETS: ConsoleThemePreset[] = [
  {
    id: 'reztro_editorial',
    name: 'Reztro Editorial Light',
    description: 'Signature warm stone canvas, crisp white cards, and vibrant orange highlights.',
    config: { ...DEFAULT_CONSOLE_THEME_CONFIG },
  },
  {
    id: 'obsidian_slate',
    name: 'Obsidian Night',
    description: 'High-contrast dark command deck with glowing amber-orange controls.',
    config: {
      presetId: 'obsidian_slate',
      layoutStyle: 'sidebar',
      accentColor: '#FF6B1A',
      bgColor: '#0E1015',
      surfaceColor: '#161A23',
      subSurfaceColor: '#1D222D',
      sidebarBgColor: '#12151C',
      textColor: '#F4F4F5',
      cardRadius: 'rounded',
    },
  },
  {
    id: 'forest_sage',
    name: 'Forest & Emerald',
    description: 'Botanical pale sage canvas paired with emerald action accents.',
    config: {
      presetId: 'forest_sage',
      layoutStyle: 'sidebar',
      accentColor: '#059669',
      bgColor: '#F3F7F4',
      surfaceColor: '#FFFFFF',
      subSurfaceColor: '#ECF4EE',
      sidebarBgColor: '#FFFFFF',
      textColor: '#112419',
      cardRadius: 'soft',
    },
  },
  {
    id: 'royal_indigo',
    name: 'Executive Indigo',
    description: 'Clean architectural slate surface with precision cobalt-indigo highlights.',
    config: {
      presetId: 'royal_indigo',
      layoutStyle: 'compact',
      accentColor: '#4F46E5',
      bgColor: '#F4F6FA',
      surfaceColor: '#FFFFFF',
      subSurfaceColor: '#EEF2FA',
      sidebarBgColor: '#F9FAFC',
      textColor: '#111827',
      cardRadius: 'soft',
    },
  },
  {
    id: 'warm_espresso',
    name: 'Warm Espresso Dark',
    description: 'Rich roasted cocoa workspace with golden saffron highlights.',
    config: {
      presetId: 'warm_espresso',
      layoutStyle: 'sidebar',
      accentColor: '#F59E0B',
      bgColor: '#17120F',
      surfaceColor: '#221B17',
      subSurfaceColor: '#2B221D',
      sidebarBgColor: '#1C1612',
      textColor: '#FAF5F0',
      cardRadius: 'rounded',
    },
  },
];

function parseHexRgb(hex: string): { r: number; g: number; b: number } | null {
  const clean = (hex || '').trim().replace(/^#/, '');
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return null;
  return {
    r: parseInt(clean.slice(0, 2), 16),
    g: parseInt(clean.slice(2, 4), 16),
    b: parseInt(clean.slice(4, 6), 16),
  };
}

function isDarkHex(hex: string): boolean {
  const rgb = parseHexRgb(hex);
  if (!rgb) return false;
  const luminance = (0.299 * rgb.r + 0.587 * rgb.g + 0.114 * rgb.b) / 255;
  return luminance < 0.45;
}

function rgba(hex: string, alpha: number, fallback: string): string {
  const rgb = parseHexRgb(hex);
  if (!rgb) return fallback;
  return `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, ${alpha})`;
}

export function applyConsoleThemeToDom(rawConfig?: Partial<ConsoleThemeConfig> | null): void {
  if (typeof document === 'undefined') return;
  const cfg: ConsoleThemeConfig = {
    ...DEFAULT_CONSOLE_THEME_CONFIG,
    ...(rawConfig || {}),
  };
  const root = document.documentElement;
  const dark = isDarkHex(cfg.bgColor);

  root.style.setProperty('--console-accent', cfg.accentColor);
  root.style.setProperty('--console-accent-hover', cfg.accentColor);
  root.style.setProperty(
    '--console-accent-soft',
    rgba(cfg.accentColor, dark ? 0.18 : 0.12, '#FFF1E8')
  );
  root.style.setProperty(
    '--console-accent-border',
    rgba(cfg.accentColor, dark ? 0.4 : 0.3, '#FFD7BF')
  );
  root.style.setProperty(
    '--console-accent-glow',
    rgba(cfg.accentColor, 0.24, 'rgba(255, 94, 0, 0.24)')
  );
  root.style.setProperty(
    '--console-accent-glow-strong',
    rgba(cfg.accentColor, 0.36, 'rgba(255, 94, 0, 0.36)')
  );

  root.style.setProperty('--console-bg', cfg.bgColor);
  root.style.setProperty('--console-surface', cfg.surfaceColor);
  root.style.setProperty('--console-glass', cfg.surfaceColor);
  root.style.setProperty('--console-sub-surface', cfg.subSurfaceColor);
  root.style.setProperty('--console-sidebar', cfg.sidebarBgColor);
  root.style.setProperty('--console-text', cfg.textColor);
  root.style.setProperty('--console-muted', dark ? '#A1A1AA' : '#71717A');
  root.style.setProperty(
    '--console-glass-hover',
    dark ? 'rgba(255, 255, 255, 0.06)' : '#F5F2EE'
  );
  root.style.setProperty(
    '--console-glass-border',
    dark ? 'rgba(255, 255, 255, 0.11)' : '#ECE9E4'
  );
  root.style.setProperty(
    '--console-divider',
    dark ? 'rgba(255, 255, 255, 0.08)' : '#EFECE7'
  );
  root.style.setProperty(
    '--console-overlay',
    dark ? 'rgba(0, 0, 0, 0.72)' : 'rgba(24, 24, 27, 0.48)'
  );
  root.style.setProperty(
    '--console-color-scheme',
    dark ? 'dark' : 'light'
  );

  // Status tokens adapted cleanly for dark vs light surfaces
  if (dark) {
    root.style.setProperty('--console-success-soft', 'rgba(16, 185, 129, 0.16)');
    root.style.setProperty('--console-success-border', 'rgba(52, 211, 153, 0.35)');
    root.style.setProperty('--console-success-text', '#6EE7B7');
    root.style.setProperty('--console-warning-soft', 'rgba(245, 158, 11, 0.16)');
    root.style.setProperty('--console-warning-border', 'rgba(251, 191, 36, 0.35)');
    root.style.setProperty('--console-warning-text', '#FCD34D');
    root.style.setProperty('--console-danger-soft', 'rgba(239, 68, 68, 0.16)');
    root.style.setProperty('--console-danger-soft-hover', 'rgba(239, 68, 68, 0.24)');
    root.style.setProperty('--console-danger-border', 'rgba(248, 113, 113, 0.38)');
    root.style.setProperty('--console-danger-text', '#FCA5A5');
  } else {
    root.style.setProperty('--console-success-soft', '#ECFDF5');
    root.style.setProperty('--console-success-border', '#A7F3D0');
    root.style.setProperty('--console-success-text', '#047857');
    root.style.setProperty('--console-warning-soft', '#FFFBEB');
    root.style.setProperty('--console-warning-border', '#FDE68A');
    root.style.setProperty('--console-warning-text', '#B45309');
    root.style.setProperty('--console-danger-soft', '#FEF2F2');
    root.style.setProperty('--console-danger-soft-hover', '#FEE2E2');
    root.style.setProperty('--console-danger-border', '#FECACA');
    root.style.setProperty('--console-danger-text', '#B91C1C');
  }

  const radLg = cfg.cardRadius === 'sharp' ? '8px' : cfg.cardRadius === 'soft' ? '14px' : '22px';
  const radSm = cfg.cardRadius === 'sharp' ? '6px' : cfg.cardRadius === 'soft' ? '12px' : '18px';
  root.style.setProperty('--console-card-radius', radLg);
  root.style.setProperty('--console-card-radius-sm', radSm);
  root.dataset.consoleLayout = cfg.layoutStyle || 'sidebar';
}

export const CONSOLE_UI = {
  shell:
    'console-theme min-h-screen bg-[var(--console-bg)] text-[var(--console-text)] relative overflow-x-hidden',
  sidebar:
    'bg-[var(--console-sidebar)] text-[var(--console-text)] border-r border-[var(--console-glass-border)] flex flex-col shrink-0',
  drawerBackdrop:
    'fixed inset-0 z-50 bg-[var(--console-overlay)] backdrop-blur-xs md:hidden',
  drawerPanel:
    'w-72 max-w-[85vw] h-full bg-[var(--console-sidebar)] text-[var(--console-text)] flex flex-col border-r border-[var(--console-glass-border)] shadow-[0_24px_60px_rgba(24,24,27,0.18)]',
  topbar:
    'sticky top-0 z-30 h-16 bg-[var(--console-surface)]/95 backdrop-blur-sm border-b border-[var(--console-glass-border)] px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-3',
  navItemActive:
    'relative bg-[var(--console-accent-soft)] text-[var(--console-accent)] font-semibold',
  navItemInactive:
    'text-[var(--console-muted)] hover:bg-[var(--console-glass-hover)] hover:text-[var(--console-text)]',
  navIndicator:
    'absolute left-0 top-2 bottom-2 w-[3px] rounded-full bg-[var(--console-accent)]',
  cardLg:
    'bg-[var(--console-surface)] border border-[var(--console-glass-border)] rounded-[var(--console-card-radius)] shadow-[0_2px_10px_rgba(24,24,27,0.04)]',
  cardSm:
    'bg-[var(--console-surface)] border border-[var(--console-glass-border)] rounded-[var(--console-card-radius-sm)] shadow-[0_1px_6px_rgba(24,24,27,0.03)]',
  subSurface:
    'bg-[var(--console-sub-surface)] border border-[var(--console-glass-border)] rounded-[16px]',
  btnPrimary:
    'bg-[var(--console-accent)] hover:bg-[var(--console-accent-hover)] text-white rounded-[12px] shadow-[0_6px_18px_var(--console-accent-glow)] hover:shadow-[0_8px_22px_var(--console-accent-glow-strong)] transition-all duration-150',
  btnSecondary:
    'bg-[var(--console-surface)] hover:bg-[var(--console-glass-hover)] border border-[var(--console-glass-border)] text-[var(--console-text)] rounded-[12px] transition-all duration-150',
  btnDanger:
    'bg-[var(--console-danger-solid)] hover:bg-[var(--console-danger-solid-hover)] border border-[var(--console-danger-solid)] text-white rounded-[12px] transition-all duration-150',
  btnDangerSoft:
    'bg-[var(--console-danger-soft)] hover:bg-[var(--console-danger-soft-hover)] border border-[var(--console-danger-border)] text-[var(--console-danger-text)] rounded-[12px] transition-all duration-150',
  input:
    'rounded-[12px] bg-[var(--console-surface)] border border-[var(--console-glass-border)] text-[var(--console-text)] placeholder:text-[var(--console-muted)] focus:outline-none focus:border-[var(--console-accent)] focus:ring-2 focus:ring-[var(--console-accent-soft)] transition-all',
  modalOverlay:
    'fixed inset-0 z-50 bg-[var(--console-overlay)] backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto',
  modalCard:
    'bg-[var(--console-surface)] border border-[var(--console-glass-border)] rounded-[24px] shadow-[0_24px_60px_rgba(24,24,27,0.18)] text-[var(--console-text)]',
  badgeAccent:
    'bg-[var(--console-accent-soft)] border border-[var(--console-accent-border)] text-[var(--console-accent)]',
  badgeNeutral:
    'bg-[var(--console-sub-surface)] border border-[var(--console-glass-border)] text-[var(--console-text)]',
  badgeSuccess:
    'bg-[var(--console-success-soft)] border border-[var(--console-success-border)] text-[var(--console-success-text)]',
  badgeWarning:
    'bg-[var(--console-warning-soft)] border border-[var(--console-warning-border)] text-[var(--console-warning-text)]',
  badgeDanger:
    'bg-[var(--console-danger-soft)] border border-[var(--console-danger-border)] text-[var(--console-danger-text)]',
} as const;
