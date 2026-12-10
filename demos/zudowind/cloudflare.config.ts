/** Static assets only. The docs Worker is a separate deployment. */
export default {
  worker: {
    name: 'zdtp-demo-zudowind',
    compatibilityDate: '2026-09-05',
    domains: ['zdtp-demo-zudowind.zudolab.dev'],
    workersDev: false,
    previewUrls: true,
    assets: { htmlHandling: 'auto-trailing-slash', notFoundHandling: 'none' },
  },
};
