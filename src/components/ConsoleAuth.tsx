import React, { useEffect, useState } from 'react';
import { motion } from 'motion/react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  AtSign,
  BadgeCheck,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  Mail,
  Shield,
  User,
} from 'lucide-react';
import type { ConsoleLoginPageConfig, ConsoleThemeConfig, PublicUser } from '../../shared/types.ts';
import {
  adjustHexBrightness,
  DEFAULT_CONSOLE_LOGIN_CONFIG,
  getReadableButtonTextColor,
  hexToRgba,
  normalizeLoginPageConfig,
  sanitizeSafeLinkUrl,
  type LoginIdentifierIcon,
  type LoginPasswordIcon,
} from '../../shared/loginPageConfig.ts';
import { apiRequest, setAuthToken } from '../lib/api.ts';

interface AuthStatus {
  superAdminClaimed: boolean;
  companyName: string;
  mainDomain: string;
  minPasswordLength: number;
  loginPageConfig?: ConsoleLoginPageConfig;
}

interface ConsoleAuthProps {
  pendingFirstLoginUser: PublicUser | null;
  onAuthenticated: (
    user: PublicUser,
    token?: string,
    consoleThemeConfig?: ConsoleThemeConfig
  ) => void;
  onBackToStorefront: () => void;
  onCancelFirstLogin: () => void;
  initialError?: string | null;
}

export const DineGridMark: React.FC<{ className?: string }> = ({ className = 'w-6 h-6' }) => (
  <svg
    viewBox="0 0 36 36"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    className={className}
    aria-hidden="true"
  >
    <rect x="3" y="3" width="13" height="13" rx="4" fill="currentColor" />
    <rect x="20" y="3" width="13" height="13" rx="4" fill="currentColor" fillOpacity="0.45" />
    <rect x="3" y="20" width="13" height="13" rx="4" fill="currentColor" fillOpacity="0.45" />
    <rect x="20" y="20" width="13" height="13" rx="4" fill="currentColor" />
  </svg>
);

export function renderIdentifierFieldIcon(icon: LoginIdentifierIcon, className: string) {
  const style = { color: 'var(--login-muted)' };
  switch (icon) {
    case 'mail':
      return <Mail className={className} style={style} />;
    case 'at_sign':
      return <AtSign className={className} style={style} />;
    case 'badge':
      return <BadgeCheck className={className} style={style} />;
    case 'user':
    default:
      return <User className={className} style={style} />;
  }
}

export function renderPasswordFieldIcon(icon: LoginPasswordIcon, className: string) {
  const style = { color: 'var(--login-muted)' };
  switch (icon) {
    case 'key':
      return <KeyRound className={className} style={style} />;
    case 'shield':
      return <Shield className={className} style={style} />;
    case 'lock':
    default:
      return <Lock className={className} style={style} />;
  }
}

interface ConsoleLoginStageProps {
  config: ConsoleLoginPageConfig;
  previewMode?: boolean;
  previewMobile?: boolean;
  loading?: boolean;
  error?: string | null;
  submitting?: boolean;
  isClaimSetup?: boolean;
  pendingFirstLoginUser?: PublicUser | null;
  minPasswordLength?: number;
  // Standard login state
  identifier?: string;
  onIdentifierChange?: (val: string) => void;
  password?: string;
  onPasswordChange?: (val: string) => void;
  showPassword?: boolean;
  onToggleShowPassword?: () => void;
  onLoginSubmit?: (e: React.FormEvent) => void;
  // First-run owner claim state
  setupName?: string;
  onSetupNameChange?: (val: string) => void;
  setupEmail?: string;
  onSetupEmailChange?: (val: string) => void;
  setupPassword?: string;
  onSetupPasswordChange?: (val: string) => void;
  setupConfirm?: string;
  onSetupConfirmChange?: (val: string) => void;
  showSetupPassword?: boolean;
  onToggleShowSetupPassword?: () => void;
  showSetupConfirm?: boolean;
  onToggleShowSetupConfirm?: () => void;
  onClaimSubmit?: (e: React.FormEvent) => void;
  // First-login password change state
  currentTempPassword?: string;
  onCurrentTempPasswordChange?: (val: string) => void;
  newPassword?: string;
  onNewPasswordChange?: (val: string) => void;
  confirmNewPassword?: string;
  onConfirmNewPasswordChange?: (val: string) => void;
  showTempPassword?: boolean;
  onToggleShowTempPassword?: () => void;
  showNewPassword?: boolean;
  onToggleShowNewPassword?: () => void;
  showConfirmNewPassword?: boolean;
  onToggleShowConfirmNewPassword?: () => void;
  onFirstLoginSubmit?: (e: React.FormEvent) => void;
  onCancelFirstLogin?: () => void;
  onBackToStorefront?: () => void;
}

