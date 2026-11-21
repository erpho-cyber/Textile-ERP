/**
 * The External QC screen's tabs. The Rejected Register is a tab there rather
 * than a sidebar link: it is where the pieces the inspection rejects end up.
 * See ViewTabs.
 *
 * Kept out of ExternalQcPages.jsx so that file exports only components and
 * Vite can hot-swap it.
 */
export const QC_TABS = [
  { key: 'inspections', label: 'Inspections', to: '/external-qc', permission: 'EXTERNAL_QC.VIEW' },
  { key: 'rejected', label: 'Rejected Register', to: '/rejected-register', permission: 'REJECTED_REGISTER.VIEW' },
];
