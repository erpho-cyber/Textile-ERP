/**
 * Purchase Order create / edit form. Sheet: "PO".
 *
 * ---------------------------------------------------------------------------
 *  THE THREE NUMBERS ON THIS FORM ALL COME FROM THE SERVER
 *
 *    the amount            orderQty x rate
 *    the excess ceiling    1% for accessories, 3% otherwise - both CONFIGURED
 *                          rules, not constants, resolved per line
 *    the quantity ceiling  style requirement x order qty, plus excess, less
 *                          what other POs already claimed against this order
 *
 *  All three arrive from POST /purchase-orders/preview, debounced as the buyer
 *  types. This file multiplies nothing and compares nothing: the figures a user
 *  sees while deciding are the figures the server will store, because they are
 *  produced by the same code.
 * ---------------------------------------------------------------------------
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { z } from 'zod';
import {
  orders as ordersApi,
  purchaseOrders as poApi,
  quotations as quotationsApi,
  vendors as vendorsApi,
} from '../../services/erp.js';
import {
  FieldGroup,
  FormShell,
  RHFEnumSelect,
  RHFInput,
  RHFMasterSelect,
  RHFQty,
  RHFRecordSelect,
  RHFTextArea,
  useSubmit,
  useZodForm,
} from '../../components/form.jsx';
import {
  Alert,
  CollapsibleField,
  CollapsibleSection,
  EnumSelect,
  Field,
  Spinner,
  StationerySelect,
} from '../../components/ui.jsx';
import { fmtBomMaterial, fmtNum, fmtOrderStyle, fmtVendor, toDateInput, todayInput } from '../../utils/format.js';
import { loadFailed } from '../../services/loadFailures.js';

/**
 * The client's mirror of the server schema.
 *
 * Deliberately smaller than the server's: this validates SHAPE - a quantity is
 * a positive number, a vendor was chosen - so the person typing hears about an
 * empty box without a round trip. It does not know what the style permits or
 * what the excess ceiling is, because those are business rules and business
 * rules live on the server.
 */
const schema = z.object({
  poId: z.string().trim().max(40).optional(),
  poDate: z.string().min(1, 'Date is required'),
  vendorId: z.string().uuid('Choose a vendor'),
  orderId: z.string().optional(),
  styleId: z.string().optional(),
  quotationId: z.string().optional(),
  orderMode: z.enum(['AS_PER_STYLE', 'BULK'], {
    required_error: 'Choose how this PO is bounded',
    invalid_type_error: 'Choose how this PO is bounded',
  }),
  item: z.string().min(1, 'Choose an item'),
  subCategory: z.string().optional(),
  accessoriesItem: z.string().optional(),
  accessoryType: z.string().max(120, 'At most 120 characters').optional(),
  size: z.string().max(500, 'At most 500 characters').optional(),
  uom: z.string().min(1, 'Choose a UOM'),
  orderQty: z.coerce.number().positive('Quantity must be greater than zero'),
  rate: z.coerce.number().min(0, 'Rate cannot be negative'),
  excessAllowedPct: z.coerce.number().min(0).max(99).optional(),
  hsnCode: z.string().trim().max(20).optional(),
  gsm: z.string().optional(),
  content: z.string().optional(),
  colorCode: z.string().optional(),
  containerNo: z.string().trim().max(40, 'At most 40 characters').optional(),
  address: z.string().trim().max(2000).optional(),
  remarks: z.string().trim().max(2000).optional(),
});

/**
 * C1. There is no pre-selected mode: the operator states it.
 *
 * The blank first option is deliberate. Defaulting the control to "as per
 * style" would look harmless - it is the stricter of the two - but it would
 * mean a bulk order could be saved as style-bounded by nobody touching the
 * field, and the server would then refuse a quantity the buyer actually wants.
 * The server refuses an unstated mode outright; this makes that visible here.
 */
const ORDER_MODES = [
  { value: '', label: 'Choose how this PO is bounded…' },
  { value: 'AS_PER_STYLE', label: 'As per style — capped by the BOM requirement' },
  { value: 'BULK', label: 'Bulk — deliberately not capped' },
];

/** Percent in the form, fraction on the wire. The server stores fractions. */
const pctToFraction = (pct) => (pct === '' || pct === undefined ? undefined : String(Number(pct) / 100));

