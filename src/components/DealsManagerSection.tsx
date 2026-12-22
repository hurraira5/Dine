import React, { useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Calendar,
  Check,
  Edit3,
  Globe,
  Layers,
  Minus,
  Plus,
  Search,
  Store,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import type {
  Deal,
  DealItemRef,
  DealTarget,
  MenuCategory,
  MenuItem,
  PosCategory,
  PosMenuItem,
} from '../../shared/types.ts';
import { apiRequest, formatPKR, type ValidatedImagePayload } from '../lib/api.ts';
import { CONSOLE_UI } from '../lib/consoleTheme.ts';
import { ConfirmModal, MenuImageControl } from './SharedUi.tsx';

interface DealsManagerSectionProps {
  branchId: string;
  branchName: string;
  posEnabled: boolean;
  deals: Deal[];
  categories: MenuCategory[];
  menuItems: MenuItem[];
  posCategories: PosCategory[];
  posMenuItems: PosMenuItem[];
  onChanged: () => Promise<void> | void;
  onFlash: (text: string, tone?: 'info' | 'error') => void;
}

interface DealFormState {
  id?: string;
  target: DealTarget;
  title: string;
  description: string;
  price: string;
  originalPrice: string;
  originalPriceTouched: boolean;
  imageUrl?: string;
  categoryId: string;
  posCategoryId: string;
  items: DealItemRef[];
  active: boolean;
  startDate: string;
  endDate: string;
}

const TARGET_OPTIONS: {
  id: DealTarget;
  label: string;
  shortLabel: string;
  subtitle: string;
  icon: React.ReactNode;
}[] = [
  {
    id: 'both',
    label: 'Both Menus',
    shortLabel: 'Master & POS',
    subtitle: 'Website Master Menu + In-Store POS',
    icon: <Layers className="w-4 h-4" />,
  },
  {
    id: 'master',
    label: 'Master Menu',
    shortLabel: 'Master Menu',
    subtitle: 'Customer website & QR ordering',
    icon: <Globe className="w-4 h-4" />,
  },
  {
    id: 'pos',
    label: 'POS Menu',
    shortLabel: 'POS Menu',
    subtitle: 'Branch cashier POS terminal only',
    icon: <Store className="w-4 h-4" />,
  },
];

function getDealTarget(deal: Deal): DealTarget {
  return deal.target || 'both';
}

function getTargetLabel(target: DealTarget): string {
  if (target === 'master') return 'Master Menu';
  if (target === 'pos') return 'POS Menu';
  return 'Master & POS';
}

function sumDealItems(items: DealItemRef[]): number {
  return Math.round(items.reduce((acc, it) => acc + it.unitPrice * it.quantity, 0));
}

function emptyForm(posEnabled: boolean): DealFormState {
  return {
    target: posEnabled ? 'both' : 'master',
    title: '',
    description: '',
    price: '',
    originalPrice: '',
    originalPriceTouched: false,
    imageUrl: undefined,
    categoryId: '',
    posCategoryId: '',
    items: [],
    active: true,
    startDate: '',
    endDate: '',
  };
}

export const DealsManagerSection: React.FC<DealsManagerSectionProps> = ({
  branchId,
  branchName,
  posEnabled,
  deals,
  categories,
  menuItems,
  posCategories,
  posMenuItems,
  onChanged,
  onFlash,
}) => {
  const [targetFilter, setTargetFilter] = useState<'all' | DealTarget>('all');
  const [searchQuery, setSearchQuery] = useState('');

  // Modal & submission state
  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState<DealFormState>(() => emptyForm(posEnabled));
  const [saving, setSaving] = useState(false);
  const [imageBusy, setImageBusy] = useState(false);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Deal | null>(null);
  const [deleting, setDeleting] = useState(false);

  // Item picker helper state inside modal
  const [pickerSource, setPickerSource] = useState<'master' | 'pos' | 'custom'>('master');
  const [pickerItemKey, setPickerItemKey] = useState('');
  const [customItemName, setCustomItemName] = useState('');
  const [customItemPrice, setCustomItemPrice] = useState('');

  // Regular (non-deal) items so deals don't recursively bundle themselves
  const masterPickableItems = useMemo(() => {
    const options: { key: string; itemId: string; name: string; price: number }[] = [];
    for (const item of menuItems) {
      if (item.dealId) continue;
      if (item.variations.length > 0) {
        for (const v of item.variations) {
          options.push({
            key: `master:${item.id}:${v.id}`,
            itemId: item.id,
            name: `${item.name} (${v.name})`,
            price: v.price,
          });
        }
      } else {
        options.push({
          key: `master:${item.id}:base`,
          itemId: item.id,
          name: item.name,
          price: item.basePrice,
        });
      }
    }
    return options;
  }, [menuItems]);

  const posPickableItems = useMemo(() => {
    const options: { key: string; itemId: string; name: string; price: number }[] = [];
    for (const item of posMenuItems) {
      if (item.dealId) continue;
      if (item.variations.length > 0) {
        for (const v of item.variations) {
          options.push({
            key: `pos:${item.id}:${v.id}`,
            itemId: item.id,
            name: `${item.name} (${v.name})`,
            price: v.price,
          });
        }
      } else {
        options.push({
          key: `pos:${item.id}:base`,
          itemId: item.id,
          name: item.name,
          price: item.basePrice,
        });
      }
    }
    return options;
  }, [posMenuItems]);

  const filteredDeals = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return deals
      .filter((d) => {
        const t = getDealTarget(d);
        if (targetFilter !== 'all' && t !== targetFilter) return false;
        if (q) {
          const inTitle = d.title.toLowerCase().includes(q);
          const inDesc = (d.description || '').toLowerCase().includes(q);
          const inItems = d.items.some((it) => it.name.toLowerCase().includes(q));
          if (!inTitle && !inDesc && !inItems) return false;
        }
        return true;
      })
      .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
  }, [deals, targetFilter, searchQuery]);

  const stats = useMemo(() => {
    let active = 0;
    let masterCount = 0;
    let posCount = 0;
    for (const d of deals) {
      if (d.active) active += 1;
      const t = getDealTarget(d);
      if (t === 'master' || t === 'both') masterCount += 1;
      if (t === 'pos' || t === 'both') posCount += 1;
    }
    return { total: deals.length, active, masterCount, posCount };
  }, [deals]);

  const openCreateModal = (defaultTarget?: DealTarget) => {
    const chosen: DealTarget =
      defaultTarget && (posEnabled || defaultTarget === 'master')
        ? defaultTarget
        : posEnabled
          ? 'both'
          : 'master';
    setForm({
      ...emptyForm(posEnabled),
      target: chosen,
    });
    setPickerSource(chosen === 'pos' ? 'pos' : 'master');
    setPickerItemKey('');
    setCustomItemName('');
    setCustomItemPrice('');
    setModalOpen(true);
  };

  const openEditModal = (deal: Deal) => {
    const target = getDealTarget(deal);
    setForm({
      id: deal.id,
      target,
      title: deal.title,
      description: deal.description || '',
      price: String(deal.price),
      originalPrice: deal.originalPrice !== undefined ? String(deal.originalPrice) : '',
      originalPriceTouched: deal.originalPrice !== undefined,
      imageUrl: deal.imageUrl,
      categoryId: deal.categoryId || '',
      posCategoryId: deal.posCategoryId || '',
      items: deal.items.map((it) => ({ ...it })),
      active: deal.active,
      startDate: deal.startDate ? deal.startDate.slice(0, 10) : '',
      endDate: deal.endDate ? deal.endDate.slice(0, 10) : '',
    });
    setPickerSource(target === 'pos' ? 'pos' : 'master');
    setPickerItemKey('');
    setCustomItemName('');
    setCustomItemPrice('');
    setModalOpen(true);
  };

  const updateItems = (nextItems: DealItemRef[]) => {
    setForm((prev) => {
      const autoSum = sumDealItems(nextItems);
      return {
        ...prev,
        items: nextItems,
        originalPrice: prev.originalPriceTouched
          ? prev.originalPrice
          : autoSum > 0
            ? String(autoSum)
            : '',
      };
    });
  };

  const handleAddPickedItem = () => {
    if (pickerSource === 'custom') {
      const name = customItemName.trim();
      const unitPrice = Number(customItemPrice);
      if (!name) {
        onFlash('Enter an item name before adding.', 'error');
        return;
      }
      if (Number.isNaN(unitPrice) || unitPrice < 0) {
        onFlash('Enter a valid price for the custom item.', 'error');
        return;
      }
      const next: DealItemRef[] = [
        ...form.items,
        {
          itemId: `custom_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          name,
          quantity: 1,
          unitPrice: Math.round(unitPrice),
        },
      ];
      updateItems(next);
      setCustomItemName('');
      setCustomItemPrice('');
      return;
    }

    const pool = pickerSource === 'master' ? masterPickableItems : posPickableItems;
    const found = pool.find((o) => o.key === pickerItemKey);
    if (!found) {
      onFlash('Select an item from the list to add it to this deal.', 'error');
      return;
    }
    const existingIdx = form.items.findIndex(
      (it) => it.itemId === found.itemId && it.name === found.name
    );
    if (existingIdx >= 0) {
      const next = form.items.map((it, i) =>
        i === existingIdx ? { ...it, quantity: Math.min(99, it.quantity + 1) } : it
      );
      updateItems(next);
    } else {
      updateItems([
        ...form.items,
        {
          itemId: found.itemId,
          name: found.name,
          quantity: 1,
          unitPrice: Math.round(found.price),
        },
      ]);
    }
    setPickerItemKey('');
  };

  const handleAdjustItemQty = (index: number, delta: number) => {
    const next = form.items
      .map((it, i) => (i === index ? { ...it, quantity: it.quantity + delta } : it))
      .filter((it) => it.quantity > 0);
    updateItems(next);
  };

  const handleRemoveItem = (index: number) => {
    updateItems(form.items.filter((_, i) => i !== index));
  };

  const handleUploadDealImage = async (payload: ValidatedImagePayload) => {
    setImageBusy(true);
    try {
      const res = await apiRequest<{ imageUrl: string }>('/api/menu-images/upload', {
        method: 'POST',
        body: {
          filename: payload.filename,
          mimeType: payload.mimeType,
          dataBase64: payload.dataBase64,
        },
      });
      setForm((prev) => ({ ...prev, imageUrl: res.imageUrl }));
      onFlash('Deal photo uploaded.');
    } catch (err) {
      onFlash(err instanceof Error ? err.message : 'Failed to upload deal photo.', 'error');
    } finally {
      setImageBusy(false);
    }
  };

  const handleSaveDeal = async (e: React.FormEvent) => {
    e.preventDefault();
    const title = form.title.trim();
    if (title.length < 2) {
      onFlash('Deal title must be at least 2 characters.', 'error');
      return;
    }
    const price = Number(form.price);
    if (form.price === '' || Number.isNaN(price) || price < 0) {
      onFlash('Enter a valid Deal Price (PKR).', 'error');
      return;
    }
    if ((form.target === 'pos' || form.target === 'both') && !posEnabled) {
      onFlash('POS module is disabled for this branch. Select Master Menu instead.', 'error');
      return;
    }
    if (form.startDate && form.endDate && form.endDate < form.startDate) {
      onFlash('End date cannot be earlier than start date.', 'error');
      return;
    }

    const computedSum = sumDealItems(form.items);
    const parsedOriginal =
      form.originalPrice.trim() !== '' && !Number.isNaN(Number(form.originalPrice))
        ? Math.round(Number(form.originalPrice))
        : computedSum > 0
          ? computedSum
          : undefined;

    setSaving(true);
    try {
      await apiRequest('/api/manager/deals', {
        method: 'POST',
        body: {
          id: form.id,
          target: form.target,
          title,
          description: form.description.trim(),
          price: Math.round(price),
          originalPrice: parsedOriginal,
          imageUrl: form.imageUrl || undefined,
          categoryId:
            form.target === 'master' || form.target === 'both'
              ? form.categoryId || undefined
              : undefined,
          posCategoryId:
            form.target === 'pos' || form.target === 'both'
              ? form.posCategoryId || undefined
              : undefined,
          items: form.items,
          active: form.active,
          startDate: form.startDate || undefined,
          endDate: form.endDate || undefined,
        },
      });
      onFlash(
        form.id
          ? `Deal "${title}" updated on ${getTargetLabel(form.target)}.`
          : `Deal "${title}" created on ${getTargetLabel(form.target)}.`
      );
      setModalOpen(false);
      await onChanged();
    } catch (err) {
      onFlash(err instanceof Error ? err.message : 'Failed to save deal.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleActive = async (deal: Deal) => {
    setTogglingId(deal.id);
    try {
      await apiRequest(`/api/manager/deals/${deal.id}`, {
        method: 'PATCH',
        body: { active: !deal.active },
      });
      onFlash(
        deal.active
          ? `"${deal.title}" paused and hidden from ordering.`
          : `"${deal.title}" activated and live.`
      );
      await onChanged();
    } catch (err) {
      onFlash(err instanceof Error ? err.message : 'Failed to update deal status.', 'error');
    } finally {
      setTogglingId(null);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await apiRequest(`/api/manager/deals/${deleteTarget.id}`, { method: 'DELETE' });
      onFlash(`Deal "${deleteTarget.title}" deleted.`);
      setDeleteTarget(null);
      await onChanged();
    } catch (err) {
      onFlash(err instanceof Error ? err.message : 'Failed to delete deal.', 'error');
    } finally {
      setDeleting(false);
    }
  };

  const autoItemsSum = sumDealItems(form.items);
  const numericOriginal =
    form.originalPrice.trim() !== '' && !Number.isNaN(Number(form.originalPrice))
      ? Math.round(Number(form.originalPrice))
      : autoItemsSum;
  const numericDealPrice =
    form.price.trim() !== '' && !Number.isNaN(Number(form.price))
      ? Math.round(Number(form.price))
      : null;
  const previewSavings =
    numericDealPrice !== null && numericOriginal > 0 ? numericOriginal - numericDealPrice : null;
  const previewSavingsPct =
    previewSavings !== null && previewSavings > 0 && numericOriginal > 0
      ? Math.round((previewSavings / numericOriginal) * 100)
      : null;

  const pickerPool = pickerSource === 'master' ? masterPickableItems : posPickableItems;
  const includesMaster = form.target === 'master' || form.target === 'both';
  const includesPos = form.target === 'pos' || form.target === 'both';

  return (
    <div className="space-y-4">
      {/* Header & Summary Strip */}
      <div className={`${CONSOLE_UI.cardLg} p-4 sm:p-5 space-y-4`}>
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-bold text-[var(--console-text)] flex items-center gap-2">
              <Tag className="w-4 h-4 text-[var(--console-accent)]" />
              {branchName} Deals — Master Menu &amp; POS Menu
            </h2>
            <p className="text-xs text-[var(--console-muted)] mt-0.5">
              Create combo deals that sync directly into your branch&apos;s Master Menu (website),
              POS Menu (cashier terminal), or both at once.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => openCreateModal(posEnabled ? 'both' : 'master')}
              className={`h-9 px-3.5 text-xs font-semibold inline-flex items-center gap-1.5 ${CONSOLE_UI.btnPrimary}`}
            >
              <Plus className="w-4 h-4" />
              Create Deal
            </button>
          </div>
        </div>

        {/* Metrics */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className={`${CONSOLE_UI.cardSm} p-3`}>
            <div className="text-[11px] font-medium text-[var(--console-muted)]">Total Deals</div>
            <div className="text-lg font-bold font-mono tabular-nums text-[var(--console-text)] mt-0.5">
              {stats.total}
            </div>
          </div>
          <div className={`${CONSOLE_UI.cardSm} p-3`}>
            <div className="text-[11px] font-medium text-[var(--console-muted)]">Active Now</div>
            <div className="text-lg font-bold font-mono tabular-nums text-[var(--console-success)] mt-0.5">
              {stats.active}
            </div>
          </div>
          <div className={`${CONSOLE_UI.cardSm} p-3`}>
            <div className="text-[11px] font-medium text-[var(--console-muted)]">On Master Menu</div>
            <div className="text-lg font-bold font-mono tabular-nums text-[var(--console-text)] mt-0.5">
              {stats.masterCount}
            </div>
          </div>
          <div className={`${CONSOLE_UI.cardSm} p-3`}>
            <div className="text-[11px] font-medium text-[var(--console-muted)]">On POS Menu</div>
            <div className="text-lg font-bold font-mono tabular-nums text-[var(--console-text)] mt-0.5">
              {stats.posCount}
            </div>
          </div>
        </div>

        {/* Filter Bar */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pt-1">
          <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-[var(--console-sub-surface)] border border-[var(--console-glass-border)] rounded-[12px]">
            {(
              [
                { id: 'all', label: `All (${deals.length})` },
                { id: 'both', label: 'Master & POS' },
                { id: 'master', label: 'Master Menu' },
                { id: 'pos', label: 'POS Menu' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setTargetFilter(opt.id)}
                className={`px-3 py-1.5 rounded-[9px] text-[11px] font-semibold transition-colors whitespace-nowrap ${
                  targetFilter === opt.id
                    ? 'bg-[var(--console-accent)] text-white'
                    : 'text-[var(--console-muted)] hover:text-[var(--console-text)]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
          <div className="relative w-full sm:w-64">
            <Search className="w-3.5 h-3.5 text-[var(--console-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search deals or items..."
              className={`w-full h-9 pl-8 pr-3 text-xs ${CONSOLE_UI.input}`}
            />
          </div>
        </div>
      </div>

      {/* Deals Grid */}
      {filteredDeals.length === 0 ? (
        <div className={`${CONSOLE_UI.cardLg} p-8 text-center space-y-3`}>
          <div className="w-11 h-11 rounded-[14px] mx-auto bg-[var(--console-accent-soft)] text-[var(--console-accent)] flex items-center justify-center">
            <Tag className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-sm font-bold text-[var(--console-text)]">
              {deals.length === 0 ? 'No deals created yet' : 'No deals match your filter'}
            </h3>
            <p className="text-xs text-[var(--console-muted)] mt-1 max-w-md mx-auto">
              {deals.length === 0
                ? 'Bundle popular dishes into value deals and publish them instantly to your Master Menu, POS Menu, or both.'
                : 'Try switching the menu filter or clearing your search query.'}
            </p>
          </div>
          {deals.length === 0 && (
            <button
              type="button"
              onClick={() => openCreateModal(posEnabled ? 'both' : 'master')}
              className={`h-9 px-4 text-xs font-semibold inline-flex items-center gap-1.5 ${CONSOLE_UI.btnPrimary}`}
            >
              <Plus className="w-4 h-4" />
              Create First Deal
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {filteredDeals.map((deal) => {
            const target = getDealTarget(deal);
            const isBranchOwned = Boolean(deal.branchId && deal.branchId === branchId);
            const savings =
              typeof deal.originalPrice === 'number' && deal.originalPrice > deal.price
                ? deal.originalPrice - deal.price
                : 0;
            const savingsPct =
              savings > 0 && deal.originalPrice
                ? Math.round((savings / deal.originalPrice) * 100)
                : 0;
            const masterCatName = deal.categoryId
              ? categories.find((c) => c.id === deal.categoryId)?.name
              : undefined;
            const posCatName = deal.posCategoryId
              ? posCategories.find((c) => c.id === deal.posCategoryId)?.name
              : undefined;

            return (
              <div
                key={deal.id}
                className={`${CONSOLE_UI.cardLg} p-4 flex flex-col justify-between gap-3`}
              >
                <div className="space-y-3">
                  {/* Top row: thumbnail + title + status */}
                  <div className="flex items-start gap-3">
                    {deal.imageUrl ? (
                      <img
                        src={deal.imageUrl}
                        alt={deal.title}
                        className="w-16 h-16 rounded-[12px] object-cover border border-[var(--console-glass-border)] shrink-0"
                      />
                    ) : (
                      <div className="w-16 h-16 rounded-[12px] bg-[var(--console-accent-soft)] text-[var(--console-accent)] flex items-center justify-center border border-[var(--console-glass-border)] shrink-0">
                        <Tag className="w-6 h-6" />
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5 mb-1">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                            deal.active ? CONSOLE_UI.badgeSuccess : CONSOLE_UI.badgeNeutral
                          }`}
                        >
                          {deal.active ? 'Active' : 'Paused'}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${CONSOLE_UI.badgeWarning}`}
                        >
                          {getTargetLabel(target)}
                        </span>
                        {!isBranchOwned && (
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${CONSOLE_UI.badgeNeutral}`}
                          >
                            All Branches
                          </span>
                        )}
                      </div>
                      <h3 className="text-sm font-bold text-[var(--console-text)] truncate">
                        {deal.title}
                      </h3>
                      <div className="flex items-baseline gap-2 mt-0.5">
                        <span className="text-base font-bold font-mono tabular-nums text-[var(--console-text)]">
                          {formatPKR(deal.price)}
                        </span>
                        {savings > 0 && deal.originalPrice && (
                          <>
                            <span className="text-xs font-mono line-through text-[var(--console-muted)]">
                              {formatPKR(deal.originalPrice)}
                            </span>
                            <span className="text-[10px] font-bold text-[var(--console-success)]">
                              Save {savingsPct}%
                            </span>
                          </>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Description */}
                  {deal.description && (
                    <p className="text-xs text-[var(--console-muted)] line-clamp-2">
                      {deal.description}
                    </p>
                  )}

                  {/* Included Items */}
                  {deal.items.length > 0 && (
                    <div className="bg-[var(--console-sub-surface)] border border-[var(--console-glass-border)] rounded-[12px] p-2.5 space-y-1">
                      <div className="text-[10px] font-semibold uppercase tracking-wide text-[var(--console-muted)]">
                        Included Items
                      </div>
                      <ul className="space-y-0.5 text-xs text-[var(--console-text)]">
                        {deal.items.slice(0, 5).map((it, idx) => (
                          <li key={`${it.itemId}-${idx}`} className="flex items-center justify-between gap-2">
                            <span className="truncate">
                              <strong className="font-mono">{it.quantity}×</strong> {it.name}
                            </span>
                            <span className="text-[11px] font-mono text-[var(--console-muted)] shrink-0">
                              {formatPKR(it.unitPrice * it.quantity)}
                            </span>
                          </li>
                        ))}
                        {deal.items.length > 5 && (
                          <li className="text-[11px] text-[var(--console-muted)]">
                            + {deal.items.length - 5} more item(s)
                          </li>
                        )}
                      </ul>
                    </div>
                  )}

                  {/* Categories & Schedule */}
                  <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-[var(--console-muted)]">
                    {(target === 'master' || target === 'both') && masterCatName && (
                      <span>Master: {masterCatName}</span>
                    )}
                    {(target === 'pos' || target === 'both') && posCatName && (
                      <span>POS: {posCatName}</span>
                    )}
                    {(deal.startDate || deal.endDate) && (
                      <span className="inline-flex items-center gap-1">
                        <Calendar className="w-3 h-3" />
                        {deal.startDate ? deal.startDate.slice(0, 10) : 'Now'} →{' '}
                        {deal.endDate ? deal.endDate.slice(0, 10) : 'Ongoing'}
                      </span>
                    )}
                  </div>
                </div>

                {/* Actions */}
                <div className="pt-3 border-t border-[var(--console-divider)] flex items-center justify-between gap-2">
                  {isBranchOwned ? (
                    <>
                      <button
                        type="button"
                        disabled={togglingId === deal.id}
                        onClick={() => handleToggleActive(deal)}
                        className={`h-8 px-2.5 text-[11px] font-semibold rounded-[10px] border transition-colors ${
                          deal.active
                            ? CONSOLE_UI.btnSecondary
                            : 'bg-[var(--console-success-solid)] border-[var(--console-success-solid)] text-white'
                        } disabled:opacity-50`}
                      >
                        {deal.active ? 'Pause' : 'Activate'}
                      </button>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => openEditModal(deal)}
                          className={`h-8 px-2.5 text-[11px] font-semibold inline-flex items-center gap-1 ${CONSOLE_UI.btnSecondary}`}
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleteTarget(deal)}
                          className="h-8 w-8 rounded-[10px] border border-[var(--console-glass-border)] bg-[var(--console-surface)] hover:bg-[var(--console-danger-soft)] hover:text-[var(--console-danger)] text-[var(--console-muted)] inline-flex items-center justify-center transition-colors"
                          aria-label={`Delete ${deal.title}`}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </>
                  ) : (
                    <span className="text-[11px] text-[var(--console-muted)] italic">
                      Managed by Restaurant Boss (All Branches)
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Create / Edit Deal Modal */}
      <AnimatePresence>
        {modalOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            className={`console-theme ${CONSOLE_UI.modalOverlay}`}
            onClick={() => !saving && setModalOpen(false)}
          >
            <motion.form
              initial={{ opacity: 0, scale: 0.97, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.97, y: 12 }}
              transition={{ duration: 0.18 }}
              onClick={(e) => e.stopPropagation()}
              onSubmit={handleSaveDeal}
              className={`${CONSOLE_UI.modalCard} max-w-2xl w-full max-h-[92vh] overflow-y-auto p-5 sm:p-6 space-y-5`}
              role="dialog"
              aria-modal="true"
            >
              <div className="flex items-start justify-between gap-3 pb-3 border-b border-[var(--console-divider)]">
                <div>
                  <h3 className="text-base font-bold text-[var(--console-text)]">
                    {form.id ? 'Edit Branch Deal' : 'Create New Deal'}
                  </h3>
                  <p className="text-xs text-[var(--console-muted)] mt-0.5">
                    This deal will be scoped to <strong>{branchName}</strong> so other branches are
                    not affected.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => setModalOpen(false)}
                  className="w-8 h-8 rounded-[10px] hover:bg-[var(--console-glass-hover)] text-[var(--console-muted)] inline-flex items-center justify-center"
                  aria-label="Close deal modal"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Target Menu Selector */}
              <div className="space-y-2">
                <label className="block text-xs font-semibold text-[var(--console-text)]">
                  Publish Deal To
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  {TARGET_OPTIONS.map((opt) => {
                    const disabled = !posEnabled && (opt.id === 'pos' || opt.id === 'both');
                    const selected = form.target === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        disabled={disabled}
                        onClick={() => {
                          setForm((prev) => ({ ...prev, target: opt.id }));
                          if (opt.id === 'pos') setPickerSource('pos');
                          else if (opt.id === 'master') setPickerSource('master');
                        }}
                        className={`p-3 rounded-[12px] border text-left transition-all ${
                          selected
                            ? 'bg-[var(--console-accent-soft)] border-[var(--console-accent)] text-[var(--console-text)]'
                            : 'bg-[var(--console-sub-surface)] border-[var(--console-glass-border)] text-[var(--console-muted)] hover:text-[var(--console-text)]'
                        } disabled:opacity-45 disabled:cursor-not-allowed`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 text-xs font-bold">
                            {opt.icon}
                            {opt.label}
                          </span>
                          {selected && <Check className="w-3.5 h-3.5 text-[var(--console-accent)]" />}
                        </div>
                        <p className="text-[10px] mt-1 leading-snug opacity-80">{opt.subtitle}</p>
                      </button>
                    );
                  })}
                </div>
                {!posEnabled && (
                  <p className="text-[11px] text-[var(--console-muted)]">
                    POS module is currently disabled for this branch, so only Master Menu deals can
                    be created.
                  </p>
                )}
              </div>

              {/* Title & Description */}
              <div className="grid grid-cols-1 gap-3.5">
                <div>
                  <label className="block text-xs font-semibold text-[var(--console-text)] mb-1">
                    Deal Title <span className="text-[var(--console-danger)]">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={100}
                    value={form.title}
                    onChange={(e) => setForm((prev) => ({ ...prev, title: e.target.value }))}
                    placeholder="e.g., Family Zinger Combo"
                    className={`w-full h-10 px-3 text-xs ${CONSOLE_UI.input}`}
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[var(--console-text)] mb-1">
                    Description{' '}
                    <span className="font-normal text-[var(--console-muted)]">
                      (optional — auto-lists included items if blank)
                    </span>
                  </label>
                  <textarea
                    rows={2}
                    maxLength={500}
                    value={form.description}
                    onChange={(e) => setForm((prev) => ({ ...prev, description: e.target.value }))}
                    placeholder="Describe what makes this deal great..."
                    className={`w-full px-3 py-2 text-xs resize-none ${CONSOLE_UI.input}`}
                  />
                </div>
              </div>

              {/* Category Selectors */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                {includesMaster && (
                  <div>
                    <label className="block text-xs font-semibold text-[var(--console-text)] mb-1">
                      Master Menu Category
                    </label>
                    <select
                      value={form.categoryId}
                      onChange={(e) => setForm((prev) => ({ ...prev, categoryId: e.target.value }))}
                      className={`w-full h-10 px-3 text-xs ${CONSOLE_UI.input}`}
                    >
                      <option value="">Auto ("Deals" category)</option>
                      {categories.map((cat) => (
                        <option key={cat.id} value={cat.id}>
                          {cat.name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
                {includesPos && (
                  <div>
                    <label className="block text-xs font-semibold text-[var(--console-text)] mb-1">
                      POS Menu Category
                    </label>
                    <select
                      value={form.posCategoryId}
                      onChange={(e) =>
                        setForm((prev) => ({ ...prev, posCategoryId: e.target.value }))
                      }
                      className={`w-full h-10 px-3 text-xs ${CONSOLE_UI.input}`}
                    >
                      <option value="">Auto ("Deals" category)</option>
                      {posCategories.map((cat) => (
                        <option key={cat.id} value={cat.id}>
                          {cat.name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>

              {/* Photo Upload (when Master Menu is included) */}
              {includesMaster && (
                <div className="space-y-1.5">
                  <label className="block text-xs font-semibold text-[var(--console-text)]">
                    Deal Photo{' '}
                    <span className="font-normal text-[var(--console-muted)]">
                      (shown on customer website, optional)
                    </span>
                  </label>
                  <MenuImageControl
                    compact
                    imageUrl={form.imageUrl}
                    label={form.title || 'Deal photo'}
                    busy={imageBusy}
                    onUploadFile={handleUploadDealImage}
                    onRemove={() => setForm((prev) => ({ ...prev, imageUrl: undefined }))}
                  />
                </div>
              )}

              {/* Included Items Builder */}
              <div className="space-y-2.5 p-3.5 rounded-[14px] bg-[var(--console-sub-surface)] border border-[var(--console-glass-border)]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="text-xs font-bold text-[var(--console-text)]">
                    Bundle Items
                  </label>
                  <div className="inline-flex items-center gap-1 p-0.5 rounded-[9px] bg-[var(--console-surface)] border border-[var(--console-glass-border)]">
                    {(
                      [
                        { id: 'master', label: 'Master Items', show: includesMaster || !posEnabled },
                        { id: 'pos', label: 'POS Items', show: includesPos && posEnabled },
                        { id: 'custom', label: 'Custom', show: true },
                      ] as const
                    )
                      .filter((s) => s.show)
                      .map((src) => (
                        <button
                          key={src.id}
                          type="button"
                          onClick={() => {
                            setPickerSource(src.id);
                            setPickerItemKey('');
                          }}
                          className={`px-2.5 py-1 rounded-[7px] text-[10px] font-semibold transition-colors ${
                            pickerSource === src.id
                              ? 'bg-[var(--console-accent)] text-white'
                              : 'text-[var(--console-muted)] hover:text-[var(--console-text)]'
                          }`}
                        >
                          {src.label}
                        </button>
                      ))}
                  </div>
                </div>

                {pickerSource === 'custom' ? (
                  <div className="flex flex-col sm:flex-row gap-2">
                    <input
                      type="text"
                      value={customItemName}
                      onChange={(e) => setCustomItemName(e.target.value)}
                      placeholder="Item name (e.g., 1.5L Drink)"
                      className={`flex-1 h-9 px-3 text-xs ${CONSOLE_UI.input}`}
                    />
                    <input
                      type="number"
                      min="0"
                      value={customItemPrice}
                      onChange={(e) => setCustomItemPrice(e.target.value)}
                      placeholder="Price (PKR)"
                      className={`w-full sm:w-28 h-9 px-3 text-xs font-mono ${CONSOLE_UI.input}`}
                    />
                    <button
                      type="button"
                      onClick={handleAddPickedItem}
                      className={`h-9 px-3 text-xs font-semibold shrink-0 inline-flex items-center justify-center gap-1 ${CONSOLE_UI.btnPrimary}`}
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Add
                    </button>
                  </div>
                ) : (
                  <div className="flex flex-col sm:flex-row gap-2">
                    <select
                      value={pickerItemKey}
                      onChange={(e) => setPickerItemKey(e.target.value)}
                      className={`flex-1 h-9 px-3 text-xs ${CONSOLE_UI.input}`}
                    >
                      <option value="">
                        {pickerPool.length === 0
                          ? `No ${pickerSource === 'pos' ? 'POS' : 'Master'} menu items available`
                          : `Select a ${pickerSource === 'pos' ? 'POS' : 'Master'} menu item...`}
                      </option>
                      {pickerPool.map((opt) => (
                        <option key={opt.key} value={opt.key}>
                          {opt.name} — {formatPKR(opt.price)}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={handleAddPickedItem}
                      className={`h-9 px-3 text-xs font-semibold shrink-0 inline-flex items-center justify-center gap-1 ${CONSOLE_UI.btnPrimary}`}
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Add
                    </button>
                  </div>
                )}

                {form.items.length === 0 ? (
                  <p className="text-[11px] text-[var(--console-muted)]">
                    No items added yet. Adding items automatically calculates the regular value and
                    savings for customers.
                  </p>
                ) : (
                  <div className="divide-y divide-[var(--console-divider)] rounded-[10px] border border-[var(--console-glass-border)] bg-[var(--console-surface)]">
                    {form.items.map((it, idx) => (
                      <div
                        key={`${it.itemId}-${idx}`}
                        className="px-3 py-2 flex items-center justify-between gap-2 text-xs"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="font-semibold text-[var(--console-text)] truncate">
                            {it.name}
                          </div>
                          <div className="text-[11px] font-mono text-[var(--console-muted)]">
                            {formatPKR(it.unitPrice)} each
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => handleAdjustItemQty(idx, -1)}
                            className="w-6 h-6 rounded-[7px] border border-[var(--console-glass-border)] inline-flex items-center justify-center hover:bg-[var(--console-glass-hover)]"
                            aria-label={`Decrease quantity of ${it.name}`}
                          >
                            <Minus className="w-3 h-3" />
                          </button>
                          <span className="w-6 text-center font-mono font-bold">
                            {it.quantity}
                          </span>
                          <button
                            type="button"
                            onClick={() => handleAdjustItemQty(idx, 1)}
                            className="w-6 h-6 rounded-[7px] border border-[var(--console-glass-border)] inline-flex items-center justify-center hover:bg-[var(--console-glass-hover)]"
                            aria-label={`Increase quantity of ${it.name}`}
                          >
                            <Plus className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleRemoveItem(idx)}
                            className="w-6 h-6 rounded-[7px] text-[var(--console-muted)] hover:text-[var(--console-danger)] inline-flex items-center justify-center ml-1"
                            aria-label={`Remove ${it.name}`}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Pricing */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-semibold text-[var(--console-text)] mb-1">
                    Deal Price (PKR) <span className="text-[var(--console-danger)]">*</span>
                  </label>
                  <input
                    type="number"
                    required
                    min="0"
                    max="500000"
                    value={form.price}
                    onChange={(e) => setForm((prev) => ({ ...prev, price: e.target.value }))}
                    placeholder="e.g., 1499"
                    className={`w-full h-10 px-3 text-xs font-mono ${CONSOLE_UI.input}`}
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[var(--console-text)] mb-1">
                    Regular / Original Price (PKR)
                  </label>
                  <input
                    type="number"
                    min="0"
                    max="1000000"
                    value={form.originalPrice}
                    onChange={(e) =>
                      setForm((prev) => ({
                        ...prev,
                        originalPrice: e.target.value,
                        originalPriceTouched: true,
                      }))
                    }
                    placeholder={autoItemsSum > 0 ? String(autoItemsSum) : 'Optional'}
                    className={`w-full h-10 px-3 text-xs font-mono ${CONSOLE_UI.input}`}
                  />
                </div>
              </div>

              {previewSavings !== null && numericDealPrice !== null && (
                <div
                  className={`px-3.5 py-2.5 rounded-[12px] text-xs font-semibold flex items-center justify-between ${
                    previewSavings > 0 ? CONSOLE_UI.badgeSuccess : CONSOLE_UI.badgeWarning
                  }`}
                >
                  <span>
                    {previewSavings > 0
                      ? `Customer saves ${formatPKR(previewSavings)} (${previewSavingsPct}% off)`
                      : 'Deal price is equal to or higher than regular price'}
                  </span>
                  <span className="font-mono tabular-nums">
                    {formatPKR(numericDealPrice)}
                  </span>
                </div>
              )}

              {/* Schedule & Active Status */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-semibold text-[var(--console-text)] mb-1">
                    Start Date{' '}
                    <span className="font-normal text-[var(--console-muted)]">(optional)</span>
                  </label>
                  <input
                    type="date"
                    value={form.startDate}
                    onChange={(e) => setForm((prev) => ({ ...prev, startDate: e.target.value }))}
                    className={`w-full h-10 px-3 text-xs ${CONSOLE_UI.input}`}
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[var(--console-text)] mb-1">
                    End Date{' '}
                    <span className="font-normal text-[var(--console-muted)]">(optional)</span>
                  </label>
                  <input
                    type="date"
                    value={form.endDate}
                    onChange={(e) => setForm((prev) => ({ ...prev, endDate: e.target.value }))}
                    className={`w-full h-10 px-3 text-xs ${CONSOLE_UI.input}`}
                  />
                </div>
              </div>

              <label className="flex items-center gap-2.5 text-xs font-semibold text-[var(--console-text)] cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={form.active}
                  onChange={(e) => setForm((prev) => ({ ...prev, active: e.target.checked }))}
                  className="w-4 h-4 rounded accent-[var(--console-accent)]"
                />
                Deal is active immediately
              </label>

              {/* Footer Buttons */}
              <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 pt-3 border-t border-[var(--console-divider)]">
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => setModalOpen(false)}
                  className={`h-10 px-4 text-xs font-semibold disabled:opacity-50 ${CONSOLE_UI.btnSecondary}`}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving || imageBusy}
                  className={`h-10 px-5 text-xs font-semibold disabled:opacity-50 ${CONSOLE_UI.btnPrimary}`}
                >
                  {saving ? 'Saving...' : form.id ? 'Update Deal' : 'Publish Deal'}
                </button>
              </div>
            </motion.form>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Delete Confirmation Modal */}
      <ConfirmModal
        open={Boolean(deleteTarget)}
        title="Delete Deal?"
        description={
          deleteTarget
            ? `This permanently deletes "${deleteTarget.title}" and removes its synced item from ${getTargetLabel(getDealTarget(deleteTarget))}. Past orders remain intact.`
            : ''
        }
        confirmLabel="Delete Deal"
        tone="danger"
        loading={deleting}
        onConfirm={handleConfirmDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
};
