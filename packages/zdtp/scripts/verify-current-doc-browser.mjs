import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, readdir, stat } from 'node:fs/promises';
import { resolve, relative, extname } from 'node:path';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright';

// Complements the unchanged packed-remount regression, which proves early
// activation, held lazy imports, root ownership and repeated listener cleanup.
const args = process.argv.slice(2);
const option = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const dist = option('--host');
const dev = option('--dev');
let origin = option('--origin');
assert.equal(
  [dist, dev, origin].filter(Boolean).length,
  1,
  'Usage: node verify-current-doc-browser.mjs --host <dist> | --dev <scratch-doc> | --origin <url>',
);
const timeout = 30_000;
const processes = [];
let server;
let browser;
let activePage;
const browserLog = [];
let serverOutput = '';
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

async function ready(url, { announced, textIncludes } = {}) {
  const deadline = Date.now() + 120_000;
  while (Date.now() < deadline) {
    if (processes.some((child) => child.exitCode !== null))
      throw new Error(`Dev process exited:\n${serverOutput}`);
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(1_000) });
      const body = textIncludes ? await response.text() : '';
      if (
        response.ok &&
        (!announced || announced.test(serverOutput)) &&
        (!textIncludes || (body.includes(textIncludes) && !body.includes('page not in cache')))
      )
        return;
    } catch {
      /* Wait for the actual server to listen. */
    }
    await sleep(200);
  }
  throw new Error(`Server did not become ready: ${url}\n${serverOutput}`);
}
function start(command, cwd) {
  const child = spawn('pnpm', command, { cwd, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
  processes.push(child);
  child.stdout.on('data', (chunk) => {
    serverOutput += chunk;
  });
  child.stderr.on('data', (chunk) => {
    serverOutput += chunk;
  });
  child.on('error', (error) => {
    serverOutput += String(error);
  });
}
async function stopProcesses() {
  await Promise.all(
    processes.map(async (child) => {
      if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
      const exited = new Promise((done) => child.once('exit', done));
      let timer;
      try {
        process.kill(-child.pid, 'SIGTERM');
        await Promise.race([
          exited,
          new Promise((done) => {
            timer = setTimeout(done, 2_000);
          }),
        ]);
        if (child.exitCode === null && child.signalCode === null) {
          process.kill(-child.pid, 'SIGKILL');
          await exited;
        }
      } catch (error) {
        if (error.code !== 'ESRCH') throw error;
      } finally {
        clearTimeout(timer);
      }
    }),
  );
}
async function builtServer(directory) {
  const root = resolve(directory);
  const types = {
    '.html': 'text/html',
    '.js': 'text/javascript',
    '.mjs': 'text/javascript',
    '.css': 'text/css',
    '.json': 'application/json',
    '.svg': 'image/svg+xml',
    '.wasm': 'application/wasm',
  };
  server = createServer(async (request, response) => {
    try {
      let path = resolve(
        root,
        `.${decodeURIComponent(new URL(request.url, 'http://localhost').pathname)}`,
      );
      assert(!relative(root, path).startsWith('..'), 'Outside static root');
      if ((await stat(path)).isDirectory()) path = resolve(path, 'index.html');
      response.writeHead(200, {
        'content-type': types[extname(path)] ?? 'application/octet-stream',
      });
      response.end(await readFile(path));
    } catch {
      response.writeHead(404).end('Not found');
    }
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  return `http://127.0.0.1:${server.address().port}`;
}
async function settled(page) {
  await page.waitForFunction(
    () =>
      document.querySelector('#design-token-trigger') &&
      document.querySelector('[data-zfb-island="DocPanelBootstrap"][data-zfb-island-mounted]') &&
      document.querySelector('[data-zd-theme-menu] button') &&
      !document.querySelector('[data-zd-theme-menu] button[data-zd-pending]'),
  );
}
async function spa(page, action, path) {
  const before = await page.evaluate(() => ({
    marker: window.__currentDocProbe.marker,
    swaps: window.__currentDocProbe.swaps,
    loads: window.__currentDocProbe.loads,
  }));
  await action();
  // after-swap precedes runScripts and native island mounting. Complete this
  // navigation before starting the next back/forward operation.
  await page.waitForFunction(
    ({ marker, swaps, loads, path }) =>
      window.__currentDocProbe.marker === marker &&
      window.__currentDocProbe.swaps > swaps &&
      window.__currentDocProbe.loads > loads &&
      window.__currentDocProbe.loadedPath.replace(/\/$/, '') === path.replace(/\/$/, '') &&
      location.pathname.replace(/\/$/, '') === path.replace(/\/$/, ''),
    { ...before, path },
  );
  await settled(page);
  assert.equal(
    await page.evaluate(() => window.__currentDocProbe.marker),
    before.marker,
    `SPA navigation unexpectedly replaced the document: ${path}`,
  );
}
async function history(page, expectedPath) {
  const pending = page.waitForResponse(
    (response) => new URL(response.url()).pathname === expectedPath,
  );
  await page.locator('[data-doc-history-trigger]').click();
  const response = await pending;
  assert(response.ok(), `History response failed: ${response.status()} ${expectedPath}`);
  const data = await response.json();
  assert(
    Array.isArray(data.entries) && data.entries.length > 0,
    `Expected real fixture revision history: ${expectedPath}`,
  );
  await page.locator('[data-doc-history-panel][open]').waitFor();
  assert(
    !/Failed to load|Malformed history/.test(
      await page.locator('[data-doc-history-panel]').innerText(),
    ),
  );
  await page.getByRole('button', { name: 'Close history panel', exact: true }).click();
}
// Holds the first SPA fetch for `path` so actions can run while the navigation
// is still pending, i.e. before zfb:before-swap.
async function heldNavigation(page, path) {
  let release;
  const gate = new Promise((done) => {
    release = done;
  });
  let requested;
  const seen = new Promise((done) => {
    requested = done;
  });
  let held = false;
  const matcher = (url) => url.pathname.replace(/\/$/, '') === path;
  const handler = async (route) => {
    if (!held && route.request().resourceType() === 'fetch') {
      held = true;
      requested();
      await gate;
    }
    try {
      await route.continue();
    } catch {
      /* The page aborted the superseded fetch. */
    }
  };
  await page.route(matcher, handler);
  let deadline;
  const started = Promise.race([
    seen,
    new Promise((_, reject) => {
      deadline = setTimeout(
        () => reject(new Error(`SPA fetch was not requested: ${path}`)),
        timeout,
      );
    }),
  ]).finally(() => clearTimeout(deadline));
  return { started, release: () => release(), dispose: () => page.unroute(matcher, handler) };
}

// zudo-doc 7 limits its loading overlay to the content area, so the header
// trigger stays clickable while a navigation is fetching, before before-swap.
async function pendingNavigationClicks(page) {
  const probe = () => page.evaluate(() => ({ ...window.__currentDocProbe }));
  const base = await probe();
  let ownership;

  // Commit: open during the pending fetch, then the swap must keep it open.
  const committed = await heldNavigation(page, '/docs/getting-started');
  const navigation = spa(
    page,
    () => page.getByRole('link', { name: 'Getting Started', exact: true }).first().click(),
    '/docs/getting-started',
  );
  try {
    await committed.started;
    assert.equal(
      (await probe()).swaps,
      base.swaps,
      'Held navigation swapped before its fetch was released',
    );
    await page.locator('#design-token-trigger').click();
    await page.locator('.tokenpanel-shell').waitFor({ state: 'visible' });
    assert.equal(
      (await probe()).toggles,
      base.toggles + 1,
      'Pending-navigation click did not toggle exactly once',
    );
    ownership = await panelInvariant(page);
    assert.equal(ownership.roots, 1);
    assert.equal(ownership.shells, 1);
    assert.equal(ownership.bindings, 1);
  } finally {
    committed.release();
  }
  await navigation;
  await committed.dispose();
  await page.locator('.tokenpanel-shell').waitFor({ state: 'visible' });
  assert.equal(
    (await probe()).toggles,
    base.toggles + 1,
    'Swap replayed the pending-navigation click',
  );
  assert.deepEqual(
    await panelInvariant(page),
    ownership,
    'Pending-navigation open leaked roots/listeners',
  );

  // Abort: close during a pending fetch that a newer navigation supersedes.
  const superseded = await heldNavigation(page, '/docs/reference');
  await page.locator('#design-token-trigger').click();
  await page.locator('.tokenpanel-shell').waitFor({ state: 'hidden' });
  const reopened = await probe();
  const pending = page.getByRole('link', { name: 'Reference', exact: true }).first().click();
  try {
    await pending;
    await superseded.started;
    await page.locator('#design-token-trigger').click();
    await page.locator('.tokenpanel-shell').waitFor({ state: 'visible' });
    assert.equal(
      (await probe()).toggles,
      reopened.toggles + 1,
      'Pending-navigation click before abort did not toggle exactly once',
    );
    await spa(page, () => page.goBack(), '/docs/reference');
  } finally {
    superseded.release();
  }
  await superseded.dispose();
  const after = await probe();
  assert(
    after.aborts > reopened.aborts,
    'Superseded navigation did not report zfb:navigation-aborted',
  );
  await page.locator('.tokenpanel-shell').waitFor({ state: 'visible' });
  assert.equal(
    after.toggles,
    reopened.toggles + 1,
    'Aborted navigation replayed the pending click',
  );
  assert.deepEqual(
    await panelInvariant(page),
    ownership,
    'Aborted pending navigation leaked roots/listeners',
  );
  await page.locator('#design-token-trigger').click();
  await page.locator('.tokenpanel-shell').waitFor({ state: 'hidden' });
}

async function panelInvariant(page) {
  return page.evaluate(() => {
    const prefix = 'zudo-doc-tweak--graphite';
    const roots = [...document.querySelectorAll(`#${prefix}-root`)];
    const bindings = window.__zudoDesignTokenPanelInstanceBindings;
    return {
      roots: roots.length,
      shells: document.querySelectorAll('.tokenpanel-shell').length,
      bindings:
        bindings instanceof Map
          ? [...bindings.keys()].filter((key) => key === prefix).length
          : null,
      cleanupCount: window.__zudoDesignTokenPanelLifecycle?.cleanups?.length,
    };
  });
}

async function claudeSidebar() {
  const links = [
    '/docs/claude',
    '/docs/claude/instructions',
    '/docs/claude/instructions/agents',
    '/docs/claude/skills',
    '/docs/claude/skills/zudo-doc-writing',
  ];
  for (const width of [1366, 390]) {
    for (const colorScheme of ['light', 'dark']) {
      const page = await browser.newPage({ viewport: { width, height: 850 }, colorScheme });
      try {
        const mobile = width === 390;
        const sidebar = page.locator(mobile ? '[data-zd-mobile-sidebar]' : '#desktop-sidebar');
        const focus = sidebar.getByRole('button', { name: 'Focus sidebar on skills', exact: true });
        const broaden = sidebar.locator('[data-sidebar-broaden]');
        const restore = sidebar.locator('[data-sidebar-restore]');
        const checkTree = async (expected) => {
          const atRoot = expected[0] === '/docs/claude';
          if (atRoot)
            await sidebar.getByRole('link', { name: 'Claude Code', exact: true }).waitFor();
          const paths = await sidebar
            .locator('[data-sidebar-tree-root] a')
            .evaluateAll((anchors) => anchors.map((a) => a.pathname.replace(/\/$/, '')));
          assert.deepEqual(paths, expected, `${page.url()} at ${width}px in ${colorScheme}`);
          assert.equal(await broaden.count(), atRoot ? 0 : 1);
        };
        for (const path of [links[0], links.at(-1)]) {
          await page.goto(origin + path + '/');
          await settled(page);
          await page.waitForFunction(
            (theme) => document.documentElement.dataset.theme === theme,
            colorScheme,
          );
          if (mobile) await page.getByRole('button', { name: 'Open sidebar' }).click();
          await focus.waitFor();
          await checkTree(links);
          await focus.click();
          await checkTree(links.slice(3));
          await restore.click();
          await checkTree(links);
          await focus.click();
          await broaden.click();
          await checkTree(links);
        }
      } finally {
        await page.close();
      }
    }
  }
  console.log(
    'PASS Claude sidebar root and nested page, initial/focus/restore/broaden, desktop/mobile, light/dark',
  );
}

async function lateImportCancellation() {
  // Production assets expose the actual lazy panel chunk, so interception does
  // not alter application code or substitute a mocked panel implementation.
  const chunks = new Set();
  for (const entry of await readdir(resolve(dist, 'assets'))) {
    if (
      entry.endsWith('.js') &&
      (await readFile(resolve(dist, 'assets', entry), 'utf8')).includes('tokenpanel-shell')
    ) {
      chunks.add(`/assets/${entry}`);
    }
  }
  assert(chunks.size > 0, 'Missing lazy panel implementation chunk');
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const page = await context.newPage();
  activePage = page;
  page.setDefaultTimeout(timeout);
  let release;
  const gate = new Promise((done) => {
    release = done;
  });
  let held;
  const requested = new Promise((done) => {
    held = done;
  });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('**/*.js*', async (route) => {
    if (chunks.has(new URL(route.request().url()).pathname)) {
      held();
      await gate;
    }
    await route.continue();
  });
  try {
    await page.goto(`${origin}/docs/getting-started/`, { waitUntil: 'domcontentloaded' });
    await settled(page);
    await page.locator('#design-token-trigger').click();
    let deadline;
    try {
      await Promise.race([
        requested,
        new Promise((_, reject) => {
          deadline = setTimeout(
            () => reject(new Error('Lazy panel chunk was not requested')),
            timeout,
          );
        }),
      ]);
    } finally {
      clearTimeout(deadline);
    }
    await page.evaluate(() => {
      window.__lateRoot = document.getElementById('zudo-doc-tweak--graphite-root');
      window.__lateSwap = false;
      document.addEventListener(
        'zfb:after-swap',
        () => {
          window.__lateSwap = true;
        },
        { once: true },
      );
    });
    await page.getByRole('link', { name: 'Reference', exact: true }).first().click();
    await page.waitForFunction(
      () => window.__lateSwap && location.pathname.startsWith('/docs/reference'),
    );
    release();
    await settled(page);
    // A second explicit activation after the cancelled navigation must recover.
    await page.locator('#design-token-trigger').click();
    await page.locator('.tokenpanel-shell').waitFor({ state: 'visible' });
    const state = await panelInvariant(page);
    assert.equal(state.roots, 1);
    assert.equal(state.shells, 1);
    assert.equal(state.bindings, 1);
    assert(
      await page.evaluate(
        () =>
          !window.__lateRoot ||
          window.__lateRoot.isConnected ||
          window.__lateRoot.childElementCount === 0,
      ),
      'Late import populated the detached outgoing panel root',
    );
    assert.deepEqual(errors, [], 'Late-import cancellation emitted page errors');
    console.log(
      'PASS current production lazy import: navigate while held, release, recover one owned root without filling detached outgoing root',
    );
  } finally {
    release();
    await context.close();
  }
}

try {
  if (dist) origin = await builtServer(dist);
  if (dev) {
    start(['dev:history'], resolve(dev));
    await ready('http://127.0.0.1:4322/health');
    // Exercise the actual documented launcher, including its supported eager
    // boot setting that keeps native HTML and client transport identities aligned.
    start(['dev:zfb', '--host', '127.0.0.1', '--port', '4327'], resolve(dev));
    origin = 'http://127.0.0.1:4327';
    // zfb dev serves routes with 200 while its boot render is still finishing,
    // then prints "ready on" and broadcasts a livereload `page` reload. Probing
    // before that line lets the broadcast reload the page mid-assertion (#1094).
    // zfb 6 prints "ready on" while its log still says "routes pending".
    // A 200 at that moment can be the dev placeholder ("page not in cache"),
    // so wait until the real getting-started document is being served.
    await ready(origin, { announced: /ready on http:\/\/127\.0\.0\.1:4327/ });
    await ready(`${origin}/docs/getting-started/`, { textIncludes: 'desktop-sidebar' });
  }
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const page = await context.newPage();
  activePage = page;
  page.setDefaultTimeout(timeout);
  const errors = [];
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`);
    browserLog.push(`${message.type()}: ${message.text()}`);
    if (browserLog.length > 100) browserLog.shift();
  });
  page.on('framenavigated', (frame) => {
    if (frame === page.mainFrame()) browserLog.push(`main-frame: ${frame.url()}`);
  });
  await page.addInitScript(() => {
    window.__currentDocProbe = {
      marker: Math.random(),
      swaps: 0,
      loads: 0,
      loadedPath: '',
      toggles: 0,
      rawToggles: 0,
      aborts: 0,
    };
    const record = (event) =>
      console.debug(
        'current-doc-event',
        JSON.stringify({
          event,
          path: location.pathname,
          ...window.__currentDocProbe,
        }),
      );
    record('document-init');
    document.addEventListener('zfb:after-swap', () => {
      window.__currentDocProbe.swaps++;
      record('after-swap');
    });
    document.addEventListener('zfb:page-load', () => {
      window.__currentDocProbe.loads++;
      window.__currentDocProbe.loadedPath = location.pathname;
      record('page-load');
    });
    document.addEventListener('zfb:navigation-aborted', () => {
      window.__currentDocProbe.aborts++;
      record('navigation-aborted');
    });
    // Count actual host deliveries independently of the reserved header event.
    // The host intercepts the reserved channel to avoid activating the panel's
    // unconfigured default instance, and forwards to its explicit channel.
    window.addEventListener(
      'toggle-design-token-panel',
      () => window.__currentDocProbe.rawToggles++,
    );
    window.addEventListener('toggle-zdtp-doc-host', () => window.__currentDocProbe.toggles++);
  });

  // zfb 6 dev compiles a route on first request and answers 404
  // "page not in cache" until that render lands. Retry the same URL; the
  // assertions below still require the real document.
  async function gotoCached(path) {
    const deadline = Date.now() + 60_000;
    let response;
    while (Date.now() < deadline) {
      response = await page.goto(`${origin}${path}`, { waitUntil: 'domcontentloaded' });
      const heading = await page
        .locator('h1')
        .first()
        .textContent()
        .catch(() => '');
      if (response?.ok() && !String(heading).includes('page not in cache')) return response;
      await sleep(400);
    }
    assert(response?.ok(), `Direct route failed: ${path}`);
    return response;
  }

  // Direct loads prove locale route and history wiring separately from SPA.
  for (const [path, language, historyPath] of [
    ['/docs/getting-started/', 'en', '/doc-history/getting-started.json'],
    ['/ja/docs/getting-started/', 'ja', '/doc-history/ja/getting-started.json'],
    [
      '/ja/docs/getting-started/migration-fallback/',
      'ja',
      '/doc-history/getting-started/migration-fallback.json',
    ],
  ]) {
    const response = await gotoCached(path);
    assert(response.ok(), `Direct route failed: ${path}`);
    await settled(page);
    assert.equal(await page.locator('html').getAttribute('lang'), language);
    if (path.includes('migration-fallback')) {
      assert(
        (await page.locator('[role="note"]').allTextContents()).some((text) =>
          text.includes('翻訳'),
        ),
        'JA fallback notice missing',
      );
      await page.getByRole('link', { name: 'Jump to migration anchor', exact: true }).click();
      await page.waitForFunction(() => location.hash === '#migration-anchor');
      assert(await page.locator('#migration-anchor').count(), 'Anchor target missing');
    }
    await history(page, historyPath);
  }

  await page.goto(`${origin}/docs/getting-started/quickstart/`, { waitUntil: 'domcontentloaded' });
  await settled(page);
  const highlighting = await page.locator('.hi-root').evaluateAll((blocks) => ({
    blocks: blocks.length,
    colors: [
      ...new Set(
        blocks.flatMap((block) =>
          [...block.querySelectorAll('[class*="hi-"]')].map(
            (token) => getComputedStyle(token).color,
          ),
        ),
      ),
    ],
  }));
  assert(
    highlighting.blocks > 0 && highlighting.colors.length > 1,
    `Fenced-code semantic highlighting lacks emitted/computed token colors: ${JSON.stringify(highlighting)}`,
  );

  await page.goto(`${origin}/docs/getting-started/`, { waitUntil: 'domcontentloaded' });
  await settled(page);
  await page.getByRole('button', { name: /^Appearance:/ }).click();
  // zudo-doc 17 renders Appearance as a modal <dialog> with a "Color scheme"
  // radiogroup; choosing a radio keeps the dialog open.
  const appearance = page.getByRole('dialog', { name: 'Appearance', exact: true });
  await appearance.getByRole('radio', { name: 'Dark', exact: true }).click();
  await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark');
  await page.keyboard.press('Escape');
  // Closing the Appearance dialog restores focus to its trigger. If the
  // resizer is focused before that lands, the restoration steals focus back
  // and the separator never receives the key presses below. Wait for the
  // dialog to finish closing and for that restoration to land first. The header
  // renders more than one theme menu (only one is visible), so match any trigger.
  await page.waitForFunction(() => {
    const triggers = [...document.querySelectorAll('[data-zd-theme-menu] > button')];
    return (
      triggers.includes(document.activeElement) &&
      !document.querySelector('dialog[open]') &&
      triggers.every((trigger) => trigger.getAttribute('aria-expanded') !== 'true')
    );
  });
  // zfb 6 keeps #desktop-sidebar position:fixed below the lg breakpoint while
  // display:none. The resizer handle is still in the DOM, but its width is 0
  // until the desktop rule (lg:block at 1024px) applies. Wait for that layout,
  // then drive the same Home / ArrowRight contract: 192px, then 202px.
  await page.waitForFunction(() => {
    const sidebar = document.getElementById('desktop-sidebar');
    if (!sidebar) return false;
    const style = getComputedStyle(sidebar);
    return (
      style.display !== 'none' &&
      style.position === 'fixed' &&
      sidebar.getBoundingClientRect().width > 0
    );
  });
  // zudo-doc's body-end init script creates the separator with its listeners
  // already attached, so its presence inside the fixed sidebar means it is interactive.
  await page
    .locator('#desktop-sidebar > [data-sidebar-resizer][role="separator"]')
    .waitFor({ state: 'attached' });
  const resizer = page.getByRole('separator', { name: 'Resize sidebar', exact: true });
  await resizer.focus();
  await page.waitForFunction(
    () => document.activeElement?.getAttribute('aria-label') === 'Resize sidebar',
  );
  await resizer.press('Home');
  await page.waitForFunction(() => {
    const sidebar = document.getElementById('desktop-sidebar');
    return (
      document.documentElement.style.getPropertyValue('--zd-sidebar-w') === '192px' &&
      Math.abs(sidebar.getBoundingClientRect().width - 192) < 1
    );
  });
  await resizer.press('ArrowRight');
  await page.waitForFunction(() => {
    const sidebar = document.getElementById('desktop-sidebar');
    return (
      document.documentElement.style.getPropertyValue('--zd-sidebar-w') === '202px' &&
      Math.abs(sidebar.getBoundingClientRect().width - 202) < 1
    );
  });
  assert.equal(await resizer.getAttribute('aria-valuenow'), '202');
  assert.equal(await page.evaluate(() => localStorage.getItem('zudo-doc-sidebar-width')), '202');
  await page.getByRole('button', { name: 'Hide sidebar', exact: true }).click();
  await page.waitForFunction(() => document.documentElement.hasAttribute('data-sidebar-hidden'));

  // Exercise the actual zudo-doc indexed-search UI. Its published implementation
  // loads search-index.json; it does not call Pagefind's browser API.
  await page.locator('[data-open-search]:visible').click();
  await page.locator('[data-search-input]').fill('token');
  await page.locator('[data-search-results] a').first().waitFor();
  await page.locator('[data-close-search]').click();

  await page.locator('#design-token-trigger').click();
  await page.locator('.tokenpanel-shell').waitFor({ state: 'visible' });
  await page.locator('[role="tab"][id$="-spacing"]').click();
  const input = page.getByLabel('--spacing-hsp-md value', { exact: true });
  const navLink = page.locator('[data-header-nav] a[data-nav-category="getting-started"]');
  const previousPadding = await navLink.evaluate(
    (element) => getComputedStyle(element).paddingLeft,
  );
  await input.fill('1.25');
  await input.dispatchEvent('input');
  await page.waitForFunction(
    () =>
      getComputedStyle(document.documentElement).getPropertyValue('--spacing-hsp-md').trim() ===
      '1.25rem',
  );
  await page.waitForFunction(() => {
    const element = document.querySelector(
      '[data-header-nav] a[data-nav-category="getting-started"]',
    );
    const expected = 1.25 * parseFloat(getComputedStyle(document.documentElement).fontSize);
    return Math.abs(parseFloat(getComputedStyle(element).paddingLeft) - expected) < 0.1;
  });
  assert.notEqual(
    await navLink.evaluate((element) => getComputedStyle(element).paddingLeft),
    previousPadding,
    'Token edit did not change real header padding',
  );
  const ownership = await panelInvariant(page);
  assert.equal(ownership.roots, 1);
  assert.equal(ownership.shells, 1);
  assert.equal(ownership.bindings, 1);
  assert.equal(typeof ownership.cleanupCount, 'number');
  await page.locator('#design-token-trigger').click();
  await page.locator('.tokenpanel-shell').waitFor({ state: 'hidden' });
  await page.locator('#design-token-trigger').click();
  await page.locator('.tokenpanel-shell').waitFor({ state: 'visible' });
  assert.equal(await input.inputValue(), '1.25', 'Token edit lost on reopen');
  // Close the overlay so the actual navigation link is hit-tested.
  await page.locator('#design-token-trigger').click();
  await page.locator('.tokenpanel-shell').waitFor({ state: 'hidden' });
  const toggles = await page.evaluate(() => window.__currentDocProbe.toggles);
  const navigationMarker = await page.evaluate(() => window.__currentDocProbe.marker);
  await spa(
    page,
    () => page.getByRole('link', { name: 'Reference', exact: true }).first().click(),
    '/docs/reference',
  );
  for (let i = 0; i < 2; i++) {
    await spa(page, () => page.goBack(), '/docs/getting-started');
    await spa(page, () => page.goForward(), '/docs/reference');
  }
  assert.equal(
    await page.evaluate(() => window.__currentDocProbe.marker),
    navigationMarker,
    'The repeated SPA sequence unexpectedly loaded another document',
  );
  assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark');
  assert(
    await page.locator('html').evaluate((element) => element.hasAttribute('data-sidebar-hidden')),
  );
  assert.equal(
    await page.evaluate(() => window.__currentDocProbe.toggles),
    toggles,
    'Navigation replayed panel toggle',
  );
  await page.locator('#design-token-trigger').click();
  await page.locator('.tokenpanel-shell').waitFor({ state: 'visible' });
  await page.locator('[role="tab"][id$="-spacing"]').click();
  assert.equal(await input.inputValue(), '1.25', 'Token edit lost during SPA remount');
  assert.deepEqual(
    await panelInvariant(page),
    ownership,
    'Repeated remount leaked roots/listeners',
  );
  assert.equal(
    await page.evaluate(() => window.__currentDocProbe.toggles),
    toggles + 1,
    'Header click dispatched more than one event',
  );
  await page.goto(page.url(), { waitUntil: 'domcontentloaded' });
  await settled(page);
  await page.locator('.tokenpanel-shell').waitFor({ state: 'visible' });
  await page.locator('[role="tab"][id$="-spacing"]').click();
  assert.equal(await input.inputValue(), '1.25', 'Token edit lost on reload');
  assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark');
  assert(
    await page.locator('html').evaluate((element) => element.hasAttribute('data-sidebar-hidden')),
  );
  await page.locator('#design-token-trigger').click();
  await page.locator('.tokenpanel-shell').waitFor({ state: 'hidden' });
  await page.getByRole('button', { name: 'Show sidebar', exact: true }).click();
  await page.waitForFunction(
    () =>
      Math.abs(document.getElementById('desktop-sidebar').getBoundingClientRect().width - 202) < 1,
  );

  // Reproduce the native History-write rejection fixed in runtime 4.3.1.
  // The supported GET recovery is a document load, not a mismatched URL/DOM.
  await page.evaluate(() => {
    const original = history.pushState;
    history.pushState = function (...parameters) {
      history.pushState = original;
      throw new DOMException('Current-host probe: one rejected History write', 'SecurityError');
    };
    document.addEventListener(
      'zfb:navigation-aborted',
      () => {
        sessionStorage.setItem(
          'current-doc-rejection',
          JSON.stringify({
            path: location.pathname,
            heading: document.querySelector('h1')?.textContent,
          }),
        );
      },
      { once: true },
    );
    sessionStorage.setItem('current-doc-before-recovery', String(window.__currentDocProbe.marker));
  });
  await page.getByRole('link', { name: 'Getting Started', exact: true }).first().click();
  await page.waitForFunction(
    () =>
      location.pathname.replace(/\/$/, '') === '/docs/getting-started' &&
      String(window.__currentDocProbe.marker) !==
        sessionStorage.getItem('current-doc-before-recovery'),
  );
  await settled(page);
  const rejected = await page.evaluate(() =>
    JSON.parse(sessionStorage.getItem('current-doc-rejection')),
  );
  assert.equal(
    rejected?.path.replace(/\/$/, ''),
    '/docs/reference',
    'Rejected History write altered the outgoing URL before recovery',
  );
  assert(
    rejected?.heading?.includes('Reference'),
    'Rejected navigation swapped outgoing content before recovery',
  );
  await spa(
    page,
    () => page.getByRole('link', { name: 'Reference', exact: true }).first().click(),
    '/docs/reference',
  );
  await pendingNavigationClicks(page);
  assert.deepEqual(errors, [], 'Current host emitted browser errors');
  console.log(
    `PASS current ${dev ? 'dev + real history sidecar' : dist ? 'production' : 'served origin'}: EN/JA/fallback/history/anchor/search/theme/sidebar resize/computed token effect/reopen/SPA/back-forward/persistence/root ownership/History rejection recovery/pending-navigation clicks (commit + abort)`,
  );
  await context.close();
  if (dist) {
    await lateImportCancellation();
    await claudeSidebar();
  }
} catch (error) {
  console.error('Current-doc browser timeline:', JSON.stringify(browserLog));
  if (activePage && !activePage.isClosed()) {
    try {
      console.error(
        'Current-doc failure state:',
        JSON.stringify(
          await activePage.evaluate(() => ({
            path: location.href,
            probe: window.__currentDocProbe,
            heading: document.querySelector('h1')?.textContent,
            bootstraps: [...document.querySelectorAll('[data-zfb-island="DocPanelBootstrap"]')].map(
              (node) => node.outerHTML,
            ),
            tabs: [...document.querySelectorAll('[role="tab"]')].map((node) => node.textContent),
            roots: [...document.querySelectorAll('[id$="-root"]')]
              .filter((node) => node.id.includes('tweak'))
              .map((node) => ({ id: node.id, html: node.innerHTML.slice(0, 6000) })),
            storage: Object.fromEntries(
              Object.entries(localStorage).filter(([key]) => key.startsWith('zudo-doc')),
            ),
            activeElement: document.activeElement && {
              tag: document.activeElement.tagName,
              label: document.activeElement.getAttribute('aria-label'),
              role: document.activeElement.getAttribute('role'),
            },
            themeMenu: {
              triggers: [...document.querySelectorAll('[data-zd-theme-menu] > button')].map(
                (trigger) => ({
                  expanded: trigger.getAttribute('aria-expanded'),
                  pending: trigger.hasAttribute('data-zd-pending'),
                  focused: trigger === document.activeElement,
                  visible: trigger.getClientRects().length > 0,
                }),
              ),
              menuOpen: Boolean(document.querySelector('[role="menu"]:popover-open, dialog[open]')),
            },
            sidebarResizer: (() => {
              const sidebar = document.getElementById('desktop-sidebar');
              const handles = [...document.querySelectorAll('[data-sidebar-resizer]')];
              return {
                sidebarPosition: sidebar ? getComputedStyle(sidebar).position : null,
                sidebarWidth: sidebar ? sidebar.getBoundingClientRect().width : null,
                handles: handles.length,
                attachedToSidebar: handles.filter((node) => node.parentElement === sidebar).length,
                valueNow: handles[0]?.getAttribute('aria-valuenow') ?? null,
                focused: handles.includes(document.activeElement),
                inlineWidth: document.documentElement.style.getPropertyValue('--zd-sidebar-w'),
              };
            })(),
          })),
        ),
      );
    } catch (diagnosticError) {
      console.error('Could not capture failure state:', diagnosticError);
    }
  }
  if (dev) console.error(serverOutput);
  throw error;
} finally {
  const cleanupResults = await Promise.allSettled([browser?.close(), stopProcesses()]);
  if (server) {
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
  }
  for (const result of cleanupResults) {
    if (result.status === 'rejected') {
      console.error('Current-doc probe cleanup failed:', result.reason);
      process.exitCode = 1;
    }
  }
}
