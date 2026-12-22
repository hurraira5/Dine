import type { Server as SocketIOServer } from 'socket.io';
import {
  TRIAL_EXPIRED_MESSAGE,
  type Restaurant,
  type RestaurantTrialConfig,
  type RestaurantTrialInfo,
  type User,
} from '../shared/types.ts';
import { db } from './db.ts';
import { cacheStore } from './cache.ts';

export const DAY_MS = 24 * 60 * 60 * 1000;

export function parseDateInputMs(raw?: string | null): number | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  // Support YYYY-MM-DD cleanly in UTC so date math stays deterministic
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    const parsed = Date.parse(`${trimmed}T00:00:00.000Z`);
    return Number.isNaN(parsed) ? null : parsed;
  }
  const parsed = Date.parse(trimmed);
  return Number.isNaN(parsed) ? null : parsed;
}

export function isRestaurantTrialExpired(restaurant?: Restaurant | null, nowMs = Date.now()): boolean {
  const trial = restaurant?.trial;
  if (!trial || !trial.enabled) return false;
  const expiresMs = Date.parse(trial.expiresAt);
  if (Number.isNaN(expiresMs)) return false;
  return nowMs >= expiresMs;
}

export function computeTrialInfo(
  restaurant: Restaurant,
  users: User[] = db.state.users,
  nowMs = Date.now()
): RestaurantTrialInfo {
  const trial = restaurant.trial;
  const restUsers = users.filter(
    (u) => !u.archived && u.restaurantId === restaurant.id && (u.role === 'boss' || u.role === 'manager')
  );
  const disabledBossCount = restUsers.filter(
    (u) => u.role === 'boss' && u.disabled && u.disabledByTrialExpiry
  ).length;
  const disabledManagerCount = restUsers.filter(
    (u) => u.role === 'manager' && u.disabled && u.disabledByTrialExpiry
  ).length;

  if (!trial || !trial.enabled) {
    return {
      enabled: false,
      status: 'none',
      durationDays: null,
      startedAt: null,
      expiresAt: null,
      remainingDays: null,
      expiredDaysAgo: null,
      expiredAt: null,
      disabledBossCount,
      disabledManagerCount,
    };
  }

  const expiresMs = Date.parse(trial.expiresAt);
  const validExpires = !Number.isNaN(expiresMs);
  const expired = validExpires && nowMs >= expiresMs;
  const remainingDays = validExpires
    ? expired
      ? 0
      : Math.max(0, Math.ceil((expiresMs - nowMs) / DAY_MS))
    : null;
  const expiredDaysAgo = validExpires && expired
    ? Math.max(0, Math.floor((nowMs - expiresMs) / DAY_MS))
    : null;

  return {
    enabled: true,
    status: expired ? 'expired' : 'active',
    durationDays: trial.durationDays,
    startedAt: trial.startedAt,
    expiresAt: trial.expiresAt,
    remainingDays,
    expiredDaysAgo,
    expiredAt: expired ? trial.expiredAt || trial.expiresAt : null,
    disabledBossCount,
    disabledManagerCount,
  };
}

export function reenableTrialDisabledUsers(restaurantId: string): number {
  let reenabled = 0;
  for (const u of db.state.users) {
    if (
      !u.archived &&
      u.restaurantId === restaurantId &&
      (u.role === 'boss' || u.role === 'manager') &&
      u.disabledByTrialExpiry === true
    ) {
      u.disabled = false;
      u.disabledByTrialExpiry = false;
      reenabled += 1;
    }
  }
  return reenabled;
}

export interface TrialEnforcementResult {
  expiredRestaurants: string[];
  disabledUsersCount: number;
  reenabledUsersCount: number;
  changed: boolean;
}

