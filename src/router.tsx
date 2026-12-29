import { createRouter, createRoute, createRootRoute, Outlet } from '@tanstack/react-router';
import { PwaToast } from './components/PwaToast';
import { Planner } from './pages/Planner';
import { Preview } from './pages/Preview';
import { Analytics } from './pages/Analytics';
import { LiveExplore } from './pages/LiveExplore';
import { Settings } from './pages/Settings';
import { About } from './pages/About';
import { Track } from './pages/Track';
import { z } from 'zod';
import { PostHogProvider } from './lib/posthog';

const rootRoute = createRootRoute({
  component: () => {
    return (
      <PostHogProvider>
        <div className="flex flex-col h-screen w-screen bg-gray-50 text-gray-900 font-sans antialiased overflow-hidden">
          <Outlet />
          <PwaToast />
        </div>
      </PostHogProvider>
    );
  },
});

const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/',
  component: Planner,
});

const previewSearchSchema = z.object({
  route: z.string().optional(),
  r: z.string().optional(),
  name: z.string().optional(),
  mode: z.enum(['bike', 'walk']).catch('bike'),
  distance: z.coerce.string().optional(),
});

export const previewRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/preview',
  validateSearch: previewSearchSchema,
  component: Preview,
});

export const liveRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/live',
  component: LiveExplore,
});

export const analyticsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/analytics',
  component: Analytics,
});

export const settingsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/settings',
  component: Settings,
});

export const aboutRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/about',
  component: About,
});

export const trackRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/track/$token',
  component: Track,
});

const routeTree = rootRoute.addChildren([
  indexRoute,
  previewRoute,
  liveRoute,
  analyticsRoute,
  settingsRoute,
  aboutRoute,
  trackRoute,
]);

export const router = createRouter({ routeTree });

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}
