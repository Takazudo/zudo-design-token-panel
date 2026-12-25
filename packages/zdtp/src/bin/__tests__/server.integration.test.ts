// @vitest-environment node
/**
 * Child-process integration test for the bin entry.
 *
 * Spawns the BUILT `dist/bin/server.js` (NOT the TS source) so we exercise
 * the full build wiring: shebang banner, chmod +x, and Vite's bundled output.
 * If you change anything in `src/bin/`, run
 * `pnpm --filter @takazudo/zdtp build` BEFORE re-running
 * this file — the whole suite is SKIPPED (with a console warning) when the bin
 * output is missing, so a fresh checkout that hasn't built `dist` stays green.
 * CI builds before running tests, so the suite still runs there.
 *
 * The tests prefer `--port 0` and parse the OS-assigned port from the bin's
 * startup log, except for the EADDRINUSE case where we deliberately reuse a
 * fixed port to provoke the collision.
 */
import { spawn, type ChildProcessByStdio } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import type { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vite-plus/test';

const HERE = dirname(fileURLToPath(import.meta.url));
const BIN_PATH = resolve(HERE, '../../../dist/bin/server.js');
const DIST_DIR = resolve(HERE, '../../../dist');
const STARTUP_LINE_RE = /listening on https?:\/\/[^:]+:(\d+)/;

/**
 * The integration suite spawns the BUILT bin, so it can only run after a build.
 * Detect the artifact once at module load and gate the suite with
 * `describe.skipIf` (below) — skipping (not throwing) keeps a fresh, unbuilt
 * checkout green while still running the suite in CI, which builds first.
 */
const BIN_EXISTS = existsSync(BIN_PATH);
if (!BIN_EXISTS) {
  // eslint-disable-next-line no-console
  console.warn(
    '[design-token-panel integration test] dist/bin/server.js not found — ' +
      'skipping bin integration suite. Run `pnpm --filter @takazudo/zdtp build` to enable it.',
  );
}

/**
 * The bin is always spawned with `stdio: ['ignore', 'pipe', 'pipe']`, so its
 * stdin is null and stdout/stderr are readable streams. That matches the
 * `ChildProcessByStdio<null, Readable, Readable>` overload from `node:child_process`.
 */
type BinChild = ChildProcessByStdio<null, Readable, Readable>;

interface SpawnedBin {
  child: BinChild;
  port: number;
  stdout: string[];
  stderr: string[];
}

/**
 * Pick a random high port unlikely to clash with anything in the dev env.
 * We deliberately avoid the OS ephemeral range (49152-65535 on macOS) and
 * common dev-server ports.
 */
function pickFixedPort(): number {
  return 40000 + Math.floor(Math.random() * 5000);
}

/**
 * Wait for `cond` to return true, polling `interval` ms, up to `timeout` ms.
 * Throws with a descriptive message on timeout.
 */
async function waitFor(
  cond: () => boolean,
  {
    timeout = 5000,
    interval = 25,
    label = 'condition',
  }: { timeout?: number; interval?: number; label?: string } = {},
): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    if (cond()) return;
    await new Promise((r) => setTimeout(r, interval));
  }
  throw new Error(`waitFor timed out after ${timeout}ms: ${label}`);
}

/**
 * Spawn the built bin, capture stdout/stderr, and resolve once the bin has
 * printed its startup line. Returns the live (OS-assigned) port parsed from
 * that line.
 *
 * If the bin exits before printing the startup line (e.g. EADDRINUSE), the
 * helper still resolves — callers that expect a live server should assert
 * `child.exitCode === null` before using it. Callers that expect failure
 * (the EADDRINUSE test) get back the captured stderr to inspect.
 */
