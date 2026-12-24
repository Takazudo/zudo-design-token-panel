import { execFileSync } from 'node:child_process';
import { DEMO_BUILD_INFO_PATH, GENERATOR_PATH } from './vitest-demo-build-info';

// The demos' build-info module is gitignored and its deploy mode depends on
// which demo script ran last; tests always generate their own non-deploy copy.
export default function setup(): void {
  execFileSync(process.execPath, [GENERATOR_PATH, '--out', DEMO_BUILD_INFO_PATH], {
    stdio: 'ignore',
  });
}
