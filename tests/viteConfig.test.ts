import { describe, expect, it } from 'vitest';
import viteConfig from '../vite.config';

describe('vite.config.ts monorepo guardrails', () => {
  it('deduplicates react and react-dom so workspace packages (e.g. posthog-js/react) cannot load a second React copy', () => {
    const resolved =
      typeof viteConfig === 'function'
        ? viteConfig({ command: 'serve', mode: 'development', isSsrBuild: false, isPreview: false })
        : viteConfig;

    expect(resolved.resolve?.dedupe).toEqual(expect.arrayContaining(['react', 'react-dom']));
  });
});
