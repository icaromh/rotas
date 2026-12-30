import React from 'react';
import { LoaderIcon } from './icons';

interface Props {
  isLoading: boolean;
  title: string;
  subtitle: string;
  nonBlocking?: boolean;
}

export const Loader: React.FC<Props> = ({ isLoading, title, subtitle, nonBlocking = false }) => {
  if (!isLoading) return null;

  if (nonBlocking) {
    return (
      <div
        id="loader-overlay"
        className="fixed top-[calc(max(12px,env(safe-area-inset-top))+56px)] md:top-auto md:bottom-6 left-1/2 -translate-x-1/2 z-[2000] pointer-events-none px-4 w-full max-w-sm flex justify-center"
      >
        <div className="bg-gray-900/90 text-white backdrop-blur-md px-5 py-3 rounded-full shadow-2xl border border-white/15 flex items-center gap-3">
          <LoaderIcon className="text-emerald-400 w-5 h-5 shrink-0" />
          <div className="flex flex-col min-w-0">
            <p id="loader-title" className="text-xs font-extrabold tracking-tight truncate">
              {title}
            </p>
            <p id="loader-subtitle" className="text-[11px] text-gray-300 font-medium truncate">
              {subtitle}
            </p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      id="loader-overlay"
      className="fixed inset-0 bg-black/40 backdrop-blur-sm z-[2000] flex flex-col items-center justify-center transition-opacity"
    >
      <div className="bg-white px-8 py-6 rounded-3xl shadow-2xl flex flex-col items-center gap-4 max-w-[280px] text-center transform transition-all">
        <LoaderIcon className="text-[#4a6b46] w-10 h-10" />
        <div className="flex flex-col gap-1">
          <p id="loader-title" className="text-lg text-gray-800 font-bold">
            {title}
          </p>
          <p id="loader-subtitle" className="text-sm text-gray-500 font-medium">
            {subtitle}
          </p>
        </div>
      </div>
    </div>
  );
};