/** Whether a quotation quotes what the form has chosen: this order, this item. */
const quotationFits = (q, { orderId, item, subCategory, accessoriesItem }) =>
  (!orderId || q.order?.id === orderId)
  && q.item === item
  && (!subCategory || q.subCategory === subCategory)
  && (!accessoriesItem || q.accessoriesItem === accessoriesItem);

/** "QT-002 — Rajasthan Fabrics — 10 oz @ 100.0000": who is quoting what, at what. */
const fmtQuotationOption = (q) =>
  `${q.quotationNo} — ${q.vendor?.vendorName ?? ''} — ${q.subCategory || q.accessoriesItem || q.item} @ ${fmtNum(q.rateQuoted, { decimals: 4 })}`;

export default function PurchaseOrderForm({ purchaseOrder, onSaved, onCancel, onAddItem }) {
  const isNew = !purchaseOrder;

  const form = useZodForm(schema, {
    poId: purchaseOrder?.poId ?? '',
    poDate: purchaseOrder ? toDateInput(purchaseOrder.poDate) : todayInput(),
    vendorId: purchaseOrder?.vendor?.id ?? purchaseOrder?.vendorId ?? '',
    orderId: purchaseOrder?.order?.id ?? purchaseOrder?.orderId ?? '',
    styleId: purchaseOrder?.style?.id ?? purchaseOrder?.styleId ?? '',
    quotationId: purchaseOrder?.quotation?.id ?? purchaseOrder?.quotationId ?? '',
    orderMode: purchaseOrder?.orderMode ?? '',
    item: purchaseOrder?.item ?? '',
    subCategory: purchaseOrder?.subCategory ?? '',
    accessoriesItem: purchaseOrder?.accessoriesItem ?? '',
    accessoryType: purchaseOrder?.accessoryType ?? '',
    size: purchaseOrder?.size ?? '',
    uom: purchaseOrder?.uom ?? '',
    orderQty: purchaseOrder?.orderQty ?? '',
    rate: purchaseOrder?.rate ?? '',
    excessAllowedPct: purchaseOrder ? Number(purchaseOrder.excessAllowed) * 100 : 2,
    hsnCode: purchaseOrder?.hsnCode ?? '',
    gsm: purchaseOrder?.gsm ?? '',
    content: purchaseOrder?.content ?? '',
    colorCode: purchaseOrder?.colorCode ?? '',
    containerNo: purchaseOrder?.containerNo ?? '',
    address: purchaseOrder?.address ?? '',
    remarks: purchaseOrder?.remarks ?? '',
  });

  const [vendorOptions, setVendorOptions] = useState(null);
  const [orderOptions, setOrderOptions] = useState(null);
  const [quotationOptions, setQuotationOptions] = useState([]);
  const [preview, setPreview] = useState(null);
  const [previewing, setPreviewing] = useState(false);

  useEffect(() => {
    vendorsApi.options().then(setVendorOptions).catch(loadFailed(setVendorOptions, 'vendors'));
    ordersApi.options().then(setOrderOptions).catch(loadFailed(setOrderOptions, 'orders'));
  }, []);

  const vendorId = form.watch('vendorId');
  const orderId = form.watch('orderId');
  const item = form.watch('item');
  const subCategory = form.watch('subCategory');
  const accessoriesItem = form.watch('accessoriesItem');
  const uom = form.watch('uom');
  const orderQty = form.watch('orderQty');
  const rate = form.watch('rate');
  const excessAllowedPct = form.watch('excessAllowedPct');
  const orderMode = form.watch('orderMode');

  // Only APPROVED quotations may become a PO - that is what the authorisation
  // step is for - so the dropdown asks for approved ones only. Every vendor's,
  // cheapest first: the vendor follows from the quotation chosen, not before it.
  useEffect(() => {
    quotationsApi
      .options({ orderId: orderId || undefined, approvedOnly: 'true' })
      .then(setQuotationOptions)
      .catch(loadFailed(setQuotationOptions, 'quotations'));
  }, [orderId]);

  /**
   * Ask the SERVER for the amount and both ceilings. Debounced, because it
   * fires as somebody types a quantity.
   */
  const runPreview = useCallback(async () => {
    if (!item) {
      setPreview(null);
      return;
    }
    setPreviewing(true);
    try {
      setPreview(
        await poApi.preview({
          item,
          subCategory: subCategory || null,
          accessoriesItem: accessoriesItem || null,
          uom: uom || null,
          vendorId: vendorId || undefined,
          orderQty: orderQty === '' ? undefined : String(orderQty),
          rate: rate === '' ? undefined : String(rate),
          excessAllowed: pctToFraction(excessAllowedPct),
          orderMode: orderMode || undefined,
          orderId: orderId || null,
          excludeId: purchaseOrder?.id,
        }),
      );
    } catch {
      setPreview(null);
    } finally {
      setPreviewing(false);
    }
  }, [
    item, subCategory, accessoriesItem, uom, vendorId, orderQty, rate,
    excessAllowedPct, orderMode, orderId, purchaseOrder?.id,
  ]);

  useEffect(() => {
    const id = setTimeout(runPreview, 350);
    return () => clearTimeout(id);
  }, [runPreview]);

  const { submit, busy, banner, setBanner } = useSubmit(
    form,
    (values) => {
      const payload = {
        poId: values.poId || undefined,
        poDate: values.poDate,
        vendorId: values.vendorId,
        orderId: values.orderId || null,
        styleId: values.styleId || null,
        quotationId: values.quotationId || null,
        orderMode: values.orderMode,
        item: values.item,
        subCategory: values.subCategory || null,
        accessoriesItem: values.accessoriesItem || null,
        accessoryType: values.accessoryType || null,
        size: values.size?.trim() || null,
        uom: values.uom,
        orderQty: String(values.orderQty),
        rate: String(values.rate),
        excessAllowed: pctToFraction(values.excessAllowedPct) ?? '0',
        hsnCode: values.hsnCode || null,
        gsm: values.gsm || null,
        content: values.content || null,
        colorCode: values.colorCode || null,
        containerNo: values.containerNo?.trim() || null,
        address: values.address || null,
        remarks: values.remarks || null,
        // `amount` is deliberately absent. The server computes qty x rate and
        // would strip it from this body anyway.
      };
      return isNew ? poApi.create(payload) : poApi.update(purchaseOrder.id, payload);
    },
    { onDone: (saved) => onSaved(saved, isNew) },
  );

  const isAccessory = item === 'Accessories' || Boolean(accessoriesItem);
  const isStationery = item === 'Stationery';
  const isFabric = item === 'Fabric';

  /** What the folded Specification already holds, e.g. "HSN 5208 · 240 GSM · Navy". */
  const hsnCode = form.watch('hsnCode');
  const gsm = form.watch('gsm');
  const specSummary = [
    hsnCode && `HSN ${hsnCode}`,
    gsm && `${gsm} GSM`,
    form.watch('content'),
    form.watch('colorCode'),
  ].filter(Boolean).join(' · ');

  /*
   * A HIDDEN FIELD MUST NOT KEEP ITS VALUE.
   *
   * react-hook-form holds what was typed whether or not the control is on
   * screen, so choosing 320 GSM against a fabric and then switching the item
   * to Accessories submitted a zip carrying a GSM - a value the user could no
   * longer see, and one that goes on to form part of the stock item's identity
   * in itemIdentity(). Clearing on the switch keeps what is submitted equal to
   * what is shown.
   *
   * `item` alone is the trigger, not `isAccessory`: isAccessory is partly
   * derived FROM accessoriesItem, so clearing that field here would re-run the
   * effect on its own result.
   */
  useEffect(() => {
    if (!item) return;
    const accessory = item === 'Accessories';
    const stationery = item === 'Stationery';
    for (const [field, keep] of [
      ['subCategory', !accessory],
      ['gsm', !accessory && !stationery],
      ['content', !accessory && !stationery],
      ['accessoriesItem', accessory],
      ['accessoryType', accessory],
    ]) {
      if (!keep && form.getValues(field)) {
        form.setValue(field, '', { shouldDirty: true });
      }
    }
    // Stationery is never ordered against a style.
    if (stationery && form.getValues('orderMode') !== 'BULK') {
      form.setValue('orderMode', 'BULK', { shouldDirty: true });
    }
  }, [item, form]);

  /*
   * Sub Category means a fabric weight on one item and a stationery article on
   * the other, so switching between them clears it. Only on a CHANGE, so a PO
   * opened for edit keeps what it was saved with.
   */
  const lastStationery = useRef(isStationery);
  useEffect(() => {
    if (lastStationery.current === isStationery) return;
    lastStationery.current = isStationery;
    if (form.getValues('subCategory')) form.setValue('subCategory', '', { shouldDirty: true });
  }, [isStationery, form]);

  /*
   * A variety belongs to one accessories item: a button variety means nothing
   * on a zipper. Cleared when the item CHANGES, not on the first render, so a
   * PO opened for edit keeps what it was saved with.
   */
  const lastAccessory = useRef(accessoriesItem);
  useEffect(() => {
    if (lastAccessory.current === accessoriesItem) return;
    lastAccessory.current = accessoriesItem;
    if (form.getValues('accessoryType')) form.setValue('accessoryType', '', { shouldDirty: true });
  }, [accessoriesItem, form]);

  /*
   * WHAT THE QUOTATION ALREADY SAYS IS NOT RETYPED.
   *
   * Choosing a quotation fills the vendor, the item, its detail, the UOM, the
   * quantity and the rate from it. Only on a CHANGE, so a PO opened for edit
   * keeps what it was saved with.
   *
   * The two refs above are moved to the quotation's values first: their
   * effects clear the sub category and the variety when the item kind changes,
   * which would otherwise wipe what was just filled in.
   */
  const quotationId = form.watch('quotationId');
  const lastQuotation = useRef(quotationId);
  useEffect(() => {
    if (lastQuotation.current === quotationId) return;
    lastQuotation.current = quotationId;
    const q = quotationOptions.find((o) => o.id === quotationId);
    if (!q) return;
    lastStationery.current = q.item === 'Stationery';
    lastAccessory.current = q.accessoriesItem ?? '';
    const opts = { shouldDirty: true, shouldValidate: true };
    form.setValue('vendorId', q.vendor?.id ?? '', opts);
    form.setValue('item', q.item ?? '', opts);
    form.setValue('subCategory', q.subCategory ?? '', opts);
    form.setValue('accessoriesItem', q.accessoriesItem ?? '', opts);
    form.setValue('accessoryType', q.accessoryType ?? '', opts);
    form.setValue('uom', q.uom ?? '', opts);
    form.setValue('orderQty', q.qty ?? '', opts);
    form.setValue('rate', q.rateQuoted ?? '', opts);
  }, [quotationId, quotationOptions, form]);

  /*
   * The quotations open to this order and item. The one already on the PO stays
   * listed even if it no longer matches, so editing an older PO still shows it.
   */
  const wantedQuotation = { orderId, item, subCategory, accessoriesItem };
  const quotationChoices = quotationOptions.filter(
    (q) => q.id === quotationId || (item && quotationFits(q, wantedQuotation)),
  );

  /* Moving to another order or item leaves a chosen quotation behind. */
  const quotationScope = [orderId, item, subCategory, accessoriesItem].join('|');
  const lastQuotationScope = useRef(quotationScope);
  useEffect(() => {
    if (lastQuotationScope.current === quotationScope) return;
    lastQuotationScope.current = quotationScope;
    const q = quotationOptions.find((o) => o.id === form.getValues('quotationId'));
    if (q && !quotationFits(q, form.getValues())) form.setValue('quotationId', '', { shouldDirty: true });
  }, [quotationScope, quotationOptions, form]);

  /*
   * The buyer order already carries the container and the color, so choosing
   * it fills both. Only what the order actually holds is written - a blank on
   * the order does not erase something typed here.
   */
  /*
   * The delivery address starts as the vendor's, from the Vendor Master. Only
   * on a CHANGE of vendor, so a PO opened for edit keeps the address it has.
   */
  const lastVendor = useRef(vendorId);
  useEffect(() => {
    if (lastVendor.current === vendorId) return;
    lastVendor.current = vendorId;
    const v = vendorOptions?.find((x) => x.id === vendorId);
    if (v?.address) form.setValue('address', v.address, { shouldDirty: true });
    // The server refuses a quotation on another vendor's PO.
    const q = quotationOptions.find((o) => o.id === form.getValues('quotationId'));
    if (q && q.vendor?.id !== vendorId) form.setValue('quotationId', '', { shouldDirty: true });
  }, [vendorId, vendorOptions, quotationOptions, form]);

  const lastOrder = useRef(orderId);
  useEffect(() => {
    if (lastOrder.current === orderId) return;
    lastOrder.current = orderId;
    const o = orderOptions?.find((x) => x.id === orderId);
    if (!o) return;
    if (o.containerNo) form.setValue('containerNo', o.containerNo, { shouldDirty: true });
    if (o.colorCode) form.setValue('colorCode', o.colorCode, { shouldDirty: true });
  }, [orderId, orderOptions, form]);

  /*
   * ORDERED AS PER STYLE, THE MATERIAL COMES FROM THE BOM.
   *
   * The order's styles already say what has to be bought and how much, so the
   * buyer picks a BOM material instead of retyping its item, detail, UOM and
   * quantity. The quantity is the server's requirement for the effective
   * order quantity, wastage included - the figure the order screen shows.
   */
  const [materials, setMaterials] = useState([]);
  const [bomPick, setBomPick] = useState('');
  useEffect(() => {
    setBomPick('');
    if (orderMode !== 'AS_PER_STYLE' || !orderId) {
      setMaterials([]);
      return;
    }
    let live = true;
    ordersApi
      .get(orderId)
      .then((o) => live && setMaterials(o.materials ?? []))
      .catch(() => live && setMaterials([]));
    return () => {
      live = false;
    };
  }, [orderMode, orderId]);

  function fillFromBom(value) {
    setBomPick(value);
    const m = materials[Number(value)];
    if (value === '' || !m) return;
    // As for the quotation: move the refs first so their effects do not wipe
    // the variety and sub category just filled in.
    lastStationery.current = false;
    lastAccessory.current = m.accessoriesItem ?? '';
    const opts = { shouldDirty: true, shouldValidate: true };
    form.setValue('item', m.itemCategory, opts);
    form.setValue('subCategory', m.subCategory ?? '', opts);
    form.setValue('accessoriesItem', m.accessoriesItem ?? '', opts);
    form.setValue('accessoryType', m.accessoryType ?? '', opts);
    form.setValue('uom', m.uom, opts);
    form.setValue('orderQty', m.qty, opts);
    for (const f of ['colorCode', 'gsm', 'content', 'hsnCode']) {
      if (m[f]) form.setValue(f, m[f], { shouldDirty: true });
    }
  }

  return (
    <FormShell
      onSubmit={submit}
      banner={banner}
      onDismissBanner={() => setBanner('')}
      busy={busy}
      submitLabel={isNew ? 'Raise purchase order' : 'Save changes'}
      busyLabel={isNew ? 'Raising...' : 'Saving...'}
      onCancel={onCancel}
      footerNote={
        preview?.nextPoId && isNew
          ? `Will be numbered ${preview.nextPoId} — the vendor's own series.`
          : undefined
      }
      extraActions={
        // A second item makes it a multi-item PO: the grid takes over, with
        // everything typed here carried across as its first line.
        isNew && onAddItem && (
          <button type="button" className="btn" disabled={busy} onClick={() => onAddItem(form.getValues())}>
            Add an item
          </button>
        )
      }
    >
      {!isNew && purchaseOrder.decided && (
        <Alert kind="warning">
          This PO was already {purchaseOrder.approvalStatus.toLowerCase()}. Reopen it before
          changing it, or raise a fresh one.
        </Alert>
      )}

      <div className="form-grid">
        <>
          {/* A new PO is numbered by the vendor's series (RF-001), so the box
              only appears once there is a number to correct. */}
          {!isNew && <RHFInput form={form} name="poId" label="PO ID" />}
          <RHFInput form={form} name="poDate" label="Date" type="date" required />

          <RHFRecordSelect
            form={form}
            name="orderId"
            label="Order No"
            hint="The buyer order this PO procures for."
            options={orderOptions}
            loading={orderOptions === null}
            getLabel={fmtOrderStyle}
            placeholder="No order reference"
          />

          <RHFMasterSelect form={form} name="item" label="Item" listCode="ItemCategory" required />
          {/*
            The two halves of "what is it", and only one of them applies.
            Sub Category is a fabric weight; Accessories Item is a piece of
            trim. Asking for both on every order is what filled the detail
            screen with dashes - and the Accessories Item hint already claimed
            it appeared "when the item is an accessory", which it did not.
          */}
          {isStationery && (
            <Field label="Stationery Item" htmlFor="subCategory" required
              error={form.formState.errors.subCategory?.message}
              hint="Not listed? + New adds it.">
              <StationerySelect
                id="subCategory"
                value={form.watch('subCategory') ?? ''}
                currentValue={form.watch('subCategory')}
                onChange={(e) => form.setValue('subCategory', e.target.value, { shouldDirty: true, shouldValidate: true })}
              />
            </Field>
          )}
          {!isAccessory && !isStationery && (
            <RHFMasterSelect
              form={form}
              name="subCategory"
              label="Sub Category"
              listCode="FabricSubCat"
              hint="Fabric detail, e.g. 10 oz."
            />
          )}
          {isAccessory && (
            <RHFMasterSelect
              form={form}
              name="accessoriesItem"
              label="Accessories Item"
              listCode="AccessoriesItem"
            />
          )}

          <RHFRecordSelect
            form={form}
            name="quotationId"
            label="Quotation No"
            hint="Only approved quotations can become a purchase order."
            options={quotationChoices}
            getLabel={fmtQuotationOption}
            disabled={!item}
            placeholder={item ? 'No quotation reference' : 'Choose the item first'}
            noOptionsLabel={
              item
                ? `No approved quotation for this item${orderId ? ' and order' : ''}`
                : 'Choose the item first'
            }
          />

          <RHFRecordSelect
            form={form}
            name="vendorId"
            label="Vendor Name"
            required
            options={vendorOptions}
            loading={vendorOptions === null}
            getLabel={fmtVendor}
            placeholder="Select vendor..."
          />

          {/*
            Typed, not chosen - the same box as the Planning form carries, for
            the reason set out there: a container number belongs to one
            shipment and is never used again, so a master list of them is the
            wrong shape for the thing.
          */}
          <RHFInput
            form={form}
            name="containerNo"
            label="Container No"
            hint="The shipment this material is bought for. As printed on the container."
          />

          {isStationery ? (
            <Field label="Order mode" hint="Stationery is not bought against a style, so it is always bulk.">
              <div style={{ padding: '6px 0' }}>Bulk</div>
            </Field>
          ) : (
            <RHFEnumSelect
              form={form}
              name="orderMode"
              label="Order mode"
              required
              includeBlank={false}
              options={ORDER_MODES}
              hint="As per style caps the quantity at the BOM requirement plus the tolerance. Bulk is exempt — deliberately, and it is recorded as a choice."
            />
          )}
        </>

        <FieldGroup title="What is being bought">
          {materials.length > 0 && (
            <Field label="From BOM" htmlFor="bomMaterial">
              <EnumSelect
                id="bomMaterial"
                options={materials.map((m, i) => ({ value: String(i), label: fmtBomMaterial(m) }))}
                placeholder="Select material..."
                value={bomPick}
                onChange={(e) => fillFromBom(e.target.value)}
              />
            </Field>
          )}
          {isAccessory && (
            <RHFMasterSelect
              form={form}
              name="accessoryType"
              label="Variety"
              listCode="AccessoryVariety"
              filter={(v) => !v.attributes?.item || v.attributes.item === accessoriesItem}
              disabled={!accessoriesItem}
              placeholder={accessoriesItem ? 'Select variety...' : 'Choose the item first'}
              hint="Which one - e.g. for a Button: 4-hole horn 18L. Add new ones in Dropdown Lists."
            />
          )}
          <RHFMasterSelect form={form} name="uom" label="UOM" listCode="UOM" required />
          {/* The BOM average is what bounds this box, so it is quoted on it. */}
          <RHFQty
            form={form}
            name="orderQty"
            label="Order Qty"
            required
            uom={uom}
            hint={
              preview?.requirement?.perPiece
                ? `BOM average ${fmtNum(preview.requirement.perPiece, { decimals: 4 })} ${preview.requirement.uom}/pc`
                : undefined
            }
          />
          <RHFQty form={form} name="rate" label="Rate" required />
          <RHFInput
            form={form}
            name="excessAllowedPct"
            label="Excess Allowed (%)"
            type="number"
            step="any"
            min="0"
            hint={
              preview?.excess
                ? `Ceiling ${preview.excess.ceilingPct}% — ${preview.excess.rule}`
                : isAccessory
                  ? 'Accessories are held tighter than materials.'
                  : undefined
            }
          />
          {/* Fabric cannot be approved without these, so they are not folded. */}
          {isFabric && (
            <>
              <RHFMasterSelect form={form} name="gsm" label="GSM" listCode="GSM" required />
              <RHFMasterSelect form={form} name="content" label="Content" listCode="FabricContent" required />
              <RHFMasterSelect form={form} name="colorCode" label="Color code" listCode="ColorCode" required />
            </>
          )}
        </FieldGroup>

        {/* All optional, so folded; the title line says what is already set. */}
        <CollapsibleSection title="Specification" summary={specSummary || 'optional'}>
          <RHFInput form={form} name="hsnCode" label="HSN Code" />
          {/* GSM and Content describe cloth. A zip or a pen has neither. */}
          {!isAccessory && !isStationery && !isFabric && (
            <>
              <RHFMasterSelect form={form} name="gsm" label="GSM" listCode="GSM" />
              <RHFMasterSelect form={form} name="content" label="Content" listCode="FabricContent" />
            </>
          )}
          {!isFabric && <RHFMasterSelect form={form} name="colorCode" label="Color code" listCode="ColorCode" />}
        </CollapsibleSection>

        {/* Filled from the vendor when one is chosen, editable either way.
            Approval refuses a PO without it. */}
        <RHFTextArea form={form} name="address" label="Delivery address" className="span-2" required />
        <CollapsibleField className="span-2">
          <RHFTextArea form={form} name="remarks" label="Remarks" />
        </CollapsibleField>
      </div>

      <ServerFigures preview={preview} loading={previewing} />
    </FormShell>
  );
}

