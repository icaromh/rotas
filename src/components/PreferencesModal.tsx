import React, { useEffect, useRef } from 'react';
import { useAppStore } from '../store/useAppStore';
import { MAP_THEME_OPTIONS } from '../utils/mapThemes';
import { SettingsIcon, XIcon, ChevronDownIcon } from './icons';
import { Button } from './ui/Button';
import { useTranslation } from 'react-i18next';
import { usePostHog } from 'posthog-js/react';

interface Props {
  isOpen: boolean;
  onClose: () => void;
}

export const PreferencesModal: React.FC<Props> = ({ isOpen, onClose }) => {
  const dialogRef = useRef<HTMLDialogElement>(null);

  const bufferMeters = useAppStore((state) => state.bufferMeters);
  const setBufferMeters = useAppStore((state) => state.setBufferMeters);
  const safetyPreference = useAppStore((state) => state.safetyPreference);
  const setSafetyPreference = useAppStore((state) => state.setSafetyPreference);
  const avoidCompleted = useAppStore((state) => state.avoidCompleted);
  const setAvoidCompleted = useAppStore((state) => state.setAvoidCompleted);
  const closeLoop = useAppStore((state) => state.closeLoop);
  const setCloseLoop = useAppStore((state) => state.setCloseLoop);
  const mapTheme = useAppStore((state) => state.mapTheme);
  const setMapTheme = useAppStore((state) => state.setMapTheme);
  const sportMode = useAppStore((state) => state.sportMode);
  const { t } = useTranslation();
  const posthog = usePostHog();

  useEffect(() => {
    if (isOpen) {
      dialogRef.current?.showModal();
    } else {
      dialogRef.current?.close();
    }
  }, [isOpen]);

  const handleSave = () => {
    posthog.capture('preferences_saved', {
      buffer_meters: bufferMeters,
      safety_preference: safetyPreference,
      sport_mode: sportMode,
    });
    onClose();
  };

  return (
    <dialog
      id="preferences-modal"
      ref={dialogRef}
      onClose={onClose}
      onClick={(e) => {
        if (e.target === dialogRef.current) onClose();
      }}
      className="backdrop:bg-gray-900/60 backdrop:backdrop-blur-sm p-0 rounded-3xl shadow-2xl bg-white w-[90%] max-w-md mx-auto fixed top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 m-0 open:flex flex-col"
    >
      <div className="p-6">
        <div className="flex justify-between items-start mb-6">
          <h2 className="text-xl font-extrabold text-gray-900 tracking-tight flex items-center gap-2">
            <SettingsIcon size={20} />
            {t('preferences.title')}
          </h2>
          <Button
            id="close-preferences"
            onClick={onClose}
            variant="icon-ghost"
            size="icon-sm"
            className="p-1"
          >
            <XIcon size={20} />
          </Button>
        </div>

        <div className="flex flex-col gap-6">
          <div className="flex flex-col gap-2">
            <label className="text-sm font-bold text-gray-800 flex justify-between">
              {t('preferences.routeBuffer')}
              <span id="buffer-value-display" className="text-[#4a6b46]">
                {bufferMeters}
                {t('preferences.meters')}
              </span>
            </label>
            <p className="text-xs text-gray-500 leading-relaxed mb-1">
              {t('preferences.bufferHelp')}
            </p>
            <input
              type="range"
              id="buffer-slider"
              min="0"
              max="100"
              value={bufferMeters}
              onChange={(e) => setBufferMeters(parseInt(e.target.value, 10))}
              className="w-full accent-[#4a6b46] cursor-pointer"
            />
            <div className="flex justify-between text-[10px] text-gray-400 font-medium">
              <span>0{t('preferences.meters')}</span>
              <span>100{t('preferences.meters')}</span>
            </div>
          </div>

          {sportMode !== 'walk' && (
            <div id="safety-preference-container" className="flex flex-col gap-2">
              <label className="text-sm font-bold text-gray-800">
                {t('preferences.safety.title')}
              </label>
              <p className="text-xs text-gray-500 leading-relaxed mb-1">
                {t('preferences.safety.help')}
              </p>
              <div className="relative bg-gray-50 rounded-lg border border-gray-200">
                <select
                  id="safety-select"
                  value={safetyPreference}
                  onChange={(e) => setSafetyPreference(e.target.value as any)}
                  className="appearance-none bg-transparent w-full text-sm font-medium text-gray-800 py-2.5 pl-3 pr-8 cursor-pointer outline-none"
                >
                  <option value="any">{t('preferences.safety.any')}</option>
                  <option value="safe">{t('preferences.safety.balanced')}</option>
                  <option value="strict">{t('preferences.safety.strict')}</option>
                </select>
                <ChevronDownIcon className="w-4 h-4 text-gray-500 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              </div>
            </div>
          )}

          <div className="flex items-start justify-between gap-4 pt-2 border-t border-gray-100">
            <div className="flex flex-col gap-0.5">
              <label
                htmlFor="avoid-completed-toggle"
                className="text-sm font-bold text-gray-800 cursor-pointer"
              >
                {t('preferences.avoidCompleted')}
              </label>
              <p className="text-xs text-gray-500 leading-relaxed">
                {t('preferences.avoidCompletedHelp')}
              </p>
            </div>
            <label className="relative inline-flex items-center cursor-pointer shrink-0 mt-0.5">
              <input
                id="avoid-completed-toggle"
                type="checkbox"
                className="sr-only peer"
                checked={avoidCompleted}
                onChange={(e) => setAvoidCompleted(e.target.checked)}
              />
              <div className="w-11 h-6 bg-gray-200 peer-focus-visible:outline-2 peer-focus-visible:outline-[#4a6b46] rounded-full peer peer-checked:bg-[#4a6b46] transition-colors" />
              <div className="absolute left-0.5 top-0.5 w-5 h-5 bg-white rounded-full shadow transition-transform peer-checked:translate-x-5" />
            </label>
          </div>

          <div className="flex items-start justify-between gap-4 pt-2 border-t border-gray-100">
            <div className="flex flex-col gap-0.5">
              <label
                htmlFor="close-loop-toggle"
                className="text-sm font-bold text-gray-800 cursor-pointer"
              >
                {t('sidebar.tune.closeLoop')}
              </label>
              <p className="text-xs text-gray-500 leading-relaxed">
                {t('sidebar.tune.closeLoopHelp')}
              </p>
            </div>
            <label className="relative inline-flex items-center cursor-pointer shrink-0 mt-0.5">
              <input
                id="close-loop-toggle"
                type="checkbox"
                className="sr-only peer"
                checked={closeLoop}
                onChange={(e) => setCloseLoop(e.target.checked)}
              />
              <div className="w-11 h-6 bg-gray-200 peer-focus-visible:outline-2 peer-focus-visible:outline-[#4a6b46] rounded-full peer peer-checked:bg-[#4a6b46] transition-colors" />
              <div className="absolute left-0.5 top-0.5 w-5 h-5 bg-white rounded-full shadow transition-transform peer-checked:translate-x-5" />
            </label>
          </div>
          <div className="flex flex-col gap-2 pt-2 border-t border-gray-100">
            <label className="text-sm font-bold text-gray-800">{t('mapTheme.title')}</label>
            <div className="grid grid-cols-2 gap-2">
              {MAP_THEME_OPTIONS.map((opt) => {
                const active = mapTheme === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setMapTheme(opt.id)}
                    className={`flex items-center gap-2.5 px-3 py-2 rounded-xl border text-left transition-all cursor-pointer ${
                      active
                        ? 'border-[#4a6b46] bg-[#4a6b46]/10 text-gray-900 shadow-xs'
                        : 'border-gray-200 bg-gray-50 hover:bg-gray-100 text-gray-700'
                    }`}
                  >
                    <span className="flex -space-x-1 shrink-0">
                      {opt.swatches.map((hex, idx) => (
                        <span
                          key={idx}
                          className="w-3.5 h-3.5 rounded-full border border-white shadow-xs"
                          style={{ backgroundColor: hex }}
                        />
                      ))}
                    </span>
                    <span className="text-xs font-bold truncate">{t(opt.labelKey)}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        <Button
          id="save-preferences"
          onClick={handleSave}
          variant="primary"
          size="lg"
          fullWidth
          className="mt-8 text-sm"
        >
          {t('preferences.save')}
        </Button>
      </div>
    </dialog>
  );
};