// Idempotent automatic enforcement of custom free trial expiries.
// Never deletes any restaurant data, orders, menus, customers, or history.
export function enforceTrialExpiries(
  io?: SocketIOServer,
  now = new Date()
): TrialEnforcementResult {
  const nowMs = now.getTime();
  const nowIso = now.toISOString();
  const expiredRestaurants: string[] = [];
  let disabledUsersCount = 0;
  let reenabledUsersCount = 0;
  let changed = false;

  const eventsToEmit: { restaurant: Restaurant; type: 'expired' | 'updated' }[] = [];

  for (const rest of db.state.restaurants) {
    if (rest.archived) continue;
    const trial = rest.trial;

    if (!trial || !trial.enabled) {
      const restored = reenableTrialDisabledUsers(rest.id);
      if (restored > 0) {
        reenabledUsersCount += restored;
        changed = true;
        eventsToEmit.push({ restaurant: rest, type: 'updated' });
      }
      continue;
    }

    const expiresMs = Date.parse(trial.expiresAt);
    if (Number.isNaN(expiresMs)) continue;

    if (nowMs >= expiresMs) {
      const statusJustExpired = trial.status !== 'expired';
      if (statusJustExpired) {
        trial.status = 'expired';
        trial.expiredAt = trial.expiredAt || nowIso;
        trial.updatedAt = nowIso;
        changed = true;
      }

      let newlyDisabledForRest = 0;
      for (const u of db.state.users) {
        if (
          !u.archived &&
          u.restaurantId === rest.id &&
          (u.role === 'boss' || u.role === 'manager') &&
          !u.disabled
        ) {
          u.disabled = true;
          u.disabledByTrialExpiry = true;
          u.tokenVersion += 1;
          newlyDisabledForRest += 1;
          disabledUsersCount += 1;
          changed = true;
        }
      }

      if (statusJustExpired || newlyDisabledForRest > 0) {
        expiredRestaurants.push(rest.id);
        db.appendLog({
          userName: 'Trial Manager',
          role: 'system',
          restaurantId: rest.id,
          restaurantName: rest.name,
          action: 'TRIAL_EXPIRED_AUTO_SUSPENDED',
          newValue: `Trial expired (${trial.durationDays}d, ended ${trial.expiresAt.slice(0, 10)}). Auto-disabled ${newlyDisabledForRest} Boss/Manager account(s).`,
          ipAddress: '127.0.0.1',
          protectedRetention: true,
        });
        eventsToEmit.push({ restaurant: rest, type: 'expired' });
      }
    } else {
      const wasExpired = trial.status === 'expired';
      if (wasExpired) {
        trial.status = 'active';
        delete trial.expiredAt;
        trial.updatedAt = nowIso;
        changed = true;
      }
      const restored = reenableTrialDisabledUsers(rest.id);
      if (restored > 0) {
        reenabledUsersCount += restored;
        changed = true;
      }
      if (wasExpired || restored > 0) {
        eventsToEmit.push({ restaurant: rest, type: 'updated' });
      }
    }
  }

  if (changed) {
    db.save();
    cacheStore.invalidateAllDataCachesSync();
    if (io) {
      for (const evt of eventsToEmit) {
        const rest = evt.restaurant;
        const payload = {
          restaurantId: rest.id,
          id: rest.id,
          trialInfo: computeTrialInfo(rest, db.state.users, nowMs),
          message: TRIAL_EXPIRED_MESSAGE,
        };
        if (evt.type === 'expired') {
          io.to(`restaurant:${rest.id}`).emit('trial:expired', payload);
          const restBranches = db.state.branches.filter((b) => b.restaurantId === rest.id);
          for (const br of restBranches) {
            io.to(`branch:${br.id}`).emit('trial:expired', payload);
          }
        } else {
          io.to(`restaurant:${rest.id}`).emit('trial:updated', payload);
        }
        io.to(`restaurant:${rest.id}`).emit('restaurant:updated', {
          id: rest.id,
          orderingEnabled: rest.orderingEnabled,
          suspended: rest.suspended,
          dineInEnabled: rest.dineInEnabled,
        });
      }
    }
  }

  return {
    expiredRestaurants,
    disabledUsersCount,
    reenabledUsersCount,
    changed,
  };
}

export interface TrialUpdateInput {
  mode: 'assign' | 'modify' | 'extend' | 'disable';
  durationDays?: number;
  startDate?: string;
}

