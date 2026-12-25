import { afterEach, beforeEach, describe, it, expect } from 'vite-plus/test';
import { promises as fs, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  CSS_VAR_NAME_RE,
  isPathSafe,
  isValidCssVarName,
  resolveWriteTarget,
  validateAndSanitizeTokens,
} from '../path-safety';

describe('isPathSafe', () => {
  const writeRoot = resolve('/repo/tokens');

  it('accepts a .css file directly under writeRoot', () => {
    expect(isPathSafe(writeRoot, resolve(writeRoot, 'tokens.css'))).toBe(true);
  });

  it('accepts a .css file in a subdirectory under writeRoot', () => {
    expect(isPathSafe(writeRoot, resolve(writeRoot, 'sub/nested.css'))).toBe(true);
  });

  it('accepts a .css file whose name happens to start with two dots', () => {
    expect(isPathSafe(writeRoot, resolve(writeRoot, '..hidden.css'))).toBe(true);
  });

  it('rejects a non-.css file', () => {
    expect(isPathSafe(writeRoot, resolve(writeRoot, 'tokens.json'))).toBe(false);
  });

  it('rejects writeRoot itself (not a file)', () => {
    expect(isPathSafe(writeRoot, writeRoot)).toBe(false);
  });

  it('rejects a sibling-directory escape (tokens-evil/)', () => {
    expect(isPathSafe(writeRoot, resolve('/repo/tokens-evil/tokens.css'))).toBe(false);
  });

  it('rejects a parent-directory escape', () => {
    expect(isPathSafe(writeRoot, resolve('/repo/other.css'))).toBe(false);
  });

  it('rejects an unrelated absolute path', () => {
    expect(isPathSafe(writeRoot, resolve('/etc/passwd.css'))).toBe(false);
  });
});

describe('resolveWriteTarget', () => {
  let dir: string;
  let writeRoot: string;

  beforeEach(async () => {
    // On macOS the temp folder itself is a symlink.
    dir = realpathSync(await fs.mkdtemp(join(tmpdir(), 'zdtp-path-safety-')));
    writeRoot = join(dir, 'tokens');
    await fs.mkdir(join(writeRoot, 'sub'), { recursive: true });
    await fs.mkdir(join(dir, 'outside'));
    for (const file of ['tokens/a.css', 'tokens/a.json', 'outside/b.css']) {
      await fs.writeFile(join(dir, file), ':root { --x: 1; }');
    }
  });

  afterEach(() => fs.rm(dir, { recursive: true, force: true }));

  const link = (path: string, target: string) => fs.symlink(target, join(dir, path));
  const target = (path: string, root = writeRoot) => resolveWriteTarget(root, join(dir, path));

  it('returns a normal file and the file that a symlink leads to', async () => {
    await link('tokens/link.css', 'a.css');
    await link('tokens/second-link.css', join(writeRoot, 'link.css'));
    expect(target('tokens/a.css')).toBe(join(writeRoot, 'a.css'));
    expect(target('tokens/link.css')).toBe(join(writeRoot, 'a.css'));
    expect(target('tokens/second-link.css')).toBe(join(writeRoot, 'a.css'));
  });

  it('refuses a file or folder symlink that leads out of the write root', async () => {
    await link('tokens/link.css', '../outside/b.css');
    await link('tokens/folder', '../outside');
    expect(target('tokens/link.css')).toBeNull();
    expect(target('tokens/folder/b.css')).toBeNull();
  });

  it('refuses a symlink to a file that is no .css', async () => {
    await link('tokens/link.css', 'a.json');
    expect(target('tokens/link.css')).toBeNull();
  });

  it('refuses a path outside of the write root, also when it leads into it', async () => {
    await link('outside/link.css', '../tokens/a.css');
    expect(target('outside/link.css')).toBeNull();
    expect(target('outside/b.css')).toBeNull();
  });

  it('allows a write root that is itself a symlink', async () => {
    await link('root-link', 'tokens');
    expect(target('root-link/a.css', join(dir, 'root-link'))).toBe(join(writeRoot, 'a.css'));
  });

  it('returns the path of a missing file', () => {
    expect(target('tokens/missing.css')).toBe(join(writeRoot, 'missing.css'));
  });
});

describe('CSS_VAR_NAME_RE / isValidCssVarName', () => {
  it('accepts well-formed custom properties', () => {
    expect(CSS_VAR_NAME_RE.test('--zd-p5')).toBe(true);
    expect(isValidCssVarName('--secondary_pa-7')).toBe(true);
  });

  it('rejects names without the leading double-dash', () => {
    expect(isValidCssVarName('zd-p5')).toBe(false);
    expect(isValidCssVarName('-zd-p5')).toBe(false);
  });

  it('rejects names with disallowed characters', () => {
    expect(isValidCssVarName('--zd p5')).toBe(false);
    expect(isValidCssVarName('--zd@p5')).toBe(false);
    expect(isValidCssVarName('--')).toBe(false);
  });

  it('rejects non-string values', () => {
    expect(isValidCssVarName(undefined)).toBe(false);
    expect(isValidCssVarName(null)).toBe(false);
    expect(isValidCssVarName(42)).toBe(false);
  });
});

describe('validateAndSanitizeTokens', () => {
  it('accepts a well-formed map and returns the sanitized copy', () => {
    const result = validateAndSanitizeTokens({
      '--zd-p5': '#33ff33',
      '--zd-p6': '#888888',
    });
    expect(result.error).toBeUndefined();
    expect(result.sanitized).toEqual({
      '--zd-p5': '#33ff33',
      '--zd-p6': '#888888',
    });
  });

  it('returns an error for an invalid CSS var name', () => {
    const result = validateAndSanitizeTokens({ 'zd-p5': 'red' });
    expect(result.error).toMatch(/Invalid cssVar name/);
    expect(result.sanitized).toBeUndefined();
  });

  it('returns an error for a non-string value', () => {
    const result = validateAndSanitizeTokens({ '--zd-p5': 42 });
    expect(result.error).toMatch(/must be a string/);
    expect(result.sanitized).toBeUndefined();
  });

  it('trims a value and puts it on one line', () => {
    const result = validateAndSanitizeTokens({
      '--a': ' \n"A",\n  "B" /* fallback */,\r\n  serif\t',
      '--b': '/* note */ 1px /* note */',
    });
    expect(result.sanitized).toEqual({
      '--a': '"A",   "B" /* fallback */,   serif',
      '--b': '1px',
    });
  });

  it('keeps an escaped line break in a string', () => {
    const result = validateAndSanitizeTokens({ '--a': '"one\\\r\ntwo \\66\nthree"' });
    expect(result.sanitized).toEqual({ '--a': '"one\\\ntwo \\66 three"' });
  });

  it('names the token whose value is not one whole CSS value', () => {
    const result = validateAndSanitizeTokens({ '--a': 'red', '--b': 'red; --c: 1' });
    expect(result.error).toContain('--b');
    expect(result.error).not.toContain('--a');
    expect(result.sanitized).toBeUndefined();
  });
});
