/**
 * Operational reports.
 *
 * ===========================================================================
 *  ONE SCREEN, FOURTEEN REPORTS
 * ===========================================================================
 *
 * The server sends each report's columns — key, label, and how to format the
 * value — so this file renders all fourteen without knowing what any of them
 * is. Fourteen bespoke screens would be fourteen chances to format a quantity
 * differently, and a report that disagrees with the screen it came from is
 * worse than no report.
 *
 * The same descriptors drive the filter controls: a report declares which
 * filters it accepts, and only those are shown.
 *
 * LAID OUT LIKE ZOHO'S REPORTS CENTER. The landing page lists every report
 * by category, with a category rail, a search and starred favourites; opening
 * one gives a toolbar (period preset, Customize report, Export, Print) over
 * the report set out as a page - company, title and period above the table.
 * The URL carries `?report=` and `?category=`, so a report can be linked to.
 *
 * RBAC comes from the catalogue, which the server has already filtered by
 * permission — so a user is never offered a report the API would refuse. The
 * API checks the same permission again on every run.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext.jsx';
import {
  buyers as buyersApi,
  externalQc as externalQcApi,
  inventory as inventoryApi,
  orders as ordersApi,
  reports as reportsApi,
  styles as stylesApi,
  vendors as vendorsApi,
} from '../../services/erp.js';
import {
  Alert,
  EmptyState,
  EnumSelect,
  Field,
  Pagination,
  MasterSelect,
  RecordSelect,
  Spinner,
  TextInput,
} from '../../components/ui.jsx';
import {
  fmtBuyer,
  fmtDate,
  fmtEnum,
  fmtMoney,
  fmtNum,
  fmtOrder,
  fmtVendor,
  lastDaysRange,
} from '../../utils/format.js';
import { loadFailed } from '../../services/loadFailures.js';
import ReportTable from '../../components/ReportTable.jsx';
import DateRangeFilter from '../../components/DateRangeFilter.jsx';
import RankedBars from '../../components/RankedBars.jsx';
import ReportDownloads from '../../components/ReportDownloads.jsx';
import GrnTrailModal from './GrnTrailModal.jsx';

/** Which control to render for each filter a report declares. */
const FILTER_LABEL = {
  buyerId: 'Buyer',
  vendorId: 'Vendor',
  orderId: 'Order',
  styleId: 'Style',
  itemId: 'Item',
  location: 'Location',
  firmName: 'Unit',
  itemCategory: 'Item category',
  colorCode: 'Color',
  purpose: 'Purpose',
  stage: 'Roll stage',
  stockStage: 'Stage',
  status: 'Status',
  inspectionStatus: 'Inspection',
  // The Checker Report: the number marked on the bag.
  checkerCode: 'Checker code',
  // Vendor performance.
  process: 'Process',
  qcStage: 'QC stage',
  // External QC - inspection defects.
  severity: 'Severity',
  // The inventory reports.
  movementType: 'Movement',
  packStatus: 'Status',
  shipStatus: 'Shipment status',
  fabricStage: 'Stage',
  trackStatus: 'Status',
  mapStatus: 'Status',
  grnNo: 'GRN number',
  invoiceNo: 'Invoice No',
  containerNo: 'Container',
  dateFrom: 'From',
  dateTo: 'To',
};

