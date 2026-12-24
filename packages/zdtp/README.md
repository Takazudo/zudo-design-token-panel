# @takazudo/zdtp

A live design-token panel for ZFB and other browser hosts. Hand `configurePanel` a `PanelConfig`, and the page gets an in-page UI for adjusting CSS custom properties: spacing, typography, sizing, color palettes, semantic roles, and any token family you define. Changes apply instantly to `:root` (or a configured `applySink`), persist to `localStorage`, and survive in-app navigation and hard reloads. An optional local server writes the edits back to your CSS source files.

**Documentation: https://zdtp.zudolab.dev/** ([日本語](https://zdtp.zudolab.dev/ja/docs/getting-started/))

- [Install](https://zdtp.zudolab.dev/docs/getting-started/install/) · [Quickstart](https://zdtp.zudolab.dev/docs/getting-started/quickstart/) · [ZFB integration](https://zdtp.zudolab.dev/docs/getting-started/zfb/)
- [`configurePanel` reference](https://zdtp.zudolab.dev/docs/reference/configure-panel/) · [Token tiers](https://zdtp.zudolab.dev/docs/reference/token-manifest/) · [Color cluster](https://zdtp.zudolab.dev/docs/reference/color-cluster/)
- [Panel UX tour](https://zdtp.zudolab.dev/docs/recipes/panel-ux-tour/) · [Static token dashboard](https://zdtp.zudolab.dev/docs/reference/token-dashboard/) · [Changelog](https://zdtp.zudolab.dev/docs/changelog/)
- Portable API contract: [`PORTABLE-CONTRACT.md`](./PORTABLE-CONTRACT.md)

Live demos: [zudo-wind](https://zdtp-demo-zudowind.zudolab.dev/) and [CSS Modules](https://zdtp-demo-cssmodules.zudolab.dev/).

## Install

```sh
pnpm add @takazudo/zdtp
```

The panel bundles its own zudo-react runtime and injects its own stylesheet when it mounts, so it needs no renderer, Tailwind, or CSS import in your project. The static `@takazudo/zdtp/dashboard` entry is the exception: it renders with your zudo-react and needs `@takazudo/zfb` (an optional peer).

## Minimal example

```ts
import { configurePanel, type PanelConfig } from '@takazudo/zdtp';

const panelConfig: PanelConfig = {
  storagePrefix: 'myapp-design-token-panel',
  consoleNamespace: 'myapp',
  modalClassPrefix: 'myapp-design-token-panel-modal',
  schemaId: 'myapp-design-tokens/v1',
  exportFilenameBase: 'myapp-design-tokens',
  tabs: [
    {
      id: 'spacing',
      label: 'Spacing',
      tiers: [
        {
          id: 'base',
          label: 'Base spacing',
          items: [
            {
              id: 'spacing-md',
              cssVar: '--myapp-spacing-md',
              label: 'Spacing M',
              default: '1rem',
              type: { kind: 'length', step: 0.0625, unit: 'rem' },
            },
          ],
        },
      ],
    },
  ],
};

const handle = configurePanel(panelConfig);
handle.toggle(); // or run `zdtp.toggle()` in the browser console
```

On ZFB, call `configurePanel` from a client island's `getScope().onActivate()` and `handle.destroy()` from its cleanup; see [ZFB integration](https://zdtp.zudolab.dev/docs/getting-started/zfb/).

## Apply to disk: `zdtp-server`

The package ships a dev-only `zdtp-server` bin. Run it next to your dev server; when you click **Apply** in the panel, it rewrites the routed CSS files atomically.

```sh
npx zdtp-server \
  --routing ./panel-routing.json \
  --write-root ./tokens \
  --allow-origin http://localhost:5173
```

It binds to `127.0.0.1:24681` by default, writes only inside `--write-root`, and denies every browser origin not passed to `--allow-origin`. Point `PanelConfig.applyEndpoint` and `applyRouting` at it. See the [CLI reference](https://zdtp.zudolab.dev/docs/reference/cli-zdtp-server/) and the [apply pipeline setup recipe](https://zdtp.zudolab.dev/docs/recipes/apply-pipeline-setup/).

## License

MIT
