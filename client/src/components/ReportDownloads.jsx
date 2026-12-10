/**
 * The download buttons every report carries: Excel, CSV and (where the report
 * is laid out as a page) Print, joined into one group.
 *
 * Shared by the Reports Center and the analysis screens (Stock Details,
 * Inventory Analysis, Cost Analysis, Vendor Performance) so that any report
 * downloads the same way wherever it is opened. Both files are the WHOLE
 * report under the filters on screen, never just the page showing - see
 * runForExport() on the server.
 */

import { useState } from 'react';
import { reports as reportsApi } from '../services/erp.js';

const ICONS = {
  excel: (
    <>
      <rect x="4" y="3.5" width="16" height="17" rx="2" />
      <line x1="4" y1="9" x2="20" y2="9" />
      <line x1="4" y1="14.5" x2="20" y2="14.5" />
      <line x1="10" y1="9" x2="10" y2="20.5" />
    </>
  ),
  download: (
    <>
      <path d="M12 4v11" />
      <polyline points="7 10.5 12 15.5 17 10.5" />
      <path d="M4.5 19.5h15" />
    </>
  ),
  print: (
    <>
      <path d="M7 9V4h10v5" />
      <rect x="3.5" y="9" width="17" height="8" rx="1.8" />
      <rect x="7" y="14" width="10" height="6" rx="0.8" fill="var(--surface)" />
    </>
  ),
};

function Icon({ name }) {
  return (
    <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.8"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {ICONS[name]}
    </svg>
  );
}

/**
 * @param print    show the Print button
 * @param onPrint  what Print does - the Reports screen fetches every row first;
 *                 without it, the page on screen is printed as it is
 */
export default function ReportDownloads({ reportKey, filters, onError, print = false, onPrint, printing = false }) {
  const [busy, setBusy] = useState(null); // 'xlsx' | 'csv' | null

  const download = (kind) => {
    setBusy(kind);
    (kind === 'xlsx' ? reportsApi.downloadXlsx : reportsApi.downloadCsv)(reportKey, filters)
      .catch((e) => onError?.(e.message))
      .finally(() => setBusy(null));
  };

  return (
    <div className="rv-btn-group" role="group" aria-label="Download">
      <button type="button" className="btn rv-btn" onClick={() => download('xlsx')} disabled={busy !== null}>
        <Icon name="excel" />
        {busy === 'xlsx' ? 'Preparing…' : 'Excel'}
      </button>
      <button type="button" className="btn rv-btn" onClick={() => download('csv')} disabled={busy !== null}>
        <Icon name="download" />
        {busy === 'csv' ? 'Preparing…' : 'CSV'}
      </button>
      {print && (
        <button
          type="button"
          className="btn rv-btn"
          onClick={() => (onPrint ? onPrint() : window.print())}
          disabled={printing}
          title="Prints the table only - every matching row, with the total at the end."
        >
          <Icon name="print" />
          {printing ? 'Preparing…' : 'Print'}
        </button>
      )}
    </div>
  );
}
