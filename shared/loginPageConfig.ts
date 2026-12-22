export type LoginIdentifierIcon = 'user' | 'mail' | 'at_sign' | 'badge';
export type LoginPasswordIcon = 'lock' | 'key' | 'shield';
export type LoginLogoPlacement = 'both' | 'top_left' | 'watermark' | 'hidden';

export interface ConsoleLoginLink {
  label: string;
  url: string;
}

export interface ConsoleLoginPageConfig {
  // 1. Text
  eyebrowText: string;
  mainHeading: string;
  heroSubtitle: string;
  heroDescription: string;
  formTitle: string;
  formSubtitle: string;
  buttonText: string;
  footnoteText: string;
  statusText: string;

  // 2. Form fields (required login fields always stay present; labels/placeholders/icons editable)
  identifierLabel: string;
  identifierPlaceholder: string;
  identifierIcon: LoginIdentifierIcon;
  passwordLabel: string;
  passwordPlaceholder: string;
  passwordIcon: LoginPasswordIcon;

  // 3. Header and footer
  showHeader: boolean;
  headerBrandText: string;
  headerBackLinkText: string;
  headerLinks: ConsoleLoginLink[];
  showFooter: boolean;
  footerText: string;
  footerLinks: ConsoleLoginLink[];

  // 4. Logo
  logoUrl: string;
  logoPlacement: LoginLogoPlacement;

  // 5. Colors
  accentColor: string;
  buttonColor: string;
  leftBgColor: string;
  rightBgColor: string;
  primaryTextColor: string;
  mutedTextColor: string;
  cardTintColor: string;

  // Change metadata
  updatedAt?: string;
  updatedByName?: string;
}

export const DEFAULT_CONSOLE_LOGIN_CONFIG: ConsoleLoginPageConfig = {
  eyebrowText: 'console.dinegrid.pk',
  mainHeading: 'Restaurant Operations Console',
  heroSubtitle:
    'Single Console access for Platform Owners, Restaurant Bosses, Branch Managers, and Branch Staff.',
  heroDescription: 'Passwords are only reset by a higher authorized role.',
  formTitle: 'Console Login',
  formSubtitle:
    'Single sign-in Console for Platform Owners, Restaurant Bosses, Branch Managers, and Branch Staff.',
  buttonText: 'Sign In',
  footnoteText:
    'Authorized Console credentials are issued per role. Sign in strictly with your registered Email Address and Password.',
  statusText: 'Console Portal Active',

  identifierLabel: 'Email Address',
  identifierPlaceholder: 'Enter your email address',
  identifierIcon: 'mail',
  passwordLabel: 'Password',
  passwordPlaceholder: 'Enter your password',
  passwordIcon: 'lock',

  showHeader: true,
  headerBrandText: 'DineGrid Console',
  headerBackLinkText: 'Back to Customer Storefront',
  headerLinks: [],
  showFooter: false,
  footerText: 'Secure multi-branch restaurant operations portal.',
  footerLinks: [],

  logoUrl: '',
  logoPlacement: 'both',

  accentColor: '#FF5E00',
  buttonColor: '#FF5E00',
  leftBgColor: '#0A0A0A',
  rightBgColor: '#141414',
  primaryTextColor: '#FFFFFF',
  mutedTextColor: '#9A9A9A',
  cardTintColor: '#FFFFFF',
};

export interface LoginColorPreset {
  id: string;
  name: string;
  colors: Pick<
    ConsoleLoginPageConfig,
    | 'accentColor'
    | 'buttonColor'
    | 'leftBgColor'
    | 'rightBgColor'
    | 'primaryTextColor'
    | 'mutedTextColor'
    | 'cardTintColor'
  >;
}

