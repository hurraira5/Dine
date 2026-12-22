import 'dotenv/config';
import express from 'express';
import http from 'http';
import path from 'path';
import { Server as SocketIOServer } from 'socket.io';
import { createApiRouter } from './server/routes.ts';
import { startBillingScheduler } from './server/billingScheduler.ts';
import { enforceTrialExpiries, isRestaurantTrialExpired, startTrialExpiryScheduler } from './server/trialManager.ts';
import { parseCookies, SESSION_COOKIE_NAME, verifySessionToken } from './server/security.ts';
import { db } from './server/db.ts';
import { cacheStore } from './server/cache.ts';

async function startServer() {
  const app = express();
  const httpServer = http.createServer(app);
  const PORT = 3000;

  app.set('trust proxy', 1);
  app.use(express.json({ limit: '6mb' }));

  // Socket.IO attached to the same HTTP server on port 3000
  const io = new SocketIOServer(httpServer, {
    path: '/socket.io',
    destroyUpgrade: false,
    cors: {
      origin: false,
    },
  });

  io.on('connection', (socket) => {
    // Customer live receipt page joins strictly by unguessable receipt token
    socket.on('join:receipt', (receiptToken: string) => {
      if (typeof receiptToken === 'string' && receiptToken.length >= 16) {
        const order = db.state.orders.find((o) => o.receiptToken === receiptToken && !o.archived);
        if (order) {
          socket.join(`receipt:${receiptToken}`);
        }
      }
    });

    // Public storefront or Boss/Manager joins restaurant room for live suspension/ordering updates
    socket.on('join:restaurant', (restaurantId: string) => {
      if (typeof restaurantId === 'string' && restaurantId.length >= 3) {
        const rest = db.state.restaurants.find((r) => r.id === restaurantId && !r.archived);
        if (rest) {
          socket.join(`restaurant:${rest.id}`);
        }
      }
    });

    // Customer loyalty balance room by normalized mobile number
    socket.on('join:loyalty', (mobile: string) => {
      if (typeof mobile === 'string' && mobile.trim().length >= 7) {
        const digits = mobile.replace(/\D+/g, '');
        const key = digits.startsWith('92') && digits.length >= 12 ? `0${digits.slice(2)}` : digits || mobile.trim();
        socket.join(`loyalty:${key}`);
      }
    });

    // Branch manager/staff joins strictly their own branch room after verifying Bearer token or HttpOnly cookie
    socket.on('join:branch', (token?: string) => {
      const cookies = parseCookies(socket.handshake.headers.cookie);
      const rawToken = typeof token === 'string' && token.length > 10 ? token : cookies[SESSION_COOKIE_NAME];
      if (typeof rawToken !== 'string' || !rawToken) return;
      const payload = verifySessionToken(rawToken);
      if (!payload || !payload.branchId || cacheStore.isSessionRevokedSync(payload.jti)) return;
      const user = db.state.users.find((u) => u.id === payload.userId);
      if (!user || user.disabled || user.archived || user.tokenVersion !== payload.tokenVersion) return;
      if (user.role === 'manager' && user.restaurantId) {
        const rest = db.state.restaurants.find((r) => r.id === user.restaurantId && !r.archived);
        if (rest && isRestaurantTrialExpired(rest)) return;
      }
      if (user.role === 'manager' || user.role === 'staff') {
        socket.join(`branch:${user.branchId}`);
        socket.emit('branch:joined', { branchId: user.branchId });
      }
    });

    // Live Support Chat authenticated room handler (Super Admin <-> Boss / Branch Manager)
    socket.on('join:support', (arg1?: string | { token?: string; threadId?: string }, arg2?: string) => {
      const cookies = parseCookies(socket.handshake.headers.cookie);
      const tokenArg = typeof arg1 === 'object' && arg1 ? arg1.token : arg1;
      const threadIdArg = typeof arg1 === 'object' && arg1 ? arg1.threadId : arg2;
      const rawToken =
        typeof tokenArg === 'string' && tokenArg.length > 10 ? tokenArg : cookies[SESSION_COOKIE_NAME];
      if (typeof rawToken !== 'string' || !rawToken) return;
      const payload = verifySessionToken(rawToken);
      if (!payload || cacheStore.isSessionRevokedSync(payload.jti)) return;
      const user = db.state.users.find((u) => u.id === payload.userId);
      if (!user || user.disabled || user.archived || user.tokenVersion !== payload.tokenVersion) return;

      if (user.role === 'super_admin') {
        socket.join('support:super');
        if (typeof threadIdArg === 'string' && threadIdArg.trim()) {
          socket.join(`support:thread:${threadIdArg.trim()}`);
        }
        socket.emit('support:joined', { role: 'super_admin' });
      } else if (user.role === 'boss' || user.role === 'manager') {
        if (user.restaurantId) {
          const rest = db.state.restaurants.find((r) => r.id === user.restaurantId && !r.archived);
          if (rest && isRestaurantTrialExpired(rest)) {
            enforceTrialExpiries(io);
            return;
          }
        }
        socket.join(`support:user:${user.id}`);
        if (user.restaurantId) {
          socket.join(`support:restaurant:${user.restaurantId}`);
        }
        if (typeof threadIdArg === 'string' && threadIdArg.trim()) {
          const thread = db.state.supportThreads.find((t) => t.id === threadIdArg.trim());
          if (
            thread &&
            (thread.createdByUserId === user.id ||
              (user.role === 'boss' && thread.restaurantId === user.restaurantId))
          ) {
            socket.join(`support:thread:${thread.id}`);
          }
        }
        socket.emit('support:joined', { role: user.role, userId: user.id });
      }
    });
  });

  // Mount API routes
  app.use('/api', createApiRouter(io));

  // Start automated 30-day cycle billing scheduler (runs on startup + hourly)
  startBillingScheduler();
  // Start automated custom free trial expiry enforcement (runs on startup + every 60s)
  startTrialExpiryScheduler(io);

  // Mount Vite middleware in development, or serve built dist/ in production
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const hmrDisabled = process.env.DISABLE_HMR === 'true';
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: hmrDisabled ? false : undefined,
        ws: { server: httpServer, path: '/__vite_hmr' },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`DineGrid server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start DineGrid server:', err);
  process.exit(1);
});
