import React, { useCallback, useEffect, useRef, useState } from 'react';
import { MotionConfig } from 'motion/react';
import type { ConsoleThemeConfig, PublicUser } from '../shared/types.ts';
import { apiRequest, createRealtimeSocket, setAuthToken } from './lib/api.ts';
import { applyConsoleThemeToDom } from './lib/consoleTheme.ts';
import { CustomerStorefront } from './components/CustomerStorefront.tsx';
import { OrderReceiptPage } from './components/OrderReceiptPage.tsx';
import { ConsoleAuth } from './components/ConsoleAuth.tsx';
import { SuperAdminPanel } from './components/SuperAdminPanel.tsx';
import { BossPanel } from './components/BossPanel.tsx';
import { ManagerPanel } from './components/ManagerPanel.tsx';
import { DisplayScreenView } from './components/DisplayScreenView.tsx';
import { OrderStatusBoard } from './components/OrderStatusBoard.tsx';

type StoreOrderMode = 'delivery' | 'pickup' | 'dine_in';

type RouteState =
  | {
      view: 'store';
      slug: string;
      branchId?: string;
      tableNumber?: string;
      orderType?: StoreOrderMode;
    }
  | { view: 'receipt'; token: string }
  | { view: 'console' }
  | { view: 'display_screen'; screenCode: string }
  | { view: 'order_status_board'; restaurantId: string };

function parseRoute(pathname: string, search = ''): RouteState {
  const clean = pathname.replace(/\/+$/, '') || '/';
  if (clean === '/console') return { view: 'console' };
  const receiptMatch = clean.match(/^\/receipt\/([^/]+)$/);
  if (receiptMatch) return { view: 'receipt', token: decodeURIComponent(receiptMatch[1]) };

  const displayScreenMatch = clean.match(/^\/display-screen\/([^/]+)$/);
  if (displayScreenMatch) {
    return { view: 'display_screen', screenCode: decodeURIComponent(displayScreenMatch[1]) };
  }
  const statusBoardMatch = clean.match(/^\/order-status-board\/([^/]+)$/);
  if (statusBoardMatch) {
    return { view: 'order_status_board', restaurantId: decodeURIComponent(statusBoardMatch[1]) };
  }

  const params = new URLSearchParams(search || '');
  const branchParam = params.get('branch')?.trim() || params.get('branchId')?.trim() || undefined;
  const tableParam = params.get('table')?.trim() || undefined;
  const rawOrderType = params.get('orderType')?.trim();
  const orderTypeParam: StoreOrderMode | undefined =
    rawOrderType === 'dine_in' || rawOrderType === 'pickup' || rawOrderType === 'delivery'
      ? rawOrderType
      : undefined;

  const dineinMatch = clean.match(/^\/store\/([^/]+)\/dinein$/);
  if (dineinMatch) {
    return {
      view: 'store',
      slug: decodeURIComponent(dineinMatch[1]),
      branchId: branchParam,
      tableNumber: tableParam,
      orderType: 'dine_in',
    };
  }
  const storeMatch = clean.match(/^\/store\/([^/]+)$/);
  if (storeMatch) {
    return {
      view: 'store',
      slug: decodeURIComponent(storeMatch[1]),
      branchId: branchParam,
      tableNumber: tableParam,
      orderType: orderTypeParam || (tableParam ? 'dine_in' : undefined),
    };
  }
  return {
    view: 'store',
    slug: 'karachigrill',
    branchId: branchParam,
    tableNumber: tableParam,
    orderType: orderTypeParam || (tableParam ? 'dine_in' : undefined),
  };
}

interface StoreListItem {
  slug: string;
  name: string;
  primaryDomain: string;
}