const ENUM_OPTIONS = {
  purpose: ['CUTTING', 'DYEING', 'PRINTING', 'STITCHING', 'RETURN', 'SAMPLING', 'OTHER'],
  stage: [
    'RAW', 'ISSUED_FOR_DYEING', 'ISSUED_FOR_PRINTING', 'DYED', 'PRINTED',
    'SCRUTINY_HOLD', 'ISSUED_TO_CUTTING', 'CONSUMED', 'REJECTED',
  ],
  status: ['PENDING', 'IN_PROGRESS', 'COMPLETED', 'ON_HOLD', 'CANCELLED'],
  inspectionStatus: ['PENDING', 'PASSED', 'FAILED'],
  // Where stock sits - reports.stock.js / domain/stockStage.js.
  stockStage: [
    'IN_STORE', 'IN_STORE_DYED', 'IN_STORE_PRINTED', 'AT_DYER', 'AT_PRINTER',
    'OTHER_JOB_WORKER', 'ON_HOLD', 'CUTTING_FLOOR',
  ],
  process: ['DYEING', 'PRINTING', 'WASHING', 'FINISHING'],
  qcStage: ['FABRIC_SCRUTINY', 'CUT_PIECES', 'INLINE_QC', 'EXTERNAL_QC', 'REJECTED'],
  severity: ['CRITICAL', 'MAJOR', 'MINOR'],
  // The inventory reports - server/src/domain/fabricStage.js and the validator.
  movementType: ['INWARD', 'OUTWARD'],
  packStatus: ['PACKED', 'AWAITING_DISPATCH', 'DISPATCHED', 'DELIVERED'],
  shipStatus: ['AWAITING_DISPATCH', 'IN_TRANSIT', 'OVERDUE', 'DELIVERED', 'DELIVERED_LATE'],
  fabricStage: [
    { value: 'INWARD', label: 'Inward' },
    { value: 'DYEING', label: 'Dyeing' },
    { value: 'PRINTING', label: 'Printing' },
    { value: 'JOB_WORK', label: 'Other job work' },
    { value: 'PROCESSED', label: 'Dyed / printed, in store' },
    { value: 'ON_HOLD', label: 'On hold' },
    { value: 'CUTTING', label: 'Cutting' },
    { value: 'STITCHING', label: 'Stitching' },
    { value: 'IRONING', label: 'Ironing' },
    { value: 'QC', label: 'QC' },
    { value: 'PACKING', label: 'Packing' },
    { value: 'DISPATCHED', label: 'Dispatched' },
  ],
  trackStatus: ['ON_TRACK', 'DELAYED', 'ON_HOLD', 'COMPLETED'],
  mapStatus: ['UNALLOCATED', 'PARTIALLY_ALLOCATED', 'ALLOCATED', 'LOADED', 'DISPATCHED'],
};

/**
 * The roll-tracked stock items - the fabrics - for the Item filter. Empty,
 * not an error, for a role that may not list stock items.
 */
export function loadFabricItems() {
  return inventoryApi.itemOptions({ rollTrackedOnly: 'true' }).catch(() => []);
}

/**
 * The styles for the Style filter. The Style Master when this role may read
 * it; otherwise the styles External QC can see - the External QC desk has no
 * STYLE.VIEW, and every style it has inspected was ironed first, so that list
 * holds every style its reports can show.
 */
function loadStyleOptions() {
  return stylesApi
    .options()
    .catch(() =>
      externalQcApi.orders().then((rows) =>
        [...new Map(rows.map((r) => [r.styleId, { id: r.styleId, styleNo: r.styleNo ?? '-' }])).values()]
          .sort((a, b) => a.styleNo.localeCompare(b.styleNo)),
      ),
    );
}

/** Which List Master a filter reads from, where it is a business dropdown. */
const MASTER_LIST = {
  location: 'StockLocation',
  itemCategory: 'ItemCategory',
  colorCode: 'ColorCode',
  firmName: 'StitchingUnit',
};

/**
 * The categories, in the order the rail lists them. A category the catalogue
 * holds no report for (for this role) is not shown.
 */
const CATEGORIES = [
  { value: 'PLANNING', label: 'Orders & Planning' },
  { value: 'PROCUREMENT', label: 'Procurement' },
  { value: 'INVENTORY', label: 'Inventory' },
  { value: 'STAFF_EFFICIENCY', label: 'Job Work & Quality' },
  { value: 'PRODUCTION', label: 'Stitching & Finishing' },
  { value: 'VENDOR', label: 'Vendor Performance' },
];
const categoryLabel = (c) => CATEGORIES.find((x) => x.value === c)?.label ?? fmtEnum(c);

