import React from 'react';
import type { MenuCategory, MenuItem } from '../../shared/types.ts';

interface DishArtProps {
  artType: MenuItem['artType'];
  primaryColor?: string;
  className?: string;
}

export const DishArt: React.FC<DishArtProps> = ({
  artType,
  primaryColor = '#b91c1c',
  className = 'w-full h-full',
}) => {
  const palettes: Record<
    MenuItem['artType'],
    { bg1: string; bg2: string; plate: string; accent: string; spice: string }
  > = {
    seekh_kebab: { bg1: '#2a1810', bg2: '#522818', plate: '#f5efe6', accent: '#c2410c', spice: '#84cc16' },
    malai_boti: { bg1: '#231f1b', bg2: '#463b2d', plate: '#faf8f5', accent: '#d97706', spice: '#65a30d' },
    chicken_karahi: { bg1: '#31130e', bg2: '#6b2113', plate: '#1f2937', accent: '#dc2626', spice: '#facc15' },
    mutton_karahi: { bg1: '#29100c', bg2: '#5c1d13', plate: '#18181b', accent: '#b91c1c', spice: '#4ade80' },
    sindhi_biryani: { bg1: '#342009', bg2: '#6e4312', plate: '#fef3c7', accent: '#ea580c', spice: '#f59e0b' },
    tikka_biryani: { bg1: '#35180c', bg2: '#7c2d12', plate: '#fef9c3', accent: '#c2410c', spice: '#22c55e' },
    smash_burger: { bg1: '#1e1b18', bg2: '#423326', plate: '#f8fafc', accent: '#d97706', spice: '#ef4444' },
    zinger_burger: { bg1: '#271a12', bg2: '#59341a', plate: '#fffbeb', accent: '#ea580c', spice: '#84cc16' },
    garlic_naan: { bg1: '#2c2216', bg2: '#5a452a', plate: '#fef3c7', accent: '#b45309', spice: '#22c55e' },
    loaded_fries: { bg1: '#2c1e0c', bg2: '#634114', plate: '#1e293b', accent: '#eab308', spice: '#ef4444' },
    mango_lassi: { bg1: '#3b2407', bg2: '#78480a', plate: '#fffbeb', accent: '#f59e0b', spice: '#16a34a' },
    mint_margarita: { bg1: '#0a2920', bg2: '#134e3e', plate: '#ecfdf5', accent: '#10b981', spice: '#a3e635' },
  };

  const p = palettes[artType] || palettes.seekh_kebab;

  return (
    <svg
      viewBox="0 0 320 220"
      className={className}
      preserveAspectRatio="xMidYMid slice"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={`bg_${artType}`} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor={p.bg1} />
          <stop offset="100%" stopColor={p.bg2} />
        </linearGradient>
        <radialGradient id={`glow_${artType}`} cx="50%" cy="50%" r="55%">
          <stop offset="0%" stopColor={primaryColor} stopOpacity="0.28" />
          <stop offset="100%" stopColor={p.bg1} stopOpacity="0" />
        </radialGradient>
      </defs>

      <rect width="320" height="220" fill={`url(#bg_${artType})`} />
      <circle cx="160" cy="110" r="110" fill={`url(#glow_${artType})`} />

      {/* Subtle table grain lines */}
      <line x1="0" y1="185" x2="320" y2="185" stroke="#ffffff" strokeOpacity="0.06" strokeWidth="1" />
      <line x1="0" y1="35" x2="320" y2="35" stroke="#ffffff" strokeOpacity="0.05" strokeWidth="1" />

      {(artType === 'seekh_kebab' || artType === 'malai_boti') && (
        <g transform="translate(160, 112)">
          <ellipse cx="0" cy="6" rx="94" ry="56" fill="#000000" fillOpacity="0.32" />
          <ellipse cx="0" cy="0" rx="92" ry="54" fill={p.plate} />
          <ellipse cx="0" cy="0" rx="78" ry="44" fill="none" stroke="#d6d3d1" strokeWidth="1.5" />
          {/* Skewers */}
          {artType === 'seekh_kebab' ? (
            <>
              <rect x="-56" y="-22" width="112" height="14" rx="7" fill="#7c2d12" />
              <rect x="-52" y="-19" width="104" height="5" rx="2.5" fill="#9a3412" />
              <rect x="-60" y="-2" width="120" height="14" rx="7" fill="#6c230d" />
              <rect x="-56" y="1" width="112" height="5" rx="2.5" fill="#9a3412" />
              <rect x="-50" y="17" width="100" height="14" rx="7" fill="#7c2d12" />
            </>
          ) : (
            <>
              <circle cx="-36" cy="-10" r="15" fill="#e7d3b0" stroke="#b45309" strokeWidth="2" />
              <circle cx="-8" cy="-14" r="16" fill="#f3e3c6" stroke="#b45309" strokeWidth="2" />
              <circle cx="22" cy="-10" r="15" fill="#e7d3b0" stroke="#b45309" strokeWidth="2" />
              <circle cx="-22" cy="14" r="15" fill="#f3e3c6" stroke="#b45309" strokeWidth="2" />
              <circle cx="10" cy="14" r="16" fill="#e7d3b0" stroke="#b45309" strokeWidth="2" />
            </>
          )}
          {/* Onion rings & mint garnish */}
          <circle cx="52" cy="12" r="10" fill="none" stroke="#c084fc" strokeWidth="2.5" />
          <circle cx="-54" cy="12" r="9" fill={p.spice} fillOpacity="0.85" />
          <circle cx="4" cy="-28" r="4" fill={p.spice} />
          <circle cx="-18" cy="28" r="3.5" fill={p.spice} />
        </g>
      )}

      {(artType === 'chicken_karahi' || artType === 'mutton_karahi') && (
        <g transform="translate(160, 112)">
          <ellipse cx="0" cy="12" rx="84" ry="56" fill="#000000" fillOpacity="0.38" />
          {/* Wok handles */}
          <path d="M -86 -4 C -104 -14, -104 14, -84 8" fill="none" stroke="#9ca3af" strokeWidth="5" strokeLinecap="round" />
          <path d="M 86 -4 C 104 -14, 104 14, 84 8" fill="none" stroke="#9ca3af" strokeWidth="5" strokeLinecap="round" />
          {/* Iron Karahi Wok */}
          <circle cx="0" cy="0" r="76" fill="#1f2937" stroke="#4b5563" strokeWidth="4" />
          <circle cx="0" cy="0" r="64" fill={p.accent} />
          <circle cx="0" cy="0" r="56" fill="#991b1b" fillOpacity="0.55" />
          {/* Simmering pieces & julienned ginger */}
          <ellipse cx="-20" cy="-14" rx="18" ry="12" fill="#7c2d12" />
          <ellipse cx="22" cy="-8" rx="16" ry="13" fill="#7f1d1d" />
          <ellipse cx="-8" cy="20" rx="20" ry="13" fill="#9a3412" />
          <ellipse cx="24" cy="18" rx="14" ry="11" fill="#7c2d12" />
          {/* Ginger strips & green chillies */}
          <line x1="-26" y1="2" x2="-4" y2="-6" stroke="#fde68a" strokeWidth="2.5" strokeLinecap="round" />
          <line x1="6" y1="4" x2="26" y2="12" stroke="#fde68a" strokeWidth="2.5" strokeLinecap="round" />
          <line x1="-10" y1="-26" x2="12" y2="-18" stroke="#fde68a" strokeWidth="2.5" strokeLinecap="round" />
          <ellipse cx="0" cy="0" rx="14" ry="4" transform="rotate(-30)" fill="#22c55e" />
          <circle cx="-32" cy="16" r="4" fill="#4ade80" />
          <circle cx="34" cy="-18" r="4" fill="#4ade80" />
        </g>
      )}

      {(artType === 'sindhi_biryani' || artType === 'tikka_biryani') && (
        <g transform="translate(160, 112)">
          <ellipse cx="0" cy="8" rx="88" ry="62" fill="#000000" fillOpacity="0.32" />
          <circle cx="0" cy="0" r="74" fill="#fafaf9" stroke="#e7e5e4" strokeWidth="3" />
          {/* Saffron & white layered rice base */}
          <circle cx="0" cy="0" r="62" fill="#fef3c7" />
          <path d="M -45 -22 Q 0 -48 45 -18 Q 52 24 0 46 Q -52 24 -45 -22" fill="#f59e0b" fillOpacity="0.65" />
          <path d="M -30 -8 Q 10 -34 38 6 Q 12 36 -30 12 Z" fill="#ea580c" fillOpacity="0.55" />
          {/* Spiced chicken & roasted potato */}
          <ellipse cx="-16" cy="-12" rx="18" ry="12" fill="#9a3412" />
          <ellipse cx="20" cy="12" rx="19" ry="13" fill="#7c2d12" />
          <circle cx="-18" cy="18" r="11" fill="#eab308" />
          {/* Rice grains & coriander */}
          <line x1="-8" y1="-34" x2="-2" y2="-30" stroke="#ffffff" strokeWidth="2" strokeLinecap="round" />
          <line x1="22" y1="-26" x2="28" y2="-22" stroke="#ffffff" strokeWidth="2" strokeLinecap="round" />
          <line x1="-34" y1="6" x2="-28" y2="10" stroke="#ffffff" strokeWidth="2" strokeLinecap="round" />
          <circle cx="6" cy="-2" r="5" fill="#16a34a" />
          <circle cx="-6" cy="4" r="4" fill="#22c55e" />
        </g>
      )}

      {(artType === 'smash_burger' || artType === 'zinger_burger') && (
        <g transform="translate(160, 118)">
          <ellipse cx="0" cy="44" rx="82" ry="18" fill="#000000" fillOpacity="0.35" />
          {/* Bottom bun */}
          <rect x="-58" y="20" width="116" height="20" rx="9" fill="#d97706" />
          {/* Patty 1 */}
          <rect x="-64" y="6" width="128" height="16" rx="6" fill={artType === 'zinger_burger' ? '#c2410c' : '#451a03'} />
          {/* Melted cheddar */}
          <polygon points="-60,6 60,6 44,18 12,10 -24,20 -52,12" fill="#facc15" />
          {/* Lettuce */}
          <path d="M -64 4 Q -48 -6 -32 4 Q -16 -6 0 4 Q 16 -6 32 4 Q 48 -6 64 4" fill="none" stroke="#4ade80" strokeWidth="6" strokeLinecap="round" />
          {/* Patty 2 / Tomato */}
          <rect x="-56" y="-12" width="112" height="12" rx="5" fill={artType === 'zinger_burger' ? '#dc2626' : '#572208'} />
          {/* Brioche Top Bun */}
          <path d="M -60 -12 C -60 -58, 60 -58, 60 -12 Z" fill="#b45309" />
          <path d="M -48 -18 C -44 -46, 44 -46, 48 -18 Z" fill="#d97706" fillOpacity="0.65" />
          {/* Sesame seeds */}
          <ellipse cx="-22" cy="-32" rx="4" ry="2" fill="#fef3c7" />
          <ellipse cx="4" cy="-38" rx="4" ry="2" fill="#fef3c7" />
          <ellipse cx="26" cy="-30" rx="4" ry="2" fill="#fef3c7" />
          <ellipse cx="-6" cy="-24" rx="4" ry="2" fill="#fef3c7" />
        </g>
      )}

      {(artType === 'garlic_naan' || artType === 'loaded_fries') && (
        <g transform="translate(160, 112)">
          {artType === 'garlic_naan' ? (
            <>
              <ellipse cx="0" cy="10" rx="84" ry="52" fill="#000000" fillOpacity="0.3" />
              <path d="M -78 12 C -74 -44, 48 -56, 76 -4 C 92 26, 42 54, -22 50 C -62 48, -80 34, -78 12 Z" fill="#f5d08a" stroke="#b45309" strokeWidth="3" />
              {/* Charred tandoor blisters */}
              <ellipse cx="-24" cy="-14" rx="14" ry="8" fill="#92400e" fillOpacity="0.5" />
              <ellipse cx="24" cy="-6" rx="16" ry="9" fill="#78350f" fillOpacity="0.45" />
              <ellipse cx="-8" cy="18" rx="18" ry="9" fill="#92400e" fillOpacity="0.4" />
              {/* Garlic & coriander flecks */}
              <circle cx="-10" cy="-2" r="4" fill="#16a34a" />
              <circle cx="14" cy="14" r="3.5" fill="#15803d" />
              <circle cx="-34" cy="12" r="3.5" fill="#22c55e" />
              <circle cx="4" cy="-22" r="3" fill="#fef9c3" />
            </>
          ) : (
            <>
              <ellipse cx="0" cy="40" rx="74" ry="16" fill="#000000" fillOpacity="0.35" />
              {/* Fries basket */}
              <rect x="-54" y="-6" width="108" height="44" rx="10" fill="#1e293b" stroke="#475569" strokeWidth="2" />
              {/* Crispy golden fries */}
              <rect x="-42" y="-44" width="12" height="50" rx="4" transform="rotate(-12 -36 -18)" fill="#facc15" />
              <rect x="-24" y="-52" width="12" height="58" rx="4" transform="rotate(-5 -18 -20)" fill="#eab308" />
              <rect x="-6" y="-54" width="12" height="60" rx="4" fill="#fde047" />
              <rect x="12" y="-50" width="12" height="56" rx="4" transform="rotate(6 18 -20)" fill="#facc15" />
              <rect x="30" y="-42" width="12" height="48" rx="4" transform="rotate(14 36 -18)" fill="#eab308" />
              {/* Garlic mayo drizzle */}
              <path d="M -38 -16 Q -18 -28 0 -14 Q 18 -26 38 -12" fill="none" stroke="#fffbeb" strokeWidth="5" strokeLinecap="round" />
              <circle cx="-12" cy="-24" r="3.5" fill="#dc2626" />
              <circle cx="16" cy="-18" r="3.5" fill="#dc2626" />
            </>
          )}
        </g>
      )}

      {(artType === 'mango_lassi' || artType === 'mint_margarita') && (
        <g transform="translate(160, 112)">
          <ellipse cx="0" cy="56" rx="44" ry="10" fill="#000000" fillOpacity="0.35" />
          {/* Tall chilled glass */}
          <polygon points="-34,-54 34,-54 24,52 -24,52" fill="#ffffff" fillOpacity="0.18" stroke="#ffffff" strokeOpacity="0.45" strokeWidth="2.5" />
          <polygon points="-29,-34 29,-34 21,47 -21,47" fill={p.accent} />
          {/* Foam / Ice */}
          <ellipse cx="0" cy="-34" rx="29" ry="7" fill="#ffffff" fillOpacity="0.7" />
          {/* Straw */}
          <line x1="12" y1="-72" x2="-4" y2="24" stroke="#f8fafc" strokeWidth="4" strokeLinecap="round" />
          {/* Lime / Mango garnish */}
          <circle cx="-28" cy="-48" r="14" fill={p.spice} stroke="#ffffff" strokeWidth="2" />
        </g>
      )}
    </svg>
  );
};