export const LOGIN_COLOR_PRESETS: LoginColorPreset[] = [
  {
    id: 'default_glass_orange',
    name: 'Classic Orange Glass',
    colors: {
      accentColor: '#FF5E00',
      buttonColor: '#FF5E00',
      leftBgColor: '#0A0A0A',
      rightBgColor: '#141414',
      primaryTextColor: '#FFFFFF',
      mutedTextColor: '#9A9A9A',
      cardTintColor: '#FFFFFF',
    },
  },
  {
    id: 'amber_obsidian',
    name: 'Amber Gold',
    colors: {
      accentColor: '#F59E0B',
      buttonColor: '#D97706',
      leftBgColor: '#09090B',
      rightBgColor: '#171411',
      primaryTextColor: '#FFFBEB',
      mutedTextColor: '#A8A29E',
      cardTintColor: '#FDE68A',
    },
  },
  {
    id: 'emerald_charcoal',
    name: 'Emerald Studio',
    colors: {
      accentColor: '#10B981',
      buttonColor: '#059669',
      leftBgColor: '#070B0A',
      rightBgColor: '#111A17',
      primaryTextColor: '#F8FAFC',
      mutedTextColor: '#94A3B8',
      cardTintColor: '#D1FAE5',
    },
  },
  {
    id: 'crimson_noir',
    name: 'Crimson Noir',
    colors: {
      accentColor: '#EF4444',
      buttonColor: '#DC2626',
      leftBgColor: '#0B090A',
      rightBgColor: '#1A1214',
      primaryTextColor: '#FFFFFF',
      mutedTextColor: '#A1A1AA',
      cardTintColor: '#FFE4E6',
    },
  },
];

const IDENTIFIER_ICONS = new Set<LoginIdentifierIcon>(['user', 'mail', 'at_sign', 'badge']);
const PASSWORD_ICONS = new Set<LoginPasswordIcon>(['lock', 'key', 'shield']);
const LOGO_PLACEMENTS = new Set<LoginLogoPlacement>(['both', 'top_left', 'watermark', 'hidden']);

export function isValidHexColor(val: unknown): val is string {
  return typeof val === 'string' && /^#[0-9a-fA-F]{6}$/.test(val.trim());
}

export function normalizeHexColor(val: unknown, fallback: string): string {
  if (!isValidHexColor(val)) return fallback;
  return val.trim().toUpperCase();
}

export function sanitizePlainText(val: unknown, fallback: string, maxLen: number, allowEmpty = false): string {
  if (typeof val !== 'string') return fallback;
  // Strip control chars and HTML tag brackets so plain text cannot inject markup or scripts
  const cleaned = val
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/[<>]/g, '')
    .trim()
    .slice(0, maxLen);
  if (!cleaned && !allowEmpty) return fallback;
  return cleaned;
}

export function sanitizeSafeLinkUrl(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim().slice(0, 300);
  if (!trimmed) return '';
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) return trimmed;
  if (trimmed.startsWith('#')) return trimmed;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
    return '';
  } catch {
    return '';
  }
}

export function sanitizeLinks(raw: unknown, maxCount: number): ConsoleLoginLink[] {
  if (!Array.isArray(raw)) return [];
  const out: ConsoleLoginLink[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const label = sanitizePlainText(obj.label, '', 40, true);
    const url = sanitizeSafeLinkUrl(obj.url);
    if (label && url) {
      out.push({ label, url });
    }
    if (out.length >= maxCount) break;
  }
  return out;
}

export function sanitizeLogoUrl(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (/^\/api\/uploads\/platform\/login\/[a-zA-Z0-9_.-]+$/.test(trimmed)) {
    return trimmed;
  }
  return '';
}