/** One glyph per rail entry, in the sidebar's style: primitives, no path data to speak of. */
const GLYPHS = {
  ALL: (
    <>
      <rect x="3.5" y="3.5" width="7" height="7" rx="1.5" />
      <rect x="13.5" y="3.5" width="7" height="7" rx="1.5" />
      <rect x="3.5" y="13.5" width="7" height="7" rx="1.5" />
      <rect x="13.5" y="13.5" width="7" height="7" rx="1.5" />
    </>
  ),
  FAVOURITES: <path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z" />,
  PLANNING: (
    <>
      <rect x="5" y="3" width="14" height="18" rx="2" />
      <line x1="9" y1="8" x2="15" y2="8" />
      <line x1="9" y1="12" x2="15" y2="12" />
      <line x1="9" y1="16" x2="13" y2="16" />
    </>
  ),
  PROCUREMENT: (
    <>
      <circle cx="9" cy="20" r="1.5" />
      <circle cx="18" cy="20" r="1.5" />
      <polyline points="2 3 5 3 8 15 19 15 21 7 6 7" />
    </>
  ),
  INVENTORY: (
    <>
      <path d="M3 8l9-4 9 4v9l-9 4-9-4z" />
      <polyline points="3 8 12 12 21 8" />
      <line x1="12" y1="12" x2="12" y2="21" />
    </>
  ),
  STAFF_EFFICIENCY: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <polyline points="8 12.5 11 15.5 16 9" />
    </>
  ),
  PRODUCTION: (
    <>
      <line x1="4" y1="20" x2="15.5" y2="8.5" />
      <circle cx="17.8" cy="6.2" r="2.4" />
      <line x1="13" y1="20" x2="21" y2="20" strokeDasharray="2 2" />
    </>
  ),
  VENDOR: (
    <>
      <line x1="4" y1="20" x2="20" y2="20" />
      <rect x="5.5" y="11" width="3" height="6" rx="0.6" />
      <rect x="10.5" y="6" width="3" height="11" rx="0.6" />
      <rect x="15.5" y="9" width="3" height="8" rx="0.6" />
    </>
  ),
};

function Glyph({ name, size = 16, className }) {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {GLYPHS[name] ?? <circle cx="12" cy="12" r="3.5" />}
    </svg>
  );
}

/** The title with the searched-for text marked, so the eye finds why it matched. */
function Highlight({ text, query }) {
  const at = query ? text.toLowerCase().indexOf(query) : -1;
  if (at < 0) return text;
  return (
    <>
      {text.slice(0, at)}
      <mark>{text.slice(at, at + query.length)}</mark>
      {text.slice(at + query.length)}
    </>
  );
}

/** Favourites are a per-person convenience, so they live in this browser. */
const FAV_KEY = 'reports.favourites';
function readFavourites() {
  try {
    return JSON.parse(localStorage.getItem(FAV_KEY) ?? '[]');
  } catch {
    return [];
  }
}
function writeFavourites(keys) {
  try {
    localStorage.setItem(FAV_KEY, JSON.stringify(keys));
  } catch {
    // Private window or blocked storage: the star just does not persist.
  }
}

