import { Linking, Platform } from 'react-native';
import {
  canShareToInstagramStoriesNative,
  copyImageToClipboardNative,
  saveImageToPhotosNative,
  shareToInstagramStoriesNative,
} from '../../modules/rotas-fog-tiles';

const INSTAGRAM_STORIES_URL = 'instagram-stories://share';

/**
 * Checks whether Instagram is installed and can accept a direct
 * `instagram-stories://share` handoff on this device.
 */
export async function isInstagramStoriesAvailable(): Promise<boolean> {
  if (Platform.OS !== 'ios') return false;
  const nativeOk = await canShareToInstagramStoriesNative();
  if (nativeOk) return true;
  try {
    return await Linking.canOpenURL(INSTAGRAM_STORIES_URL);
  } catch {
    return false;
  }
}

/**
 * Hands off a rendered PNG share card directly to Instagram Stories via the
 * official iOS UIPasteboard + `instagram-stories://share` URL scheme.
 *
 * Returns `true` when Instagram opened successfully, or `false` so callers can
 * cleanly fall back to the native iOS Share Sheet (`expo-sharing`).
 */
export async function openInInstagramStories(
  fileUri: string,
  options: { asSticker?: boolean } = {},
): Promise<boolean> {
  if (Platform.OS !== 'ios') return false;
  return shareToInstagramStoriesNative(fileUri, Boolean(options.asSticker));
}

export type SavePhotoResult = 'saved' | 'denied' | 'error' | 'unavailable';

/**
 * Saves a rendered PNG share card directly to the user's iOS Photos library
 * via `PHAssetCreationRequest` (preserving full PNG alpha transparency for
 * transparent sticker cards). Returns `'unavailable'` when the native method
 * isn't present so callers can fall back to the iOS Share Sheet.
 */
export async function savePngToPhotos(fileUri: string): Promise<SavePhotoResult> {
  if (Platform.OS !== 'ios') return 'unavailable';
  const result = await saveImageToPhotosNative(fileUri);
  return result ?? 'unavailable';
}

/**
 * Copies a rendered PNG share card directly to the iOS system clipboard as
 * `public.png` (preserving full alpha transparency for pasting as a sticker
 * in Instagram Stories, WhatsApp, or Messages).
 */
export async function copyPngToClipboard(
  fileUri: string,
): Promise<'copied' | 'error' | 'unavailable'> {
  if (Platform.OS !== 'ios') return 'unavailable';
  const ok = await copyImageToClipboardNative(fileUri);
  if (ok === null) return 'unavailable';
  return ok ? 'copied' : 'error';
}
