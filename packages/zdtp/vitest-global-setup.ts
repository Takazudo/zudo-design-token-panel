import { execFileSync } from 'node:child_process';
import { renameSync } from 'node:fs';
import { DEMO_BUILD_INFO_PATH, GENERATOR_PATH } from './vitest-demo-build-info';

// The demos' build-info module is gitignored and its deploy mode depends on
// which demo script ran last; tests always generate their own non-deploy copy.
export default function setup(): void {
  const tmpPath = `${DEMO_BUILD_INFO_PATH}.${process.pid}.tmp`;
  execFileSync(process.execPath, [GENERATOR_PATH, '--out', tmpPath], { stdio: 'ignore' });
  // Concurrent vitest runs share the output path; rename keeps each read whole.
  renameSync(tmpPath, DEMO_BUILD_INFO_PATH);
}