export default function Reports() {
  const [params, setParams] = useSearchParams();
  const selected = params.get('report') ?? '';

  const [catalogue, setCatalogue] = useState(null);
  const [error, setError] = useState('');

  const [buyerOptions, setBuyerOptions] = useState([]);
  const [vendorOptions, setVendorOptions] = useState([]);
  const [orderOptions, setOrderOptions] = useState([]);
  const [itemOptions, setItemOptions] = useState([]);

  useEffect(() => {
    // The whole catalogue once; the rail and the search narrow it here. The
    // server has already filtered it by permission.
    reportsApi
      .catalogue('')
      .then((c) => setCatalogue(c.reports))
      .catch((e) => setError(e.message));

    buyersApi.options().then(setBuyerOptions).catch(loadFailed(setBuyerOptions, 'buyers'));
    vendorsApi.options().then(setVendorOptions).catch(loadFailed(setVendorOptions, 'vendors'));
    ordersApi.options().then(setOrderOptions).catch(loadFailed(setOrderOptions, 'orders'));
    // Quietly empty for a role without INVENTORY.VIEW: the Item filter then
    // offers nothing, which is all such a role could be shown anyway.
    loadFabricItems().then(setItemOptions);
  }, []);

  const descriptor = useMemo(
    () => catalogue?.find((r) => r.key === selected) ?? null,
    [catalogue, selected],
  );

  // Only once a report that filters by style is opened - most never do.
  const [styleOptions, setStyleOptions] = useState(null);
  const needsStyles = Boolean(descriptor?.filters.includes('styleId'));
  useEffect(() => {
    if (!needsStyles || styleOptions) return;
    loadStyleOptions().then(setStyleOptions).catch(loadFailed(setStyleOptions, 'styles'));
  }, [needsStyles, styleOptions]);

  if (!catalogue && !error) {
    return (
      <div className="loading-row">
        <Spinner label="Loading reports…" />
      </div>
    );
  }

  if (descriptor) {
    // A filter the report takes may arrive in the URL - a GRN clicked on one
    // report opens the GRN Audit Trail with `?grnNo=` already set.
    const initialFilters = Object.fromEntries(
      descriptor.filters.filter((f) => params.get(f)).map((f) => [f, params.get(f)]),
    );
    return (
      <ReportView
        key={`${descriptor.key}|${JSON.stringify(initialFilters)}`}
        descriptor={descriptor}
        initialFilters={initialFilters}
        onBack={() => setParams({})}
        onCategory={() => setParams({ category: descriptor.category })}
        options={{ buyerOptions, vendorOptions, orderOptions, itemOptions, styleOptions: styleOptions ?? [] }}
      />
    );
  }

  return (
    <ReportsCenter
      // Reports that only drive a screen of their own (Stock Details,
      // Inventory Analysis ...) are not listed here - see UNLISTED on the server.
      catalogue={(catalogue ?? []).filter((r) => r.listed !== false)}
      error={error}
      category={params.get('category') ?? 'ALL'}
      onCategory={(c) => setParams(c === 'ALL' ? {} : { category: c })}
      onOpen={(key) =>
        setParams({ report: key, ...(params.get('category') ? { category: params.get('category') } : {}) })
      }
    />
  );
}

// ===========================================================================
//  THE REPORTS CENTER - every report this role may run, by category
// ===========================================================================

