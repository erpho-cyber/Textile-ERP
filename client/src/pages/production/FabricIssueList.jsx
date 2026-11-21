/**
 * Fabric Issue list and detail. Sheet: "Fabric Issue".
 *
 * Two exports in one file because the detail is small - an issue is a posted
 * fact with one ledger entry behind it, not a document with a lifecycle.
 */

import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext.jsx';
import { useResourceList } from '../../hooks/useResourceList.js';
import { useOptionalColumns } from '../../hooks/useOptionalColumns.js';
import {
  fabricIssues as fiApi,
  orders as ordersApi,
  vendors as vendorsApi,
} from '../../services/erp.js';
import {
  ColumnMenu,
  Alert,
  EmptyState,
  EnumSelect,
  Field,
  PageHeader,
  Pagination,
  RecordSelect,
  SortableTh,
  Spinner,
  StatusBadge,
  TextInput,
  ClearFilters,
} from '../../components/ui.jsx';
import { Detail, DetailSection, DetailSections, DocTitle, Figure, Figures, TraceChain } from '../shared/Detail.jsx';
import { fmtDate, fmtEnum, fmtNum, fmtOrder, fmtVendor } from '../../utils/format.js';
import { loadFailed } from '../../services/loadFailures.js';
import { ExportButton } from '../../components/dataTransfer.jsx';
import TableWrap from '../../components/TableWrap.jsx';
import DateRangeFilter from '../../components/DateRangeFilter.jsx';

const PURPOSES = ['CUTTING', 'DYEING', 'PRINTING', 'STITCHING', 'RETURN', 'SAMPLING', 'OTHER'].map(
  (v) => ({ value: v, label: fmtEnum(v) }),
);

/**
 * What this register can show, and what it shows unasked.
 *
 * The question this screen answers is which issue, from which roll, of what
 * cloth, how much, and where it has got to. Who signed it out, what it was
 * for, where it went and which order it belongs to are what you check on ONE
 * issue - so they are in the column menu rather than in every row.
 */
const COLUMNS = [
  { key: 'issueNo', label: 'Issue No' },
  { key: 'date', label: 'Date' },
  { key: 'roll', label: 'Roll' },
  { key: 'fabric', label: 'Fabric' },
  { key: 'colour', label: 'Color', optional: true },
  { key: 'purpose', label: 'Purpose', optional: true },
  { key: 'qtyIssued', label: 'Qty Issued' },
  { key: 'order', label: 'Order', optional: true },
  { key: 'style', label: 'Style', optional: true },
  { key: 'issuedBy', label: 'Issued by', optional: true },
  { key: 'issuedTo', label: 'Issued to', optional: true },
  { key: 'destination', label: 'Destination', optional: true },
  { key: 'status', label: 'Status' },
];

