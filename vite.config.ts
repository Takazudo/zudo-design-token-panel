import { defineConfig } from 'vite-plus';

// Settings for `vp lint` and `vp fmt` in the whole workspace. The package's build and test
// settings are in packages/zdtp/vite.config.ts and vitest.config.ts.
export default defineConfig({
  lint: {
    jsPlugins: [{ name: 'vite-plus', specifier: 'vite-plus/oxlint-plugin' }],
    rules: {
      'vite-plus/prefer-vite-plus-imports': 'error',
    },
  },
  fmt: {
    printWidth: 100,
    singleQuote: true,
    // Oxfmt sorts package.json by default, but the scripts are grouped on purpose.
    sortPackageJson: false,
    ignorePatterns: [
      // mdx-formatter owns Markdown and MDX (.mdx-formatter.json).
      '*.md',
      '*.mdx',
      '*.css',
      '*.html',
      '*.toml',
      'pnpm-lock.yaml',
      '*.generated.ts',
    ],
  },
});
