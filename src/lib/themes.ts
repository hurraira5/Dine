import type { ApprovedFont, ReceiptTemplateId, ThemeConfig, ThemePresetId } from '../../shared/types.ts';

export const APPROVED_FONTS: { value: ApprovedFont; label: string; styleHint: string }[] = [
  { value: 'Plus Jakarta Sans', label: 'Plus Jakarta Sans', styleHint: 'Crisp Modern Sans' },
  { value: 'Outfit', label: 'Outfit', styleHint: 'Geometric Architectural' },
  { value: 'Manrope', label: 'Manrope', styleHint: 'Clean Editorial' },
  { value: 'Poppins', label: 'Poppins', styleHint: 'Friendly Rounded Sans' },
  { value: 'DM Sans', label: 'DM Sans', styleHint: 'Minimalist UI' },
  { value: 'Fraunces', label: 'Fraunces', styleHint: 'Warm Artisanal Serif' },
  { value: 'Playfair Display', label: 'Playfair Display', styleHint: 'Luxury Heritage Serif' },
  { value: 'Lora', label: 'Lora', styleHint: 'Refined Classic Serif' },
];

export interface CuratedThemePreset {
  id: Exclude<ThemePresetId, 'custom'>;
  name: string;
  description: string;
  primaryColor: string;
  accentColor: string;
  surfaceTint: string;
  backgroundColor: string;
  cardStyle: NonNullable<ThemeConfig['cardStyle']>;
  buttonRadius: NonNullable<ThemeConfig['buttonRadius']>;
  fontFamily: ApprovedFont;
}

export const CURATED_THEMES: CuratedThemePreset[] = [
  {
    id: 'obsidian_orange',
    name: 'Obsidian & Ember',
    description: 'Charcoal contrast paired with fiery tandoor orange accents.',
    primaryColor: '#ea580c',
    accentColor: '#18181b',
    surfaceTint: '#fff7ed',
    backgroundColor: '#fafaf9',
    cardStyle: 'bordered',
    buttonRadius: 'rounded',
    fontFamily: 'Manrope',
  },
  {
    id: 'crimson',
    name: 'Karachi Heritage Crimson',
    description: 'Rich chili crimson with warm paper cards for classic grill houses.',
    primaryColor: '#b91c1c',
    accentColor: '#7f1d1d',
    surfaceTint: '#fef2f2',
    backgroundColor: '#fafafa',
    cardStyle: 'bordered',
    buttonRadius: 'rounded',
    fontFamily: 'Plus Jakarta Sans',
  },
  {
    id: 'emerald',
    name: 'Lahori Courtyard Emerald',
    description: 'Botanical deep green and crisp neutral surfaces for fresh kitchens.',
    primaryColor: '#047857',
    accentColor: '#064e3b',
    surfaceTint: '#ecfdf5',
    backgroundColor: '#f8fafc',
    cardStyle: 'elevated',
    buttonRadius: 'soft',
    fontFamily: 'Outfit',
  },
  {
    id: 'saffron',
    name: 'Royal Saffron Bistro',
    description: 'Warm caramelized amber with editorial serif headings.',
    primaryColor: '#b45309',
    accentColor: '#451a03',
    surfaceTint: '#fffbeb',
    backgroundColor: '#fdfbf7',
    cardStyle: 'bordered',
    buttonRadius: 'soft',
    fontFamily: 'Fraunces',
  },
  {
    id: 'midnight_gold',
    name: 'Midnight & Gold',
    description: 'Fine-dining dark ink paired with warm brass and serif typography.',
    primaryColor: '#1c1917',
    accentColor: '#d97706',
    surfaceTint: '#fef3c7',
    backgroundColor: '#fafaf9',
    cardStyle: 'minimal',
    buttonRadius: 'sharp',
    fontFamily: 'Playfair Display',
  },
  {
    id: 'slate',
    name: 'Nordic Clean Slate',
    description: 'High-clarity slate monochrome built for speed and precision.',
    primaryColor: '#0f172a',
    accentColor: '#334155',
    surfaceTint: '#f1f5f9',
    backgroundColor: '#ffffff',
    cardStyle: 'bordered',
    buttonRadius: 'sharp',
    fontFamily: 'DM Sans',
  },
];

export const RECEIPT_TEMPLATES: {
  id: ReceiptTemplateId;
  name: string;
  description: string;
  badge: string;
}[] = [
  {
    id: 'classic_thermal',
    name: 'Classic Thermal',
    description: 'Clean monospace thermal layout with dashed section breaks and crisp alignment.',
    badge: 'Standard 80mm',
  },
  {
    id: 'modern_orange',
    name: 'Modern Ember Header',
    description: 'Bold inverted header band with clear itemized pricing and prominent order token.',
    badge: 'High Contrast',
  },
  {
    id: 'compact_minimal',
    name: 'Compact Express',
    description: 'Paper-saving condensed layout designed for high-volume dispatch counters.',
    badge: 'Paper Saver',
  },
  {
    id: 'bold_boxed',
    name: 'Boxed Ledger Slip',
    description: 'Double-ruled structured receipt with emphasized totals box and pickup details.',
    badge: 'Detailed Ledger',
  },
];
