/**
 * One report's rows, rendered from the columns the server declared.
 *
 * Shared by the Reports screen and the Inventory Analysis screen, so a figure
 * reads the same wherever the report is opened. Every value arrives already
 * computed and rounded; this chooses the typography and nothing else.
 */

import { useNavigate } from 'react-router-dom';
import { EmptyState, StatusBadge } from './ui.jsx';
import { StateBadge } from './workflow.jsx';
import { fmtDate, fmtMoney, fmtNum } from '../utils/format.js';
import TableWrap from './TableWrap.jsx';

export const isNumeric = (format) => format === 'qty' || format === 'money';

/**
 * @param onDrill  opens a row that carries `drill` (a GRN, on the fabric
 *                 reports) in place, instead of following its `route`
 */
export default function ReportTable({ report, onDrill, totalLabel }) {
  const navigate = useNavigate();
  const openOf = (row) =>
    row.drill && onDrill ? () => onDrill(row) : row.route ? () => navigate(row.route) : undefined;
  return (
    <TableWrap>
      <table className="data report-table">
        <thead>
          <tr>
            {report.columns.map((col) => (
              <th key={col.key} className={isNumeric(col.format) ? 'num' : ''}>
                {col.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {report.rows.length === 0 && (
            <tr>
              <td colSpan={report.columns.length}>
                <EmptyState title="Nothing to report" />
              </td>
            </tr>
          )}
          {report.rows.map((row, i) => (
            <tr
              // `alert` is set by the server on a row past its threshold: 'bad'
              // to act on now (a delayed lot, an overdue shipment), 'warn' to
              // watch (below reorder, short for open orders).
              className={
                row.alert === 'warn' ? 'clickable row-warn' : row.alert ? 'clickable row-bad' : 'clickable'
              }
              // Grouped reports (by order, by reason ...) have no row id; the
              // position is stable for one render of one page.
              key={row.id ?? i}
              onClick={openOf(row)}
              style={openOf(row) ? { cursor: 'pointer' } : undefined}
            >
              {report.columns.map((col) => (
                <td key={col.key} className={isNumeric(col.format) ? 'num' : ''}>
                  <ReportCell value={row[col.key]} format={col.format} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
        <TotalRow
          columns={report.columns}
          totals={report.columnTotals}
          show={report.rows.length > 0}
          label={
            totalLabel ?? (report.meta?.pageCount > 1 ? `Total (all ${report.rowCount} rows)` : 'Total')
          }
        />
      </table>
    </TableWrap>
  );
}

/**
 * The Total row at the foot of a report: the server's sums over EVERY row the
 * filters matched, not just this page. Columns that do not add up (rates,
 * averages, days) arrive without a total and stay blank.
 */
function TotalRow({ columns, totals, label, show }) {
  if (!show || !totals || Object.keys(totals).length === 0) return null;
  return (
    <tfoot>
      <tr className="report-total">
        {columns.map((col, i) =>
          totals[col.key] !== undefined ? (
            <td key={col.key} className="num" data-label={col.label}>
              <ReportCell value={totals[col.key]} format={col.format} />
            </td>
          ) : (
            <td key={col.key}>{i === 0 ? label : null}</td>
          ),
        )}
      </tr>
    </tfoot>
  );
}

/** One cell, rendered by the format the server declared. */
export function ReportCell({ value, format }) {
  if (value === null || value === undefined || value === '') {
    return <span className="faint">-</span>;
  }
  switch (format) {
    case 'qty':
      // Zero recedes, so the quantities that are there stand out.
      return Number(value) === 0 ? <span className="faint">0</span> : fmtNum(value);
    case 'money':
      return fmtMoney(value);
    case 'date':
      return <span className="nowrap">{fmtDate(value)}</span>;
    case 'state':
      return <StateBadge state={value} />;
    default:
      // Status-shaped values get the badge; everything else is text.
      return /^[A-Z_]{3,}$/.test(String(value)) ? (
        <StatusBadge status={value} />
      ) : (
        String(value)
      );
  }
}
