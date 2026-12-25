import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { XIcon, RefreshIcon } from './icons';
import { DEFAULT_CLOUD_CONFIG, type CloudConfig } from './FogOverlayLayer';

interface Props {
  config: CloudConfig;
  onChange: (next: CloudConfig) => void;
}

export const CloudDebugPanel: React.FC<Props> = ({ config, onChange }) => {
  const { t } = useTranslation();
  const [isOpen, setIsOpen] = useState(false);
  const [copied, setCopied] = useState(false);

  const update = <K extends keyof CloudConfig>(key: K, value: CloudConfig[K]) => {
    onChange({ ...config, [key]: value });
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(JSON.stringify(config, null, 2));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Fallback
      window.prompt('Copy cloud config JSON:', JSON.stringify(config));
    }
  };

  if (!isOpen) {
    return (
      <button
        type="button"
        id="cloud-debug-open-btn"
        onClick={() => setIsOpen(true)}
        className="fixed bottom-20 right-3 md:bottom-20 md:right-4 z-[1001] pointer-events-auto bg-white/95 hover:bg-white text-gray-800 border border-gray-200 shadow-lg rounded-full px-3 py-1.5 text-xs font-extrabold flex items-center gap-1.5 cursor-pointer backdrop-blur-md"
      >
        <span>☁️</span>
        <span>{t('cloudDebug.button')}</span>
      </button>
    );
  }

  return (
    <div
      id="cloud-debug-panel"
      className="fixed bottom-4 right-3 md:bottom-6 md:right-4 w-72 max-h-[75vh] bg-white/95 backdrop-blur-md shadow-2xl border border-gray-200 rounded-2xl z-[1003] pointer-events-auto flex flex-col overflow-hidden"
    >
      <div className="px-3.5 py-2.5 bg-[#f8f7f5] border-b border-gray-100 flex items-center justify-between">
        <span className="text-xs font-extrabold text-gray-900">☁️ {t('cloudDebug.title')}</span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => onChange(DEFAULT_CLOUD_CONFIG)}
            title={t('cloudDebug.reset')}
            className="w-7 h-7 rounded-full hover:bg-gray-200/70 flex items-center justify-center text-gray-500 cursor-pointer"
          >
            <RefreshIcon size={14} />
          </button>
          <button
            type="button"
            onClick={() => setIsOpen(false)}
            aria-label={t('common.close')}
            className="w-7 h-7 rounded-full hover:bg-gray-200/70 flex items-center justify-center text-gray-500 cursor-pointer"
          >
            <XIcon size={15} />
          </button>
        </div>
      </div>

      <div className="p-3.5 flex flex-col gap-3 overflow-y-auto custom-scrollbar text-xs">
        <label className="flex flex-col gap-1">
          <div className="flex justify-between font-bold text-gray-700">
            <span>{t('cloudDebug.opacity')}</span>
            <span className="tabular-nums text-[#4a6b46]">{config.fogOpacity.toFixed(2)}</span>
          </div>
          <input
            type="range"
            min="0.2"
            max="1"
            step="0.02"
            value={config.fogOpacity}
            onChange={(e) => update('fogOpacity', parseFloat(e.target.value))}
            className="w-full accent-[#4a6b46]"
          />
        </label>

        <label className="flex flex-col gap-1">
          <div className="flex justify-between font-bold text-gray-700">
            <span>{t('cloudDebug.minAlpha')}</span>
            <span className="tabular-nums text-[#4a6b46]">{config.minAlpha.toFixed(2)}</span>
          </div>
          <input
            type="range"
            min="0.1"
            max="1"
            step="0.02"
            value={config.minAlpha}
            onChange={(e) => update('minAlpha', parseFloat(e.target.value))}
            className="w-full accent-[#4a6b46]"
          />
        </label>

        <label className="flex flex-col gap-1">
          <div className="flex justify-between font-bold text-gray-700">
            <span>{t('cloudDebug.cloudScale')}</span>
            <span className="tabular-nums text-[#4a6b46]">{config.cloudScale.toFixed(2)}x</span>
          </div>
          <input
            type="range"
            min="0.4"
            max="3.5"
            step="0.1"
            value={config.cloudScale}
            onChange={(e) => update('cloudScale', parseFloat(e.target.value))}
            className="w-full accent-[#4a6b46]"
          />
        </label>

        <label className="flex flex-col gap-1">
          <div className="flex justify-between font-bold text-gray-700">
            <span>{t('cloudDebug.contrast')}</span>
            <span className="tabular-nums text-[#4a6b46]">{config.contrast.toFixed(2)}</span>
          </div>
          <input
            type="range"
            min="0.2"
            max="2.5"
            step="0.05"
            value={config.contrast}
            onChange={(e) => update('contrast', parseFloat(e.target.value))}
            className="w-full accent-[#4a6b46]"
          />
        </label>

        <label className="flex flex-col gap-1">
          <div className="flex justify-between font-bold text-gray-700">
            <span>{t('cloudDebug.lighting')}</span>
            <span className="tabular-nums text-[#4a6b46]">{config.lightStrength.toFixed(2)}</span>
          </div>
          <input
            type="range"
            min="0"
            max="3.5"
            step="0.1"
            value={config.lightStrength}
            onChange={(e) => update('lightStrength', parseFloat(e.target.value))}
            className="w-full accent-[#4a6b46]"
          />
        </label>

        <label className="flex flex-col gap-1">
          <div className="flex justify-between font-bold text-gray-700">
            <span>{t('cloudDebug.brushMeters')}</span>
            <span className="tabular-nums text-[#4a6b46]">{config.fogBrushMeters} m</span>
          </div>
          <input
            type="range"
            min="10"
            max="100"
            step="2"
            value={config.fogBrushMeters}
            onChange={(e) => update('fogBrushMeters', parseInt(e.target.value, 10))}
            className="w-full accent-[#4a6b46]"
          />
        </label>

        <label className="flex flex-col gap-1">
          <div className="flex justify-between font-bold text-gray-700">
            <span>{t('cloudDebug.feather')}</span>
            <span className="tabular-nums text-[#4a6b46]">{config.featherSpread.toFixed(2)}x</span>
          </div>
          <input
            type="range"
            min="1"
            max="2.5"
            step="0.05"
            value={config.featherSpread}
            onChange={(e) => update('featherSpread', parseFloat(e.target.value))}
            className="w-full accent-[#4a6b46]"
          />
        </label>

        <div className="grid grid-cols-2 gap-2 pt-1">
          <label className="flex items-center justify-between bg-gray-50 border border-gray-200 rounded-lg px-2 py-1.5">
            <span className="font-bold text-gray-700">{t('cloudDebug.shadow')}</span>
            <input
              type="color"
              value={config.shadowColor}
              onChange={(e) => update('shadowColor', e.target.value)}
              className="w-6 h-6 p-0 border-0 rounded cursor-pointer"
            />
          </label>
          <label className="flex items-center justify-between bg-gray-50 border border-gray-200 rounded-lg px-2 py-1.5">
            <span className="font-bold text-gray-700">{t('cloudDebug.highlight')}</span>
            <input
              type="color"
              value={config.highlightColor}
              onChange={(e) => update('highlightColor', e.target.value)}
              className="w-6 h-6 p-0 border-0 rounded cursor-pointer"
            />
          </label>
        </div>

        <button
          type="button"
          onClick={handleCopy}
          className="w-full py-2 rounded-xl bg-[#4a6b46] hover:bg-[#3d593a] text-white font-bold text-xs transition-colors cursor-pointer mt-1"
        >
          {copied ? t('cloudDebug.copied') : t('cloudDebug.copyJson')}
        </button>
      </div>
    </div>
  );
};
