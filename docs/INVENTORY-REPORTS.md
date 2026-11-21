# Inventory reports

Reports Center → **Inventory**. Built from the client specification
(`Shekhawati Impex/app - SI/docs/Reports.docx`, refined in `ReportsStructure.docx`).

Code: `server/src/services/reports.stockLedger.js`, `reports.fulfilment.js`,
`reports.fabricTrail.js`; stage list in `server/src/domain/fabricStage.js`.
Every report has the usual period presets, Customize filters, CSV export and
print, plus headline tiles above the table. Rows past a threshold are tinted red.

## What replaced what

The seven earlier inventory reports are **no longer listed** in the Reports
Center: Stock stage-wise / product-wise / SKU-wise, Stock valuation (FIFO),
Supplier-wise stock, Supplier fabric yield, Below reorder level. They stay
registered (`UNLISTED` in `report.service.js`) because Inventory → Stock Details,
Inventory Analysis, Cost Analysis and Vendor Performance still run them.

**Stock Counts** (spec 1.3) is not built: the system has no physical stock-count
process to report on. It needs a counting module first.

## The reports

| Report | Permission | One row per | Source |
|---|---|---|---|
| Inventory Summary | INVENTORY.VIEW | stock item | stock ledger, open POs, approved material plans |
| Stock Movement | INVENTORY.VIEW | ledger movement | stock ledger |
| Inventory Adjustment Summary | INVENTORY.VIEW | adjustment | GRN reversals, opening-balance reversals |
| Packing History | PACKING.VIEW | packing line (run of boxes) | Packing, Dispatch |
| Shipment Details | DISPATCH.VIEW | dispatch | Dispatch + its audit trail |
| Fabric Stage-wise | INVENTORY.VIEW | GRN × stage × order/style | rolls, ledger, job work, cutting, production registers |
| GRN Audit Trail | INVENTORY.VIEW | GRN | as above, plus scrutiny and GRN reversals |
| Dyeing Ledger – GRN-wise | DYE_ISSUE.VIEW | GRN × job work | Job Work, its returns, Fabric Scrutiny |
| Fabric Mapping – Container & Order-wise | INVENTORY.VIEW | GRN × order/style (+ one unmapped row per GRN) | rolls, fabric issues, cutting challans, dispatches |

## Definitions

**Quantity in / out.** The company's in and out, netted document by document. A
transfer (store → cutting floor, store → dyer) is neither. A dyeing return is
out by its shrinkage; a cut-pieces receipt is out by what was consumed.

**Stock on hand.** Every location the company owns stock at, as of the To date,
from the ledger, including fabric at job workers and on the cutting floor.

**In transit.** On-hand quantity at AT DYEING VENDOR, AT PRINTING VENDOR or WITH
JOB WORKER.

**Quantity ordered.** The unreceived balance of approved, open purchase orders
for the same item (matched on the eight identity columns). Current, not as of
the date.

**Committed stock.** For each open buyer order (not shipped, completed or
cancelled): what its latest approved material plan requires of the item, less
what has already left the store for that order. One order's surplus does not
cover another's need. Current, not as of the date.

**Available for sale.** Stock on hand − committed. Negative means open orders
need more than is held.

**Adjustments.** GRN reversals (any status, so pending ones show) and opening
balances reversed as entered in error. A fabric-scrutiny rejection is not an
adjustment: it holds the roll, and the GRN reversal that follows is listed.
"Available at the time" is free-to-issue stock at the end of the adjustment day;
"Quantity to replenish" is reorder level − free-to-issue stock now.

**Tracking number.** The dispatch's carrier reference (B/L, AWB, LR); every box on
a dispatch shares it.

**Delivered date.** The day the dispatch was first saved as Delivered, read from
the audit trail (the dispatch has no date field of its own).

**Shipment status.** There is no carrier feed, so it comes from the dates:
Awaiting dispatch (Pending), In transit, Overdue (ETA passed, not delivered),
Delivered, Delivered late.

### Fabric stage-wise

A lot is a roll (a remnant belongs to its parent's GRN). Up to cutting, a lot is
where its metres sit in the ledger, so a roll split between store and cutting
floor shows two rows. Once cut, the lot is where its order and style's pieces
have got furthest: cut → stitching → ironing → QC → packing → dispatched.

A lot is **Delayed** when it has sat at a stage longer than:

| Stage | Days |
|---|---|
| Inward | 30 |
| Dyeing / Printing / Other job work | 21, or as soon as the job's due date passes |
| Dyed / printed, in store | 15 |
| Cutting | 7 |
| Stitching | 15 |
| Ironing | 5 |
| QC | 7 |
| Packing | 7 |

On hold (scrutiny hold, rejected, held) is never Delayed; Dispatched is Completed.
The limits are in `FABRIC_STAGES`.

**GRN-wise.** Lots are worked out one by one, then gathered into one row per GRN
(the receipt, all its fabric lines), stage and order/style. The row's days are the
oldest lot's, its status the worst lot's (Delayed, On hold, On track, Completed),
and "Lots delayed" counts the delayed lots in it. Tiles and the chart count lots.
Rolls with no GRN (opening stock) are gathered by fabric.

Clicking a row opens the GRN (see below).

### GRN audit trail

One row per GRN (the receipt: all its fabric lines together): fabric, rolls,
quantity received, the furthest stage reached, last movement, the orders it was
cut for, fabric wastage / rejection, pieces rejected, and dispatch.

**Opening a GRN** (from this report, Fabric Stage-wise or Fabric Mapping) shows:

- **What came in** - every line of the GRN, its rolls by colour and lot, with the
  quantity received and still in hand.
- **Trail** - one step per stage, in order: Received, GRN reversal, job work,
  fabric scrutiny, cutting, then issued to units, stitching, ironing, external QC,
  packing, dispatch. Each step gives the first date in, the last date out (none
  while any of it is still there), the quantity and the loss. Job work loss shows
  once the lot is all back; scrutiny loss is the quantity on a Reject decision;
  cutting loss is wastage + fabric damage from the cut-pieces receipts.

Pieces steps are of the whole order and style: a stitching record does not say
which roll its pieces came from. `/reports?report=grn-audit-trail&grnNo=…` with one
GRN number opens that GRN directly.

### Dyeing ledger

One row per GRN on each job work order: the job's rolls from that GRN added
together (a GRN sent to two dyers is two rows; rolls with no GRN share one row).
Rows run GRN by GRN, newest first. Loss % = (sent − received) ÷ sent, shown once
every roll of the GRN on that job is back (job completed or each roll's expected
return received). "Loss check" flags a loss over the job's allowed
shrinkage. On time / late / overdue use the same rule as Vendor Performance.
Vendor average turnaround and vendor on-time % cover the filtered period.

### Fabric mapping

**Allocated to order** = fabric issued from the lot for cutting, stitching or
sampling against that order and style. Issues for dyeing do not allocate.
**Container** comes from the cutting challan, else the same rule as the Style &
Container Summary. **Pending allocation** = the lots' metres held anywhere but the
cutting floor (one "Unallocated" row per GRN). Rows are per GRN and order/style;
the least advanced lot sets the status. Status: Dispatched (a dispatched
dispatch for that order, style and container), Loaded (only a pending one),
Allocated / Partially allocated (lot fully / not fully issued).

## Known data issue (demo database)

Job work return DR-002 (roll E2E-R2) booked 254 m back into MAIN STORE but never
released the 260 m from AT DYEING VENDOR, so the ledger still holds 260 m at the
dyer. The new reports, and the existing Stock Details screen, show it there.
