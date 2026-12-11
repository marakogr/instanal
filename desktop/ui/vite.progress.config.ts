import { defineConfig, mergeConfig } from 'vite';
import base from './vite.config.ts';

// The UI test server must not rewrite the running desktop server's cache.
export default mergeConfig(
  base,
  defineConfig({ cacheDir: 'node_modules/.vite-progress' }),
);
