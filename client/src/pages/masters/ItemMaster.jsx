/**
 * Item Master - every stock item, and setting one up before it is first bought.
 *
 * A stock item is otherwise created by the first GRN (or opening stock) that
 * receives it. Here it can be set up in advance, with its reorder level, from
 * the same dropdowns a purchase order uses - so the GRN against that PO finds
 * this item rather than making a second one. See createItem() on the server.
 *
 * WHAT CAN CHANGE. Category, sub-category, accessory, colour, GSM, count
 * and UOM are the item's identity: every receipt and ledger row points
 * at them, so they are fixed once set. The description, HSN code, reorder
 * level and active flag can be edited.
 *
 * Viewing needs INVENTORY.VIEW; creating and editing GRN.EDIT, the permission
 * the server checks.
 */

import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext.jsx';
import { useResourceList } from '../../hooks/useResourceList.js';
import { inventory as inventoryApi } from '../../services/erp.js';
import {
  Alert,
  ClearFilters,
  EmptyState,
  EnumSelect,
  Field,
  MasterSelect,
  Modal,
  PageHeader,
  Pagination,
  RowActions,
  SortableTh,
  Spinner,
  TextInput,
} from '../../components/ui.jsx';
import TableWrap from '../../components/TableWrap.jsx';
import { ExportButton, ImportButton } from '../../components/dataTransfer.jsx';
import { fmtNum } from '../../utils/format.js';

const STATUS_OPTIONS = [
  { value: 'true', label: 'Active' },
  { value: 'false', label: 'Inactive' },
];

const BLANK = {
  itemCategory: '',
  subCategory: '',
  accessoriesItem: '',
  colorCode: '',
  gsm: '',
  content: '',
  count: '',
  uom: '',
  description: '',
  hsnCode: '',
  reorderLevel: '',
};

/**
 * The item as the BOM names it ("Buyer branded woven label"), sent by the
 * server; else category and detail - "Fabric 10 oz", "Accessories Button".
 */
function itemName(r) {
  if (r.itemName) return r.itemName;
  const detail = r.subCategory || r.accessoriesItem || '';
  return [r.itemCategory, detail].filter(Boolean).join(' ') || r.description;
}

/** The identity fields that apply to a category. */
function kindOf(category) {
  if (category === 'Fabric') return 'fabric';
  if (category === 'Accessories') return 'accessory';
  return 'other';
}

/** Only the identity fields that apply, empty ones left out. */
function createPayload(v) {
  const kind = kindOf(v.itemCategory);
  const keep = {
    fabric: ['subCategory', 'colorCode', 'gsm', 'content', 'count'],
    accessory: ['accessoriesItem', 'colorCode'],
    other: ['subCategory', 'colorCode'],
  }[kind];
  const out = { itemCategory: v.itemCategory, uom: v.uom };
  for (const k of [...keep, 'description', 'hsnCode']) if (v[k]?.trim()) out[k] = v[k].trim();
  if (v.reorderLevel !== '') out.reorderLevel = v.reorderLevel;
  return out;
}