export function FabricIssueList() {
  const { can } = useAuth();
  const navigate = useNavigate();

  const cols = useOptionalColumns('fabric-issues', COLUMNS);

  const list = useResourceList((params) => fiApi.list(params), {
    defaultSort: 'issueDate',
    defaultDir: 'desc',
    initialFilters: { purpose: '', orderId: '', vendorId: '', dateFrom: '', dateTo: '' },
  });

  const [orderOptions, setOrderOptions] = useState([]);
  const [vendorOptions, setVendorOptions] = useState([]);
  const totals = list.meta?.totals;

  useEffect(() => {
    ordersApi.options().then(setOrderOptions).catch(loadFailed(setOrderOptions, 'orders'));
    vendorsApi.options().then(setVendorOptions).catch(loadFailed(setVendorOptions, 'vendors'));
  }, []);

  return (
    <>
      <PageHeader
        title="Fabric Issues"
        actions={
          <>
            <ExportButton
              dataset="fabric-issues"
              params={list.query}
              rowCount={list.meta.total}
            />
            {can('FABRIC_ISSUE.CREATE') && (
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => navigate('/fabric-issues/new')}
              >
                Issue fabric
              </button>
            )}
          </>
        }
      />

      {list.error && <Alert kind="error">{list.error.message}</Alert>}

      <div className="card">
        <div className="toolbar">
          <div className="grow">
            <Field label="Search" htmlFor="fi-search">
              <TextInput
                id="fi-search"
                type="search"
                placeholder="Search issue or batch no, fabric, color, issuer…"
                value={list.search}
                onChange={(e) => list.setSearch(e.target.value)}
              />
            </Field>
          </div>

          <Field label="Purpose" htmlFor="fi-f-purpose">
            <EnumSelect
              id="fi-f-purpose"
              options={PURPOSES}
              placeholder="All"
              value={list.filters.purpose ?? ''}
              onChange={(e) => list.setFilter('purpose', e.target.value)}
            />
          </Field>

          <Field label="Order" htmlFor="fi-f-order">
            <RecordSelect
              id="fi-f-order"
              options={orderOptions}
              getLabel={fmtOrder}
              placeholder="All orders"
              value={list.filters.orderId ?? ''}
              onChange={(e) => list.setFilter('orderId', e.target.value)}
            />
          </Field>

          <Field label="Job worker" htmlFor="fi-f-vendor">
            <RecordSelect
              id="fi-f-vendor"
              options={vendorOptions}
              getLabel={fmtVendor}
              placeholder="All"
              value={list.filters.vendorId ?? ''}
              onChange={(e) => list.setFilter('vendorId', e.target.value)}
            />
          </Field>
          <DateRangeFilter filters={list.filters} setFilter={list.setFilter} />
          <ClearFilters list={list} />
        </div>

        <TableWrap>
          <table className="data">
            <thead>
              <tr>
                <SortableTh field="issueNo" label="Issue No" sortBy={list.sortBy} sortDir={list.sortDir} onSort={list.toggleSort} />
                <SortableTh field="issueDate" label="Date" sortBy={list.sortBy} sortDir={list.sortDir} onSort={list.toggleSort} />
                <th>Roll</th>
                <th>Fabric</th>
                {cols.show('colour') && <th>Color</th>}
                {cols.show('purpose') && <SortableTh field="purpose" label="Purpose" sortBy={list.sortBy} sortDir={list.sortDir} onSort={list.toggleSort} />}
                <SortableTh field="fabricQtyIssued" label="Qty Issued" sortBy={list.sortBy} sortDir={list.sortDir} onSort={list.toggleSort} className="num" />
                {cols.show('order') && <th>Order</th>}
                {cols.show('style') && <th>Style</th>}
                {cols.show('issuedBy') && <th>Issued by</th>}
                {cols.show('issuedTo') && <th>Issued to</th>}
                {cols.show('destination') && <th>Destination</th>}
                <SortableTh field="status" label="Status" sortBy={list.sortBy} sortDir={list.sortDir} onSort={list.toggleSort} />
                <ColumnMenu {...cols} />
              </tr>
            </thead>
            <tbody>
              {list.loading && (
                <tr>
                  <td colSpan={cols.colSpan} className="loading-row">
                    <Spinner label="Loading issues…" />
                  </td>
                </tr>
              )}

              {!list.loading && list.rows.length === 0 && (
                <tr>
                  <td colSpan={cols.colSpan}>
                    <EmptyState title="No fabric issues found" />
                  </td>
                </tr>
              )}

              {!list.loading &&
                list.rows.map((f) => (
                  <tr className="clickable"
                    key={f.id}
                    onClick={() => navigate(`/fabric-issues/${f.id}`)}
                  >
                    <td className="code">
                      {f.issueNo}
                      {f.batchNo && <div className="faint">{f.batchNo}</div>}
                    </td>
                    <td className="nowrap">{fmtDate(f.issueDate)}</td>
                    <td className="code">{f.roll?.rollNo ?? '-'}</td>
                    <td>{f.fabricName ?? f.roll?.fabricName ?? '-'}</td>
                    {cols.show('colour') && <td>{f.colorCode ?? '-'}</td>}
                    {cols.show('purpose') && <td>{fmtEnum(f.purpose)}</td>}
                    <td className="num">
                      <strong>{fmtNum(f.fabricQtyIssued)}</strong>
                      <div className="faint">{f.uom}</div>
                    </td>
                    {cols.show('order') && <td className="code">{f.order?.orderNo ?? '-'}</td>}
                    {cols.show('style') && <td className="code">{f.style?.styleNo ?? '-'}</td>}
                    {cols.show('issuedBy') && <td>{f.issuedByName}</td>}
                    {cols.show('issuedTo') && <td>{f.issuedToName ?? '-'}</td>}
                    {cols.show('destination') && <td>{f.destination}</td>}
                    <td>
                      <StatusBadge status={f.status} />
                    </td>
                    <td />
                  </tr>
                ))}
            </tbody>

            {totals && !list.loading && list.rows.length > 0 && (
              <tfoot>
                <tr>
                  <td colSpan={6} className="faint">
                    Total issued in the filtered set
                  </td>
                  <td className="num">
                    <strong>{fmtNum(totals.fabricQtyIssued)}</strong>
                  </td>
                  <td colSpan={5} />
                </tr>
              </tfoot>
            )}
          </table>
        </TableWrap>

        <Pagination
          meta={list.meta}
          page={list.page}
          pageSize={list.pageSize}
          onPage={list.setPage}
          onPageSize={list.setPageSize}
        />
      </div>
    </>
  );
}

