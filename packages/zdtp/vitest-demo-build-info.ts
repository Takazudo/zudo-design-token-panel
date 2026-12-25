import path from 'node:path';
import type { Plugin } from 'vite-plus';

export const GENERATOR_PATH = path.resolve(
  import.meta.dirname,
  '../../scripts/generate-example-build-info.mjs',
);
export const DEMO_BUILD_INFO_PATH = path.resolve(
  import.meta.dirname,
  '.cache/test/demo-build-info.generated.ts',
);

const demoConfigDir = path.resolve(import.meta.dirname, '../../demos') + path.sep;

export function demoBuildInfoPlugin(): Plugin {
  return {
    name: 'zdtp-test-demo-build-info',
    enforce: 'pre',
    resolveId(source, importer) {
      if (source !== './build-info.generated' || !importer) return null;
      const file = importer.split('?')[0]!;
      if (!file.startsWith(demoConfigDir) || path.basename(path.dirname(file)) !== 'config')
        return null;
      return DEMO_BUILD_INFO_PATH;
    },
  };
}