export function App() {
  const [route, setRoute] = useState<RouteState>(() =>
    parseRoute(window.location.pathname, window.location.search)
  );
  const [stores, setStores] = useState<StoreListItem[]>([]);
  const [currentUser, setCurrentUser] = useState<PublicUser | null>(null);
  const [authChecking, setAuthChecking] = useState(true);
  const [authNotice, setAuthNotice] = useState<string | null>(null);
  const currentUserRoleRef = useRef<PublicUser['role'] | null>(null);

  useEffect(() => {
    currentUserRoleRef.current = currentUser?.role || null;
  }, [currentUser]);

  const navigate = useCallback((path: string) => {
    window.history.pushState({}, '', path);
    const [pathnameOnly, queryPart] = path.split('?');
    setRoute(parseRoute(pathnameOnly || '/', queryPart ? `?${queryPart}` : ''));
    window.scrollTo({ top: 0, behavior: 'instant' });
  }, []);

  const refreshStores = useCallback(async () => {
    try {
      const res = await apiRequest<{ stores: StoreListItem[] }>('/api/public/stores');
      setStores(res.stores);
    } catch {
      // Keep existing store list
    }
  }, []);

  useEffect(() => {
    refreshStores();
    let active = true;

    apiRequest<{ consoleThemeConfig?: ConsoleThemeConfig }>('/api/auth/status')
      .then((statusRes) => {
        if (active && statusRes?.consoleThemeConfig) {
          applyConsoleThemeToDom(statusRes.consoleThemeConfig);
        }
      })
      .catch(() => {
        // Fallback default console theme CSS stays active
      });

    apiRequest<{ user: PublicUser; token?: string }>('/api/auth/me')
      .then((res) => {
        if (!active) return;
        if (res.token) setAuthToken(res.token);
        setAuthNotice(null);
        setCurrentUser(res.user);
      })
      .catch((err: unknown) => {
        if (!active) return;
        const apiErr = err as { code?: string; message?: string };
        if (apiErr?.code === 'TRIAL_EXPIRED' && apiErr.message) {
          setAuthNotice(apiErr.message);
        }
      })
      .finally(() => {
        if (active) setAuthChecking(false);
      });

    const socket = createRealtimeSocket();
    socket.on('console:theme_updated', (themeCfg: ConsoleThemeConfig) => {
      const role = currentUserRoleRef.current;
      if (themeCfg && (!role || role === 'super_admin')) {
        applyConsoleThemeToDom(themeCfg);
      }
    });

    const onPop = () => setRoute(parseRoute(window.location.pathname, window.location.search));
    window.addEventListener('popstate', onPop);
    return () => {
      active = false;
      socket.disconnect();
      window.removeEventListener('popstate', onPop);
    };
  }, [refreshStores]);

  const handleLogout = async (notice?: string) => {
    try {
      await apiRequest('/api/auth/logout', { method: 'POST' });
    } catch {
      // Proceed clearing client session even if logout endpoint is unreachable
    }
    setAuthToken(null);
    setCurrentUser(null);
    setAuthNotice(notice || null);
    try {
      const statusRes = await apiRequest<{ consoleThemeConfig?: ConsoleThemeConfig }>('/api/auth/status');
      if (statusRes?.consoleThemeConfig) {
        applyConsoleThemeToDom(statusRes.consoleThemeConfig);
      }
    } catch {
      // Ignore theme reset fetch error
    }
    navigate('/console');
  };

  let content: React.ReactNode;

  if (route.view === 'receipt') {
    content = (
      <OrderReceiptPage
        receiptToken={route.token}
        onPlaceAnother={(slug) => navigate(`/store/${slug}`)}
      />
    );
  } else if (route.view === 'console') {
    if (authChecking) {
      content = (
        <div className="min-h-screen bg-[var(--console-bg)] text-[var(--console-text)] flex flex-col items-center justify-center gap-3 p-6">
          <div className="w-7 h-7 rounded-full border-2 border-[var(--console-accent)]/30 border-t-[var(--console-accent)] animate-spin" />
          <div className="text-xs font-medium text-[var(--console-muted)] tracking-wide">
            Restoring Console session...
          </div>
        </div>
      );
    } else if (!currentUser || currentUser.mustChangePassword) {
      content = (
        <ConsoleAuth
          pendingFirstLoginUser={currentUser?.mustChangePassword ? currentUser : null}
          initialError={authNotice}
          onAuthenticated={(user, token, consoleThemeConfig) => {
            if (token) setAuthToken(token);
            if (consoleThemeConfig) applyConsoleThemeToDom(consoleThemeConfig);
            setAuthNotice(null);
            setCurrentUser(user);
          }}
          onBackToStorefront={() => navigate(`/store/${stores[0]?.slug || 'karachigrill'}`)}
          onCancelFirstLogin={() => handleLogout()}
        />
      );
    } else if (currentUser.role === 'super_admin') {
      content = (
        <SuperAdminPanel
          user={currentUser}
          onLogout={() => handleLogout()}
          onOpenStorefront={(slug) => navigate(`/store/${slug}`)}
          onDataChanged={refreshStores}
        />
      );
    } else if (currentUser.role === 'boss') {
      content = (
        <BossPanel
          user={currentUser}
          onLogout={() => handleLogout()}
          onTrialExpired={(msg) => handleLogout(msg)}
          onOpenStorefront={(slug) => navigate(`/store/${slug}`)}
        />
      );
    } else {
      content = (
        <ManagerPanel
          user={currentUser}
          onLogout={() => handleLogout()}
          onTrialExpired={(msg) => handleLogout(msg)}
          onOpenStorefront={(slug) => navigate(`/store/${slug}`)}
        />
      );
    }
  } else if (route.view === 'display_screen') {
    content = <DisplayScreenView screenCode={route.screenCode} onBack={() => navigate('/console')} />;
  } else if (route.view === 'order_status_board') {
    content = <OrderStatusBoard restaurantId={route.restaurantId} onBack={() => navigate('/console')} />;
  } else {
    content = (
      <CustomerStorefront
        slug={route.slug}
        initialBranchId={route.branchId}
        initialTableNumber={route.tableNumber}
        initialOrderType={route.orderType}
        onOpenConsole={() => navigate('/console')}
        onOrderCreated={(token) => navigate(`/receipt/${token}`)}
      />
    );
  }

  return <MotionConfig reducedMotion="user">{content}</MotionConfig>;
}

export default App;