export function applyRestaurantTrialUpdate(
  restaurant: Restaurant,
  input: TrialUpdateInput,
  actorName: string,
  now = new Date()
): {
  trial: RestaurantTrialConfig;
  reenabledUsersCount: number;
  disabledUsersCount: number;
  summary: string;
} {
  const nowMs = now.getTime();
  const nowIso = now.toISOString();
  let reenabledUsersCount = 0;
  let disabledUsersCount = 0;
  let summary = '';

  if (input.mode === 'disable') {
    restaurant.trial = {
      enabled: false,
      durationDays: restaurant.trial?.durationDays || 0,
      startedAt: restaurant.trial?.startedAt || nowIso,
      expiresAt: restaurant.trial?.expiresAt || nowIso,
      status: 'none',
      updatedAt: nowIso,
      updatedBy: actorName,
    };
    reenabledUsersCount = reenableTrialDisabledUsers(restaurant.id);
    summary = `Free trial removed (full access restored). Re-enabled ${reenabledUsersCount} account(s).`;
  } else if (input.mode === 'extend') {
    const addDays = Math.floor(Number(input.durationDays));
    if (!Number.isFinite(addDays) || addDays < 1 || addDays > 3650) {
      throw new Error('Extension days must be a whole number between 1 and 3650.');
    }
    const existing = restaurant.trial;
    if (existing && existing.enabled) {
      const existingStartMs = Date.parse(existing.startedAt);
      const existingExpMs = Date.parse(existing.expiresAt);
      const baseMs = !Number.isNaN(existingExpMs) && existingExpMs > nowMs ? existingExpMs : nowMs;
      const newExpMs = baseMs + addDays * DAY_MS;
      const startMs = !Number.isNaN(existingStartMs) ? existingStartMs : nowMs;
      const totalDays = Math.max(addDays, Math.round((newExpMs - startMs) / DAY_MS));
      restaurant.trial = {
        enabled: true,
        durationDays: totalDays,
        startedAt: new Date(startMs).toISOString(),
        expiresAt: new Date(newExpMs).toISOString(),
        status: newExpMs > nowMs ? 'active' : 'expired',
        updatedAt: nowIso,
        updatedBy: actorName,
      };
      if (newExpMs > nowMs) {
        reenabledUsersCount = reenableTrialDisabledUsers(restaurant.id);
      }
      summary = `Extended trial by +${addDays} day(s) (new expiry: ${restaurant.trial.expiresAt.slice(0, 10)}). Re-enabled ${reenabledUsersCount} account(s).`;
    } else {
      const newExpMs = nowMs + addDays * DAY_MS;
      restaurant.trial = {
        enabled: true,
        durationDays: addDays,
        startedAt: nowIso,
        expiresAt: new Date(newExpMs).toISOString(),
        status: 'active',
        updatedAt: nowIso,
        updatedBy: actorName,
      };
      reenabledUsersCount = reenableTrialDisabledUsers(restaurant.id);
      summary = `Assigned ${addDays}-day free trial starting ${nowIso.slice(0, 10)} (expires ${restaurant.trial.expiresAt.slice(0, 10)}).`;
    }
  } else {
    // 'assign' or 'modify'
    const days = Math.floor(Number(input.durationDays));
    if (!Number.isFinite(days) || days < 1 || days > 3650) {
      throw new Error('Trial duration must be a whole number between 1 and 3650 days.');
    }
    const parsedStart = parseDateInputMs(input.startDate);
    const existingStartMs = restaurant.trial?.enabled ? Date.parse(restaurant.trial.startedAt) : NaN;
    const startMs =
      parsedStart !== null
        ? parsedStart
        : input.mode === 'modify' && !Number.isNaN(existingStartMs)
          ? existingStartMs
          : nowMs;
    const expiresMs = startMs + days * DAY_MS;
    const expired = nowMs >= expiresMs;

    restaurant.trial = {
      enabled: true,
      durationDays: days,
      startedAt: new Date(startMs).toISOString(),
      expiresAt: new Date(expiresMs).toISOString(),
      status: expired ? 'expired' : 'active',
      expiredAt: expired ? nowIso : undefined,
      updatedAt: nowIso,
      updatedBy: actorName,
    };

    if (expired) {
      for (const u of db.state.users) {
        if (
          !u.archived &&
          u.restaurantId === restaurant.id &&
          (u.role === 'boss' || u.role === 'manager') &&
          !u.disabled
        ) {
          u.disabled = true;
          u.disabledByTrialExpiry = true;
          u.tokenVersion += 1;
          disabledUsersCount += 1;
        }
      }
      summary = `Set ${days}-day trial (${restaurant.trial.startedAt.slice(0, 10)} to ${restaurant.trial.expiresAt.slice(0, 10)} — expired). Auto-disabled ${disabledUsersCount} account(s).`;
    } else {
      reenabledUsersCount = reenableTrialDisabledUsers(restaurant.id);
      summary = `Set ${days}-day trial (${restaurant.trial.startedAt.slice(0, 10)} to ${restaurant.trial.expiresAt.slice(0, 10)}). Re-enabled ${reenabledUsersCount} account(s).`;
    }
  }

  return {
    trial: restaurant.trial,
    reenabledUsersCount,
    disabledUsersCount,
    summary,
  };
}

let trialTimer: NodeJS.Timeout | null = null;

export function startTrialExpiryScheduler(io?: SocketIOServer): void {
  const initial = enforceTrialExpiries(io);
  if (initial.expiredRestaurants.length > 0 || initial.reenabledUsersCount > 0) {
    console.log(
      `[TrialManager] Startup check: ${initial.expiredRestaurants.length} expired, ${initial.disabledUsersCount} disabled, ${initial.reenabledUsersCount} re-enabled.`
    );
  }
  if (trialTimer) clearInterval(trialTimer);
  // Check every 60 seconds automatically even when no Super Admin is logged in
  trialTimer = setInterval(() => {
    try {
      const res = enforceTrialExpiries(io);
      if (res.expiredRestaurants.length > 0) {
        console.log(
          `[TrialManager] Auto-suspended ${res.disabledUsersCount} account(s) across ${res.expiredRestaurants.length} expired trial restaurant(s).`
        );
      }
    } catch (err) {
      console.error('[TrialManager] Expiry check error:', err);
    }
  }, 60 * 1000);
}
