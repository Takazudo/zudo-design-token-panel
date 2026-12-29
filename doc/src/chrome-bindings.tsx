import { Island } from '@takazudo/zfb';
import { createChrome } from '@takazudo/zudo-doc/chrome';
import { defineChromeBindings } from '@takazudo/zudo-doc/chrome-bindings';
import { DocPanelBootstrap } from './panel-bootstrap';

function DesignTokenPanelBoundary() {
  return (
    <>
      <Island when="load">
        <DocPanelBootstrap />
      </Island>
    </>
  );
}

const sidebarsConfig = {
  'getting-started': { items: [], scopeRoot: 'configured' },
  reference: { items: [], scopeRoot: 'configured' },
  recipes: { items: [], scopeRoot: 'configured' },
  changelog: { items: [], scopeRoot: 'configured' },
  claude: { items: [], scopeRoot: 'configured' },
};

// Claude Code has no header item. Select its native tree in both sidebars so
// the initial and restored views include the linked root, not just its children.
function sidebarSection({
  currentSlug,
  navSection,
}: {
  currentSlug?: string;
  navSection?: string;
}) {
  return currentSlug?.split('/')[0] === 'claude' ? 'claude' : navSection;
}

export const chromeBindings = defineChromeBindings({
  DesignTokenPanelBootstrap: DesignTokenPanelBoundary,
  sidebarsConfig,
  routeBindings(context) {
    const { HeaderWithDefaults, SidebarWithDefaults } = createChrome(context, { sidebarsConfig });
    return defineChromeBindings({
      Header: (props) => <HeaderWithDefaults {...props} navSection={sidebarSection(props)} />,
      Sidebar: (props) => <SidebarWithDefaults {...props} navSection={sidebarSection(props)} />,
    });
  },
});
