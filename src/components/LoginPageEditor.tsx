import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Clock,
  Image as ImageIcon,
  Layers,
  Loader2,
  Monitor,
  Palette,
  Plus,
  RotateCcw,
  Save,
  Smartphone,
  Sparkles,
  Trash2,
  Type,
  Upload,
} from 'lucide-react';
import type {
  ActivityLog,
  ConsoleLoginPageConfig,
} from '../../shared/types.ts';
import {
  checkLoginContrastWarnings,
  DEFAULT_CONSOLE_LOGIN_CONFIG,
  isValidHexColor,
  LOGIN_COLOR_PRESETS,
  normalizeLoginPageConfig,
  sanitizeSafeLinkUrl,
  type ConsoleLoginLink,
  type LoginIdentifierIcon,
  type LoginLogoPlacement,
  type LoginPasswordIcon,
} from '../../shared/loginPageConfig.ts';
import { apiRequest, formatDateTime, validateAndCompressLogoFile } from '../lib/api.ts';
import { CONSOLE_UI } from '../lib/consoleTheme.ts';
import {
  ConsoleLoginStage,
  renderIdentifierFieldIcon,
  renderPasswordFieldIcon,
} from './ConsoleAuth.tsx';
import { ConfirmModal } from './SharedUi.tsx';

type EditorSection = 'text' | 'fields' | 'header_footer' | 'logo' | 'colors';

interface LoginPageEditorProps {
  onFeedback: (message: string) => void;
  onDirtyChange: (dirty: boolean) => void;
}

function stableConfigKey(cfg: ConsoleLoginPageConfig): string {
  return JSON.stringify({
    eyebrowText: cfg.eyebrowText,
    mainHeading: cfg.mainHeading,
    heroSubtitle: cfg.heroSubtitle,
    heroDescription: cfg.heroDescription,
    formTitle: cfg.formTitle,
    formSubtitle: cfg.formSubtitle,
    buttonText: cfg.buttonText,
    footnoteText: cfg.footnoteText,
    statusText: cfg.statusText,
    identifierLabel: cfg.identifierLabel,
    identifierPlaceholder: cfg.identifierPlaceholder,
    identifierIcon: cfg.identifierIcon,
    passwordLabel: cfg.passwordLabel,
    passwordPlaceholder: cfg.passwordPlaceholder,
    passwordIcon: cfg.passwordIcon,
    showHeader: cfg.showHeader,
    headerBrandText: cfg.headerBrandText,
    headerBackLinkText: cfg.headerBackLinkText,
    headerLinks: cfg.headerLinks,
    showFooter: cfg.showFooter,
    footerText: cfg.footerText,
    footerLinks: cfg.footerLinks,
    logoUrl: cfg.logoUrl,
    logoPlacement: cfg.logoPlacement,
    accentColor: cfg.accentColor,
    buttonColor: cfg.buttonColor,
    leftBgColor: cfg.leftBgColor,
    rightBgColor: cfg.rightBgColor,
    primaryTextColor: cfg.primaryTextColor,
    mutedTextColor: cfg.mutedTextColor,
    cardTintColor: cfg.cardTintColor,
  });
}

const IDENTIFIER_ICON_OPTIONS: { id: LoginIdentifierIcon; label: string }[] = [
  { id: 'user', label: 'Person' },
  { id: 'mail', label: 'Mail' },
  { id: 'at_sign', label: 'Handle' },
  { id: 'badge', label: 'ID Badge' },
];

const PASSWORD_ICON_OPTIONS: { id: LoginPasswordIcon; label: string }[] = [
  { id: 'lock', label: 'Padlock' },
  { id: 'key', label: 'Key' },
  { id: 'shield', label: 'Shield' },
];

const LOGO_PLACEMENT_OPTIONS: { id: LoginLogoPlacement; label: string; hint: string }[] = [
  { id: 'both', label: 'Top-left & Watermark', hint: 'Shows beside brand name and softly in card corner' },
  { id: 'top_left', label: 'Top-left Only', hint: 'Header brand mark only, no card watermark' },
  { id: 'watermark', label: 'Watermark Only', hint: 'Soft watermark inside card corner only' },
  { id: 'hidden', label: 'Hidden', hint: 'Hide logo across the login page' },
];

const SECTION_TABS: { id: EditorSection; label: string; icon: React.ReactNode }[] = [
  { id: 'text', label: 'Text', icon: <Type className="w-3.5 h-3.5" /> },
  { id: 'fields', label: 'Fields', icon: <Layers className="w-3.5 h-3.5" /> },
  { id: 'header_footer', label: 'Header & Footer', icon: <Monitor className="w-3.5 h-3.5" /> },
  { id: 'logo', label: 'Logo', icon: <ImageIcon className="w-3.5 h-3.5" /> },
  { id: 'colors', label: 'Colors', icon: <Palette className="w-3.5 h-3.5" /> },
];