/**
 * The amount and both ceilings, exactly as the server computed them.
 *
 * Deliberately not inputs. There is nothing here for a user to type, because
 * there is nothing here the server would accept.
 */
function ServerFigures({ preview, loading }) {
  if (loading && !preview) {
    return (
      <div style={{ marginTop: 16 }}>
        <Spinner label="Checking the amount and the ceilings..." />
      </div>
    );
  }
  if (!preview) return null;

  const { quantity, excess, requirement } = preview;

  return (
    <div style={{ marginTop: 18 }}>
      <div className="fieldset-title">
        Calculated <span className="faint">&mdash; by the server</span>
      </div>

      {/*
        THE BOM AVERAGE, STATED BEFORE THE CEILING IT PRODUCES.

        The quantity ceiling below is this average times the order quantity, so
        a buyer asked to justify a quantity was being shown the answer without
        the figure it came from. Fabric reads it from the Style Master header
        and an accessory from its BOM line; both come through one calculation,
        so both are shown the same way here.
      */}
      {requirement?.perPiece && (
        <div className="card" style={{ marginTop: 14 }}>
          <div className="card-header">
            <span>BOM average</span>
            <span className="faint" style={{ fontWeight: 400, fontSize: 12 }}>
              {requirement.source === 'STYLE_HEADER'
                ? 'Style Master'
                : `BOM line ${requirement.bomLineNo}`}
            </span>
          </div>
          <div className="card-body">
            <p style={{ marginTop: 0, marginBottom: 4 }}>
              <strong>{fmtNum(requirement.perPiece, { decimals: 4 })}</strong>{' '}
              {requirement.uom} per piece
              {Number(requirement.wastagePct) > 0 && (
                <span className="faint"> &middot; {requirement.wastagePctDisplay}% wastage</span>
              )}
            </p>
            <p className="faint" style={{ fontSize: 12, marginBottom: 0 }}>
              {fmtNum(requirement.orderQty)} pcs on the order &rarr;{' '}
              {fmtNum(requirement.qty, { decimals: 4 })} {requirement.uom} required
            </p>
          </div>
        </div>
      )}


      {!excess.withinCeiling && (
        <Alert kind="error">
          Excess allowed is {excess.allowedPct}%, above the {excess.ceilingPct}% ceiling.{' '}
          {excess.rule}
        </Alert>
      )}

      {/* The style ceiling. Bounded orders show the arithmetic; a bulk order
          shows why it is exempt rather than showing nothing. */}
      <div className={`card excess-panel ${quantity.bounded ? (quantity.withinCeiling ? 'excess-ok' : 'excess-bad') : 'excess-warn'}`} style={{ marginTop: 14 }}>
        <div className="card-header">
          <span>Quantity ceiling</span>
          <span className="faint" style={{ fontWeight: 400, fontSize: 12 }}>
            {quantity.orderMode === 'BULK' ? 'bulk order' : 'order as per style'}
          </span>
        </div>
        <div className="card-body">
          {!quantity.bounded ? (
            <p className="muted" style={{ marginBottom: 0 }}>{quantity.basis}</p>
          ) : (
            <>
              <p className="faint" style={{ fontSize: 12, marginBottom: 0 }}>{quantity.basis}</p>
              {!quantity.withinCeiling && (
                <Alert kind="error">
                  This exceeds what the order permits by {fmtNum(quantity.exceedsBy)}{' '}
                  {quantity.requirementUom}. Raise it as a bulk order if the quantity is deliberate.
                </Alert>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
