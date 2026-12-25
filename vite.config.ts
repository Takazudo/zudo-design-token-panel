import { defineConfig } from 'vite-plus';

// Settings for `vp lint` in the whole workspace. The package's build and test settings
// are in packages/zdtp/vite.config.ts and vitest.config.ts.
export default defineConfig({
  lint: {
    jsPlugins: [{ name: 'vite-plus', specifier: 'vite-plus/oxlint-plugin' }],
    rules: {
      'vite-plus/prefer-vite-plus-imports': 'error',
    },
  },
});