export function normalizeLoginPageConfig(raw: unknown): ConsoleLoginPageConfig {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const def = DEFAULT_CONSOLE_LOGIN_CONFIG;

  const identifierIcon = IDENTIFIER_ICONS.has(obj.identifierIcon as LoginIdentifierIcon)
    ? (obj.identifierIcon as LoginIdentifierIcon)
    : def.identifierIcon;
  const passwordIcon = PASSWORD_ICONS.has(obj.passwordIcon as LoginPasswordIcon)
    ? (obj.passwordIcon as LoginPasswordIcon)
    : def.passwordIcon;
  const logoPlacement = LOGO_PLACEMENTS.has(obj.logoPlacement as LoginLogoPlacement)
    ? (obj.logoPlacement as LoginLogoPlacement)
    : def.logoPlacement;

  const rawIdentifierLabel = sanitizePlainText(obj.identifierLabel, def.identifierLabel, 60, false);
  const rawIdentifierPlaceholder = sanitizePlainText(
    obj.identifierPlaceholder,
    def.identifierPlaceholder,
    100,
    true
  );
  const isLegacyUsernameLabel = /username/i.test(rawIdentifierLabel);
  const isLegacyUsernamePlaceholder = /username/i.test(rawIdentifierPlaceholder);

  return {
    eyebrowText: sanitizePlainText(obj.eyebrowText, def.eyebrowText, 80, true),
    mainHeading: sanitizePlainText(obj.mainHeading, def.mainHeading, 120, false),
    heroSubtitle: sanitizePlainText(obj.heroSubtitle, def.heroSubtitle, 240, true),
    heroDescription: sanitizePlainText(obj.heroDescription, def.heroDescription, 240, true),
    formTitle: sanitizePlainText(obj.formTitle, def.formTitle, 80, false),
    formSubtitle: sanitizePlainText(obj.formSubtitle, def.formSubtitle, 240, true),
    buttonText: sanitizePlainText(obj.buttonText, def.buttonText, 50, false),
    footnoteText: sanitizePlainText(obj.footnoteText, def.footnoteText, 280, true),
    statusText: sanitizePlainText(obj.statusText, def.statusText, 100, true),

    identifierLabel: isLegacyUsernameLabel ? def.identifierLabel : rawIdentifierLabel,
    identifierPlaceholder: isLegacyUsernamePlaceholder
      ? def.identifierPlaceholder
      : rawIdentifierPlaceholder,
    identifierIcon: isLegacyUsernameLabel ? 'mail' : identifierIcon,
    passwordLabel: sanitizePlainText(obj.passwordLabel, def.passwordLabel, 60, false),
    passwordPlaceholder: sanitizePlainText(
      obj.passwordPlaceholder,
      def.passwordPlaceholder,
      100,
      true
    ),
    passwordIcon,

    showHeader: typeof obj.showHeader === 'boolean' ? obj.showHeader : def.showHeader,
    headerBrandText: sanitizePlainText(obj.headerBrandText, def.headerBrandText, 60, false),
    headerBackLinkText: sanitizePlainText(
      obj.headerBackLinkText,
      def.headerBackLinkText,
      60,
      true
    ),
    headerLinks: sanitizeLinks(obj.headerLinks, 3),
    showFooter: typeof obj.showFooter === 'boolean' ? obj.showFooter : def.showFooter,
    footerText: sanitizePlainText(obj.footerText, def.footerText, 180, true),
    footerLinks: sanitizeLinks(obj.footerLinks, 4),

    logoUrl: sanitizeLogoUrl(obj.logoUrl),
    logoPlacement,

    accentColor: normalizeHexColor(obj.accentColor, def.accentColor),
    buttonColor: normalizeHexColor(obj.buttonColor, def.buttonColor),
    leftBgColor: normalizeHexColor(obj.leftBgColor, def.leftBgColor),
    rightBgColor: normalizeHexColor(obj.rightBgColor, def.rightBgColor),
    primaryTextColor: normalizeHexColor(obj.primaryTextColor, def.primaryTextColor),
    mutedTextColor: normalizeHexColor(obj.mutedTextColor, def.mutedTextColor),
    cardTintColor: normalizeHexColor(obj.cardTintColor, def.cardTintColor),

    updatedAt: typeof obj.updatedAt === 'string' ? obj.updatedAt : undefined,
    updatedByName: typeof obj.updatedByName === 'string' ? obj.updatedByName : undefined,
  };
}

export function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const clean = hex.replace('#', '');
  const n = parseInt(clean, 16);
  if (Number.isNaN(n)) return { r: 255, g: 255, b: 255 };
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

