/**
 * Style & Container Summary - every stage of an order, one row per style or
 * per container. One click on any figure opens the stages of that row and
 * the documents behind the figure; one more opens the document.
 *
 * Every figure arrives worked out from the server
 * (styleContainerSummary.service.js), each stage already filtered to the
 * registers this role may view. This screen lays them out and nothing else.
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { styleContainerSummary as api } from '../../services/erp.js';
import { Alert, EmptyState, Modal, PageHeader, Spinner } from '../../components/ui.jsx';
import TableWrap from '../../components/TableWrap.jsx';
import { fmtDate, fmtNum } from '../../utils/format.js';

const BY = [
  { key: 'style', label: 'Style-wise', head: 'Style', other: 'Containers' },
  { key: 'container', label: 'Container-wise', head: 'Container', other: 'Styles' },
];
const GROUPS = [
  { key: 'FABRIC', label: 'Fabric' },
  { key: 'PIECES', label: 'Pieces' },
];

/** `[{ uom, qty }]` -> "4,300 Mtrs + 120 Kgs". Pieces drop their unit. */
function qtyText(list, { unit = true } = {}) {
  if (!list?.length) return null;
  return list
    .map((v) => (unit && v.uom !== 'Pcs' ? `${fmtNum(v.qty)} ${v.uom}` : fmtNum(v.qty)))
    .join(' + ');
}

export default function StyleContainerSummary() {
  const [params, setParams] = useSearchParams();
  const by = params.get('by') === 'container' ? 'container' : 'style';
  const view = BY.find((b) => b.key === by);

  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [open, setOpen] = useState(null); // { row, stage }
  const [downloading, setDownloading] = useState(null); // 'xlsx' | 'csv' | null

  const load = useCallback(() => {
    setLoading(true);
    setError('');
    api
      .summary({ by })
      .then(setData)
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }, [by]);

  useEffect(() => {
    setData(null);
    setOpen(null);
    load();
  }, [load]);

  const stages = data?.stages ?? [];
  const groups = GROUPS.map((g) => ({ ...g, stages: stages.filter((s) => s.group === g.key) })).filter(
    (g) => g.stages.length,
  );

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q || !data) return data?.rows ?? [];
    return data.rows.filter((r) =>
      [r.label, ...r.orders, ...r.related].some((t) => String(t).toLowerCase().includes(q)),
    );
  }, [data, search]);

  const firstStage = stages.find((s) => !s.derived)?.key;
  const totalRow = data && { key: '*', label: 'All', orders: [], related: [], values: data.totals };

  const cell = (row, s) => {
    const text = qtyText(row.values[s.key]);
    if (!text) return <span className="faint">-</span>;
    if (s.derived) return <span className="scs-derived">{text}</span>;
    return (
      <button type="button" className="scs-fig" onClick={() => setOpen({ row, stage: s.key })}>
        {text}
      </button>
    );
  };

  return (
    <>
      <PageHeader
        title="Style & Container Summary"
        actions={
          <>
            <div className="rv-btn-group" role="group" aria-label="Download">
              {['xlsx', 'csv'].map((format) => (
                <button
                  key={format}
                  type="button"
                  className="btn rv-btn"
                  disabled={downloading !== null}
                  onClick={() => {
                    setDownloading(format);
                    api
                      .download({ by, format })
                      .catch((e) => setError(e.message))
                      .finally(() => setDownloading(null));
                  }}
                >
                  {downloading === format ? 'Preparing…' : format === 'xlsx' ? 'Excel' : 'CSV'}
                </button>
              ))}
            </div>
            <button type="button" className="btn" onClick={load} disabled={loading}>
              Refresh
            </button>
          </>
        }
      />

      <div className="scs-bar">
        <div className="hourly-mode" role="tablist">
          {BY.map((b) => (
            <button
              key={b.key}
              type="button"
              role="tab"
              aria-selected={by === b.key}
              className={`btn ${by === b.key ? 'btn-primary' : ''}`}
              onClick={() => setParams(b.key === 'style' ? {} : { by: b.key }, { replace: true })}
            >
              {b.label}
            </button>
          ))}
        </div>
        <input
          type="search"
          className="scs-search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={`Search ${view.head.toLowerCase()}, order`}
          aria-label="Search"
        />
      </div>

      {error && <Alert kind="error">{error}</Alert>}

      {loading && !data && (
        <div className="loading-row">
          <Spinner label="Loading summary..." />
        </div>
      )}

      {data && stages.length === 0 && (
        <EmptyState title="Nothing to show" />
      )}

      {data && stages.length > 0 && (
        <TableWrap>
          <table className="data scs-table">
            <thead>
              <tr>
                <th rowSpan={2} className="scs-key">{view.head}</th>
                <th rowSpan={2}>{view.other}</th>
                <th rowSpan={2}>Orders</th>
                {groups.map((g) => (
                  <th key={g.key} colSpan={g.stages.length} className={`scs-group scs-${g.key.toLowerCase()}`}>
                    {g.label}
                  </th>
                ))}
              </tr>
              <tr>
                {groups.flatMap((g) =>
                  g.stages.map((s, i) => (
                    <th key={s.key} className={`num${i === 0 ? ' scs-first' : ''}${s.derived ? ' scs-derived-h' : ''}`}>
                      {s.label}
                    </th>
                  )),
                )}
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 && (
                <tr>
                  <td colSpan={3 + stages.length}>
                    <EmptyState title={search ? 'No match' : 'Nothing recorded yet'} />
                  </td>
                </tr>
              )}
              {rows.map((r) => (
                <tr key={r.key || '-'}>
                  <td className="scs-key">
                    <button type="button" className="scs-name" onClick={() => setOpen({ row: r, stage: firstStage })}>
                      {r.label}
                    </button>
                  </td>
                  <td className="scs-list">{r.related.join(', ') || <span className="faint">-</span>}</td>
                  <td className="scs-list">{r.orders.join(', ') || <span className="faint">-</span>}</td>
                  {groups.flatMap((g) =>
                    g.stages.map((s, i) => (
                      <td key={s.key} className={`num nowrap${i === 0 ? ' scs-first' : ''}`}>
                        {cell(r, s)}
                      </td>
                    )),
                  )}
                </tr>
              ))}
            </tbody>
            {rows.length > 1 && !search && (
              <tfoot>
                <tr className="scs-total">
                  <th className="scs-key">Total</th>
                  <td />
                  <td />
                  {groups.flatMap((g) =>
                    g.stages.map((s, i) => (
                      <td key={s.key} className={`num nowrap${i === 0 ? ' scs-first' : ''}`}>
                        {cell(totalRow, s)}
                      </td>
                    )),
                  )}
                </tr>
              </tfoot>
            )}
          </table>
        </TableWrap>
      )}

      {data && (
        <p className="faint" style={{ margin: '6px 2px 0', fontSize: 11.5 }}>
          {rows.length} row(s), generated {fmtDate(data.generatedAt)}
        </p>
      )}

      {open && (
        <Drilldown
          by={by}
          view={view}
          row={open.row}
          stage={open.stage}
          stages={stages}
          groups={groups}
          onStage={(stage) => setOpen((o) => ({ ...o, stage }))}
          onClose={() => setOpen(null)}
        />
      )}
    </>
  );
}