export const ConsoleLoginStage: React.FC<ConsoleLoginStageProps> = ({
  config: rawConfig,
  previewMode = false,
  previewMobile = false,
  loading = false,
  error = null,
  submitting = false,
  isClaimSetup = false,
  pendingFirstLoginUser = null,
  minPasswordLength = 8,
  identifier = '',
  onIdentifierChange,
  password = '',
  onPasswordChange,
  showPassword = false,
  onToggleShowPassword,
  onLoginSubmit,
  setupName = '',
  onSetupNameChange,
  setupEmail = '',
  onSetupEmailChange,
  setupPassword = '',
  onSetupPasswordChange,
  setupConfirm = '',
  onSetupConfirmChange,
  showSetupPassword = false,
  onToggleShowSetupPassword,
  showSetupConfirm = false,
  onToggleShowSetupConfirm,
  onClaimSubmit,
  currentTempPassword = '',
  onCurrentTempPasswordChange,
  newPassword = '',
  onNewPasswordChange,
  confirmNewPassword = '',
  onConfirmNewPasswordChange,
  showTempPassword = false,
  onToggleShowTempPassword,
  showNewPassword = false,
  onToggleShowNewPassword,
  showConfirmNewPassword = false,
  onToggleShowConfirmNewPassword,
  onFirstLoginSubmit,
  onCancelFirstLogin,
  onBackToStorefront,
}) => {
  const cfg = normalizeLoginPageConfig(rawConfig);
  const [logoBroken, setLogoBroken] = useState(false);

  useEffect(() => {
    setLogoBroken(false);
  }, [cfg.logoUrl]);

  const accentHover = adjustHexBrightness(cfg.buttonColor, 26);
  const buttonTextColor = getReadableButtonTextColor(cfg.buttonColor);
  const hasCustomLogo = Boolean(cfg.logoUrl && !logoBroken);
  const showTopLogo = cfg.logoPlacement === 'both' || cfg.logoPlacement === 'top_left';
  const showWatermarkLogo = cfg.logoPlacement === 'both' || cfg.logoPlacement === 'watermark';

  const cardHeading = pendingFirstLoginUser
    ? 'Set Your New Password'
    : isClaimSetup
      ? 'Activate Console Account'
      : cfg.formTitle;

  const loginVars = {
    '--login-accent': cfg.accentColor,
    '--login-accent-soft': hexToRgba(cfg.accentColor, 0.15),
    '--login-accent-border': hexToRgba(cfg.accentColor, 0.35),
    '--login-btn': cfg.buttonColor,
    '--login-btn-hover': accentHover,
    '--login-btn-glow': hexToRgba(cfg.buttonColor, 0.35),
    '--login-btn-text': buttonTextColor,
    '--login-left-bg': cfg.leftBgColor,
    '--login-right-bg': cfg.rightBgColor,
    '--login-text': cfg.primaryTextColor,
    '--login-muted': cfg.mutedTextColor,
    '--login-glass': hexToRgba(cfg.cardTintColor, 0.06),
    '--login-glass-hover': hexToRgba(cfg.cardTintColor, 0.09),
    '--login-glass-border': hexToRgba(cfg.primaryTextColor, 0.12),
    '--login-divider': hexToRgba(cfg.primaryTextColor, 0.08),
    colorScheme: 'dark',
  } as React.CSSProperties;

  const renderBrandMark = (size: 'sm' | 'md') => {
    if (!showTopLogo) return null;
    if (hasCustomLogo) {
      return (
        <div
          className={`${
            size === 'md' ? 'w-10 h-10 rounded-xl' : 'w-8 h-8 rounded-lg'
          } flex items-center justify-center overflow-hidden border p-1 shrink-0`}
          style={{
            backgroundColor: hexToRgba(cfg.accentColor, 0.12),
            borderColor: hexToRgba(cfg.accentColor, 0.32),
          }}
        >
          <img
            src={cfg.logoUrl}
            alt={cfg.headerBrandText}
            referrerPolicy="no-referrer"
            onError={() => setLogoBroken(true)}
            className="w-full h-full object-contain"
          />
        </div>
      );
    }
    return (
      <div
        className={`${
          size === 'md' ? 'w-10 h-10 rounded-xl' : 'w-8 h-8 rounded-lg'
        } flex items-center justify-center border shrink-0`}
        style={{
          backgroundColor: 'var(--login-accent-soft)',
          borderColor: 'var(--login-accent-border)',
          color: 'var(--login-accent)',
        }}
      >
        <DineGridMark className={size === 'md' ? 'w-5 h-5' : 'w-4 h-4'} />
      </div>
    );
  };

  const splitLayoutClass = previewMode
    ? previewMobile
      ? 'flex flex-col min-h-[720px]'
      : 'flex flex-row min-h-[720px]'
    : 'min-h-screen flex flex-col lg:flex-row';

  const leftAsideClass = previewMode
    ? previewMobile
      ? 'hidden'
      : 'flex w-[46%] shrink-0 relative overflow-hidden flex-col justify-between p-10 border-r'
    : 'hidden lg:flex lg:w-[46%] shrink-0 relative overflow-hidden flex-col justify-between p-12 xl:p-16 border-r';

  const rightMainClass = previewMode
    ? previewMobile
      ? 'w-full min-h-[720px] relative overflow-hidden flex flex-col items-center justify-center p-5'
      : 'w-[54%] min-h-[720px] relative overflow-hidden flex flex-col items-center justify-center p-6'
    : 'w-full lg:w-[54%] min-h-screen relative overflow-hidden flex flex-col items-center justify-center p-4 sm:p-8';

  const mobileHeaderClass = previewMode
    ? previewMobile
      ? 'relative z-10 w-full max-w-[500px] flex items-center justify-between gap-3 mb-5'
      : 'hidden'
    : 'relative z-10 w-full max-w-[500px] flex items-center justify-between gap-3 mb-5 lg:hidden';

  return (
    <div
      style={{
        ...loginVars,
        backgroundColor: 'var(--login-right-bg)',
        color: 'var(--login-text)',
      }}
      className={`console-login-scope w-full ${splitLayoutClass} font-display overflow-x-hidden`}
    >
      {/* Left Brand Panel (~46% width) */}
      <aside
        className={leftAsideClass}
        style={{
          backgroundColor: 'var(--login-left-bg)',
          borderColor: 'var(--login-divider)',
        }}
      >
        {/* Decorative thin 1px circle outlines cropped at panel edges */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-28 -right-28 w-[420px] h-[420px] rounded-full border"
          style={{ borderColor: hexToRgba(cfg.accentColor, 0.3) }}
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-12 -right-12 w-[260px] h-[260px] rounded-full border"
          style={{ borderColor: hexToRgba(cfg.accentColor, 0.25) }}
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -bottom-44 -left-36 w-[480px] h-[480px] rounded-full border"
          style={{ borderColor: hexToRgba(cfg.accentColor, 0.25) }}
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute bottom-16 right-[-140px] w-[280px] h-[280px] rounded-full border"
          style={{ borderColor: hexToRgba(cfg.accentColor, 0.25) }}
        />

        {/* Top-left Header (Logo, Brand, Links & Storefront Return) */}
        {cfg.showHeader ? (
          <div className="relative z-10 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              {renderBrandMark('md')}
              <span
                className="text-lg font-bold tracking-[-0.02em] whitespace-nowrap truncate"
                style={{ color: 'var(--login-text)' }}
              >
                {cfg.headerBrandText}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-4">
              {cfg.headerLinks.map((lnk, idx) => {
                const safeHref = sanitizeSafeLinkUrl(lnk.url);
                if (!safeHref) return null;
                return (
                  <a
                    key={`${lnk.label}-${idx}`}
                    href={previewMode ? undefined : safeHref}
                    onClick={previewMode ? (e) => e.preventDefault() : undefined}
                    target={safeHref.startsWith('http') ? '_blank' : undefined}
                    rel={safeHref.startsWith('http') ? 'noopener noreferrer' : undefined}
                    className="text-xs font-medium transition-opacity hover:opacity-100 opacity-75 whitespace-nowrap"
                    style={{ color: 'var(--login-text)' }}
                  >
                    {lnk.label}
                  </a>
                );
              })}

              {cfg.headerBackLinkText && (
                <button
                  type="button"
                  onClick={previewMode ? undefined : onBackToStorefront}
                  className="inline-flex items-center gap-1.5 text-xs font-medium transition-colors whitespace-nowrap hover:opacity-90"
                  style={{ color: 'var(--login-muted)' }}
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  {cfg.headerBackLinkText}
                </button>
              )}
            </div>
          </div>
        ) : (
          <div />
        )}

        {/* Editorial Hero Copy */}
        <motion.div
          initial={previewMode ? false : { opacity: 0, y: 14 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.25 }}
          className="relative z-10 my-auto py-10 max-w-lg"
        >
          {cfg.eyebrowText && (
            <p
              className="text-xs font-semibold uppercase tracking-[0.15em] mb-5"
              style={{ color: 'var(--login-accent)' }}
            >
              {cfg.eyebrowText}
            </p>
          )}
          <h1
            className={`${
              previewMode ? 'text-3xl xl:text-4xl' : 'text-4xl xl:text-[52px]'
            } font-bold tracking-[-0.03em] leading-[1.06] text-balance`}
            style={{ color: 'var(--login-text)' }}
          >
            {cfg.mainHeading}
          </h1>
          {cfg.heroSubtitle && (
            <p
              className="mt-6 text-base leading-relaxed max-w-md"
              style={{ color: 'var(--login-muted)' }}
            >
              {cfg.heroSubtitle}
            </p>
          )}
          {cfg.heroDescription && (
            <p
              className="mt-2.5 text-sm leading-relaxed max-w-md opacity-85"
              style={{ color: 'var(--login-muted)' }}
            >
              {cfg.heroDescription}
            </p>
          )}
        </motion.div>

        {/* Bottom-left live Console status indicator & optional footer */}
        <div className="relative z-10 space-y-3">
          {cfg.statusText && (
            <div
              className="flex items-center gap-3 text-xs font-medium"
              style={{ color: 'var(--login-muted)' }}
            >
              <span
                aria-hidden="true"
                className="w-2.5 h-2.5 rounded-full shrink-0"
                style={{
                  backgroundColor: 'var(--login-accent)',
                  boxShadow: `0 0 12px ${cfg.accentColor}`,
                }}
              />
              <span>{loading ? 'Checking console status...' : cfg.statusText}</span>
            </div>
          )}

          {cfg.showFooter && (cfg.footerText || cfg.footerLinks.length > 0) && (
            <div
              className="pt-3 border-t flex flex-wrap items-center justify-between gap-2 text-[11px]"
              style={{
                borderColor: 'var(--login-divider)',
                color: 'var(--login-muted)',
              }}
            >
              {cfg.footerText && <span>{cfg.footerText}</span>}
              {cfg.footerLinks.length > 0 && (
                <div className="flex flex-wrap items-center gap-3">
                  {cfg.footerLinks.map((lnk, idx) => {
                    const safeHref = sanitizeSafeLinkUrl(lnk.url);
                    if (!safeHref) return null;
                    return (
                      <a
                        key={`${lnk.label}-${idx}`}
                        href={previewMode ? undefined : safeHref}
                        onClick={previewMode ? (e) => e.preventDefault() : undefined}
                        target={safeHref.startsWith('http') ? '_blank' : undefined}
                        rel={safeHref.startsWith('http') ? 'noopener noreferrer' : undefined}
                        className="underline-offset-2 hover:underline"
                        style={{ color: 'var(--login-accent)' }}
                      >
                        {lnk.label}
                      </a>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      </aside>

      {/* Right Glassmorphism Stage (~54% width on desktop, full width on mobile) */}
      <main
        className={rightMainClass}
        style={{
          background: `linear-gradient(135deg, ${cfg.rightBgColor} 0%, ${cfg.leftBgColor} 100%)`,
        }}
      >
        {/* Top-right subtle radial ambient glow */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-32 -right-32 w-[540px] h-[540px] rounded-full blur-3xl opacity-90"
          style={{
            background: `radial-gradient(circle at top right, ${hexToRgba(
              cfg.accentColor,
              0.16
            )} 0%, ${hexToRgba(cfg.accentColor, 0.04)} 38%, transparent 70%)`,
          }}
        />

        {/* Mobile-only compact header for return link & brand */}
        {cfg.showHeader && (
          <div className={mobileHeaderClass}>
            <div className="flex items-center gap-2.5 min-w-0">
              {renderBrandMark('sm')}
              <span
                className="text-sm font-bold tracking-[-0.02em] whitespace-nowrap truncate"
                style={{ color: 'var(--login-text)' }}
              >
                {cfg.headerBrandText}
              </span>
            </div>
            {cfg.headerBackLinkText && (
              <button
                type="button"
                onClick={previewMode ? undefined : onBackToStorefront}
                className="inline-flex items-center gap-1.5 text-xs font-medium transition-colors whitespace-nowrap"
                style={{ color: 'var(--login-muted)' }}
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                {cfg.headerBackLinkText}
              </button>
            )}
          </div>
        )}

        {/* Centered Glass Card (~500px wide, ~600px tall, 32px radius) */}
        <motion.div
          initial={previewMode ? false : { opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.22 }}
          className={`relative z-10 w-full max-w-[500px] ${
            previewMode ? 'min-h-[540px] p-6 sm:p-9' : 'min-h-[600px] p-7 sm:p-[48px]'
          } backdrop-blur-[24px] border rounded-[32px] shadow-[0_24px_64px_rgba(0,0,0,0.45)] flex flex-col justify-between overflow-hidden`}
          style={{
            backgroundColor: 'var(--login-glass)',
            borderColor: 'var(--login-glass-border)',
          }}
        >
          {/* Faint tint in card top-right corner */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute top-0 right-0 w-72 h-72"
            style={{
              background: `radial-gradient(circle at top right, ${hexToRgba(
                cfg.accentColor,
                0.14
              )} 0%, ${hexToRgba(cfg.accentColor, 0.04)} 38%, transparent 70%)`,
            }}
          />

          {/* Faint logo watermark overflowing bottom-right corner */}
          {showWatermarkLogo && (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -bottom-12 -right-12 opacity-15"
              style={{ color: 'var(--login-accent)' }}
            >
              {hasCustomLogo ? (
                <img
                  src={cfg.logoUrl}
                  alt=""
                  referrerPolicy="no-referrer"
                  className="w-44 h-44 object-contain"
                />
              ) : (
                <DineGridMark className="w-48 h-48" />
              )}
            </div>
          )}

          <div className="relative z-10 flex-1 flex flex-col">
            {/* Card Title Block */}
            <div className="mb-8">
              {cfg.eyebrowText && (
                <p
                  className="text-[11px] font-semibold uppercase tracking-[0.15em]"
                  style={{ color: 'var(--login-accent)' }}
                >
                  {cfg.eyebrowText}
                </p>
              )}
              <h2
                className="text-2xl sm:text-[28px] font-bold tracking-[-0.03em] mt-2"
                style={{ color: 'var(--login-text)' }}
              >
                {cardHeading}
              </h2>
            </div>

            {loading ? (
              <div
                className="flex-1 flex flex-col items-center justify-center py-12 gap-3 text-sm"
                style={{ color: 'var(--login-muted)' }}
              >
                <div
                  className="w-6 h-6 rounded-full border-2 animate-spin"
                  style={{
                    borderColor: hexToRgba(cfg.accentColor, 0.3),
                    borderTopColor: cfg.accentColor,
                  }}
                />
                <span>Checking console status...</span>
              </div>
            ) : pendingFirstLoginUser ? (
              <form onSubmit={onFirstLoginSubmit} className="flex-1 flex flex-col gap-5">
                <div
                  className="p-4 rounded-[16px] border text-xs leading-relaxed"
                  style={{
                    backgroundColor: 'var(--login-glass)',
                    borderColor: 'var(--login-glass-border)',
                    color: 'var(--login-muted)',
                  }}
                >
                  Signed in as{' '}
                  <strong style={{ color: 'var(--login-text)' }}>
                    {pendingFirstLoginUser.name}
                  </strong>{' '}
                  (
                  <span className="font-mono" style={{ color: 'var(--login-accent)' }}>
                    {pendingFirstLoginUser.username}
                  </span>
                  ). Enter your temporary password and choose a new private password to enter the
                  Console.
                </div>

                <div>
                  <label
                    className="block text-xs font-semibold mb-2"
                    style={{ color: 'var(--login-text)' }}
                  >
                    Current Temporary Password
                  </label>
                  <div className="relative">
                    <KeyRound
                      className="w-4 h-4 absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none"
                      style={{ color: 'var(--login-muted)' }}
                    />
                    <input
                      type={showTempPassword ? 'text' : 'password'}
                      required
                      value={currentTempPassword}
                      onChange={(e) => onCurrentTempPasswordChange?.(e.target.value)}
                      placeholder="Enter temporary password"
                      className="w-full h-[58px] pl-11 pr-12 text-sm rounded-[16px] border focus:outline-none transition-all"
                      style={{
                        backgroundColor: 'var(--login-glass)',
                        borderColor: 'var(--login-glass-border)',
                        color: 'var(--login-text)',
                      }}
                    />
                    <button
                      type="button"
                      onClick={onToggleShowTempPassword}
                      aria-label={
                        showTempPassword ? 'Hide temporary password' : 'Show temporary password'
                      }
                      className="absolute right-4 top-1/2 -translate-y-1/2 transition-opacity opacity-75 hover:opacity-100 p-1"
                      style={{ color: 'var(--login-muted)' }}
                    >
                      {showTempPassword ? (
                        <EyeOff className="w-4 h-4" />
                      ) : (
                        <Eye className="w-4 h-4" />
                      )}
                    </button>
                  </div>
                </div>

                <div>
                  <label
                    className="block text-xs font-semibold mb-2"
                    style={{ color: 'var(--login-text)' }}
                  >
                    New Password (min {minPasswordLength} characters)
                  </label>
                  <div className="relative">
                    <Lock
                      className="w-4 h-4 absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none"
                      style={{ color: 'var(--login-muted)' }}
                    />
                    <input
                      type={showNewPassword ? 'text' : 'password'}
                      required
                      minLength={minPasswordLength}
                      value={newPassword}
                      onChange={(e) => onNewPasswordChange?.(e.target.value)}
                      placeholder="Enter new password"
                      className="w-full h-[58px] pl-11 pr-12 text-sm rounded-[16px] border focus:outline-none transition-all"
                      style={{
                        backgroundColor: 'var(--login-glass)',
                        borderColor: 'var(--login-glass-border)',
                        color: 'var(--login-text)',
                      }}
                    />
                    <button
                      type="button"
                      onClick={onToggleShowNewPassword}
                      aria-label={showNewPassword ? 'Hide new password' : 'Show new password'}
                      className="absolute right-4 top-1/2 -translate-y-1/2 transition-opacity opacity-75 hover:opacity-100 p-1"
                      style={{ color: 'var(--login-muted)' }}
                    >
                      {showNewPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <div>
                  <label
                    className="block text-xs font-semibold mb-2"
                    style={{ color: 'var(--login-text)' }}
                  >
                    Confirm New Password
                  </label>
                  <div className="relative">
                    <Lock
                      className="w-4 h-4 absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none"
                      style={{ color: 'var(--login-muted)' }}
                    />
                    <input
                      type={showConfirmNewPassword ? 'text' : 'password'}
                      required
                      value={confirmNewPassword}
                      onChange={(e) => onConfirmNewPasswordChange?.(e.target.value)}
                      placeholder="Confirm new password"
                      className="w-full h-[58px] pl-11 pr-12 text-sm rounded-[16px] border focus:outline-none transition-all"
                      style={{
                        backgroundColor: 'var(--login-glass)',
                        borderColor: 'var(--login-glass-border)',
                        color: 'var(--login-text)',
                      }}
                    />
                    <button
                      type="button"
                      onClick={onToggleShowConfirmNewPassword}
                      aria-label={
                        showConfirmNewPassword
                          ? 'Hide confirmation password'
                          : 'Show confirmation password'
                      }
                      className="absolute right-4 top-1/2 -translate-y-1/2 transition-opacity opacity-75 hover:opacity-100 p-1"
                      style={{ color: 'var(--login-muted)' }}
                    >
                      {showConfirmNewPassword ? (
                        <EyeOff className="w-4 h-4" />
                      ) : (
                        <Eye className="w-4 h-4" />
                      )}
                    </button>
                  </div>
                </div>

                {error && (
                  <div className="p-3.5 rounded-[16px] text-xs flex items-start gap-2 bg-red-500/15 border border-red-400/35 text-red-200">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-300" />
                    <span>{error}</span>
                  </div>
                )}

                <div className="mt-auto pt-2 flex flex-col sm:flex-row gap-3">
                  <button
                    type="button"
                    onClick={onCancelFirstLogin}
                    className="h-[58px] px-5 text-xs font-semibold whitespace-nowrap rounded-[16px] border transition-colors"
                    style={{
                      backgroundColor: 'var(--login-glass)',
                      borderColor: 'var(--login-glass-border)',
                      color: 'var(--login-text)',
                    }}
                  >
                    Sign Out
                  </button>
                  <button
                    type="submit"
                    disabled={submitting}
                    className="flex-1 h-[58px] px-6 text-sm font-bold flex items-center justify-between disabled:opacity-50 rounded-[16px] transition-all"
                    style={{
                      backgroundColor: 'var(--login-btn)',
                      color: 'var(--login-btn-text)',
                      boxShadow: `0 10px 30px var(--login-btn-glow)`,
                    }}
                  >
                    <span>{submitting ? 'Updating...' : 'Save Password & Enter Console'}</span>
                    <ArrowRight className="w-5 h-5 shrink-0" />
                  </button>
                </div>
              </form>
            ) : isClaimSetup ? (
              <form onSubmit={onClaimSubmit} className="flex-1 flex flex-col gap-5">
                <p className="text-xs leading-relaxed" style={{ color: 'var(--login-muted)' }}>
                  First-time platform setup: choose a password for the Console owner account. Once
                  claimed, you can manage all restaurants, billing, domains, and issue one-time
                  passwords for restaurant bosses and branch managers.
                </p>

                <div>
                  <label
                    className="block text-xs font-semibold mb-2"
                    style={{ color: 'var(--login-text)' }}
                  >
                    Platform Owner Name
                  </label>
                  <div className="relative">
                    <User
                      className="w-4 h-4 absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none"
                      style={{ color: 'var(--login-muted)' }}
                    />
                    <input
                      type="text"
                      required
                      value={setupName}
                      onChange={(e) => onSetupNameChange?.(e.target.value)}
                      className="w-full h-[58px] pl-11 pr-4 text-sm rounded-[16px] border focus:outline-none transition-all"
                      style={{
                        backgroundColor: 'var(--login-glass)',
                        borderColor: 'var(--login-glass-border)',
                        color: 'var(--login-text)',
                      }}
                    />
                  </div>
                </div>

                <div>
                  <label
                    className="block text-xs font-semibold mb-2"
                    style={{ color: 'var(--login-text)' }}
                  >
                    Email
                  </label>
                  <div className="relative">
                    <Mail
                      className="w-4 h-4 absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none"
                      style={{ color: 'var(--login-muted)' }}
                    />
                    <input
                      type="email"
                      required
                      value={setupEmail}
                      onChange={(e) => onSetupEmailChange?.(e.target.value)}
                      className="w-full h-[58px] pl-11 pr-4 text-sm rounded-[16px] border focus:outline-none transition-all"
                      style={{
                        backgroundColor: 'var(--login-glass)',
                        borderColor: 'var(--login-glass-border)',
                        color: 'var(--login-text)',
                      }}
                    />
                  </div>
                </div>

                <div>
                  <label
                    className="block text-xs font-semibold mb-2"
                    style={{ color: 'var(--login-text)' }}
                  >
                    Console Password (min {minPasswordLength} chars)
                  </label>
                  <div className="relative">
                    <Lock
                      className="w-4 h-4 absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none"
                      style={{ color: 'var(--login-muted)' }}
                    />
                    <input
                      type={showSetupPassword ? 'text' : 'password'}
                      required
                      minLength={minPasswordLength}
                      value={setupPassword}
                      onChange={(e) => onSetupPasswordChange?.(e.target.value)}
                      placeholder="Choose a strong password"
                      className="w-full h-[58px] pl-11 pr-12 text-sm rounded-[16px] border focus:outline-none transition-all"
                      style={{
                        backgroundColor: 'var(--login-glass)',
                        borderColor: 'var(--login-glass-border)',
                        color: 'var(--login-text)',
                      }}
                    />
                    <button
                      type="button"
                      onClick={onToggleShowSetupPassword}
                      aria-label={showSetupPassword ? 'Hide password' : 'Show password'}
                      className="absolute right-4 top-1/2 -translate-y-1/2 transition-opacity opacity-75 hover:opacity-100 p-1"
                      style={{ color: 'var(--login-muted)' }}
                    >
                      {showSetupPassword ? (
                        <EyeOff className="w-4 h-4" />
                      ) : (
                        <Eye className="w-4 h-4" />
                      )}
                    </button>
                  </div>
                </div>

                <div>
                  <label
                    className="block text-xs font-semibold mb-2"
                    style={{ color: 'var(--login-text)' }}
                  >
                    Confirm Password
                  </label>
                  <div className="relative">
                    <Lock
                      className="w-4 h-4 absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none"
                      style={{ color: 'var(--login-muted)' }}
                    />
                    <input
                      type={showSetupConfirm ? 'text' : 'password'}
                      required
                      value={setupConfirm}
                      onChange={(e) => onSetupConfirmChange?.(e.target.value)}
                      placeholder="Re-enter password"
                      className="w-full h-[58px] pl-11 pr-12 text-sm rounded-[16px] border focus:outline-none transition-all"
                      style={{
                        backgroundColor: 'var(--login-glass)',
                        borderColor: 'var(--login-glass-border)',
                        color: 'var(--login-text)',
                      }}
                    />
                    <button
                      type="button"
                      onClick={onToggleShowSetupConfirm}
                      aria-label={
                        showSetupConfirm ? 'Hide confirmation password' : 'Show confirmation password'
                      }
                      className="absolute right-4 top-1/2 -translate-y-1/2 transition-opacity opacity-75 hover:opacity-100 p-1"
                      style={{ color: 'var(--login-muted)' }}
                    >
                      {showSetupConfirm ? (
                        <EyeOff className="w-4 h-4" />
                      ) : (
                        <Eye className="w-4 h-4" />
                      )}
                    </button>
                  </div>
                </div>

                {error && (
                  <div className="p-3.5 rounded-[16px] text-xs flex items-start gap-2 bg-red-500/15 border border-red-400/35 text-red-200">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-300" />
                    <span>{error}</span>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={submitting}
                  className="mt-auto w-full h-[58px] px-6 text-sm font-bold flex items-center justify-between disabled:opacity-50 rounded-[16px] transition-all"
                  style={{
                    backgroundColor: 'var(--login-btn)',
                    color: 'var(--login-btn-text)',
                    boxShadow: `0 10px 30px var(--login-btn-glow)`,
                  }}
                >
                  <span>{submitting ? 'Configuring...' : 'Activate Console'}</span>
                  <ArrowRight className="w-5 h-5 shrink-0" />
                </button>
              </form>
            ) : (
              <form
                onSubmit={previewMode ? (e) => e.preventDefault() : onLoginSubmit}
                className="flex-1 flex flex-col gap-5"
              >
                {cfg.formSubtitle && (
                  <p
                    className="text-xs leading-relaxed -mt-3"
                    style={{ color: 'var(--login-muted)' }}
                  >
                    {cfg.formSubtitle}
                  </p>
                )}

                <div>
                  <label
                    className="block text-xs font-semibold mb-2"
                    style={{ color: 'var(--login-text)' }}
                  >
                    {cfg.identifierLabel}
                  </label>
                  <div className="relative">
                    {renderIdentifierFieldIcon(
                      cfg.identifierIcon,
                      'w-4 h-4 absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none'
                    )}
                    <input
                      type="email"
                      autoComplete="email"
                      required={!previewMode}
                      readOnly={previewMode}
                      value={identifier}
                      onChange={previewMode ? undefined : (e) => onIdentifierChange?.(e.target.value)}
                      placeholder={cfg.identifierPlaceholder}
                      className="w-full h-[58px] pl-11 pr-4 text-sm font-mono placeholder:font-display rounded-[16px] border focus:outline-none transition-all"
                      style={{
                        backgroundColor: 'var(--login-glass)',
                        borderColor: 'var(--login-glass-border)',
                        color: 'var(--login-text)',
                      }}
                    />
                  </div>
                </div>

                <div>
                  <label
                    className="block text-xs font-semibold mb-2"
                    style={{ color: 'var(--login-text)' }}
                  >
                    {cfg.passwordLabel}
                  </label>
                  <div className="relative">
                    {renderPasswordFieldIcon(
                      cfg.passwordIcon,
                      'w-4 h-4 absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none'
                    )}
                    <input
                      type={showPassword ? 'text' : 'password'}
                      required={!previewMode}
                      readOnly={previewMode}
                      value={previewMode ? '••••••••••' : password}
                      onChange={previewMode ? undefined : (e) => onPasswordChange?.(e.target.value)}
                      placeholder={cfg.passwordPlaceholder}
                      className="w-full h-[58px] pl-11 pr-12 text-sm rounded-[16px] border focus:outline-none transition-all"
                      style={{
                        backgroundColor: 'var(--login-glass)',
                        borderColor: 'var(--login-glass-border)',
                        color: 'var(--login-text)',
                      }}
                    />
                    <button
                      type="button"
                      onClick={previewMode ? undefined : onToggleShowPassword}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      className="absolute right-4 top-1/2 -translate-y-1/2 transition-opacity opacity-75 hover:opacity-100 p-1"
                      style={{ color: 'var(--login-muted)' }}
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                {error && (
                  <div className="p-3.5 rounded-[16px] text-xs flex items-start gap-2 bg-red-500/15 border border-red-400/35 text-red-200">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-300" />
                    <span>{error}</span>
                  </div>
                )}

                <div className="pt-1">
                  <button
                    type={previewMode ? 'button' : 'submit'}
                    disabled={submitting}
                    className="w-full h-[58px] px-6 text-sm font-bold flex items-center justify-between disabled:opacity-50 rounded-[16px] transition-all"
                    style={{
                      backgroundColor: 'var(--login-btn)',
                      color: 'var(--login-btn-text)',
                      boxShadow: `0 10px 30px var(--login-btn-glow)`,
                    }}
                  >
                    <span>{submitting ? 'Signing In...' : cfg.buttonText}</span>
                    <ArrowRight className="w-5 h-5 shrink-0" />
                  </button>
                </div>

                {cfg.footnoteText && (
                  <p
                    className="mt-auto pt-4 border-t text-[11px] text-center leading-relaxed"
                    style={{
                      borderColor: 'var(--login-divider)',
                      color: 'var(--login-muted)',
                    }}
                  >
                    {cfg.footnoteText}
                  </p>
                )}
              </form>
            )}
          </div>
        </motion.div>

        {/* Mobile/right footer when shown and left panel is hidden */}
        {cfg.showFooter && (cfg.footerText || cfg.footerLinks.length > 0) && (
          <div
            className={`${
              previewMode ? (previewMobile ? 'flex' : 'hidden') : 'flex lg:hidden'
            } relative z-10 mt-6 w-full max-w-[500px] flex-wrap items-center justify-between gap-2 text-[11px]`}
            style={{ color: 'var(--login-muted)' }}
          >
            {cfg.footerText && <span>{cfg.footerText}</span>}
            {cfg.footerLinks.length > 0 && (
              <div className="flex flex-wrap items-center gap-3">
                {cfg.footerLinks.map((lnk, idx) => {
                  const safeHref = sanitizeSafeLinkUrl(lnk.url);
                  if (!safeHref) return null;
                  return (
                    <a
                      key={`${lnk.label}-${idx}`}
                      href={previewMode ? undefined : safeHref}
                      onClick={previewMode ? (e) => e.preventDefault() : undefined}
                      target={safeHref.startsWith('http') ? '_blank' : undefined}
                      rel={safeHref.startsWith('http') ? 'noopener noreferrer' : undefined}
                      className="underline-offset-2 hover:underline"
                      style={{ color: 'var(--login-accent)' }}
                    >
                      {lnk.label}
                    </a>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </main>
    </div>
  );
};

export const ConsoleAuth: React.FC<ConsoleAuthProps> = ({
  pendingFirstLoginUser,
  onAuthenticated,
  onBackToStorefront,
  onCancelFirstLogin,
  initialError = null,
}) => {
  const [status, setStatus] = useState<AuthStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(initialError);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (initialError) {
      setError(initialError);
    }
  }, [initialError]);

  // First-run Console owner setup form
  const [setupName, setSetupName] = useState('Platform Owner');
  const [setupEmail, setSetupEmail] = useState('owner@dinegrid.pk');
  const [setupPassword, setSetupPassword] = useState('');
  const [setupConfirm, setSetupConfirm] = useState('');
  const [showSetupPassword, setShowSetupPassword] = useState(false);
  const [showSetupConfirm, setShowSetupConfirm] = useState(false);

  // Standard Console login form
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  // Mandatory first-login password update
  const [currentTempPassword, setCurrentTempPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [showTempPassword, setShowTempPassword] = useState(false);
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmNewPassword, setShowConfirmNewPassword] = useState(false);

  useEffect(() => {
    apiRequest<AuthStatus>('/api/auth/status')
      .then((res) => setStatus(res))
      .catch(() => setError('Unable to reach authentication server.'))
      .finally(() => setLoading(false));
  }, []);

  const handleClaimConsoleOwner = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (setupPassword.length < (status?.minPasswordLength || 8)) {
      setError(`Password must be at least ${status?.minPasswordLength || 8} characters.`);
      return;
    }
    if (setupPassword !== setupConfirm) {
      setError('Passwords do not match.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await apiRequest<{ token: string; user: PublicUser }>(
        '/api/auth/bootstrap-super-admin',
        {
          method: 'POST',
          body: { name: setupName, email: setupEmail, password: setupPassword },
        }
      );
      setAuthToken(res.token);
      onAuthenticated(res.user, res.token);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Setup failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const trimmedIdentifier = identifier.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedIdentifier)) {
      setError('Login via username is disabled. Sign in strictly using your registered Email Address and Password.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await apiRequest<{
        token: string;
        user: PublicUser;
        consoleThemeConfig?: ConsoleThemeConfig;
      }>('/api/auth/login', {
        method: 'POST',
        body: { identifier: trimmedIdentifier, password },
      });
      setAuthToken(res.token);
      onAuthenticated(res.user, res.token, res.consoleThemeConfig);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-in failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleFirstLoginChange = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (newPassword.length < (status?.minPasswordLength || 8)) {
      setError(`New password must be at least ${status?.minPasswordLength || 8} characters.`);
      return;
    }
    if (newPassword !== confirmNewPassword) {
      setError('New passwords do not match.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await apiRequest<{ ok: boolean; user: PublicUser }>(
        '/api/auth/first-login-password',
        {
          method: 'POST',
          body: {
            currentPassword: currentTempPassword,
            newPassword,
          },
        }
      );
      onAuthenticated(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Password update failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const isClaimSetup = Boolean(status && !status.superAdminClaimed && !pendingFirstLoginUser);
  // Automatic safe fallback to default glass design if saved settings are missing or broken
  const loginConfig = normalizeLoginPageConfig(
    status?.loginPageConfig || DEFAULT_CONSOLE_LOGIN_CONFIG
  );

  return (
    <ConsoleLoginStage
      config={loginConfig}
      loading={loading}
      error={error}
      submitting={submitting}
      isClaimSetup={isClaimSetup}
      pendingFirstLoginUser={pendingFirstLoginUser}
      minPasswordLength={status?.minPasswordLength || 8}
      identifier={identifier}
      onIdentifierChange={setIdentifier}
      password={password}
      onPasswordChange={setPassword}
      showPassword={showPassword}
      onToggleShowPassword={() => setShowPassword((v) => !v)}
      onLoginSubmit={handleLogin}
      setupName={setupName}
      onSetupNameChange={setSetupName}
      setupEmail={setupEmail}
      onSetupEmailChange={setSetupEmail}
      setupPassword={setupPassword}
      onSetupPasswordChange={setSetupPassword}
      setupConfirm={setupConfirm}
      onSetupConfirmChange={setSetupConfirm}
      showSetupPassword={showSetupPassword}
      onToggleShowSetupPassword={() => setShowSetupPassword((v) => !v)}
      showSetupConfirm={showSetupConfirm}
      onToggleShowSetupConfirm={() => setShowSetupConfirm((v) => !v)}
      onClaimSubmit={handleClaimConsoleOwner}
      currentTempPassword={currentTempPassword}
      onCurrentTempPasswordChange={setCurrentTempPassword}
      newPassword={newPassword}
      onNewPasswordChange={setNewPassword}
      confirmNewPassword={confirmNewPassword}
      onConfirmNewPasswordChange={setConfirmNewPassword}
      showTempPassword={showTempPassword}
      onToggleShowTempPassword={() => setShowTempPassword((v) => !v)}
      showNewPassword={showNewPassword}
      onToggleShowNewPassword={() => setShowNewPassword((v) => !v)}
      showConfirmNewPassword={showConfirmNewPassword}
      onToggleShowConfirmNewPassword={() => setShowConfirmNewPassword((v) => !v)}
      onFirstLoginSubmit={handleFirstLoginChange}
      onCancelFirstLogin={onCancelFirstLogin}
      onBackToStorefront={onBackToStorefront}
    />
  );
};
