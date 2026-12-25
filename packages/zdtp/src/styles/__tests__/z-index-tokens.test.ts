import * as path from 'node:path';
import { build, type Rolldown } from 'vite-plus';
import { expect, it } from 'vite-plus/test';
import { Z } from '../z-index-tokens';

const SRC = path.resolve(__dirname, '../..');

it('the stylesheets keep the shared z-index values when Vite minifies them', async () => {
  const { output } = (await build({
    root: SRC,
    configFile: false,
    logLevel: 'silent',
    build: {
      write: false,
      rolldownOptions: { input: ['styles/panel.css', 'dom-tweaker/lazy/dom-tweaker.css'] },
    },
  })) as Rolldown.RolldownOutput;
  const css = output.map((file) => ('source' in file ? file.source : '')).join('');

  // Both the declarations and the fallbacks in `var(--tokentweak-z-shell, 1)`.
  const values = [...css.matchAll(/--tokentweak-z-([a-z-]+)[:,]\s*(\d+)/g)].map(
    ([, name, value]) => [
      name.replace(/-(.)/g, (_, letter: string) => letter.toUpperCase()),
      Number(value),
    ],
  );

  expect(Object.fromEntries(values)).toEqual(Z);
  expect(values.filter(([name, value]) => Z[name as keyof typeof Z] !== value)).toEqual([]);
});