function ReportsCenter({ catalogue, error, category, onCategory, onOpen }) {
  const { can } = useAuth();
  // Its own screen of charts, opened from here now rather than from a sidebar
  // link. The same permissions its route asks for.
  const canVendorPerformance = can(['DYE_ISSUE.VIEW', 'PURCHASE_ORDER.VIEW', 'INVENTORY.VIEW']);
  const [query, setQuery] = useState('');
  const [favourites, setFavourites] = useState(readFavourites);

  function toggleFavourite(key) {
    setFavourites((f) => {
      const next = f.includes(key) ? f.filter((k) => k !== key) : [...f, key];
      writeFavourites(next);
      return next;
    });
  }

  const categories = CATEGORIES.filter((c) => catalogue.some((r) => r.category === c.value));
  const q = query.trim().toLowerCase();
  const matches = catalogue.filter(
    (r) =>
      (category === 'ALL' ||
        (category === 'FAVOURITES' ? favourites.includes(r.key) : r.category === category)) &&
      (!q || r.title.toLowerCase().includes(q) || (r.description ?? '').toLowerCase().includes(q)),
  );
  const groups = (category === 'ALL' || category === 'FAVOURITES' ? categories : categories.filter((c) => c.value === category))
    .map((c) => ({ ...c, reports: matches.filter((r) => r.category === c.value) }))
    .filter((g) => g.reports.length > 0);

  const railItem = (value, label, count) => (
    <button
      key={value}
      type="button"
      className={`rc-rail-item${category === value ? ' is-active' : ''}`}
      onClick={() => onCategory(value)}
      aria-current={category === value ? 'page' : undefined}
    >
      <Glyph name={value} className="rc-rail-icon" />
      <span className="rc-rail-text">{label}</span>
      <span className="rc-rail-count">{count}</span>
    </button>
  );

  return (
    <div className="rc">
      <div className="rc-head">
        <h1 className="rc-title">Reports Center</h1>
        <div className="rc-head-tools">
          <div className="rc-search">
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
              <circle cx="10.5" cy="10.5" r="6" />
              <line x1="15" y1="15" x2="20" y2="20" />
            </svg>
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search reports"
              aria-label="Search reports"
            />
          </div>
          {canVendorPerformance && (
            <Link to="/vendor-performance" className="btn rc-dash-link" title="Which dyers and suppliers to keep">
              <Glyph name="VENDOR" />
              Vendor Performance
            </Link>
          )}
        </div>
      </div>

      {error && <Alert kind="error">{error}</Alert>}

      {catalogue.length === 0 ? (
        <EmptyState
          title="No reports available"
          message="Your role does not have access to any of the operational reports."
        />
      ) : (
        <div className="rc-body">
          <nav className="rc-rail" aria-label="Report categories">
            {railItem('ALL', 'All reports', catalogue.length)}
            {railItem('FAVOURITES', 'Favourites', favourites.filter((k) => catalogue.some((r) => r.key === k)).length)}
            <div className="rc-rail-label">Categories</div>
            {categories.map((c) =>
              railItem(c.value, c.label, catalogue.filter((r) => r.category === c.value).length),
            )}
          </nav>

          <div className="rc-main">
            {groups.length === 0 && (
              <div className="rc-empty">
                {category === 'FAVOURITES' && !q
                  ? 'No favourites yet. Star a report to keep it here.'
                  : `No report matches “${query}”.`}
              </div>
            )}
            {groups.map((g) => (
              <section key={g.value} className="rc-group">
                <h2 className="rc-group-title">
                  <span className="rc-group-icon">
                    <Glyph name={g.value} />
                  </span>
                  {g.label}
                  <span className="rc-group-count">{g.reports.length}</span>
                </h2>
                <ul className="rc-list">
                  {g.reports.map((r) => {
                    const fav = favourites.includes(r.key);
                    return (
                      <li key={r.key} className="rc-row">
                        <button
                          type="button"
                          className={`rc-star${fav ? ' is-on' : ''}`}
                          onClick={() => toggleFavourite(r.key)}
                          aria-pressed={fav}
                          aria-label={fav ? `Remove ${r.title} from favourites` : `Add ${r.title} to favourites`}
                          title={fav ? 'Remove from favourites' : 'Add to favourites'}
                        >
                          <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
                            <path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z" />
                          </svg>
                        </button>
                        <button type="button" className="rc-open" onClick={() => onOpen(r.key)}>
                          <span className="rc-name">
                            <Highlight text={r.title} query={q} />
                          </span>
                          <svg className="rc-chevron" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                            <polyline points="9 6 15 12 9 18" />
                          </svg>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </section>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

// ===========================================================================
//  ONE REPORT - toolbar, customise panel, and the report as a page
// ===========================================================================

function ReportView({ descriptor, onBack, onCategory, options, initialFilters = {} }) {
  const hasDates = descriptor.filters.includes('dateFrom') || descriptor.filters.includes('dateTo');
  const otherFilters = descriptor.filters.filter((f) => f !== 'dateFrom' && f !== 'dateTo');

  // A heavy report opened with no filters starts on its last few days.
  const [filters, setFilters] = useState(() =>
    descriptor.defaultDays && Object.keys(initialFilters).length === 0
      ? lastDaysRange(descriptor.defaultDays)
      : initialFilters,
  );
  const setFilter = (name, value) => setFilters((prev) => ({ ...prev, [name]: value }));
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  /**
   * Which page of the report is on screen.
   *
   * The report itself is assembled whole on the server - the row count and the
   * CSV are of every matching row, not of this page - and only the rows for
   * this page are sent. See `run()` in report.service.js.
   */
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);

  /**
   * The whole report, fetched for printing only. The screen shows one page; a
   * printed report is all of it. Cleared once the print dialog closes.
   */
  const [printData, setPrintData] = useState(null);
  const [preparingPrint, setPreparingPrint] = useState(false);

  async function printReport() {
    setPreparingPrint(true);
    setError('');
    try {
      setPrintData(await reportsApi.run(descriptor.key, { ...cleanFilters, page: 1, pageSize: PRINT_ALL }));
    } catch (e) {
      setError(e.message);
      setPreparingPrint(false);
    }
  }

  // Once the full report has rendered, open the print dialog; when it closes,
  // drop the print copy so the screen goes back to its own page.
  useEffect(() => {
    if (!printData) return undefined;
    const done = () => {
      setPrintData(null);
      setPreparingPrint(false);
    };
    window.addEventListener('afterprint', done, { once: true });
    const id = window.requestAnimationFrame(() => window.print());
    return () => {
      window.cancelAnimationFrame(id);
      window.removeEventListener('afterprint', done);
    };
  }, [printData]);

  /** The GRN opened from a row (fabric reports), by GRN header id. */
  const [drill, setDrill] = useState(null);
  // Arriving with one GRN number (`?grnNo=`) opens that GRN straight away.
  const autoOpened = useRef(false);
  useEffect(() => {
    if (autoOpened.current || !initialFilters.grnNo || !report) return;
    autoOpened.current = true;
    if (report.rows.length === 1 && report.rows[0].drill) setDrill(report.rows[0].drill);
  }, [report, initialFilters.grnNo]);

  const cleanFilters = useMemo(
    () =>
      Object.fromEntries(
        descriptor.filters
          .map((f) => [f, filters[f]])
          .filter(([, v]) => v !== undefined && v !== null && v !== ''),
      ),
    [descriptor, filters],
  );

  // The server keeps a finished report for a minute. Paging reuses it; opening
  // the report or changing a filter asks for a fresh run.
  const lastRun = useRef(null);
  const runReport = useCallback(async () => {
    setLoading(true);
    setError('');
    const runKey = JSON.stringify(cleanFilters);
    const fresh = lastRun.current !== runKey;
    lastRun.current = runKey;
    try {
      setReport(
        await reportsApi.run(descriptor.key, { ...cleanFilters, page, pageSize, ...(fresh ? { fresh: '1' } : {}) }),
      );
    } catch (e) {
      setError(e.message);
      setReport(null);
    } finally {
      setLoading(false);
    }
  }, [descriptor.key, cleanFilters, page, pageSize]);

  // Re-run when the filters change, after a short pause for typing. The first
  // run on opening the report goes straight away - there is nothing to wait for.
  const firstRun = useRef(true);
  useEffect(() => {
    const delay = firstRun.current ? 0 : 250;
    firstRun.current = false;
    const id = setTimeout(runReport, delay);
    return () => clearTimeout(id);
  }, [runReport]);

  // Narrowing the dates while on page 7 of the old result would otherwise ask
  // for a page that no longer exists. The server clamps too, but landing the
  // user back at the top is what they meant.
  const filterKey = JSON.stringify(cleanFilters);
  useEffect(() => {
    setPage(1);
  }, [filterKey, pageSize]);

  const activeCount = Object.keys(cleanFilters).length;
  const period =
    cleanFilters.dateFrom || cleanFilters.dateTo
      ? `From ${cleanFilters.dateFrom ? fmtDate(cleanFilters.dateFrom) : 'the start'} to ${cleanFilters.dateTo ? fmtDate(cleanFilters.dateTo) : 'today'}`
      : 'All dates';

  return (
    <div className="rv">
      <div className="rv-toolbar">
        <div className="rv-heading">
          <nav className="rv-crumbs" aria-label="Breadcrumb">
            <button type="button" className="rv-crumb" onClick={onBack}>
              <Icon name="back" />
              Reports Center
            </button>
            <span className="rv-crumb-sep" aria-hidden="true">/</span>
            <button type="button" className="rv-crumb" onClick={onCategory}>
              {categoryLabel(descriptor.category)}
            </button>
          </nav>
          <h1 className="rv-title">{descriptor.title}</h1>
        </div>
        <div className="rv-actions">
          <ReportDownloads
            reportKey={descriptor.key}
            filters={cleanFilters}
            onError={setError}
            print
            onPrint={printReport}
            printing={preparingPrint}
          />
        </div>
      </div>

      {/* The filters ARE the report, so they are always on show - the date
          range first, in the control every dated register uses, then the
          report's own. Never folded away on a phone either. */}
      {(hasDates || otherFilters.length > 0) && (
        <div className="filter-row rv-filters">
          {hasDates && (
            <DateRangeFilter
              filters={filters}
              setFilter={setFilter}
              label={descriptor.dateLabel || 'Date'}
            />
          )}
          {otherFilters.map((f) => (
            <ReportFilter
              key={f}
              name={f}
              value={filters[f] ?? ''}
              onChange={(v) => setFilter(f, v)}
              {...options}
            />
          ))}
          {activeCount > 0 && (
            <button type="button" className="link-button rv-clear" onClick={() => setFilters({})}>
              Clear filters ({activeCount})
            </button>
          )}
        </div>
      )}

      {error && <Alert kind="error">{error}</Alert>}

      <article className="rv-sheet">
        {/* Printed only - on screen the toolbar and the filter bar say this. */}
        <header className="rv-sheet-head">
          <div className="rv-sheet-title">{descriptor.title}</div>
          <div className="rv-sheet-period">{period}</div>
        </header>

        {loading && !report && (
          <div className="loading-row">
            <Spinner label={`Running ${descriptor.title}...`} />
          </div>
        )}

        {report && (
          <div className={loading ? 'rv-stale' : undefined}>
            {report.note && <Alert kind="info">{report.note}</Alert>}
            {report.truncated && (
              <Alert kind="warning">
                This report hit its {report.rowCount}-row ceiling, so what follows is
                what was read rather than everything. Narrow the dates or the filters.
              </Alert>
            )}

            {descriptor.tiles?.length > 0 && report.totals && (
              <ReportTiles tiles={descriptor.tiles} totals={report.totals} />
            )}

            {/* The charts cover the whole report; the table below is one page. */}
            {report.charts?.length > 0 && (
              <div className="rb-grid">
                {report.charts.map((c) => (
                  <RankedBars key={c.key} chart={c} />
                ))}
              </div>
            )}

            <div className="report-screen">
              <ReportTable report={report} onDrill={(row) => setDrill(row.drill)} />
            </div>

            {/* The print copy: every row, not this page. Only exists while
                printing, and only visible on paper - see `.report-print`. */}
            {printData && (
              <div className="report-print">
                <ReportTable report={printData} totalLabel="Total" />
              </div>
            )}

            {report.meta && (
              <Pagination
                meta={report.meta}
                page={report.meta.page}
                pageSize={report.meta.pageSize}
                onPage={setPage}
                onPageSize={setPageSize}
              />
            )}

          </div>
        )}
      </article>

      {drill && <GrnTrailModal id={drill} onClose={() => setDrill(null)} />}
    </div>
  );
}

/** Asks the server for the whole report as one page. Matches its HARD_CAP. */
const PRINT_ALL = 5000;

/** The toolbar's glyphs - stroke icons in the sidebar's style. */
const ICONS = {
  back: <polyline points="15 6 9 12 15 18" />,
};

function Icon({ name, className }) {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      width="15"
      height="15"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {ICONS[name]}
    </svg>
  );
}

/**
 * The headline figures a report declares (`descriptor.tiles`), read from the
 * totals it sent - which cover the whole report, not the page on screen. An
 * `alert` tile turns red when it is not zero.
 */
function ReportTiles({ tiles, totals }) {
  const shown = tiles.filter((t) => totals[t.key] !== undefined && totals[t.key] !== null);
  if (shown.length === 0) return null;
  return (
    <dl className="rv-kpis">
      {shown.map((t) => {
        const v = totals[t.key];
        const text = t.format === 'money' ? `₹ ${fmtMoney(v)}` : t.format === 'text' ? String(v) : fmtNum(v);
        // `alert` is 'bad' (red) or 'warn' (amber), and only colours a figure
        // that is not zero - "0 overdue" is good news, not an alarm.
        const tone = t.alert && Number(v) > 0 ? (t.alert === 'warn' ? 'warn' : 'bad') : null;
        return (
          <div key={t.key} className={`rv-kpi${tone ? ` is-${tone}` : ''}`}>
            <dt>{t.label}</dt>
            <dd>{text}</dd>
          </div>
        );
      })}
    </dl>
  );
}

/**
 * The right control for a filter the report declared.
 *
 * Exported for the Inventory Analysis screen, which runs reports from this
 * same registry and must offer their filters the same way.
 */
export function ReportFilter({
  name,
  value,
  onChange,
  buyerOptions,
  vendorOptions,
  orderOptions,
  itemOptions = [],
  styleOptions = [],
}) {
  const label = FILTER_LABEL[name] ?? fmtEnum(name);
  const id = `rf-${name}`;

  if (name === 'styleId') {
    return (
      <Field label={label} htmlFor={id}>
        <RecordSelect
          id={id}
          options={styleOptions}
          getLabel={(o) => o.styleNo}
          placeholder="All styles"
          value={value}
          onChange={(e) => onChange(e.target.value)}
        />
      </Field>
    );
  }

  if (name === 'itemId') {
    return (
      <Field label={label} htmlFor={id}>
        <RecordSelect
          id={id}
          options={itemOptions}
          getLabel={(o) => `${o.description} (${o.itemCode})`}
          placeholder="All items"
          value={value}
          onChange={(e) => onChange(e.target.value)}
        />
      </Field>
    );
  }

  if (name === 'dateFrom' || name === 'dateTo') {
    return (
      <Field label={label} htmlFor={id}>
        <TextInput id={id} type="date" value={value} onChange={(e) => onChange(e.target.value)} />
      </Field>
    );
  }

  if (name === 'buyerId' || name === 'vendorId' || name === 'orderId') {
    const options =
      name === 'buyerId' ? buyerOptions : name === 'vendorId' ? vendorOptions : orderOptions;
    const getLabel =
      name === 'buyerId'
        ? fmtBuyer
        : name === 'vendorId'
          ? fmtVendor
          : fmtOrder;
    return (
      <Field label={label} htmlFor={id}>
        <RecordSelect
          id={id}
          options={options}
          getLabel={getLabel}
          placeholder={`All ${label.toLowerCase()}s`}
          value={value}
          onChange={(e) => onChange(e.target.value)}
        />
      </Field>
    );
  }

  if (MASTER_LIST[name]) {
    return (
      <Field label={label} htmlFor={id}>
        <MasterSelect
          id={id}
          listCode={MASTER_LIST[name]}
          placeholder="All"
          value={value}
          currentValue={value}
          onChange={(e) => onChange(e.target.value)}
        />
      </Field>
    );
  }

  if (ENUM_OPTIONS[name]) {
    return (
      <Field label={label} htmlFor={id}>
        <EnumSelect
          id={id}
          options={ENUM_OPTIONS[name].map((v) => (typeof v === 'string' ? { value: v, label: fmtEnum(v) } : v))}
          placeholder="All"
          value={value}
          onChange={(e) => onChange(e.target.value)}
        />
      </Field>
    );
  }

  return (
    <Field label={label} htmlFor={id}>
      <TextInput id={id} value={value} onChange={(e) => onChange(e.target.value)} />
    </Field>
  );
}