async function spawnBin(args: string[], binPath: string = BIN_PATH): Promise<SpawnedBin> {
  const child = spawn('node', [binPath, ...args], {
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stdout: string[] = [];
  const stderr: string[] = [];
  let exited = false;

  child.stdout.setEncoding('utf-8');
  child.stderr.setEncoding('utf-8');
  child.stdout.on('data', (chunk: string) => stdout.push(chunk));
  child.stderr.on('data', (chunk: string) => stderr.push(chunk));
  child.on('exit', () => {
    exited = true;
  });

  let port = -1;
  try {
    await waitFor(
      () => {
        if (exited) return true;
        const match = stdout.join('').match(STARTUP_LINE_RE);
        if (match) {
          port = Number(match[1]);
          return true;
        }
        return false;
      },
      { timeout: 5000, label: 'bin startup line or exit' },
    );
  } catch (err) {
    // Surface what the child printed so failures are debuggable.
    throw new Error(
      `${(err as Error).message}\nstdout: ${stdout.join('')}\nstderr: ${stderr.join('')}`,
    );
  }

  return { child, port, stdout, stderr };
}

/**
 * Best-effort termination: SIGTERM, then SIGKILL after a short grace period.
 * Resolves once the child has actually exited so the next test starts clean.
 */
async function killBin(child: BinChild): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
  child.kill('SIGTERM');
  try {
    await waitFor(() => child.exitCode !== null || child.signalCode !== null, {
      timeout: 2000,
      label: 'child SIGTERM exit',
    });
  } catch {
    child.kill('SIGKILL');
    await waitFor(() => child.exitCode !== null || child.signalCode !== null, {
      timeout: 1000,
      label: 'child SIGKILL exit',
    });
  }
}

/** Spawn the bin for a run that is expected to exit on its own. */
async function runBinToExit(
  args: string[],
): Promise<{ code: number | null; stdout: string; stderr: string }> {
  const child = spawn('node', [BIN_PATH, ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
  const stdout: string[] = [];
  const stderr: string[] = [];
  child.stdout.setEncoding('utf-8');
  child.stderr.setEncoding('utf-8');
  child.stdout.on('data', (chunk: string) => stdout.push(chunk));
  child.stderr.on('data', (chunk: string) => stderr.push(chunk));
  const timer = setTimeout(() => child.kill('SIGKILL'), 5000);
  const code = await new Promise<number | null>((resolveExit) => {
    child.on('close', (exitCode) => resolveExit(exitCode));
  });
  clearTimeout(timer);
  return { code, stdout: stdout.join(''), stderr: stderr.join('') };
}

interface TmpFixture {
  dir: string;
  routingPath: string;
  tokensPath: string;
}

function makeTmpFixture(): TmpFixture {
  const dir = mkdtempSync(join(tmpdir(), 'dtp-bin-it-'));
  const tokensPath = join(dir, 'tokens.css');
  writeFileSync(tokensPath, ':root {\n  --x-color: red;\n}\n', 'utf-8');
  const routingPath = join(dir, 'routing.json');
  writeFileSync(routingPath, JSON.stringify({ x: 'tokens.css' }), 'utf-8');
  return { dir, routingPath, tokensPath };
}

describe.skipIf(!BIN_EXISTS)('zdtp-server bin (integration)', () => {
  const cleanupTasks: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    // Run cleanup in reverse order (children first, then tmpdirs).
    for (const task of cleanupTasks.reverse()) {
      try {
        await task();
      } catch {
        // Swallow cleanup errors so one stuck child doesn't mask test results.
      }
    }
    cleanupTasks.length = 0;
  });

  it('POST /apply happy path rewrites tokens.css and returns the apply envelope', async () => {
    const fix = makeTmpFixture();
    cleanupTasks.push(() => rmSync(fix.dir, { recursive: true, force: true }));

    const allowOrigin = 'http://localhost:9999';
    const bin = await spawnBin([
      '--root',
      fix.dir,
      '--write-root',
      fix.dir,
      '--routing',
      fix.routingPath,
      '--port',
      '0',
      '--allow-origin',
      allowOrigin,
    ]);
    cleanupTasks.push(() => killBin(bin.child));
    expect(bin.child.exitCode).toBeNull();
    expect(bin.port).toBeGreaterThan(0);

    const response = await fetch(`http://127.0.0.1:${bin.port}/apply`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: allowOrigin,
      },
      body: JSON.stringify({ tokens: { '--x-color': 'blue' } }),
    });
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      ok: boolean;
      updated: Array<{ file: string; changed: string[] }>;
    };
    expect(body.ok).toBe(true);
    expect(Array.isArray(body.updated)).toBe(true);
    expect(body.updated.length).toBeGreaterThan(0);
    expect(body.updated[0].changed).toContain('--x-color');

    const css = readFileSync(fix.tokensPath, 'utf-8');
    expect(css).toContain('--x-color: blue');
    expect(css).not.toContain('--x-color: red');
  }, 10_000);

  it('POST /apply dryRun previews without writing, logs dry-run, and protects the real write', async () => {
    const fix = makeTmpFixture();
    cleanupTasks.push(() => rmSync(fix.dir, { recursive: true, force: true }));

    const allowOrigin = 'http://localhost:9999';
    const bin = await spawnBin([
      '--root',
      fix.dir,
      '--write-root',
      fix.dir,
      '--routing',
      fix.routingPath,
      '--port',
      '0',
      '--allow-origin',
      allowOrigin,
    ]);
    cleanupTasks.push(() => killBin(bin.child));

    const before = readFileSync(fix.tokensPath, 'utf-8');
    const previewResponse = await fetch(`http://127.0.0.1:${bin.port}/apply`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: allowOrigin },
      body: JSON.stringify({
        dryRun: true,
        tokens: { '--x-color': 'blue', '--no-route-value': '1px' },
      }),
    });
    expect(previewResponse.status).toBe(200);
    const preview = (await previewResponse.json()) as {
      ok: boolean;
      dryRun: boolean;
      files: Array<{ file: string; digest: string; hunks: Array<{ cssVar: string }> }>;
      rejected: string[];
    };
    expect(preview.ok).toBe(true);
    expect(preview.dryRun).toBe(true);
    expect(preview.files[0].hunks).toEqual([expect.objectContaining({ cssVar: '--x-color' })]);
    expect(preview.rejected).toEqual(['--no-route-value']);
    expect(readFileSync(fix.tokensPath, 'utf-8')).toBe(before);
    await waitFor(() => bin.stdout.join('').includes('[design-token-panel] dry-run'), {
      label: 'dry-run outcome log',
    });
    expect(bin.stdout.join('')).toContain('[design-token-panel] dry-run 1 token to 1 file');

    writeFileSync(fix.tokensPath, `${before}\n/* external edit */\n`, 'utf-8');
    const externallyEdited = readFileSync(fix.tokensPath, 'utf-8');
    const writeResponse = await fetch(`http://127.0.0.1:${bin.port}/apply`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: allowOrigin },
      body: JSON.stringify({
        tokens: { '--x-color': 'blue' },
        expectDigests: { [preview.files[0].file]: preview.files[0].digest },
      }),
    });
    expect(writeResponse.status).toBe(409);
    expect(await writeResponse.json()).toEqual({
      ok: false,
      reason: 'stale-file',
      files: ['tokens.css'],
    });
    expect(readFileSync(fix.tokensPath, 'utf-8')).toBe(externallyEdited);
  }, 10_000);

  it('POST /apply from a disallowed origin is rejected with 403 and no CORS header', async () => {
    const fix = makeTmpFixture();
    cleanupTasks.push(() => rmSync(fix.dir, { recursive: true, force: true }));

    const bin = await spawnBin([
      '--root',
      fix.dir,
      '--write-root',
      fix.dir,
      '--routing',
      fix.routingPath,
      '--port',
      '0',
      '--allow-origin',
      'http://localhost:9999',
    ]);
    cleanupTasks.push(() => killBin(bin.child));

    const response = await fetch(`http://127.0.0.1:${bin.port}/apply`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'http://evil.example',
      },
      body: JSON.stringify({ tokens: { '--x-color': 'blue' } }),
    });
    expect(response.status).toBe(403);
    expect(response.headers.get('access-control-allow-origin')).toBeNull();
  }, 10_000);

  it('OPTIONS /apply preflight from a disallowed origin returns 403', async () => {
    const fix = makeTmpFixture();
    cleanupTasks.push(() => rmSync(fix.dir, { recursive: true, force: true }));

    const bin = await spawnBin([
      '--root',
      fix.dir,
      '--write-root',
      fix.dir,
      '--routing',
      fix.routingPath,
      '--port',
      '0',
      '--allow-origin',
      'http://localhost:9999',
    ]);
    cleanupTasks.push(() => killBin(bin.child));

    const response = await fetch(`http://127.0.0.1:${bin.port}/apply`, {
      method: 'OPTIONS',
      headers: {
        Origin: 'http://evil.example',
        'Access-Control-Request-Method': 'POST',
      },
    });
    expect(response.status).toBe(403);
  }, 10_000);

  it('GET /healthz returns 200 with the writeRoot/routing/port shape', async () => {
    const fix = makeTmpFixture();
    cleanupTasks.push(() => rmSync(fix.dir, { recursive: true, force: true }));

    const bin = await spawnBin([
      '--root',
      fix.dir,
      '--write-root',
      fix.dir,
      '--routing',
      fix.routingPath,
      '--port',
      '0',
      '--allow-origin',
      'http://localhost:9999',
    ]);
    cleanupTasks.push(() => killBin(bin.child));

    const response = await fetch(`http://127.0.0.1:${bin.port}/healthz`);
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      ok: boolean;
      writeRoot: string;
      routing: string;
      port: number;
    };
    expect(body.ok).toBe(true);
    // The bin's healthz currently surfaces the REQUESTED port (0 here).
    // We don't pin that — the contract for the test is just that the
    // payload has the documented keys with reasonable types.
    expect(typeof body.writeRoot).toBe('string');
    expect(typeof body.routing).toBe('string');
    expect(typeof body.port).toBe('number');
  }, 10_000);

  /**
   * Regression test for #257: pnpm symlinks the panel package into
   * `node_modules/@takazudo/zdtp/` (pointing to a
   * `.pnpm/...` real path), so `process.argv[1]` is the symlink path while
   * `import.meta.url` is the resolved real path. Without realpathSync on the
   * argv side, the `invokedDirectly` URL comparison was always false and
   * `main()` never ran — the bin exited cleanly with code 0 and no output.
   */
  it('invoked via a symlink (pnpm .bin shape) still binds and serves', async () => {
    const fix = makeTmpFixture();
    cleanupTasks.push(() => rmSync(fix.dir, { recursive: true, force: true }));

    const linkPath = join(fix.dir, 'server-link.js');
    symlinkSync(BIN_PATH, linkPath);

    const child = spawn(
      'node',
      [
        linkPath,
        '--root',
        fix.dir,
        '--write-root',
        fix.dir,
        '--routing',
        fix.routingPath,
        '--port',
        '0',
        '--allow-origin',
        'http://localhost:9999',
      ],
      { stdio: ['ignore', 'pipe', 'pipe'] },
    );
    cleanupTasks.push(() => killBin(child));

    const stdout: string[] = [];
    const stderr: string[] = [];
    let exited = false;
    child.stdout!.setEncoding('utf-8');
    child.stderr!.setEncoding('utf-8');
    child.stdout!.on('data', (chunk: string) => stdout.push(chunk));
    child.stderr!.on('data', (chunk: string) => stderr.push(chunk));
    child.on('exit', () => {
      exited = true;
    });

    let port = -1;
    await waitFor(
      () => {
        if (exited) return true;
        const match = stdout.join('').match(STARTUP_LINE_RE);
        if (match) {
          port = Number(match[1]);
          return true;
        }
        return false;
      },
      { timeout: 5000, label: 'symlink-invoked bin startup' },
    );

    expect(
      child.exitCode,
      `bin exited prematurely. stdout: ${stdout.join('')} stderr: ${stderr.join('')}`,
    ).toBeNull();
    expect(port).toBeGreaterThan(0);

    const response = await fetch(`http://127.0.0.1:${port}/healthz`);
    expect(response.status).toBe(200);
  }, 10_000);

  /**
   * The direct-invocation check compares a file URL built from argv[1] with
   * import.meta.url. Building it by string concatenation left `#`, `%` and
   * spaces unescaped, so a package installed under such a directory never ran
   * main() and exited 0 silently.
   */
  it.each([
    ['a "#"', 'zdtp #bin-'],
    ['a "%"', 'zdtp %25bin-'],
    ['a space', 'zdtp bin space-'],
  ])(
    'starts when its install path contains %s',
    async (_label, prefix) => {
      const fix = makeTmpFixture();
      cleanupTasks.push(() => rmSync(fix.dir, { recursive: true, force: true }));
      const installRoot = mkdtempSync(join(tmpdir(), prefix));
      cleanupTasks.push(() => rmSync(installRoot, { recursive: true, force: true }));
      const packageDist = join(installRoot, 'pkg', 'dist');
      cpSync(DIST_DIR, packageDist, { recursive: true });
      const binDir = join(installRoot, 'node_modules', '.bin');
      mkdirSync(binDir, { recursive: true });
      const linkPath = join(binDir, 'zdtp-server');
      symlinkSync(join(packageDist, 'bin', 'server.js'), linkPath);

      for (const binPath of [join(packageDist, 'bin', 'server.js'), linkPath]) {
        const bin = await spawnBin(
          [
            '--root',
            fix.dir,
            '--write-root',
            fix.dir,
            '--routing',
            fix.routingPath,
            '--port',
            '0',
            '--allow-origin',
            'http://localhost:9999',
          ],
          binPath,
        );
        cleanupTasks.push(() => killBin(bin.child));
        expect(
          bin.child.exitCode,
          `bin at ${binPath} exited. stdout: ${bin.stdout.join('')} stderr: ${bin.stderr.join('')}`,
        ).toBeNull();
        expect(bin.port).toBeGreaterThan(0);
        const response = await fetch(`http://127.0.0.1:${bin.port}/healthz`);
        expect(response.status).toBe(200);
        await killBin(bin.child);
      }
    },
    20_000,
  );

  it('POST /apply over the 1 MiB limit answers 413 with the JSON error and closes the connection', async () => {
    const fix = makeTmpFixture();
    cleanupTasks.push(() => rmSync(fix.dir, { recursive: true, force: true }));
    const allowOrigin = 'http://localhost:9999';
    const bin = await spawnBin([
      '--root',
      fix.dir,
      '--write-root',
      fix.dir,
      '--routing',
      fix.routingPath,
      '--port',
      '0',
      '--allow-origin',
      allowOrigin,
    ]);
    cleanupTasks.push(() => killBin(bin.child));
    expect(bin.child.exitCode).toBeNull();

    const limit = 1_048_576;
    const body = Buffer.alloc(limit * 2, 0x20);
    const result = await new Promise<{
      status: number;
      headers: Record<string, string | string[] | undefined>;
      text: string;
      socketClosed: Promise<void>;
    }>((resolveResult, rejectResult) => {
      const req = httpRequest(
        {
          host: '127.0.0.1',
          port: bin.port,
          method: 'POST',
          path: '/apply',
          headers: {
            'Content-Type': 'application/json',
            'Content-Length': String(body.byteLength),
            Origin: allowOrigin,
          },
        },
        (res) => {
          const socketClosed = new Promise<void>((done) => {
            if (res.socket.destroyed) done();
            else res.socket.once('close', () => done());
          });
          const chunks: Buffer[] = [];
          res.on('data', (chunk: Buffer) => chunks.push(chunk));
          res.on('end', () =>
            resolveResult({
              status: res.statusCode ?? 0,
              headers: res.headers,
              text: Buffer.concat(chunks).toString('utf-8'),
              socketClosed,
            }),
          );
          res.on('error', rejectResult);
        },
      );
      // The server may stop reading once the limit is exceeded; a write error
      // after the response has started is expected and must not fail the test.
      req.on('error', rejectResult);
      req.end(body);
    });

    expect(result.status).toBe(413);
    expect(JSON.parse(result.text)).toEqual({ ok: false, error: 'Payload Too Large', limit });
    expect(result.headers.connection).toBe('close');
    await result.socketClosed;
    expect(readFileSync(fix.tokensPath, 'utf-8')).toContain('--x-color: red');
  }, 15_000);

  it('a second bin on the same fixed port exits 1 with EADDRINUSE on stderr', async () => {
    const fix = makeTmpFixture();
    cleanupTasks.push(() => rmSync(fix.dir, { recursive: true, force: true }));

    // Defensively retry up to a few different fixed ports — if something
    // else on the machine is squatting on our random pick, the test would
    // misattribute the failure to the bin.
    let firstBin: SpawnedBin | null = null;
    let chosenPort = -1;
    for (let attempt = 0; attempt < 5; attempt++) {
      const candidate = pickFixedPort();
      const bin = await spawnBin([
        '--root',
        fix.dir,
        '--write-root',
        fix.dir,
        '--routing',
        fix.routingPath,
        '--port',
        String(candidate),
        '--allow-origin',
        'http://localhost:9999',
      ]);
      if (bin.child.exitCode === null) {
        firstBin = bin;
        chosenPort = candidate;
        break;
      }
      // Exited immediately — likely EADDRINUSE on a squatted port. Try
      // another candidate.
      await killBin(bin.child);
    }
    if (!firstBin || chosenPort < 0) {
      throw new Error('Could not bind any candidate fixed port for EADDRINUSE test');
    }
    cleanupTasks.push(() => killBin(firstBin!.child));

    // Spawn the second instance on the same port and wait for it to exit.
    const second = spawn(
      'node',
      [
        BIN_PATH,
        '--root',
        fix.dir,
        '--write-root',
        fix.dir,
        '--routing',
        fix.routingPath,
        '--port',
        String(chosenPort),
        '--allow-origin',
        'http://localhost:9999',
      ],
      { stdio: ['ignore', 'pipe', 'pipe'] },
    );
    cleanupTasks.push(() => killBin(second));
    const secondStderr: string[] = [];
    second.stderr.setEncoding('utf-8');
    second.stderr.on('data', (chunk: string) => secondStderr.push(chunk));
    const exitCode = await new Promise<number | null>((resolveExit) => {
      second.on('exit', (code) => resolveExit(code));
    });
    expect(exitCode).toBe(1);
    expect(secondStderr.join('')).toMatch(/EADDRINUSE|already in use/i);
  }, 10_000);

  it('--version prints the package version and exits 0', async () => {
    const pkg = JSON.parse(readFileSync(resolve(HERE, '../../../package.json'), 'utf-8')) as {
      version: string;
    };
    const result = await runBinToExit(['--version']);
    expect(result.code).toBe(0);
    expect(result.stdout).toBe(`${pkg.version}\n`);
  });

  it('exits 1 at startup when routing targets fall outside --write-root, naming each one', async () => {
    const fix = makeTmpFixture();
    cleanupTasks.push(() => rmSync(fix.dir, { recursive: true, force: true }));
    const writeRoot = join(fix.dir, 'tokens');
    mkdirSync(writeRoot);
    writeFileSync(
      fix.routingPath,
      JSON.stringify({ ok: 'tokens/ok.css', a: '../outside.css', b: 'tokens.css' }),
      'utf-8',
    );

    const result = await runBinToExit([
      '--root',
      fix.dir,
      '--write-root',
      writeRoot,
      '--routing',
      fix.routingPath,
      '--port',
      '0',
    ]);

    expect(result.code).toBe(1);
    expect(result.stdout).not.toMatch(STARTUP_LINE_RE);
    expect(result.stderr).toContain(writeRoot);
    expect(result.stderr).toContain('"a" -> ../outside.css');
    expect(result.stderr).toContain('"b" -> tokens.css');
    expect(result.stderr).not.toContain('"ok"');
  });

  it('prints a missing routing file error with a single log prefix', async () => {
    const fix = makeTmpFixture();
    cleanupTasks.push(() => rmSync(fix.dir, { recursive: true, force: true }));
    const missing = join(fix.dir, 'missing.routing.json');

    const result = await runBinToExit([
      '--write-root',
      fix.dir,
      '--routing',
      missing,
      '--port',
      '0',
    ]);

    expect(result.code).toBe(1);
    expect(result.stderr).toContain(
      `[design-token-panel] Failed to load routing: cannot read file at ${missing}`,
    );
    expect(result.stderr.match(/\[design-token-panel\]/g)).toHaveLength(1);
  });
});