export function FabricIssueDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { can } = useAuth();

  const [issue, setIssue] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setIssue(await fiApi.get(id));
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    load();
  }, [load]);

  if (loading && !issue) {
    return (
      <div className="card">
        <div className="loading-row">
          <Spinner label="Loading issue…" />
        </div>
      </div>
    );
  }
  if (!issue) return <Alert kind="error">{error || 'Fabric issue not found'}</Alert>;

  const { movements, jobWorks, cuttingIssues, batch = [] } = issue;
  const batchTotal = batch.reduce((sum, b) => sum + Number(b.fabricQtyIssued || 0), 0);

  return (
    <>
      <PageHeader
        title={<DocTitle no={issue.issueNo} badge={fmtEnum(issue.purpose)} />}
        actions={
          <>
            <button type="button" className="btn" onClick={() => navigate('/fabric-issues')}>
              Back to list
            </button>
            {can('FABRIC_ISSUE.EXPORT') && (
              <button type="button" className="btn" onClick={() => navigate(`/print/fabric-issue/${issue.id}`)}>
                {issue.purpose === 'DYEING' || issue.purpose === 'PRINTING' ? 'Print challan' : 'Print'}
                {batch.length > 1 && ` (all ${batch.length} rolls)`}
              </button>
            )}
          </>
        }
      />

      <TraceChain
        title="What this issue touched"
        chain={[issue.order?.orderNo, issue.roll?.rollNo, issue.issueNo].filter(Boolean).join(' → ')}
        complete
        links={[
          issue.order && {
            label: 'Buyer Order',
            value: issue.order.orderNo,
            sub: issue.order.buyer?.buyerName,
            to: `/orders/${issue.order.id}`,
          },
          issue.roll && {
            label: 'Roll',
            value: issue.roll.rollNo,
            sub: `${fmtNum(issue.roll.balanceQty)} ${issue.roll.uom} left`,
            to: `/inventory/rolls/${issue.roll.id}`,
          },
          { label: 'Fabric Issue', value: issue.issueNo, sub: fmtEnum(issue.purpose), current: true },
        ].filter(Boolean)}
      />


      <Figures>
        <Figure label="Issued" value={fmtNum(issue.fabricQtyIssued)} unit={issue.uom ?? issue.roll?.uom} />
        {batch.length > 1 && (
          <Figure
            label={`Batch, ${batch.length} rolls`}
            value={fmtNum(batchTotal)}
            unit={issue.uom ?? issue.roll?.uom}
          />
        )}
        <Figure
          label="Roll balance"
          value={issue.roll ? fmtNum(issue.roll.balanceQty) : null}
          unit={issue.roll?.uom}
        />
        <Figure label="Date" value={fmtDate(issue.issueDate)} />
      </Figures>

      <DetailSections>
        <DetailSection title="Issue">
          {issue.batchNo && <Detail label="Batch No" value={issue.batchNo} mono />}
          {issue.deliveryDate && <Detail label="Delivery date" value={fmtDate(issue.deliveryDate)} />}
          <Detail label="Order No" value={issue.order?.orderNo} mono />
          <Detail label="Style No" value={issue.style?.styleNo} mono />
          <Detail label="Issued by" value={issue.issuedByName} sub={issue.issuedByEmployee?.designation} />
          {issue.issuedToName && <Detail label="Issued to" value={issue.issuedToName} />}
          <Detail label="Job worker" value={issue.vendor?.vendorName} />
          <Detail label="From location" value={issue.location} />
          {issue.remarks && <Detail label="Remarks" value={issue.remarks} className="span-2" />}
        </DetailSection>
        <DetailSection title="Fabric">
          <Detail label="Roll No" value={issue.roll?.rollNo} mono />
          <Detail label="Fabric name" value={issue.fabricName} />
          <Detail label="Color" value={issue.colorCode} />
          <Detail
            label="Stock item"
            value={issue.inventoryItem?.itemCode}
            sub={issue.inventoryItem?.description}
            mono
            className="span-2"
          />
        </DetailSection>
      </DetailSections>

      {/* The rolls posted with this one. Each is its own issue with its own
          ledger entry; the batch is what they left the store as. */}
      {batch.length > 1 && (
        <div className="card" style={{ marginBottom: 16 }}>
          <div className="card-header">
            <span>Issued together - batch {issue.batchNo}</span>
            <span className="faint" style={{ fontWeight: 400, fontSize: 12 }}>
              {batch.length} rolls
            </span>
          </div>
          <TableWrap>
            <table className="data">
              <thead>
                <tr>
                  <th>Issue No</th>
                  <th>Roll</th>
                  <th className="num">Qty</th>
                </tr>
              </thead>
              <tbody>
                {batch.map((b) => (
                  <tr
                    key={b.id}
                    className={b.id === issue.id ? '' : 'clickable'}
                    onClick={() => b.id !== issue.id && navigate(`/fabric-issues/${b.id}`)}
                  >
                    <td className="code">
                      {b.issueNo}
                      {b.id === issue.id && <span className="faint"> (this one)</span>}
                    </td>
                    <td className="code">{b.roll?.rollNo}</td>
                    <td className="num">
                      {fmtNum(b.fabricQtyIssued)} <span className="faint">{b.uom}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <td colSpan={2} className="faint">
                    Batch total
                  </td>
                  <td className="num">
                    <strong>{fmtNum(batchTotal)}</strong>
                  </td>
                </tr>
              </tfoot>
            </table>
          </TableWrap>
        </div>
      )}

      <div className="card" style={{ marginBottom: 16 }}>
        <div className="card-header">
          <span>Stock movement</span>
        </div>
        {movements.length === 0 ? (
          <div className="card-body muted">
            No stock movement. This issue never reached the ledger.
          </div>
        ) : (
          <TableWrap>
            <table className="data">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Item</th>
                  <th>Location</th>
                  <th className="num">Out</th>
                  <th className="num">Balance after</th>
                  <th>Remarks</th>
                </tr>
              </thead>
              <tbody>
                {movements.map((m) => (
                  <tr key={m.id}>
                    <td className="nowrap">{fmtDate(m.entryDate)}</td>
                    <td>
                      <span className="code">{m.item?.itemCode}</span>
                      <div className="faint">{m.item?.description}</div>
                    </td>
                    <td>{m.location}</td>
                    <td className="num">
                      <strong>{fmtNum(m.qtyOut)}</strong>
                    </td>
                    <td className="num">{fmtNum(m.balanceQty)}</td>
                    <td className="muted">{m.remarks ?? '-'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        )}
      </div>

      {jobWorks.length > 0 && (
        <div className="card" style={{ marginBottom: 16 }}>
          <div className="card-header">Job work PO this challan was sent against</div>
          <TableWrap>
            <table className="data">
              <thead>
                <tr>
                  <th>Job No</th>
                  <th>Date</th>
                  <th>Process</th>
                  <th>Vendor</th>
                  <th className="num">PO qty</th>
                  <th className="num">Sent to date</th>
                  <th className="num">Returned</th>
                  <th className="num">Shrinkage</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {jobWorks.map((j) => (
                  <tr className="clickable" key={j.id} onClick={() => navigate(`/job-works/${j.id}`)}>
                    <td className="code">{j.dyeIssueNo}</td>
                    <td className="nowrap">{fmtDate(j.issueDate)}</td>
                    <td>{fmtEnum(j.process)}</td>
                    <td>{j.vendor?.vendorName}</td>
                    <td className="num">{fmtNum(j.qty)}</td>
                    <td className="num">{fmtNum(j.issuedQty)}</td>
                    <td className="num">{fmtNum(j.receivedQty)}</td>
                    <td className="num">{(Number(j.shrinkagePct) * 100).toFixed(2)}%</td>
                    <td>
                      <StatusBadge status={j.status} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        </div>
      )}

      {cuttingIssues.length > 0 && (
        <div className="card">
          <div className="card-header">Cut against this issue</div>
          <TableWrap>
            <table className="data">
              <thead>
                <tr>
                  <th>Challan No</th>
                  <th>Date</th>
                  <th>Unit</th>
                  <th className="num">Pcs issued</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {cuttingIssues.map((c) => (
                  <tr className="clickable" key={c.id} onClick={() => navigate(`/cutting-issues/${c.id}`)}>
                    <td className="code">{c.challanNo}</td>
                    <td className="nowrap">{fmtDate(c.issueDate)}</td>
                    <td>{c.firmName}</td>
                    <td className="num">{fmtNum(c.cuttingPcsIssued)}</td>
                    <td>
                      <StatusBadge status={c.status} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        </div>
      )}
    </>
  );
}

export default FabricIssueList;
