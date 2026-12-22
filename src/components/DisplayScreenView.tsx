import React, { useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { Play, Sparkles, Tv, Volume2 } from 'lucide-react';
import type { DisplayScreen } from '../../shared/types.ts';
import { apiRequest } from '../lib/api.ts';

interface DisplayScreenViewProps {
  screenCode: string;
  onBack?: () => void;
}

export const DisplayScreenView: React.FC<DisplayScreenViewProps> = ({ screenCode, onBack }) => {
  const [screenData, setScreenData] = useState<{
    screen: DisplayScreen;
    restaurantName: string;
    branchName: string;
  } | null>(null);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let mounted = true;
    const fetchScreen = async () => {
      try {
        const res = await apiRequest<{
          screen: DisplayScreen;
          restaurantName: string;
          branchName: string;
        }>(`/api/display-screens/code/${encodeURIComponent(screenCode)}`);
        if (mounted) {
          setScreenData(res);
        }
      } catch (err) {
        if (mounted) {
          setError(err instanceof Error ? err.message : 'Screen not found or inactive.');
        }
      }
    };
    fetchScreen();
    const interval = setInterval(fetchScreen, 30000);
    return () => {
      mounted = false;
      clearInterval(interval);
    };
  }, [screenCode]);

  const activeContent = screenData?.screen?.contentItems?.filter((c) => c.active) || [];

  useEffect(() => {
    if (activeContent.length <= 1) return;
    const currentItem = activeContent[currentIndex];
    const duration = (currentItem?.durationSeconds || 10) * 1000;
    const timer = setTimeout(() => {
      setCurrentIndex((prev) => (prev + 1) % activeContent.length);
    }, duration);
    return () => clearTimeout(timer);
  }, [currentIndex, activeContent]);

  if (error || !screenData) {
    return (
      <div className="min-h-screen bg-black text-white flex flex-col items-center justify-center p-6 text-center">
        <Tv className="w-16 h-16 text-slate-700 mb-4 animate-pulse" />
        <h1 className="text-2xl font-bold mb-2">Digital Display Screen</h1>
        <p className="text-red-400 font-mono text-sm mb-6">{error || 'Connecting to screen...'}</p>
        {onBack && (
          <button
            onClick={onBack}
            className="px-6 py-2.5 rounded-xl bg-slate-900 border border-slate-800 text-white font-medium hover:bg-slate-800 transition-colors"
          >
            Go Back
          </button>
        )}
      </div>
    );
  }

  const currentItem = activeContent[currentIndex] || activeContent[0];

  return (
    <div className="min-h-screen bg-black text-white relative overflow-hidden flex flex-col justify-between">
      {/* Top Banner */}
      <div className="absolute top-0 left-0 right-0 z-20 bg-gradient-to-b from-black/90 to-transparent p-6 md:p-8 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-orange-600/30 border border-orange-500/50 flex items-center justify-center text-orange-400">
            <Tv className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-xl md:text-2xl font-black tracking-tight text-white">
              {screenData.restaurantName}
            </h1>
            <p className="text-xs text-slate-400 font-mono">
              {screenData.branchName} · {screenData.screen.name} ({screenData.screen.screenCode})
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 animate-ping" />
          <span className="text-xs font-mono uppercase text-emerald-400 tracking-wider">LIVE DISPLAY</span>
        </div>
      </div>

      {/* Main Content Showcase */}
      <div className="flex-1 flex items-center justify-center relative w-full h-full">
        {currentItem ? (
          <AnimatePresence mode="wait">
            <motion.div
              key={currentItem.id}
              initial={{ opacity: 0, scale: 1.05 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              transition={{ duration: 0.8, ease: 'easeOut' }}
              className="absolute inset-0 w-full h-full flex items-center justify-center overflow-hidden"
            >
              {currentItem.type === 'video' ? (
                <video
                  src={currentItem.mediaUrl}
                  autoPlay
                  muted
                  loop
                  playsInline
                  className="w-full h-full object-cover"
                />
              ) : (
                <div className="relative w-full h-full">
                  <img
                    src={currentItem.mediaUrl}
                    alt={currentItem.title}
                    className="w-full h-full object-cover filter brightness-90"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/20 to-transparent flex flex-col justify-end p-8 md:p-16">
                    <motion.div
                      initial={{ y: 20, opacity: 0 }}
                      animate={{ y: 0, opacity: 1 }}
                      transition={{ delay: 0.3 }}
                      className="max-w-3xl"
                    >
                      <span className="px-3 py-1 rounded-full bg-orange-600/80 text-white text-xs font-mono font-bold uppercase tracking-wider mb-3 inline-block">
                        {currentItem.type.replace('_', ' ')}
                      </span>
                      <h2 className="text-3xl md:text-5xl font-extrabold text-white tracking-tight mb-3">
                        {currentItem.title}
                      </h2>
                      {currentItem.subtitle && (
                        <p className="text-lg md:text-xl text-slate-300 font-medium">
                          {currentItem.subtitle}
                        </p>
                      )}
                    </motion.div>
                  </div>
                </div>
              )}
            </motion.div>
          </AnimatePresence>
        ) : (
          <div className="text-center text-slate-500">
            <Sparkles className="w-12 h-12 mx-auto mb-3 opacity-40 animate-pulse" />
            <p className="text-lg font-medium">No active content assigned to this screen</p>
          </div>
        )}
      </div>

      {/* Footer Indicators */}
      <div className="absolute bottom-0 left-0 right-0 z-20 bg-gradient-to-t from-black/90 to-transparent p-6 flex items-center justify-between">
        <div className="flex items-center gap-2">
          {activeContent.map((_, idx) => (
            <div
              key={idx}
              className={`h-1.5 rounded-full transition-all duration-500 ${
                idx === currentIndex ? 'w-8 bg-orange-500' : 'w-2 bg-white/30'
              }`}
            />
          ))}
        </div>
        <div className="text-xs font-mono text-slate-400">
          Slide {currentIndex + 1} of {activeContent.length} · Auto-playing continuously
        </div>
      </div>
    </div>
  );
};
