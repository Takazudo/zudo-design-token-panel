/** Static assets only. The docs Worker is a separate deployment. */
export default {
  worker: {
    name: 'zdtp-demo-cssmodules',
    compatibilityDate: '2026-09-05',
    domains: ['zdtp-demo-cssmodules.zudolab.dev'],
    workersDev: false,
    previewUrls: true,
    assets: { htmlHandling: 'auto-trailing-slash', notFoundHandling: 'none' },
  },
};