/**
 * One row, stage by stage: the stages as tiles, the chosen one's documents
 * below. A click on a tile changes stage; a click on a document opens it.
 */
function Drilldown({ by, view, row, stage, stages, groups, onStage, onClose }) {
  const navigate = useNavigate();
  const [detail, setDetail] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!stage) return undefined;
    let live = true;
    setLoading(true);
    setError('');
    api
      .detail({ by, key: row.key, stage })
      .then((d) => live && setDetail(d))
      .catch((e) => live && setError(e.message))
      .finally(() => live && setLoading(false));
    return () => {
      live = false;
    };
  }, [by, row.key, stage]);

  const otherHead = by === 'style' ? 'Container' : 'Style';
  const title = row.key === '*' ? `All ${view.head.toLowerCase()}s` : `${view.head} ${row.label}`;
  const active = stages.find((s) => s.key === stage);

  return (
    <Modal title={title} size="wide" onClose={onClose}>
      <div className="modal-body">
        {groups.map((g) => (
          <div key={g.key} className="scs-flow">
            <div className="scs-flow-label">{g.label}</div>
            <div className="scs-flow-steps">
              {g.stages.map((s) => {
                const text = qtyText(row.values[s.key]) ?? '0';
                return s.derived ? (
                  <div key={s.key} className="scs-step is-derived">
                    <span className="label">{s.label}</span>
                    <span className="value">{text}</span>
                  </div>
                ) : (
                  <button
                    key={s.key}
                    type="button"
                    className={`scs-step${s.key === stage ? ' is-active' : ''}`}
                    onClick={() => onStage(s.key)}
                    aria-pressed={s.key === stage}
                  >
                    <span className="label">{s.label}</span>
                    <span className="value">{text}</span>
                  </button>
                );
              })}
            </div>
          </div>
        ))}

        {error && <Alert kind="error">{error}</Alert>}

        {active && (
          <h3 className="scs-docs-title">
            {active.label}
            {detail?.stage?.key === stage && detail.total.length > 0 && (
              <span className="faint"> · {qtyText(detail.total)}</span>
            )}
          </h3>
        )}

        {loading && <Spinner label="Loading documents..." />}

        {!loading && detail?.stage?.key === stage && (
          <TableWrap>
            <table className="data">
              <thead>
                <tr>
                  <th>Document</th>
                  <th>Date</th>
                  <th>Party / detail</th>
                  <th>Order</th>
                  <th>{otherHead}</th>
                  <th className="num">Qty</th>
                </tr>
              </thead>
              <tbody>
                {detail.rows.length === 0 && (
                  <tr>
                    <td colSpan={6}>
                      <EmptyState title="No documents" />
                    </td>
                  </tr>
                )}
                {detail.rows.map((d, i) => (
                  <tr
                    key={`${d.link}-${i}`}
                    className={d.link ? 'clickable' : ''}
                    onClick={d.link ? () => navigate(d.link) : undefined}
                  >
                    <td className="nowrap">{d.docNo}</td>
                    <td className="nowrap">{fmtDate(d.date)}</td>
                    <td>{d.party || <span className="faint">-</span>}</td>
                    <td className="nowrap">{d.orderNo || <span className="faint">-</span>}</td>
                    <td className="nowrap">{(by === 'style' ? d.container : d.styleNo) || '-'}</td>
                    <td className="num nowrap">
                      {fmtNum(d.qty)} {d.uom !== 'Pcs' ? d.uom : ''}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        )}
      </div>
    </Modal>
  );
}
