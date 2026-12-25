import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vite-plus/test';
import {
  describeRoutingLoadError,
  findUnsafeRoutingTargets,
  formatUnsafeRoutingTargets,
} from '../routing-check';

const ROOT = resolve('/repo');
const WRITE_ROOT = resolve(ROOT, 'tokens');

describe('findUnsafeRoutingTargets', () => {
  it('returns nothing when every target resolves to a .css file inside writeRoot', () => {
    expect(
      findUnsafeRoutingTargets(
        { zd: 'tokens/colors.css', sp: './tokens/nested/spacing.css' },
        ROOT,
        WRITE_ROOT,
      ),
    ).toEqual([]);
  });

  it('flags every escaping, root-equal, or non-.css target with its prefix and raw path', () => {
    const routing = {
      ok: 'tokens/ok.css',
      up: '../outside.css',
      sib: 'styles/colors.css',
      abs: '/etc/evil.css',
      dir: 'tokens',
      ext: 'tokens/colors.scss',
    };
    expect(findUnsafeRoutingTargets(routing, ROOT, WRITE_ROOT)).toEqual([
      { prefix: 'up', path: '../outside.css' },
      { prefix: 'sib', path: 'styles/colors.css' },
      { prefix: 'abs', path: '/etc/evil.css' },
      { prefix: 'dir', path: 'tokens' },
      { prefix: 'ext', path: 'tokens/colors.scss' },
    ]);
  });

  it('flags a symlink by the file that it leads to', async () => {
    const root = await fs.mkdtemp(join(tmpdir(), 'zdtp-routing-check-'));
    try {
      await fs.mkdir(join(root, 'tokens'));
      await fs.writeFile(join(root, 'tokens/a.css'), '');
      await fs.writeFile(join(root, 'outside.css'), '');
      await fs.symlink('a.css', join(root, 'tokens/inside-link.css'));
      await fs.symlink('../outside.css', join(root, 'tokens/outside-link.css'));
      const routing = { in: 'tokens/inside-link.css', out: 'tokens/outside-link.css' };
      expect(findUnsafeRoutingTargets(routing, root, join(root, 'tokens'))).toEqual([
        { prefix: 'out', path: 'tokens/outside-link.css' },
      ]);
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });

  it('resolves targets against rootDir, not writeRoot (same as the apply handler)', () => {
    expect(findUnsafeRoutingTargets({ x: 'colors.css' }, ROOT, WRITE_ROOT)).toEqual([
      { prefix: 'x', path: 'colors.css' },
    ]);
  });
});

describe('formatUnsafeRoutingTargets', () => {
  it('names the write root and each offending prefix and path', () => {
    const message = formatUnsafeRoutingTargets(
      [
        { prefix: 'a', path: '../outside.css' },
        { prefix: 'b', path: 'other/b.css' },
      ],
      WRITE_ROOT,
    );
    expect(message).toContain(WRITE_ROOT);
    expect(message).toContain('2 target(s)');
    expect(message).toContain('"a" -> ../outside.css');
    expect(message).toContain('"b" -> other/b.css');
  });
});

describe('describeRoutingLoadError', () => {
  it('drops the loader lead-in so the bin prefix is not doubled', () => {
    const err = new Error(
      '[design-token-panel] loadRoutingFromFile: cannot read file at /x.json\n  Cause: ENOENT',
    );
    expect(describeRoutingLoadError(err)).toBe('cannot read file at /x.json\n  Cause: ENOENT');
  });

  it('leaves unprefixed messages untouched', () => {
    expect(describeRoutingLoadError(new Error('boom'))).toBe('boom');
  });
});