export default function ItemMaster() {
  const { can } = useAuth();
  const navigate = useNavigate();
  const canWrite = can('GRN.EDIT');

  const list = useResourceList((params) => inventoryApi.items(params), {
    defaultSort: 'itemCode',
    initialFilters: { itemCategory: '', isActive: '', lowStock: '' },
  });

  const [editing, setEditing] = useState(null); // null | 'new' | item
  const [values, setValues] = useState(BLANK);
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);
  const [banner, setBanner] = useState(null);

  const set = (name) => (e) => {
    const value = e?.target ? e.target.value : e;
    setValues((v) => ({ ...v, [name]: value }));
    setErrors((er) => ({ ...er, [name]: undefined }));
  };

  function openNew() {
    setValues(BLANK);
    setErrors({});
    setFormError('');
    setEditing('new');
  }

  function openEdit(row) {
    setValues({
      ...BLANK,
      description: row.description ?? '',
      hsnCode: row.hsnCode ?? '',
      reorderLevel: row.reorderLevel != null ? String(Number(row.reorderLevel)) : '',
      isActive: row.isActive ? 'true' : 'false',
    });
    setErrors({});
    setFormError('');
    setEditing(row);
  }

  async function toggleActive(row) {
    try {
      await inventoryApi.updateItem(row.id, { isActive: !row.isActive });
      setBanner({ kind: 'success', text: `${row.itemCode} is now ${row.isActive ? 'inactive' : 'active'}.` });
      list.reload();
    } catch (e) {
      setBanner({ kind: 'error', text: e.message });
    }
  }

  const [syncing, setSyncing] = useState(false);

  /** Sets up every item the style BOMs name that the master lacks. */
  async function addBomItems() {
    setSyncing(true);
    try {
      const r = await inventoryApi.itemsFromBom();
      const parts = [];
      if (r.created.length) parts.push(`${r.created.length} item${r.created.length === 1 ? '' : 's'} added`);
      if (r.renamed.length) parts.push(`${r.renamed.length} renamed`);
      if (r.skipped.length) parts.push(`skipped: ${r.skipped.map((s) => `${s.name} (${s.reason})`).join(', ')}`);
      setBanner({
        kind: r.skipped.length ? 'warning' : 'success',
        text: parts.length ? `BOM items: ${parts.join('; ')}.` : 'Every BOM item is already in the Item Master.',
      });
      list.reload();
    } catch (err) {
      setBanner({ kind: 'error', text: err.message });
    } finally {
      setSyncing(false);
    }
  }

  async function save(e) {
    e.preventDefault();
    const isNew = editing === 'new';
    const missing = {};
    if (isNew && !values.itemCategory) missing.itemCategory = 'Choose the category';
    if (isNew && !values.uom) missing.uom = 'Choose the unit';
    if (isNew && kindOf(values.itemCategory) === 'accessory' && !values.accessoriesItem) {
      missing.accessoriesItem = 'Choose the accessory';
    }
    if (values.reorderLevel !== '' && !(Number(values.reorderLevel) >= 0)) {
      missing.reorderLevel = 'Zero or more';
    }
    if (Object.keys(missing).length) {
      setErrors(missing);
      return;
    }

    setSaving(true);
    setFormError('');
    try {
      if (isNew) {
        const item = await inventoryApi.createItem(createPayload(values));
        setBanner({ kind: 'success', text: `${item.itemCode} created.` });
      } else {
        await inventoryApi.updateItem(editing.id, {
          description: values.description.trim() || editing.description,
          hsnCode: values.hsnCode.trim() || null,
          ...(values.reorderLevel !== '' ? { reorderLevel: values.reorderLevel } : {}),
          isActive: values.isActive === 'true',
        });
        setBanner({ kind: 'success', text: `${editing.itemCode} saved.` });
      }
      setEditing(null);
      list.reload();
    } catch (err) {
      if (err.fieldErrors) setErrors(err.fieldErrors);
      setFormError(err.message);
    } finally {
      setSaving(false);
    }
  }

  const field = (name, label, control, { required, span } = {}) => (
    <Field key={name} label={label} htmlFor={`im-${name}`} required={required} error={errors[name]} className={span ? 'span-2' : ''}>
      {control}
    </Field>
  );
  const master = (name, label, listCode, opts) =>
    field(
      name,
      label,
      <MasterSelect
        id={`im-${name}`}
        listCode={listCode}
        value={values[name]}
        currentValue={values[name]}
        onChange={set(name)}
        error={errors[name]}
      />,
      opts,
    );
  const text = (name, label, opts = {}) =>
    field(
      name,
      label,
      <TextInput
        id={`im-${name}`}
        type={opts.type ?? 'text'}
        min={opts.min}
        step={opts.step}
        autoComplete="off"
        value={values[name]}
        onChange={set(name)}
        error={errors[name]}
      />,
      opts,
    );

  const kind = kindOf(values.itemCategory);
  const colSpan = canWrite ? 9 : 8;

  return (
    <>
      <PageHeader
        title="Item Master"
        actions={
          // Export and Import hide themselves for a role that may not use
          // them - see components/dataTransfer.jsx. The download is also the
          // import template: edit it and send it back.
          <>
            <ExportButton dataset="items" params={list.query} rowCount={list.meta.total} />
            <ImportButton master="items" onImported={list.reload} />
            {canWrite && (
              <button type="button" className="btn" onClick={addBomItems} disabled={syncing}>
                {syncing ? 'Adding…' : 'Add BOM items'}
              </button>
            )}
            {canWrite && (
              <button type="button" className="btn btn-primary" onClick={openNew}>
                New item
              </button>
            )}
          </>
        }
      />

      {banner && (
        <Alert kind={banner.kind} onDismiss={() => setBanner(null)}>
          {banner.text}
        </Alert>
      )}
      {list.error && <Alert kind="error">{list.error.message}</Alert>}

      <div className="card">
        <div className="toolbar">
          <div className="grow">
            <Field label="Search" htmlFor="im-search">
              <TextInput
                id="im-search"
                type="search"
                placeholder="Code, item, colour, HSN"
                value={list.search}
                onChange={(e) => list.setSearch(e.target.value)}
              />
            </Field>
          </div>
          <Field label="Category" htmlFor="im-f-category">
            <MasterSelect
              id="im-f-category"
              listCode="ItemCategory"
              placeholder="All"
              value={list.filters.itemCategory ?? ''}
              onChange={(e) => list.setFilter('itemCategory', e.target.value)}
            />
          </Field>
          <Field label="Status" htmlFor="im-f-active">
            <EnumSelect
              id="im-f-active"
              options={STATUS_OPTIONS}
              placeholder="All"
              value={list.filters.isActive ?? ''}
              onChange={(e) => list.setFilter('isActive', e.target.value)}
            />
          </Field>
          <Field label="Stock" htmlFor="im-f-low">
            <EnumSelect
              id="im-f-low"
              options={[{ value: 'true', label: 'Below reorder level' }]}
              placeholder="All"
              value={list.filters.lowStock ?? ''}
              onChange={(e) => list.setFilter('lowStock', e.target.value)}
            />
          </Field>
          <ClearFilters list={list} />
        </div>

        <TableWrap>
          <table className="data">
            <thead>
              <tr>
                <SortableTh field="itemCode" label="Code" sortBy={list.sortBy} sortDir={list.sortDir} onSort={list.toggleSort} />
                <SortableTh field="itemCategory" label="Item" sortBy={list.sortBy} sortDir={list.sortDir} onSort={list.toggleSort} />
                <th>Color</th>
                <th>GSM</th>
                <SortableTh field="uom" label="UOM" sortBy={list.sortBy} sortDir={list.sortDir} onSort={list.toggleSort} />
                <th>HSN</th>
                <th className="num">Reorder level</th>
                <th className="num">On hand</th>
                {canWrite && <th className="actions-head">Actions</th>}
              </tr>
            </thead>
            <tbody>
              {list.loading && (
                <tr>
                  <td colSpan={colSpan} className="loading-row">
                    <Spinner label="Loading…" />
                  </td>
                </tr>
              )}
              {!list.loading && list.rows.length === 0 && (
                <tr>
                  <td colSpan={colSpan}>
                    <EmptyState
                      title="No items found"
                      message={list.filtersActive || list.search ? 'Try clearing the search or filters.' : undefined}
                    />
                  </td>
                </tr>
              )}
              {!list.loading &&
                list.rows.map((r) => (
                  <tr
                    key={r.id}
                    className={['clickable', !r.isActive && 'inactive', r.isActive && r.belowReorderLevel && 'row-warn']
                      .filter(Boolean)
                      .join(' ')}
                    onClick={() => navigate(`/inventory/items/${r.id}`)}
                  >
                    <td className="code">{r.itemCode}</td>
                    <td className="cell-name">
                      {itemName(r)}
                      {!r.isActive && <span className="badge badge-inactive im-badge">Inactive</span>}
                      {r.isActive && r.belowReorderLevel && <span className="badge badge-pending im-badge">Below reorder</span>}
                    </td>
                    <td>{r.colorCode || <span className="faint">-</span>}</td>
                    <td>{r.gsm || <span className="faint">-</span>}</td>
                    <td>{r.uom}</td>
                    <td>{r.hsnCode || <span className="faint">-</span>}</td>
                    <td className="num">
                      {Number(r.reorderLevel) > 0 ? fmtNum(r.reorderLevel) : <span className="faint">0</span>}
                    </td>
                    <td className="num">
                      {Number(r.onHandQty) !== 0 ? fmtNum(r.onHandQty) : <span className="faint">0</span>}
                    </td>
                    {canWrite && (
                      <td className="actions" onClick={(e) => e.stopPropagation()}>
                        <RowActions
                          items={[
                            { label: 'Edit', onClick: () => openEdit(r) },
                            { label: r.isActive ? 'Deactivate' : 'Activate', onClick: () => toggleActive(r) },
                          ]}
                        />
                      </td>
                    )}
                  </tr>
                ))}
            </tbody>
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

      {editing && (
        <Modal
          title={editing === 'new' ? 'New item' : `Edit ${editing.itemCode}`}
          onClose={() => setEditing(null)}
        >
          <form onSubmit={save} noValidate>
            <div className="modal-body">
              <Alert kind="error">{formError}</Alert>

              {editing === 'new' ? (
                <div className="form-grid">
                  <div className="fieldset-title">Item</div>
                  {master('itemCategory', 'Category', 'ItemCategory', { required: true })}
                  {master('uom', 'UOM', 'UOM', { required: true })}
                  {kind === 'fabric' && (
                    <>
                      {master('subCategory', 'Sub category', 'FabricSubCat')}
                      {master('colorCode', 'Color', 'ColorCode')}
                      {master('gsm', 'GSM', 'GSM')}
                      {master('content', 'Content', 'FabricContent')}
                      {text('count', 'Count')}
                    </>
                  )}
                  {kind === 'accessory' && (
                    <>
                      {master('accessoriesItem', 'Accessory', 'AccessoriesItem', { required: true })}
                      {master('colorCode', 'Color', 'ColorCode')}
                    </>
                  )}
                  {kind === 'other' && values.itemCategory && (
                    <>
                      {text('subCategory', 'Item')}
                      {master('colorCode', 'Color', 'ColorCode')}
                    </>
                  )}

                  <div className="fieldset-title">Stock</div>
                  {text('reorderLevel', 'Reorder level', { type: 'number', min: 0, step: 'any' })}
                  {text('hsnCode', 'HSN code')}
                  {text('description', 'Description', { span: true })}
                </div>
              ) : (
                <div className="form-grid">
                  <div className="fieldset-title">Item</div>
                  <dl className="im-identity span-2">
                    {[
                      ['Code', editing.itemCode],
                      ['Item', itemName(editing)],
                      ['Color', editing.colorCode],
                      ['GSM', editing.gsm],
                      ['Count', editing.count],
                      ['UOM', editing.uom],
                    ]
                      .filter(([, v]) => v)
                      .map(([k, v]) => (
                        <div key={k}>
                          <dt>{k}</dt>
                          <dd>{v}</dd>
                        </div>
                      ))}
                  </dl>
                  <div className="fieldset-title">Stock</div>
                  {text('reorderLevel', 'Reorder level', { type: 'number', min: 0, step: 'any' })}
                  {text('hsnCode', 'HSN code')}
                  {text('description', 'Description', { span: true })}
                  {field(
                    'isActive',
                    'Status',
                    <EnumSelect
                      id="im-isActive"
                      options={STATUS_OPTIONS}
                      includeBlank={false}
                      value={values.isActive}
                      onChange={set('isActive')}
                    />,
                  )}
                  <div className="span-2">
                    <Link to={`/inventory/items/${editing.id}`}>Open stock ledger</Link>
                  </div>
                </div>
              )}
            </div>
            <div className="modal-footer">
              <button type="button" className="btn" onClick={() => setEditing(null)}>
                Cancel
              </button>
              <button type="submit" className="btn btn-primary" disabled={saving}>
                {saving ? 'Saving…' : 'Save'}
              </button>
            </div>
          </form>
        </Modal>
      )}
    </>
  );
}