export function hexToRgba(hex: string, alpha: number): string {
  const { r, g, b } = hexToRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export function adjustHexBrightness(hex: string, amount: number): string {
  const { r, g, b } = hexToRgb(hex);
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v + amount)));
  const toHex = (v: number) => v.toString(16).padStart(2, '0').toUpperCase();
  return `#${toHex(clamp(r))}${toHex(clamp(g))}${toHex(clamp(b))}`;
}

function relativeLuminance(hex: string): number {
  const { r, g, b } = hexToRgb(hex);
  const toLinear = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}

export function getContrastRatio(hexA: string, hexB: string): number {
  const l1 = relativeLuminance(hexA);
  const l2 = relativeLuminance(hexB);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

export function getReadableButtonTextColor(buttonHex: string): string {
  const whiteContrast = getContrastRatio('#FFFFFF', buttonHex);
  const darkContrast = getContrastRatio('#0A0A0A', buttonHex);
  return whiteContrast >= darkContrast ? '#FFFFFF' : '#0A0A0A';
}

export function checkLoginContrastWarnings(config: ConsoleLoginPageConfig): string[] {
  const warnings: string[] = [];

  if (getContrastRatio(config.primaryTextColor, config.leftBgColor) < 4.5) {
    warnings.push(
      'Main text color is too close to the left panel background — headings may be hard to read.'
    );
  }
  if (getContrastRatio(config.primaryTextColor, config.rightBgColor) < 4.5) {
    warnings.push(
      'Main text color is too close to the right panel background — form labels and card text may be hard to read.'
    );
  }
  if (getContrastRatio(config.mutedTextColor, config.leftBgColor) < 3.0) {
    warnings.push(
      'Secondary text color is too close to the left panel background — descriptions may fade out.'
    );
  }
  if (getContrastRatio(config.mutedTextColor, config.rightBgColor) < 3.0) {
    warnings.push(
      'Secondary text color is too close to the right panel background — placeholders and footnotes may be hard to read.'
    );
  }
  if (getContrastRatio(config.accentColor, config.rightBgColor) < 2.5) {
    warnings.push(
      'Accent color blends into the right panel background — highlights and icons may lack emphasis.'
    );
  }

  return warnings;
}

export function diffLoginPageSections(
  prev: ConsoleLoginPageConfig,
  next: ConsoleLoginPageConfig
): string[] {
  const changed: string[] = [];
  const textKeys: (keyof ConsoleLoginPageConfig)[] = [
    'eyebrowText',
    'mainHeading',
    'heroSubtitle',
    'heroDescription',
    'formTitle',
    'formSubtitle',
    'buttonText',
    'footnoteText',
    'statusText',
  ];
  if (textKeys.some((k) => prev[k] !== next[k])) changed.push('Text');

  const fieldKeys: (keyof ConsoleLoginPageConfig)[] = [
    'identifierLabel',
    'identifierPlaceholder',
    'identifierIcon',
    'passwordLabel',
    'passwordPlaceholder',
    'passwordIcon',
  ];
  if (fieldKeys.some((k) => prev[k] !== next[k])) changed.push('Fields');

  if (
    prev.showHeader !== next.showHeader ||
    prev.headerBrandText !== next.headerBrandText ||
    prev.headerBackLinkText !== next.headerBackLinkText ||
    JSON.stringify(prev.headerLinks) !== JSON.stringify(next.headerLinks) ||
    prev.showFooter !== next.showFooter ||
    prev.footerText !== next.footerText ||
    JSON.stringify(prev.footerLinks) !== JSON.stringify(next.footerLinks)
  ) {
    changed.push('Header & Footer');
  }

  if (prev.logoUrl !== next.logoUrl || prev.logoPlacement !== next.logoPlacement) {
    changed.push('Logo');
  }

  const colorKeys: (keyof ConsoleLoginPageConfig)[] = [
    'accentColor',
    'buttonColor',
    'leftBgColor',
    'rightBgColor',
    'primaryTextColor',
    'mutedTextColor',
    'cardTintColor',
  ];
  if (colorKeys.some((k) => prev[k] !== next[k])) changed.push('Colors');

  return changed;
}