export const LoginPageEditor: React.FC<LoginPageEditorProps> = ({
  onFeedback,
  onDirtyChange,
}) => {
  const [section, setSection] = useState<EditorSection>('text');
  const [previewDevice, setPreviewDevice] = useState<'desktop' | 'mobile'>('desktop');
  const [savedConfig, setSavedConfig] = useState<ConsoleLoginPageConfig>(
    DEFAULT_CONSOLE_LOGIN_CONFIG
  );
  const [draft, setDraft] = useState<ConsoleLoginPageConfig>(DEFAULT_CONSOLE_LOGIN_CONFIG);
  const [logs, setLogs] = useState<ActivityLog[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [uploadingLogo, setUploadingLogo] = useState(false);
  const [resetConfirmOpen, setResetConfirmOpen] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [hexDrafts, setHexDrafts] = useState<Record<string, string>>({});

  const onFeedbackRef = useRef(onFeedback);
  const onDirtyChangeRef = useRef(onDirtyChange);
  useEffect(() => {
    onFeedbackRef.current = onFeedback;
  }, [onFeedback]);
  useEffect(() => {
    onDirtyChangeRef.current = onDirtyChange;
  }, [onDirtyChange]);

  // Measure preview viewport width to scale live desktop/mobile canvas cleanly
  const previewContainerRef = useRef<HTMLDivElement | null>(null);
  const [previewContainerWidth, setPreviewContainerWidth] = useState(460);

  useEffect(() => {
    const el = previewContainerRef.current;
    if (!el) return;
    const updateWidth = () => {
      if (el.clientWidth > 0) setPreviewContainerWidth(el.clientWidth);
    };
    updateWidth();
    if (typeof ResizeObserver !== 'undefined') {
      const obs = new ResizeObserver(updateWidth);
      obs.observe(el);
      return () => obs.disconnect();
    }
    window.addEventListener('resize', updateWidth);
    return () => window.removeEventListener('resize', updateWidth);
  }, []);

  const loadConfig = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiRequest<{ config: ConsoleLoginPageConfig; logs: ActivityLog[] }>(
        '/api/super/login-page'
      );
      const normalized = normalizeLoginPageConfig(res.config);
      setSavedConfig(normalized);
      setDraft(normalized);
      setHexDrafts({});
      setLogs(res.logs || []);
    } catch (err) {
      onFeedbackRef.current(
        err instanceof Error ? err.message : 'Could not load login page settings.'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadConfig();
  }, [loadConfig]);

  const isDirty = useMemo(
    () => stableConfigKey(savedConfig) !== stableConfigKey(draft),
    [savedConfig, draft]
  );

  useEffect(() => {
    onDirtyChangeRef.current(isDirty);
  }, [isDirty]);

  useEffect(() => {
    return () => onDirtyChangeRef.current(false);
  }, []);

  useEffect(() => {
    if (!isDirty) return;
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [isDirty]);

  const contrastWarnings = useMemo(() => checkLoginContrastWarnings(draft), [draft]);

  const invalidLinkIssues = useMemo(() => {
    const issues: string[] = [];
    draft.headerLinks.forEach((lnk, idx) => {
      if ((lnk.label.trim() || lnk.url.trim()) && (!lnk.label.trim() || !sanitizeSafeLinkUrl(lnk.url))) {
        issues.push(`Header link #${idx + 1} needs a label and a valid URL (https://... or /path).`);
      }
    });
    draft.footerLinks.forEach((lnk, idx) => {
      if ((lnk.label.trim() || lnk.url.trim()) && (!lnk.label.trim() || !sanitizeSafeLinkUrl(lnk.url))) {
        issues.push(`Footer link #${idx + 1} needs a label and a valid URL (https://... or /path).`);
      }
    });
    return issues;
  }, [draft.headerLinks, draft.footerLinks]);

  const handleSaveAndPublish = async () => {
    if (!draft.mainHeading.trim()) {
      onFeedback('Main heading cannot be empty.');
      setSection('text');
      return;
    }
    if (!draft.formTitle.trim()) {
      onFeedback('Form title cannot be empty.');
      setSection('text');
      return;
    }
    if (!draft.buttonText.trim()) {
      onFeedback('Button text cannot be empty.');
      setSection('text');
      return;
    }
    if (!draft.identifierLabel.trim() || !draft.passwordLabel.trim()) {
      onFeedback('Both field labels are required.');
      setSection('fields');
      return;
    }
    if (invalidLinkIssues.length > 0) {
      onFeedback(invalidLinkIssues[0]);
      setSection('header_footer');
      return;
    }

    setSaving(true);
    try {
      const res = await apiRequest<{
        config: ConsoleLoginPageConfig;
        logs: ActivityLog[];
      }>('/api/super/login-page', {
        method: 'PUT',
        body: draft,
      });
      const published = normalizeLoginPageConfig(res.config);
      setSavedConfig(published);
      setDraft(published);
      setHexDrafts({});
      if (Array.isArray(res.logs)) {
        setLogs(res.logs);
      }
      onFeedback('Console login page published for all Console users.');
    } catch (err) {
      onFeedback(err instanceof Error ? err.message : 'Failed to publish login page.');
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmReset = async () => {
    setResetting(true);
    try {
      const res = await apiRequest<{
        config: ConsoleLoginPageConfig;
        logs: ActivityLog[];
      }>('/api/super/login-page/reset', {
        method: 'POST',
      });
      const resetCfg = normalizeLoginPageConfig(res.config);
      setSavedConfig(resetCfg);
      setDraft(resetCfg);
      setHexDrafts({});
      if (Array.isArray(res.logs)) {
        setLogs(res.logs);
      }
      setResetConfirmOpen(false);
      onFeedback('Console login page reset to the default dark glass theme.');
    } catch (err) {
      onFeedback(err instanceof Error ? err.message : 'Failed to reset login page.');
    } finally {
      setResetting(false);
    }
  };

  const handleLogoFileSelected = async (file: File) => {
    setUploadingLogo(true);
    try {
      const payload = await validateAndCompressLogoFile(file);
      const res = await apiRequest<{
        config: ConsoleLoginPageConfig;
        logs: ActivityLog[];
      }>('/api/super/login-page/logo', {
        method: 'POST',
        body: {
          action: 'upload',
          filename: payload.filename,
          mimeType: payload.mimeType,
          dataBase64: payload.dataBase64,
        },
      });
      setSavedConfig((prev) => ({ ...prev, logoUrl: res.config.logoUrl }));
      setDraft((prev) => ({ ...prev, logoUrl: res.config.logoUrl }));
      if (Array.isArray(res.logs)) {
        setLogs(res.logs);
      }
      onFeedback('Login logo compressed and published.');
    } catch (err) {
      onFeedback(err instanceof Error ? err.message : 'Could not upload logo.');
    } finally {
      setUploadingLogo(false);
    }
  };

  const handleRemoveLogo = async () => {
    setUploadingLogo(true);
    try {
      const res = await apiRequest<{
        config: ConsoleLoginPageConfig;
        logs: ActivityLog[];
      }>('/api/super/login-page/logo', {
        method: 'POST',
        body: { action: 'remove' },
      });
      setSavedConfig((prev) => ({ ...prev, logoUrl: '' }));
      setDraft((prev) => ({ ...prev, logoUrl: '' }));
      if (Array.isArray(res.logs)) {
        setLogs(res.logs);
      }
      onFeedback('Custom login logo removed.');
    } catch (err) {
      onFeedback(err instanceof Error ? err.message : 'Could not remove logo.');
    } finally {
      setUploadingLogo(false);
    }
  };

  const updateLinkList = (
    target: 'headerLinks' | 'footerLinks',
    idx: number,
    patch: Partial<ConsoleLoginLink>
  ) => {
    setDraft((prev) => {
      const list = [...prev[target]];
      list[idx] = { ...list[idx], ...patch };
      return { ...prev, [target]: list };
    });
  };

  const addLink = (target: 'headerLinks' | 'footerLinks', max: number) => {
    setDraft((prev) => {
      if (prev[target].length >= max) return prev;
      return {
        ...prev,
        [target]: [...prev[target], { label: '', url: '' }],
      };
    });
  };

  const removeLink = (target: 'headerLinks' | 'footerLinks', idx: number) => {
    setDraft((prev) => ({
      ...prev,
      [target]: prev[target].filter((_, i) => i !== idx),
    }));
  };

  type ColorFieldKey =
    | 'accentColor'
    | 'buttonColor'
    | 'leftBgColor'
    | 'rightBgColor'
    | 'primaryTextColor'
    | 'mutedTextColor'
    | 'cardTintColor';

  const renderColorInput = (key: ColorFieldKey, label: string, hint: string) => {
    const value = draft[key];
    const textVal = hexDrafts[key] ?? value;
    const isHexValid = isValidHexColor(textVal);

    return (
      <div
        key={key}
        className="p-3 rounded-[16px] border border-[var(--console-glass-border)] bg-[var(--console-glass)] flex items-center justify-between gap-3"
      >
        <div className="min-w-0">
          <div className="text-xs font-semibold text-[var(--console-text)]">{label}</div>
          <div className="text-[11px] text-[var(--console-muted)]">{hint}</div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <input
            type="color"
            aria-label={`${label} color picker`}
            value={value}
            onChange={(e) => {
              const nextHex = e.target.value.toUpperCase();
              setHexDrafts((prev) => {
                const copy = { ...prev };
                delete copy[key];
                return copy;
              });
              setDraft((prev) => ({ ...prev, [key]: nextHex }));
            }}
            className="w-9 h-9 rounded-[10px] border border-[var(--console-glass-border)] bg-transparent cursor-pointer p-0.5"
          />
          <input
            type="text"
            aria-label={`${label} hex code`}
            value={textVal}
            maxLength={7}
            onChange={(e) => {
              const raw = e.target.value.toUpperCase();
              setHexDrafts((prev) => ({ ...prev, [key]: raw }));
              if (isValidHexColor(raw)) {
                setDraft((prev) => ({ ...prev, [key]: raw.trim().toUpperCase() }));
              }
            }}
            onBlur={() => {
              setHexDrafts((prev) => {
                const copy = { ...prev };
                delete copy[key];
                return copy;
              });
            }}
            className={`w-24 h-9 px-2.5 text-xs font-mono uppercase rounded-[12px] border focus:outline-none ${
              isHexValid
                ? 'bg-[var(--console-glass)] border-[var(--console-glass-border)] text-[var(--console-text)]'
                : 'bg-[var(--console-danger-soft)] border-[var(--console-danger-border)] text-[var(--console-danger-text)]'
            }`}
          />
        </div>
      </div>
    );
  };

  if (loading) {
    return (
      <div className={`${CONSOLE_UI.cardSm} p-8 flex items-center justify-center gap-2 text-xs text-[var(--console-muted)]`}>
        <Loader2 className="w-4 h-4 animate-spin text-[var(--console-accent)]" />
        Loading Console Login Page Editor...
      </div>
    );
  }

  const desktopCanvasWidth = 960;
  const mobileCanvasWidth = 400;
  const targetWidth = previewDevice === 'desktop' ? desktopCanvasWidth : mobileCanvasWidth;
  const previewScale = Math.min(1, Math.max(0.28, (previewContainerWidth - 4) / targetWidth));
  const stageEstimatedHeight = 720;

  return (
    <div className="space-y-6">
      {/* Top Action Header */}
      <div className={`${CONSOLE_UI.cardSm} p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4`}>
        <div>
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-lg sm:text-xl font-bold text-[var(--console-text)] tracking-tight">
              Console Login Page Editor
            </h1>
            {isDirty && (
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--console-accent)]">
                <span
                  aria-hidden="true"
                  className="w-2 h-2 rounded-full bg-[var(--console-accent)] shadow-[0_0_8px_var(--console-accent)]"
                />
                Unsaved changes
              </span>
            )}
          </div>
          <p className="text-xs text-[var(--console-muted)] mt-1">
            Customize the shared sign-in screen for Super Admin, Bosses, and Branch Managers. Sign-in security, passwords, and roles stay untouched.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => setResetConfirmOpen(true)}
            disabled={saving || resetting}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2.5 text-xs font-semibold disabled:opacity-50 ${CONSOLE_UI.btnSecondary}`}
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reset to Default
          </button>
          <button
            type="button"
            onClick={handleSaveAndPublish}
            disabled={saving || !isDirty}
            className={`inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-bold disabled:opacity-50 ${CONSOLE_UI.btnPrimary}`}
          >
            {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
            {saving ? 'Publishing...' : 'Save and Publish'}
          </button>
        </div>
      </div>

      {/* Main Split Editor + Live Preview */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Left Controls Column */}
        <div className="xl:col-span-6 space-y-4">
          {/* Plain Section Navigation Tabs */}
          <div className={`${CONSOLE_UI.cardSm} p-1.5 flex flex-wrap gap-1`}>
            {SECTION_TABS.map((t) => {
              const active = section === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setSection(t.id)}
                  className={`flex-1 min-w-[96px] inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-[14px] text-xs font-semibold transition-all ${
                    active ? CONSOLE_UI.navItemActive : CONSOLE_UI.navItemInactive
                  }`}
                >
                  {t.icon}
                  <span>{t.label}</span>
                </button>
              );
            })}
          </div>

          {/* Section Controls Card */}
          <div className={`${CONSOLE_UI.cardSm} p-4 sm:p-5 space-y-4`}>
            {section === 'text' && (
              <div className="space-y-4 text-xs">
                <div>
                  <h2 className="text-sm font-bold text-[var(--console-text)]">Page &amp; Form Text</h2>
                  <p className="text-[11px] text-[var(--console-muted)] mt-0.5">
                    Edit every heading, caption, button label, and status line shown on the login page.
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label className="block">
                    <span className="block font-semibold text-[var(--console-text)]/85 mb-1">
                      Eyebrow Label
                    </span>
                    <input
                      type="text"
                      maxLength={80}
                      value={draft.eyebrowText}
                      onChange={(e) => setDraft({ ...draft, eyebrowText: e.target.value })}
                      className={`w-full h-10 px-3 text-xs ${CONSOLE_UI.input}`}
                    />
                  </label>
                  <label className="block">
                    <span className="block font-semibold text-[var(--console-text)]/85 mb-1">
                      Bottom-Left Status Text
                    </span>
                    <input
                      type="text"
                      maxLength={100}
                      value={draft.statusText}
                      onChange={(e) => setDraft({ ...draft, statusText: e.target.value })}
                      className={`w-full h-10 px-3 text-xs ${CONSOLE_UI.input}`}
                    />
                  </label>
                </div>

                <label className="block">
                  <span className="block font-semibold text-[var(--console-text)]/85 mb-1">
                    Main Heading
                  </span>
                  <input
                    type="text"
                    maxLength={120}
                    value={draft.mainHeading}
                    onChange={(e) => setDraft({ ...draft, mainHeading: e.target.value })}
                    className={`w-full h-10 px-3 text-xs ${CONSOLE_UI.input}`}
                  />
                </label>

                <label className="block">
                  <span className="block font-semibold text-[var(--console-text)]/85 mb-1">
                    Subtitle
                  </span>
                  <textarea
                    rows={2}
                    maxLength={240}
                    value={draft.heroSubtitle}
                    onChange={(e) => setDraft({ ...draft, heroSubtitle: e.target.value })}
                    className={`w-full p-3 text-xs ${CONSOLE_UI.input}`}
                  />
                </label>

                <label className="block">
                  <span className="block font-semibold text-[var(--console-text)]/85 mb-1">
                    Description
                  </span>
                  <input
                    type="text"
                    maxLength={240}
                    value={draft.heroDescription}
                    onChange={(e) => setDraft({ ...draft, heroDescription: e.target.value })}
                    className={`w-full h-10 px-3 text-xs ${CONSOLE_UI.input}`}
                  />
                </label>

                <div className="pt-2 border-t border-[var(--console-divider)] grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label className="block">
                    <span className="block font-semibold text-[var(--console-text)]/85 mb-1">
                      Form Title
                    </span>
                    <input
                      type="text"
                      maxLength={80}
                      value={draft.formTitle}
                      onChange={(e) => setDraft({ ...draft, formTitle: e.target.value })}
                      className={`w-full h-10 px-3 text-xs ${CONSOLE_UI.input}`}
                    />
                  </label>
                  <label className="block">
                    <span className="block font-semibold text-[var(--console-text)]/85 mb-1">
                      Sign-In Button Text
                    </span>
                    <input
                      type="text"
                      maxLength={50}
                      value={draft.buttonText}
                      onChange={(e) => setDraft({ ...draft, buttonText: e.target.value })}
                      className={`w-full h-10 px-3 text-xs ${CONSOLE_UI.input}`}
                    />
                  </label>
                </div>

                <label className="block">
                  <span className="block font-semibold text-[var(--console-text)]/85 mb-1">
                    Form Subtitle
                  </span>
                  <input
                    type="text"
                    maxLength={240}
                    value={draft.formSubtitle}
                    onChange={(e) => setDraft({ ...draft, formSubtitle: e.target.value })}
                    className={`w-full h-10 px-3 text-xs ${CONSOLE_UI.input}`}
                  />
                </label>

                <label className="block">
                  <span className="block font-semibold text-[var(--console-text)]/85 mb-1">
                    Footnote Text
                  </span>
                  <textarea
                    rows={2}
                    maxLength={280}
                    value={draft.footnoteText}
                    onChange={(e) => setDraft({ ...draft, footnoteText: e.target.value })}
                    className={`w-full p-3 text-xs ${CONSOLE_UI.input}`}
                  />
                </label>
              </div>
            )}

            {section === 'fields' && (
              <div className="space-y-5 text-xs">
                <div>
                  <h2 className="text-sm font-bold text-[var(--console-text)]">Sign-In Fields</h2>
                  <p className="text-[11px] text-[var(--console-muted)] mt-0.5">
                    Customize the labels, placeholder hints, and icons for both sign-in boxes. Both required fields always stay active so users can always sign in.
                  </p>
                </div>

                {/* First Field: Identifier */}
                <div className="p-4 rounded-[18px] border border-[var(--console-glass-border)] bg-[var(--console-glass)] space-y-3">
                  <div className="font-bold text-[var(--console-text)]">Username or Email Field</div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <label className="block">
                      <span className="block font-semibold text-[var(--console-text)]/85 mb-1">
                        Field Label
                      </span>
                      <input
                        type="text"
                        maxLength={60}
                        value={draft.identifierLabel}
                        onChange={(e) => setDraft({ ...draft, identifierLabel: e.target.value })}
                        className={`w-full h-10 px-3 text-xs ${CONSOLE_UI.input}`}
                      />
                    </label>
                    <label className="block">
                      <span className="block font-semibold text-[var(--console-text)]/85 mb-1">
                        Placeholder Hint
                      </span>
                      <input
                        type="text"
                        maxLength={100}
                        value={draft.identifierPlaceholder}
                        onChange={(e) =>
                          setDraft({ ...draft, identifierPlaceholder: e.target.value })
                        }
                        className={`w-full h-10 px-3 text-xs ${CONSOLE_UI.input}`}
                      />
                    </label>
                  </div>

                  <div>
                    <span className="block font-semibold text-[var(--console-text)]/85 mb-1.5">
                      Field Icon
                    </span>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                      {IDENTIFIER_ICON_OPTIONS.map((opt) => {
                        const active = draft.identifierIcon === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => setDraft({ ...draft, identifierIcon: opt.id })}
                            className={`p-2.5 rounded-[14px] border flex items-center justify-center gap-2 font-semibold transition-all ${
                              active
                                ? 'border-[var(--console-accent-border)] bg-[var(--console-accent-soft)] text-[var(--console-accent)]'
                                : 'border-[var(--console-glass-border)] text-[var(--console-muted)] hover:text-[var(--console-text)] hover:bg-[var(--console-glass-hover)]'
                            }`}
                          >
                            {renderIdentifierFieldIcon(opt.id, 'w-4 h-4')}
                            <span>{opt.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>

                {/* Second Field: Password */}
                <div className="p-4 rounded-[18px] border border-[var(--console-glass-border)] bg-[var(--console-glass)] space-y-3">
                  <div className="font-bold text-[var(--console-text)]">Password Field</div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <label className="block">
                      <span className="block font-semibold text-[var(--console-text)]/85 mb-1">
                        Field Label
                      </span>
                      <input
                        type="text"
                        maxLength={60}
                        value={draft.passwordLabel}
                        onChange={(e) => setDraft({ ...draft, passwordLabel: e.target.value })}
                        className={`w-full h-10 px-3 text-xs ${CONSOLE_UI.input}`}
                      />
                    </label>
                    <label className="block">
                      <span className="block font-semibold text-[var(--console-text)]/85 mb-1">
                        Placeholder Hint
                      </span>
                      <input
                        type="text"
                        maxLength={100}
                        value={draft.passwordPlaceholder}
                        onChange={(e) =>
                          setDraft({ ...draft, passwordPlaceholder: e.target.value })
                        }
                        className={`w-full h-10 px-3 text-xs ${CONSOLE_UI.input}`}
                      />
                    </label>
                  </div>

                  <div>
                    <span className="block font-semibold text-[var(--console-text)]/85 mb-1.5">
                      Field Icon
                    </span>
                    <div className="grid grid-cols-3 gap-2">
                      {PASSWORD_ICON_OPTIONS.map((opt) => {
                        const active = draft.passwordIcon === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => setDraft({ ...draft, passwordIcon: opt.id })}
                            className={`p-2.5 rounded-[14px] border flex items-center justify-center gap-2 font-semibold transition-all ${
                              active
                                ? 'border-[var(--console-accent-border)] bg-[var(--console-accent-soft)] text-[var(--console-accent)]'
                                : 'border-[var(--console-glass-border)] text-[var(--console-muted)] hover:text-[var(--console-text)] hover:bg-[var(--console-glass-hover)]'
                            }`}
                          >
                            {renderPasswordFieldIcon(opt.id, 'w-4 h-4')}
                            <span>{opt.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </div>
            )}

            {section === 'header_footer' && (
              <div className="space-y-5 text-xs">
                <div>
                  <h2 className="text-sm font-bold text-[var(--console-text)]">Header &amp; Footer</h2>
                  <p className="text-[11px] text-[var(--console-muted)] mt-0.5">
                    Show or hide the top bar and bottom footer, and manage navigation links.
                  </p>
                </div>

                {/* Header Controls */}
                <div className="p-4 rounded-[18px] border border-[var(--console-glass-border)] bg-[var(--console-glass)] space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-[var(--console-text)]">Top Header</span>
                    <label className="inline-flex items-center gap-2 cursor-pointer font-semibold text-[var(--console-text)]">
                      <input
                        type="checkbox"
                        checked={draft.showHeader}
                        onChange={(e) => setDraft({ ...draft, showHeader: e.target.checked })}
                        className="w-4 h-4 accent-[#FF5E00] rounded"
                      />
                      Show header
                    </label>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <label className="block">
                      <span className="block font-semibold text-[var(--console-text)]/85 mb-1">
                        Header Brand Name
                      </span>
                      <input
                        type="text"
                        maxLength={60}
                        value={draft.headerBrandText}
                        onChange={(e) => setDraft({ ...draft, headerBrandText: e.target.value })}
                        className={`w-full h-10 px-3 text-xs ${CONSOLE_UI.input}`}
                      />
                    </label>
                    <label className="block">
                      <span className="block font-semibold text-[var(--console-text)]/85 mb-1">
                        Storefront Return Link Text
                      </span>
                      <input
                        type="text"
                        maxLength={60}
                        value={draft.headerBackLinkText}
                        onChange={(e) => setDraft({ ...draft, headerBackLinkText: e.target.value })}
                        placeholder="Leave blank to hide"
                        className={`w-full h-10 px-3 text-xs ${CONSOLE_UI.input}`}
                      />
                    </label>
                  </div>

                  <div className="space-y-2 pt-1">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-[var(--console-text)]/85">
                        Header Links (max 3)
                      </span>
                      {draft.headerLinks.length < 3 && (
                        <button
                          type="button"
                          onClick={() => addLink('headerLinks', 3)}
                          className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold ${CONSOLE_UI.btnSecondary}`}
                        >
                          <Plus className="w-3 h-3" />
                          Add Link
                        </button>
                      )}
                    </div>
                    {draft.headerLinks.map((lnk, idx) => (
                      <div key={idx} className="flex flex-col sm:flex-row gap-2">
                        <input
                          type="text"
                          placeholder="Label (e.g. Help Center)"
                          maxLength={40}
                          value={lnk.label}
                          onChange={(e) => updateLinkList('headerLinks', idx, { label: e.target.value })}
                          className={`sm:w-40 h-9 px-3 text-xs ${CONSOLE_UI.input}`}
                        />
                        <input
                          type="text"
                          placeholder="https://... or /path"
                          maxLength={300}
                          value={lnk.url}
                          onChange={(e) => updateLinkList('headerLinks', idx, { url: e.target.value })}
                          className={`flex-1 h-9 px-3 text-xs ${CONSOLE_UI.input}`}
                        />
                        <button
                          type="button"
                          onClick={() => removeLink('headerLinks', idx)}
                          aria-label={`Remove header link ${idx + 1}`}
                          className={`px-2.5 h-9 inline-flex items-center justify-center ${CONSOLE_UI.btnDangerSoft}`}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Footer Controls */}
                <div className="p-4 rounded-[18px] border border-[var(--console-glass-border)] bg-[var(--console-glass)] space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-[var(--console-text)]">Page Footer</span>
                    <label className="inline-flex items-center gap-2 cursor-pointer font-semibold text-[var(--console-text)]">
                      <input
                        type="checkbox"
                        checked={draft.showFooter}
                        onChange={(e) => setDraft({ ...draft, showFooter: e.target.checked })}
                        className="w-4 h-4 accent-[#FF5E00] rounded"
                      />
                      Show footer
                    </label>
                  </div>

                  <label className="block">
                    <span className="block font-semibold text-[var(--console-text)]/85 mb-1">
                      Footer Text
                    </span>
                    <input
                      type="text"
                      maxLength={180}
                      value={draft.footerText}
                      onChange={(e) => setDraft({ ...draft, footerText: e.target.value })}
                      className={`w-full h-10 px-3 text-xs ${CONSOLE_UI.input}`}
                    />
                  </label>

                  <div className="space-y-2 pt-1">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-[var(--console-text)]/85">
                        Footer Links (max 4)
                      </span>
                      {draft.footerLinks.length < 4 && (
                        <button
                          type="button"
                          onClick={() => addLink('footerLinks', 4)}
                          className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold ${CONSOLE_UI.btnSecondary}`}
                        >
                          <Plus className="w-3 h-3" />
                          Add Link
                        </button>
                      )}
                    </div>
                    {draft.footerLinks.map((lnk, idx) => (
                      <div key={idx} className="flex flex-col sm:flex-row gap-2">
                        <input
                          type="text"
                          placeholder="Label (e.g. Privacy)"
                          maxLength={40}
                          value={lnk.label}
                          onChange={(e) => updateLinkList('footerLinks', idx, { label: e.target.value })}
                          className={`sm:w-40 h-9 px-3 text-xs ${CONSOLE_UI.input}`}
                        />
                        <input
                          type="text"
                          placeholder="https://... or /path"
                          maxLength={300}
                          value={lnk.url}
                          onChange={(e) => updateLinkList('footerLinks', idx, { url: e.target.value })}
                          className={`flex-1 h-9 px-3 text-xs ${CONSOLE_UI.input}`}
                        />
                        <button
                          type="button"
                          onClick={() => removeLink('footerLinks', idx)}
                          aria-label={`Remove footer link ${idx + 1}`}
                          className={`px-2.5 h-9 inline-flex items-center justify-center ${CONSOLE_UI.btnDangerSoft}`}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>

                {invalidLinkIssues.length > 0 && (
                  <div className="p-3 rounded-[16px] border border-[var(--console-warning-border)] bg-[var(--console-warning-soft)] text-[var(--console-warning-text)] text-xs flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{invalidLinkIssues[0]}</span>
                  </div>
                )}
              </div>
            )}

            {section === 'logo' && (
              <div className="space-y-5 text-xs">
                <div>
                  <h2 className="text-sm font-bold text-[var(--console-text)]">Console Login Logo</h2>
                  <p className="text-[11px] text-[var(--console-muted)] mt-0.5">
                    Upload a PNG, JPG, SVG, or WebP logo. Photos are automatically compressed for quick page loading.
                  </p>
                </div>

                <div className="p-4 rounded-[18px] border border-[var(--console-glass-border)] bg-[var(--console-glass)] flex flex-wrap items-center justify-between gap-4">
                  <div className="flex items-center gap-3.5">
                    <div className="w-16 h-16 rounded-[14px] border border-[var(--console-glass-border)] bg-[var(--console-surface)] flex items-center justify-center overflow-hidden p-2 shrink-0">
                      {draft.logoUrl ? (
                        <img
                          src={draft.logoUrl}
                          alt="Uploaded Console login logo"
                          className="w-full h-full object-contain"
                        />
                      ) : (
                        <span className="text-[11px] text-[var(--console-muted)] text-center">
                          Default Mark
                        </span>
                      )}
                    </div>
                    <div>
                      <div className="font-bold text-[var(--console-text)]">
                        {draft.logoUrl ? 'Custom Logo Active' : 'Using Default DineGrid Mark'}
                      </div>
                      <div className="text-[11px] text-[var(--console-muted)] mt-0.5">
                        Supports PNG, JPG, SVG, and WebP
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      id="console-login-logo-input"
                      type="file"
                      accept=".png,.jpg,.jpeg,.webp,.svg,image/png,image/jpeg,image/webp,image/svg+xml"
                      className="hidden"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        e.target.value = '';
                        if (file) handleLogoFileSelected(file);
                      }}
                    />
                    <label
                      htmlFor="console-login-logo-input"
                      className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold cursor-pointer ${CONSOLE_UI.btnSecondary}`}
                    >
                      {uploadingLogo ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Upload className="w-3.5 h-3.5 text-[var(--console-accent)]" />
                      )}
                      {draft.logoUrl ? 'Replace Logo' : 'Upload Logo'}
                    </label>
                    {draft.logoUrl && (
                      <button
                        type="button"
                        disabled={uploadingLogo}
                        onClick={handleRemoveLogo}
                        className={`inline-flex items-center gap-1 px-3 py-2 text-xs font-semibold disabled:opacity-50 ${CONSOLE_UI.btnDangerSoft}`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Remove
                      </button>
                    )}
                  </div>
                </div>

                <div>
                  <span className="block font-semibold text-[var(--console-text)]/85 mb-2">
                    Logo Placement
                  </span>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {LOGO_PLACEMENT_OPTIONS.map((opt) => {
                      const active = draft.logoPlacement === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setDraft({ ...draft, logoPlacement: opt.id })}
                          className={`text-left p-3 rounded-[16px] border transition-all ${
                            active
                              ? 'border-[var(--console-accent-border)] bg-[var(--console-accent-soft)]'
                              : 'border-[var(--console-glass-border)] bg-[var(--console-glass)] hover:bg-[var(--console-glass-hover)]'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-bold text-[var(--console-text)]">{opt.label}</span>
                            {active && <Check className="w-3.5 h-3.5 text-[var(--console-accent)] shrink-0" />}
                          </div>
                          <div className="text-[11px] text-[var(--console-muted)] mt-1">{opt.hint}</div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}

            {section === 'colors' && (
              <div className="space-y-5 text-xs">
                <div>
                  <h2 className="text-sm font-bold text-[var(--console-text)]">
                    Colors &amp; Glass Palette
                  </h2>
                  <p className="text-[11px] text-[var(--console-muted)] mt-0.5">
                    Start from a ready-made palette or customize individual colors. Changes apply only to the Console login screen.
                  </p>
                </div>

                {/* Ready-made Presets */}
                <div>
                  <div className="flex items-center gap-1.5 font-semibold text-[var(--console-text)]/85 mb-2">
                    <Sparkles className="w-3.5 h-3.5 text-[var(--console-accent)]" />
                    Ready-Made Palettes
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {LOGIN_COLOR_PRESETS.map((preset) => {
                      const matches =
                        draft.accentColor === preset.colors.accentColor &&
                        draft.buttonColor === preset.colors.buttonColor &&
                        draft.leftBgColor === preset.colors.leftBgColor &&
                        draft.rightBgColor === preset.colors.rightBgColor;
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          onClick={() => {
                            setHexDrafts({});
                            setDraft((prev) => ({ ...prev, ...preset.colors }));
                          }}
                          className={`p-3 rounded-[16px] border text-left flex items-center justify-between gap-3 transition-all ${
                            matches
                              ? 'border-[var(--console-accent-border)] bg-[var(--console-accent-soft)]'
                              : 'border-[var(--console-glass-border)] bg-[var(--console-glass)] hover:bg-[var(--console-glass-hover)]'
                          }`}
                        >
                          <span className="font-semibold text-[var(--console-text)]">
                            {preset.name}
                          </span>
                          <span className="flex items-center gap-1 shrink-0">
                            <span
                              className="w-4 h-4 rounded-full border border-black/15"
                              style={{ backgroundColor: preset.colors.leftBgColor }}
                            />
                            <span
                              className="w-4 h-4 rounded-full border border-black/15"
                              style={{ backgroundColor: preset.colors.accentColor }}
                            />
                            <span
                              className="w-4 h-4 rounded-full border border-black/15"
                              style={{ backgroundColor: preset.colors.primaryTextColor }}
                            />
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Individual Color Pickers */}
                <div className="space-y-2.5">
                  {renderColorInput('accentColor', 'Accent Color', 'Eyebrow text, active icons, and ambient glow')}
                  {renderColorInput('buttonColor', 'Button Color', 'Primary sign-in button fill')}
                  {renderColorInput('leftBgColor', 'Left Panel Background', 'Brand showcase background')}
                  {renderColorInput('rightBgColor', 'Right Panel Background', 'Backdrop behind the login card')}
                  {renderColorInput('primaryTextColor', 'Main Text Color', 'Headings, labels, and typed text')}
                  {renderColorInput('mutedTextColor', 'Secondary Text Color', 'Subtitles, placeholders, and footnotes')}
                  {renderColorInput('cardTintColor', 'Glass Card Tint', 'Soft frosted tint inside the glass card')}
                </div>

                {/* Contrast / Readability Check */}
                {contrastWarnings.length > 0 && (
                  <div className="p-3.5 rounded-[16px] border border-[var(--console-warning-border)] bg-[var(--console-warning-soft)] text-[var(--console-warning-text)] space-y-1.5">
                    <div className="font-bold flex items-center gap-1.5 text-xs">
                      <AlertTriangle className="w-4 h-4 shrink-0" />
                      Readability Warning
                    </div>
                    <ul className="space-y-1 text-[11px] list-disc pl-4">
                      {contrastWarnings.map((w, i) => (
                        <li key={i}>{w}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Audit / Recent Changes History */}
          <div className={`${CONSOLE_UI.cardSm} p-4 sm:p-5 space-y-3`}>
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-bold text-[var(--console-text)]">
                <Clock className="w-3.5 h-3.5 text-[var(--console-accent)]" />
                Recent Login Page Updates
              </div>
              <span className="text-[11px] text-[var(--console-muted)]">
                {logs.length} recorded
              </span>
            </div>
            {logs.length === 0 ? (
              <p className="text-xs text-[var(--console-muted)]">
                No edits published yet. Every save, logo update, or reset is recorded here.
              </p>
            ) : (
              <div className="divide-y divide-[var(--console-divider)] max-h-56 overflow-y-auto">
                {logs.map((l) => (
                  <div key={l.id} className="py-2.5 flex items-start justify-between gap-3 text-xs">
                    <div className="min-w-0">
                      <div className="font-semibold text-[var(--console-text)] truncate">
                        {l.newValue || l.action}
                      </div>
                      <div className="text-[11px] text-[var(--console-muted)] mt-0.5">
                        {l.userName} · {formatDateTime(l.at)}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Right Sticky Live Preview Column */}
        <div className="xl:col-span-6 xl:sticky xl:top-20 space-y-3">
          <div className={`${CONSOLE_UI.cardSm} p-4 space-y-3`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-bold text-[var(--console-text)]">Live Preview</h2>
                <p className="text-[11px] text-[var(--console-muted)]">
                  Matches what Platform Owners, Bosses, and Managers see before you publish.
                </p>
              </div>
              <div className="flex items-center gap-1 p-1 rounded-[12px] border border-[var(--console-glass-border)] bg-[var(--console-glass)]">
                <button
                  type="button"
                  onClick={() => setPreviewDevice('desktop')}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-[10px] text-xs font-semibold transition-all ${
                    previewDevice === 'desktop'
                      ? CONSOLE_UI.navItemActive
                      : 'text-[var(--console-muted)] hover:text-[var(--console-text)]'
                  }`}
                >
                  <Monitor className="w-3.5 h-3.5" />
                  Desktop
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewDevice('mobile')}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-[10px] text-xs font-semibold transition-all ${
                    previewDevice === 'mobile'
                      ? CONSOLE_UI.navItemActive
                      : 'text-[var(--console-muted)] hover:text-[var(--console-text)]'
                  }`}
                >
                  <Smartphone className="w-3.5 h-3.5" />
                  Mobile
                </button>
              </div>
            </div>

            <div
              ref={previewContainerRef}
              className="w-full rounded-[20px] border border-[var(--console-glass-border)] bg-[#070707] overflow-hidden flex justify-center"
              style={{
                height: `${Math.round(stageEstimatedHeight * previewScale)}px`,
              }}
            >
              <div
                style={{
                  width: `${Math.round(targetWidth * previewScale)}px`,
                  height: `${Math.round(stageEstimatedHeight * previewScale)}px`,
                  overflow: 'hidden',
                  flexShrink: 0,
                }}
              >
                <div
                  style={{
                    width: `${targetWidth}px`,
                    height: `${stageEstimatedHeight}px`,
                    transform: `scale(${previewScale})`,
                    transformOrigin: 'top left',
                  }}
                >
                  <ConsoleLoginStage
                    config={draft}
                    previewMode
                    previewMobile={previewDevice === 'mobile'}
                  />
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      <ConfirmModal
        open={resetConfirmOpen}
        title="Reset Login Page to Default?"
        description="This restores all text, field labels, icons, header/footer links, colors, and removes any custom logo on the shared Console login screen. Everyone logging into the Console will see the default dark glass theme immediately."
        confirmLabel="Reset to Default"
        tone="warning"
        loading={resetting}
        onConfirm={handleConfirmReset}
        onCancel={() => !resetting && setResetConfirmOpen(false)}
      />
    </div>
  );
};
