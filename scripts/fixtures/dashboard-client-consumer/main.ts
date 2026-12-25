import '@takazudo/zdtp/dashboard/styles.css';
import type { TokenDashboardHandle, TokenDashboardProps } from '@takazudo/zdtp/dashboard/client';

const host = document.querySelector<HTMLElement>('#dashboard-host')!;
const props: TokenDashboardProps = {
  tabs: [
    {
      id: 'colors',
      label: 'Colors',
      tiers: [
        {
          id: 'palette',
          label: 'Palette',
          items: [
            {
              id: 'blue',
              label: 'Blue token',
              cssVar: '--blue',
              default: '#2563eb',
              type: { kind: 'color' },
            },
          ],
        },
        {
          id: 'sizes',
          label: 'Sizes',
          items: [
            {
              id: 'gap',
              label: 'Gap token',
              cssVar: '--gap',
              default: '16px',
              type: { kind: 'length', step: 1, unit: 'px' },
            },
          ],
        },
      ],
    },
  ],
};
let handle: TokenDashboardHandle | undefined;

declare global {
  interface Window {
    dashboardDemo: {
      mount(title?: string, chrome?: TokenDashboardProps['chrome']): Promise<void>;
      abandonImport(): Promise<void>;
      dispose(): void;
    };
  }
}

async function mount(title = 'Installed dashboard', chrome?: TokenDashboardProps['chrome']) {
  const { mountTokenDashboard } = await import('@takazudo/zdtp/dashboard/client');
  handle = mountTokenDashboard(host, { ...props, title, chrome });
}

async function abandonImport() {
  let active = true;
  const pending = import('@takazudo/zdtp/dashboard/client').then(({ mountTokenDashboard }) => {
    if (active) handle = mountTokenDashboard(host, props);
  });
  active = false;
  await pending;
}

Object.assign(window, {
  dashboardDemo: {
    mount,
    abandonImport,
    dispose: () => {
      handle?.dispose();
      handle = undefined;
    },
  },
});
