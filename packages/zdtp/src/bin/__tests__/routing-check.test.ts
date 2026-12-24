import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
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