interface CategoryBannerProps {
  bannerArt: MenuCategory['bannerArt'];
  title: string;
  description: string;
  primaryColor: string;
}

export const CategoryBanner: React.FC<CategoryBannerProps> = ({
  bannerArt,
  title,
  description,
  primaryColor,
}) => {
  const artGradients: Record<MenuCategory['bannerArt'], [string, string]> = {
    bbq: ['#29130c', '#6c2410'],
    karahi: ['#2e100d', '#7f1d1d'],
    biryani: ['#331f07', '#854d0e'],
    burgers: ['#1c1917', '#44403c'],
    sides: ['#261d12', '#5c4022'],
    drinks: ['#062c22', '#0f5e48'],
  };
  const [c1, c2] = artGradients[bannerArt] || artGradients.bbq;

  return (
    <div
      className="relative overflow-hidden rounded-xl px-6 py-7 text-white mb-5"
      style={{
        background: `linear-gradient(120deg, ${c1} 0%, ${c2} 70%, ${primaryColor} 100%)`,
      }}
    >
      <svg
        className="absolute right-0 top-0 h-full w-64 opacity-15 pointer-events-none"
        viewBox="0 0 240 120"
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        <circle cx="195" cy="60" r="78" fill="none" stroke="#ffffff" strokeWidth="1.5" />
        <circle cx="195" cy="60" r="52" fill="none" stroke="#ffffff" strokeWidth="1" />
        <circle cx="195" cy="60" r="26" fill="none" stroke="#ffffff" strokeWidth="1" />
      </svg>
      <div className="relative z-10 max-w-2xl">
        <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-white">{title}</h2>
        {description && (
          <p className="mt-1 text-sm text-white/80 leading-relaxed">{description}</p>
        )}
      </div>
    </div>
  );
};
