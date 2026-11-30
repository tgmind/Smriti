import { defineConfig, mergeConfig } from 'vitest/config';
import viteConfig from './vite.config';

export default mergeConfig(
  viteConfig,
  defineConfig({
    test: {
      environment: 'node',
      include: ['e2e/**/*.e2e.test.{ts,tsx}'],
      exclude: ['**/node_modules/**', '**/dist/**', 'src/**'],
      testTimeout: 30000,
      hookTimeout: 30000,
      fileParallelism: false,
      sequence: {
        concurrent: false,
      },
      passWithNoTests: false,
    },
  })
);
