import React, { useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { CheckCircle2, ChefHat, Clock, Sparkles, Utensils } from 'lucide-react';
import type { Order } from '../../shared/types.ts';
import { apiRequest, createRealtimeSocket } from '../lib/api.ts';

interface OrderStatusBoardProps {
  restaurantId: string;
  restaurantName?: string;
  onBack?: () => void;
}

export const OrderStatusBoard: React.FC<OrderStatusBoardProps> = ({
  restaurantId,
  restaurantName = 'Restaurant',
  onBack,
}) => {
  const [orders, setOrders] = useState<Order[]>([]);
  const [, setLoading] = useState(true);
  const [name, setName] = useState(restaurantName);

  const fetchOrders = async () => {
    try {
      const res = await apiRequest<{ restaurantName: string; orders: Order[] }>(
        `/api/restaurants/${restaurantId}/order-status-board`
      );
      setName(res.restaurantName);
      setOrders(res.orders);
    } catch {
      // ignore
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchOrders();
    const socket = createRealtimeSocket();
    socket.on('connect', () => {
      socket.emit('join:restaurant', restaurantId);
    });
    const handleUpdate = () => {
      fetchOrders();
    };
    socket.on('order:created', handleUpdate);
    socket.on('order:updated', handleUpdate);
    const interval = setInterval(fetchOrders, 10000);
    return () => {
      clearInterval(interval);
      socket.disconnect();
    };
  }, [restaurantId]);

  const preparingOrders = orders.filter(
    (o) => o.status === 'received' || o.status === 'accepted' || o.status === 'preparing'
  );
  const readyOrders = orders.filter(
    (o) => o.status === 'ready' || o.status === 'ready_for_pickup' || o.status === 'out_for_delivery'
  );

  return (
    <div className="min-h-screen bg-slate-950 text-white p-6 md:p-10 flex flex-col">
      {/* Header */}
      <header className="flex items-center justify-between border-b border-slate-800 pb-6 mb-8">
        <div className="flex items-center gap-4">
          <div className="w-12 h-12 rounded-2xl bg-orange-600/20 border border-orange-500/30 flex items-center justify-center text-orange-400">
            <Utensils className="w-6 h-6" />
          </div>
          <div>
            <h1 className="text-2xl md:text-3xl font-extrabold tracking-tight text-white flex items-center gap-3">
              {name}
              <span className="text-xs uppercase font-mono px-2.5 py-1 rounded-full bg-orange-500/20 text-orange-400 border border-orange-500/30">
                Live Kitchen Display
              </span>
            </h1>
            <p className="text-sm text-slate-400 mt-0.5">Real-time order preparation and fulfillment status board</p>
          </div>
        </div>
        {onBack && (
          <motion.button
            whileHover={{ scale: 1.05 }}
            whileTap={{ scale: 0.95 }}
            onClick={onBack}
            className="px-4 py-2 rounded-xl bg-slate-900 border border-slate-800 text-slate-300 text-sm font-medium hover:bg-slate-800 transition-colors"
          >
            Back to Dashboard
          </motion.button>
        )}
      </header>

      {/* Main Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-8 flex-1">
        {/* Preparing Section */}
        <div className="bg-slate-900/60 border border-slate-800 rounded-3xl p-6 flex flex-col">
          <div className="flex items-center justify-between border-b border-slate-800 pb-4 mb-6">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-amber-500/20 border border-amber-500/30 flex items-center justify-center text-amber-400">
                <ChefHat className="w-5 h-5 animate-pulse" />
              </div>
              <h2 className="text-xl font-bold text-amber-400 tracking-tight">Preparing Orders</h2>
            </div>
            <span className="px-3 py-1 rounded-full bg-amber-500/10 border border-amber-500/25 text-amber-300 font-mono text-sm font-bold">
              {preparingOrders.length} Active
            </span>
          </div>

          <div className="space-y-4 flex-1 overflow-y-auto max-h-[calc(100vh-280px)] pr-2">
            {preparingOrders.length === 0 ? (
              <div className="h-64 flex flex-col items-center justify-center text-slate-500 text-center">
                <Clock className="w-12 h-12 mb-3 opacity-30" />
                <p className="text-sm font-medium">No orders currently in preparation</p>
              </div>
            ) : (
              <AnimatePresence>
                {preparingOrders.map((ord) => (
                  <motion.div
                    key={ord.id}
                    initial={{ opacity: 0, y: 15 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, scale: 0.95 }}
                    className="bg-slate-800/80 border border-slate-700/60 rounded-2xl p-5 shadow-lg relative overflow-hidden"
                  >
                    <div className="absolute top-0 left-0 w-1.5 h-full bg-amber-500" />
                    <div className="flex items-start justify-between">
                      <div>
                        <div className="text-2xl font-mono font-black text-white tracking-wider">
                          #{ord.orderNumber}
                        </div>
                        <div className="text-xs text-slate-400 mt-0.5">
                          {ord.customer.fullName} · <span className="uppercase font-semibold">{ord.orderType}</span>
                        </div>
                      </div>
                      <span className="px-3 py-1 rounded-lg bg-amber-500/20 text-amber-300 border border-amber-500/30 text-xs font-mono font-bold uppercase">
                        {ord.status}
                      </span>
                    </div>

                    <div className="mt-4 pt-3 border-t border-slate-700/50 space-y-1.5">
                      {ord.items.map((it, idx) => (
                        <div key={idx} className="flex items-center justify-between text-sm text-slate-300">
                          <span>
                            <strong className="text-white font-mono">{it.quantity}x</strong> {it.name}
                            {it.variationName ? ` (${it.variationName})` : ''}
                          </span>
                        </div>
                      ))}
                    </div>
                  </motion.div>
                ))}
              </AnimatePresence>
            )}
          </div>
        </div>

        {/* Ready Section */}
        <div className="bg-slate-900/60 border border-slate-800 rounded-3xl p-6 flex flex-col">
          <div className="flex items-center justify-between border-b border-slate-800 pb-4 mb-6">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-emerald-500/20 border border-emerald-500/30 flex items-center justify-center text-emerald-400">
                <CheckCircle2 className="w-5 h-5 animate-bounce" />
              </div>
              <h2 className="text-xl font-bold text-emerald-400 tracking-tight">Ready for Serving / Pickup</h2>
            </div>
            <span className="px-3 py-1 rounded-full bg-emerald-500/10 border border-emerald-500/25 text-emerald-300 font-mono text-sm font-bold">
              {readyOrders.length} Ready
            </span>
          </div>

          <div className="space-y-4 flex-1 overflow-y-auto max-h-[calc(100vh-280px)] pr-2">
            {readyOrders.length === 0 ? (
              <div className="h-64 flex flex-col items-center justify-center text-slate-500 text-center">
                <Sparkles className="w-12 h-12 mb-3 opacity-30" />
                <p className="text-sm font-medium">No orders ready at the moment</p>
              </div>
            ) : (
              <AnimatePresence>
                {readyOrders.map((ord) => (
                  <motion.div
                    key={ord.id}
                    initial={{ opacity: 0, scale: 0.95 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={{ opacity: 0, scale: 0.95 }}
                    className="bg-emerald-950/30 border border-emerald-500/40 rounded-2xl p-5 shadow-xl relative overflow-hidden"
                  >
                    <div className="absolute top-0 left-0 w-1.5 h-full bg-emerald-500" />
                    <div className="flex items-start justify-between">
                      <div>
                        <div className="text-3xl font-mono font-black text-emerald-400 tracking-wider">
                          #{ord.orderNumber}
                        </div>
                        <div className="text-xs text-slate-300 mt-0.5">
                          {ord.customer.fullName} · <span className="uppercase font-semibold text-emerald-300">{ord.orderType}</span>
                        </div>
                      </div>
                      <span className="px-3 py-1 rounded-lg bg-emerald-500/30 text-emerald-200 border border-emerald-500/50 text-xs font-mono font-bold uppercase animate-pulse">
                        READY NOW
                      </span>
                    </div>

                    <div className="mt-4 pt-3 border-t border-emerald-900/50 space-y-1.5">
                      {ord.items.map((it, idx) => (
                        <div key={idx} className="flex items-center justify-between text-sm text-emerald-100">
                          <span>
                            <strong className="text-emerald-400 font-mono">{it.quantity}x</strong> {it.name}
                          </span>
                        </div>
                      ))}
                    </div>
                  </motion.div>
                ))}
              </AnimatePresence>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
