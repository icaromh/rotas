import * as Haptics from 'expo-haptics';
import i18n from '../i18n';
import { refreshAndCacheActivities, runStravaBackfillPage } from './client';
import { useMobileStore } from '../store/useMobileStore';
import { runBackgroundCityDiscovery } from '../utils/cityCoverageRunner';

let abortRequested = false;

export function stopStravaBackfill(): void {
  abortRequested = true;
}

/**
 * Runs a gradual, rate-limit-safe background import of all historical Strava activities
 * (100 per API call via `summary_polyline`). Achievement popups are suppressed while
 * `stravaBackfill.running` is true, and the local cache refreshes once at the end.
 */
export async function startStravaBackfill(athleteId?: number | null): Promise<void> {
  const store = useMobileStore.getState();
  if (store.stravaBackfill.running) return;

  abortRequested = false;
  store.setStravaBackfill({
    running: true,
    page: 1,
    importedCount: 0,
    fetchedCount: 0,
    done: false,
    error: null,
  });

  let page = 1;
  let totalImported = 0;
  let totalFetched = 0;

  try {
    while (!abortRequested) {
      useMobileStore.getState().setStravaBackfill({ page });
      const res = await runStravaBackfillPage(page, 100);

      if (res.rateLimited) {
        useMobileStore.getState().setStravaBackfill({
          running: false,
          error: res.error || i18n.t('mobile.stravaRateLimited'),
        });
        return;
      }

      totalImported += res.imported;
      totalFetched += res.fetched;
      useMobileStore.getState().setStravaBackfill({
        page,
        importedCount: totalImported,
        fetchedCount: totalFetched,
      });

      if (!res.hasMore || res.fetched === 0) {
        break;
      }

      page += 1;
      await new Promise((r) => setTimeout(r, 350));
    }

    // Pull merged activities into local SQLite once all batches complete
    const refreshed = await refreshAndCacheActivities().catch(() => null);
    if (refreshed && refreshed.length > 0) {
      useMobileStore.getState().setActivities(refreshed);
      useMobileStore.getState().setLastCloudSyncAt(new Date().toISOString());
      // Immediately compute city coverage & polygons in the background (Barcelona first)
      // so the Progress tab & city borders populate automatically without manual action.
      void runBackgroundCityDiscovery(refreshed, {
        isLoggedIn: Boolean(useMobileStore.getState().user),
      });
    }

    const finishedCleanly = !abortRequested;
    useMobileStore.getState().setStravaBackfill({
      running: false,
      done: finishedCleanly,
      error: null,
    });

    if (finishedCleanly) {
      if (athleteId) {
        useMobileStore.getState().setStravaBackfilledAthleteId(String(athleteId));
      }
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      useMobileStore
        .getState()
        .showToast(i18n.t('mobile.stravaBackfillDone', { count: totalImported }), 'success');
    }
  } catch (err) {
    useMobileStore.getState().setStravaBackfill({
      running: false,
      error: err instanceof Error ? err.message : i18n.t('mobile.stravaConnectError'),
    });
  }
}
