export {
  computeLiveNavStatus,
  formatCueDistance,
  type NavCueInfo,
  type LiveNavStatus,
} from '@rotas/core';

export function speakTurnCue(text: string, lang = 'en-US'): void {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(100);
    }
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = lang;
    utter.rate = 1.02;
    window.speechSynthesis.speak(utter);
  } catch {
    // Voice guidance is progressive enhancement
  }
}
