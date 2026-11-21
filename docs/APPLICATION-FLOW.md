# Application Flow

How work moves through the system, from a master record to the last document
the application will ever write.

Everything here is read out of the code, not out of a design deck. Where a
diagram states a rule, the file that enforces it is named beside it — so a
diagram that drifts from the application can be caught by opening one file.

**The pipeline this document draws in detail ends at Cutting Issue.** Since it
was written, production has been opened after it: Stitching and Hourly
Monitoring ([PRODUCTION-PHASE-2-NOTES.md](PRODUCTION-PHASE-2-NOTES.md)),
**Inline QC beside stitching** ([INLINE-QC-NOTES.md](INLINE-QC-NOTES.md)),
Ironing ([IRONING-NOTES.md](IRONING-NOTES.md)), External QC with the
Alteration Unit ([PHASE-4-EXTERNAL-QC-NOTES.md](PHASE-4-EXTERNAL-QC-NOTES.md)),
and Phase 5: the final QC sheets, Spot Rectification & Scrap, and the
Reconciliation Report. They are summarised at the foot of §2. Needle Checking,
Packing and Dispatch follow External QC
([PHASE-6-PACKING-DISPATCH-NOTES.md](PHASE-6-PACKING-DISPATCH-NOTES.md)).

- [1. Entry](#1-entry)
- [2. The pipeline](#2-the-pipeline)
- [3. Where the flow branches](#3-where-the-flow-branches)
- [4. The approval state machine](#4-the-approval-state-machine)
- [5. How stock moves](#5-how-stock-moves)
- [6. The eleven gates on a Cutting Issue](#6-the-eleven-gates-on-a-cutting-issue)
- [7. Screen, route, permission](#7-screen-route-permission)
- [8. The flows that cross every module](#8-the-flows-that-cross-every-module)

---

## 1. Entry

```
   Login  ──►  JWT + refresh session  ──►  Dashboard
   (auth.service.js)                          attention
                                              approvals
                                              the pipeline
                                                  │
                                                  ▼
                                     sidebar filtered by permission

   (The forced first password change is retired: no account is sent to
    /change-password at sign-in. The screen stays, for a person who
    chooses to change theirs.)
                                     (config/navigation.js)
```

Hiding a link is a convenience, never a control. `authenticate` re-reads the
user's roles from the database on **every** request, and `can()` checks the
same permission code again on the route — so a role change, a logout or a
disabled account takes effect on the next call, not at token expiry.

---

## 2. The pipeline

```
              ┌──────────────────────────── MASTERS ────────────────────────────┐
              │ List Masters · Buyers · Vendors · Employees · Styles + BOM      │
              │ Excess Rules  — every tolerance, as data                        │
              │ Tolerances    — dated per-category order/receipt limits (C2)    │
              └───────────────────────────────┬────────────────────────────────┘
                                              │  Head Office owns these
                                              ▼
   ┌─────────────────┐  excess above rule?  ┌──────────────────┐
   │  BUYER ORDER    │────────────────────► │ EXCESS APPROVAL  │──► Director
   │  Merchandising  │                      └────────┬─────────┘
   └────────┬────────┘                               │
            │        only an APPROVED excess raises the ceiling.
            │        A requested one buys the planner nothing.
            ▼                                        ▼
   ┌──────────────────────────────────────────────────────────┐
   │  PLANNING                                                │  Merch. & Planning
   │  plannedQty ≤ orderQty × (1 + APPROVED excess)           │  Planning GM
   │  lines: order allocation · unit · cutting pieces ·       │
   │         deliverable size · container                     │
   └────────────────────────────┬─────────────────────────────┘
                                │  submitted → Director approves
                                ▼
   ┌─────────────────┐        ┌─────────────────────────┐
   │ VENDOR QUOTATION│───────►│ QUOTATION AUTHORISATION │──► Director
   │ amount = qty×rate│        └────────────┬───────────┘
   │ (server-derived) │                     │
   └─────────────────┘                      ▼
   ┌──────────────────────────────────────────────────────────┐
   │  PURCHASE ORDER          per-vendor numbering            │  Store & Cutting Mgr
   │  mode: AS_PER_STYLE | BULK                        (C1)   │
   │  ceilings: the style requirement, and the category       │
   │            order tolerance — both checked on write and   │
   │            again at approval, because either can move    │
   │  the two tolerances are FROZEN onto the row       (C2)   │
   └───────────────────────────┬──────────────────────────────┘
                               │  Director approves ──► printable PO
                               ▼
   ┌─────────────────┐       ┌────────────────────────────────────────┐
   │  GATE PASS      │──────►│  GRN                                   │
   │  inward/outward │       │  cumulative receipts vs FROZEN receipt │
   │  variation      │       │  tolerance — three 1% deliveries       │
   │  clearing IS    │       │  against a 2% limit are caught         │
   │  its approval   │       │  born POSTED: no draft GRN exists      │
   │                 │       │  one bill = one GRN, any number of     │
   │                 │       │  items (PO lines) of one vendor        │
   │                 │       │  allocating against a PO posts it      │
   └─────────────────┘       └───────────────┬────────────────────────┘
                                             │  one transaction
                                             ▼
                      ┌──────────────────────────────────────────┐
                      │  FABRIC ROLL   +   STOCK LEDGER (IN)     │
                      │  the ledger is append-only and is the    │
                      │  source of truth; balances are re-derived│
                      └──────────────────────┬───────────────────┘
                                             ▼
                      ┌──────────────────────────────────────────┐
                      │  INVENTORY   Stock · Ledger · Rolls      │
                      └──────────────────────┬───────────────────┘
                                             ▼
                      ┌──────────────────────────────────────────┐
                      │  FABRIC ISSUE     mobile-first, by roll  │
                      │  availability checked at two levels      │
                      └────────┬────────────────────┬────────────┘
                               │                    │
              to a JOB WORKER  │                    │  to the CUTTING FLOOR
       (authorised by the C3   │                    │  (purpose Cutting: OUT of
        job work order)        │                    │   MAIN STORE, IN at the floor)
                               ▼                    │
   ┌────────────────────────────────────────────┐   │
   │  JOB WORK ORDER          (dye_issues)      │   │
   │  DYEING · PRINTING · WASHING · FINISHING   │   │
   │  approved BEFORE fabric moves        (C3)  │   │
   │  stock is a TRANSFER, not a disappearance: │   │
   │      OUT of MAIN STORE → IN at the vendor  │   │
   └───────────────────┬────────────────────────┘   │
                       │  the lot returns           │
                       ▼                            │
   ┌────────────────────────────────────────────┐   │
   │  RETURN / RECEIPT                          │   │
   │  shrinkage = issued − returned, judged     │   │
   │  against the dated ShrinkageRule for this  │   │
   │  process and vendor                        │   │
   │  a shortfall beyond tolerance REFUSES the  │   │
   │  posting; it is not recorded with a flag   │   │
   └───────────────────┬────────────────────────┘   │
                       ▼                            │
              within standard?                      │
        ┌──────────────┴───────────────┐            │
     yes│                              │no    (C4)  │
        │                              ▼            │
        │           ┌──────────────────────────┐    │
        │           │  FABRIC SCRUTINY         │    │
        │           │  QC records the findings │    │
        │           │  defect lines by category│    │
        │           │  the DIRECTOR decides:   │    │
        │           │   ACCEPT · REWORK · REJECT│   │
        │           │  then the report LOCKS   │    │
        │           └──┬─────────┬─────────┬───┘    │
        │       ACCEPT │  REWORK │  REJECT │        │
        │              │         │         ■ stops  │
        │              │         └──► to Job Work   │
        ▼              ▼                            │
   ┌────────────────────────────────────────────┐   │
   │  PLAN APPROVAL              versioned (C7) │   │
   │  lines: CUTTING · STITCHING · SHIPPING     │   │
   │  rejected ──► RECTIFICATION ──► version n+1│   │
   │  approving v2 demotes v1 in the SAME       │   │
   │  transaction; approved versions are        │   │
   │  immutable and demoted ones stay readable  │   │
   │  read by the Cutting Issue, gates 3 to 5   │   │
   └───────────────────┬────────────────────────┘   │
                       ▼                            │
   ┌────────────────────────────────────────────┐   │
   │  CUT PIECES RECEIPT     pieces counted in  │◄──┘
   │  good pieces, rejected pieces and handles  │
   │  from a named cutting master               │
   │  each roll entered names its posted fabric │
   │  issue and has to balance (C6):            │
   │    issued = consumed + remainder +         │
   │      remnants + wastage + fabric damage    │
   │  posting appends to the ledger:            │
   │    OUT of CUTTING FLOOR  full issued qty   │
   │    IN to MAIN STORE      the remainder     │
   │    IN to REMNANT STORE   the end-bits      │
   └───────────────────┬────────────────────────┘
                       ▼
   ┌──────────────────────────────────────────────────────────────┐
   │  CUTTING ISSUE       eleven gates, every one of them run     │
   │  sends received pieces to a stitching unit; moves no cloth   │
   │  needs a posted fabric issue for the same order              │
   │  then the document is permanently locked                     │
   └──────────────────────────────┬───────────────────────────────┘
                                  ▼
   ┌──────────────────────────────────────────────────────────────┐
   │  STITCHING  (per unit)            INLINE QC  (beside it)     │
   │  Stitching Record, per day        a checker walks the line:  │
   │  Hourly Monitoring, per tailor    Size or Workmanship check  │
   │  never more than was cut          on one tailor's work;      │
   │  for the unit                     each defect goes to the    │
   │                                   Inform To supervisor's     │
   │                                   ACTION NEEDED list, and    │
   │                                   only they mark it RESOLVED │
   │                                   moves no pieces            │
   └──────────────────────────────┬───────────────────────────────┘
                                  ▼
          IRONING  ──►  EXTERNAL QC  ──►  ALTERATION UNIT / REJECTED
                        26-defect inspection grid
                        on the entry; Pcs Offered
                        is the inspection qty
                                  ▼
   ┌──────────────────────────────────────────────────────────────┐
   │  QUALITY                                          QC desk    │
   │  Internal Quality Check   finishing and trimming, by hour    │
   │  Finished Checker         defects by type, 17 columns        │
   │  Spot Rectification & Scrap   fixed, sold online or scrapped │
   │  not approvable: Status and Authorised By are recorded,      │
   │  not routed through the approval engine                      │
   └──────────────────────────────┬───────────────────────────────┘
                                  ▼
   ┌──────────────────────────────────────────────────────────────┐
   │  RECONCILIATION REPORT                    Merchandising/GM   │
   │  counts read LIVE from cutting, stitching, the Alteration    │
   │  Unit, scrap, the Rejected Register and External QC          │
   │  Passed External QC stands in for Packed Pcs until Packing   │
   └──────────────────────────────┬───────────────────────────────┘
                                  ▼
                              ■  END OF SCOPE
                     (Packing · Needle Checking · Dispatch)
```

Inline QC draws on the same thing stitching does: the cutting posted to the
tailor's unit (`inlineQc.service.js`, which reuses the stitching order list).
It neither waits for a stitching record nor feeds ironing. The rules are in
`domain/inlineQc.js`; the stages after it are in their phase notes.

The five Phase 5 sheets share one register engine
(`client/src/config/registers.jsx` drives one screen,
`pages/quality/RegisterPage.jsx`). Every Formula column from the workbook is
worked out on the server and held again by a CHECK constraint, so a total
cannot be typed in.

---

## 3. Where the flow branches

Every branch below is a real conditional in a service, not a convention.

| Branch | Decided by | If yes | If no |
|---|---|---|---|
| Order excess exceeds the resolved rule | `excess.service.js` | Excess approval workflow; the Director decides | The order proceeds at the standing tolerance |
| Plan allots more than the order permits | `planning.service.js` | Refused on write **and** again at approval | Plan proceeds to approval |
| PO quantity exceeds the style requirement or category order tolerance | `purchaseOrder.service.js` | Refused, or held for authorised excess | PO proceeds to approval |
| Cumulative receipts exceed the frozen receipt tolerance | `grn.service.js` | Refused; the breach must be acknowledged explicitly | GRN posts, stock exists |
| Fabric issue goes to a job worker or to cutting | `fabricIssue.service.js` | Job worker: transfer to the vendor location, needs an approved job work order | Cutting: OUT of the store and IN at the cutting floor; no challan line is needed |
| Cut Pieces Receipt carries fabric | `cutPiecesReceipt.service.js` | Each roll entered must name a posted fabric issue for the same order and balance; the fabric comes off the cutting floor | Saved with pieces only; nothing leaves the cutting floor |
| Job work return is outside the process/vendor shrinkage rule | `jobWork.service.js` | `requiresScrutiny` — a Fabric Scrutiny Report is demanded (C4) | `FABRIC_PROCESS_COMPLETE` passes as *no scrutiny was required* |
| Scrutiny decision | The Director, on `finalise()` | ACCEPT → onward · REWORK → back to job work · REJECT → stops | — |
| Plan approval rejected | `planApproval.service.js` | RECTIFICATION raises a numbered successor version | The approved version becomes current, and locks |
| Cutting challan line still short *(only where an old link or API caller quotes one)* | `recomputeFulfilment()` | Stays open for the next issue | COMPLETED, or explicitly closed short |
| Any of the eleven cutting gates fails | `cuttingIssue.service.js` | Posting refused; **every** failure is reported at once | Posted, pieces go to stitching, permanent lock |

---

## 4. The approval state machine

One transition table, one `transition()` function — the only code in the
application permitted to write `workflowState` — and eleven document types
registered against it (`services/approvalEngine.js`): buyer order, planning,
vendor quotation, purchase order, gate pass, GRN, job work order, cutting
challan, fabric scrutiny, plan approval and cutting issue.

```
  DRAFT ──► SUBMITTED ──► PENDING_APPROVAL ──► APPROVED ──► POSTED ──► COMPLETED ■
    ▲           │                 │                │                       ▲
    │           └──► DRAFT        │                └──► COMPLETED ─────────┘
    │                             │
    │                             ├──► REJECTED ──► DRAFT ────────► (round again)
    │                             │        │
    │                             │        └──► RECTIFICATION ──► RESUBMITTED ──┐
    │                             │                                             │
    └─────────────────────────────┴──────── PENDING_APPROVAL ◄──────────────────┘

  every non-terminal state ──► CANCELLED ■
```

Three things this shape is deliberately saying:

- **SUBMITTED and PENDING_APPROVAL are different facts.** A document can be
  handed in before the person who must decide it has it in front of them. The
  difference between "sent" and "on the approver's desk" is the difference
  between chasing the sender and chasing the approver.
- **RECTIFICATION is a state, not a gap.** A rejected document being corrected
  is not "pending again". Recording the correction lets a screen show that a
  plan is on its third attempt — and a third attempt is not the same risk as a
  first.
- **APPROVED never returns to DRAFT.** Approval is the point at which other
  people start acting on the document; quietly returning it to a draft would
  leave those actions standing on nothing. Undoing goes through a named
  mechanism instead: `reopen()` on a purchase order (refused once a gate pass
  or GRN exists), `amend()` on a scrutiny (keeps a before/after set),
  `rectify()` on a plan approval (raises a version; the old one locks).

Each type walks its own subset, which is what a progress bar is drawn from:

| Document | Lifecycle |
|---|---|
| Buyer order | DRAFT → SUBMITTED → PENDING_APPROVAL → APPROVED → COMPLETED |
| Planning · Vendor quotation · Plan approval | DRAFT → SUBMITTED → PENDING_APPROVAL → APPROVED |
| Purchase order | DRAFT → SUBMITTED → PENDING_APPROVAL → APPROVED → COMPLETED |
| Gate pass | SUBMITTED → APPROVED *(clearing it **is** its approval)* |
| GRN | DRAFT → POSTED *(there is no draft GRN between goods arriving and stock existing)* |
| Job work order | DRAFT → … → APPROVED → POSTED → COMPLETED |
| Cutting challan | DRAFT → … → APPROVED → COMPLETED |
| Fabric scrutiny | DRAFT → APPROVED *(the decision itself is ACCEPT/REWORK/REJECT, set by `finalise()`)* |
| Cutting issue | DRAFT → SUBMITTED → PENDING_APPROVAL → APPROVED → POSTED — all in one transaction |

---

## 5. How stock moves

`stock_ledger` is append-only and is the source of truth. `stock_balances`
holds the same numbers, but nothing in this application increments a balance in
place: every one is recomputed by aggregating the ledger, inside the same
transaction as the movement that changed it.

```
        DOCUMENT                     LEDGER                        WHERE

  GRN posted            ─────►  IN   qty_in                 MAIN STORE
                                     + a FabricRoll per roll

  Fabric Issue          ─────►  OUT  from MAIN STORE
    ...to a job worker  ─────►  IN   at the vendor location  (a transfer:
                                                              the company still
                                                              owns the cloth)
    ...to cutting       ─────►  IN   at CUTTING FLOOR

  Job work return       ─────►  OUT  the full issued qty     vendor location
                        ─────►  IN   what actually came back MAIN STORE
                                     the gap between the two IS the shrinkage

  Cut Pieces Receipt    ─────►  OUT  the full issued qty     CUTTING FLOOR
    (per roll entered)  ─────►  IN   the remainder,          MAIN STORE
                                     on the SAME roll
                        ─────►  IN   the end-bits,           REMNANT STORE
                                     as a short roll of their own

  Cutting Issue posted           no movement: pieces go to stitching
```

Two rules hold this together:

- **`postMovement()` is the only way stock changes**, and it refuses an OUT
  larger than the balance available *at that location*. That is why fabric at a
  dye house counts towards total on-hand and is still not issuable from the
  store.
- **Wastage is typed, never inferred.** Each roll on a Cut Pieces Receipt must
  satisfy `issued = consumed + remainder + remnants + wastage + fabric damage`.
  Deriving wastage as the leftover would make the identity true by construction
  and check nothing.

`POST /api/inventory/stock/reconcile` rebuilds every balance from the
movements; `?dryRun=true` reports the differences without writing.

> **Known gap: fabric on a Cut Pieces Receipt is optional.** A receipt can be
> saved with pieces and no fabric issue or roll. Nothing then comes off the
> cutting floor, so that balance stays high. Gate 7 on the Cutting Issue still
> asks for a posted fabric issue, but it does not look at what the receipt
> recorded.
>
> **Cutting done before go-live.** Enter it as a pieces-only Cut Pieces
> Receipt (order, style and pieces, but no rolls). The Fabric Issue Register
> spreads those pieces across that order and style's fabric issues to cutting,
> weighted by the fabric each one issued, so Cutting Actual and Avg. Actual
> fill in. A receipt that names a cutting challan is spread over that
> challan's issues instead.
>
> A Cutting Issue drafted before fabric moved to the receipt, with fabric figures
> already on it, still posts them through the same ledger legs.

---

## 6. The eleven gates on a Cutting Issue

`verify()` runs all eleven, always, and returns each with a pass or a fail and a
sentence saying why. It does not stop at the first failure: a supervisor on the
cutting floor should be told everything that is wrong in one go, not sent round
the loop eleven times. `post()` re-runs the whole set **inside** the transaction,
so the preview and the posting cannot disagree.

| # | Code | What it refuses |
|---|---|---|
| 1 | `ORDER_EXISTS` | A challan against no order |
| 2 | `ORDER_VALID` | An order that is cancelled or already completed |
| 3 | `PLANNING_EXISTS` | Cutting with no plan for this order and container |
| 4 | `PLAN_APPROVAL_EXISTS` | A plan nobody ever submitted for approval |
| 5 | `APPROVAL_IS_APPROVED` | An approval that is not approved, or not the current version |
| 6 | `FABRIC_PROCESS_COMPLETE` | Cutting fabric still out at a dyer or printer; or a scrutiny that was required and is missing (`SCRUTINY_REQUIRED_MISSING`) |
| 7 | `STOCK_AVAILABLE` | No fabric issue named, one not yet posted, or one issued for a different order |
| 8 | `WITHIN_PERMITTED_QTY` | Cutting more than the approved plan permits |
| 9 | `EXCESS_AUTHORISED` | Exceeding 8 without an authorisation from the excess engine |
| 10 | `REMAINDER_RECONCILES` | Fabric figures on the challan that do not balance (C6). A challan with none passes: its cloth is accounted for on the Cut Pieces Receipt |
| 11 | `PIECES_CHECKED` | Sending more than the good pieces counted in on Cut Pieces Receipts, less defective pieces and what earlier challans sent |

**Why this document is verified this hard:** it releases cut pieces to a
stitching unit, and it is immutable the moment it is posted. So it is verified
hard *before* posting, against the order, the plan, the fabric issue and the
pieces actually received.

---

## 7. Screen, route, permission

| Stage | Screen | Route | Permission |
|---|---|---|---|
| Masters | Buyers · Vendors · Employees · Styles & BOM · List Masters | `/masters/*` | `BUYER.VIEW` … `MASTER_LIST.VIEW` |
| Masters | Excess Rules · Tolerances | `/masters/excess-rules`, `/masters/tolerances` | `MASTER_LIST.VIEW` |
| Order | Buyer Orders | `/orders` | `BUYER_ORDER.VIEW` |
| Planning | Planning | `/planning` | `PLANNING.VIEW` |
| Procurement | Vendor Quotations | `/quotations` | `VENDOR_QUOTATION.VIEW` |
| Procurement | Purchase Orders | `/purchase-orders` | `PURCHASE_ORDER.VIEW` |
| Procurement | Approvals (cross-module queue) | `/approvals` | `APPROVAL_QUEUE.VIEW`, or `PLAN_APPROVAL.VIEW` for the plan approvals alone |
| Stores | Gate Pass · GRN | `/gate-passes`, `/grns` | `GATE_PASS.VIEW`, `GRN.VIEW` |
| Stores | Inventory · Stock Ledger · Fabric Rolls | `/inventory/*` | `INVENTORY.VIEW`, `STOCK_LEDGER.VIEW`, `FABRIC_ROLL.VIEW` |
| Stores | Fabric Issue | `/fabric-issues` | `FABRIC_ISSUE.VIEW` |
| Processing | Dyeing · Printing *(one register, two doors: `?process=`)* | `/job-works` | `DYE_ISSUE.VIEW`, `PRINTING.VIEW` |
| Processing | Fabric Scrutiny | `/scrutinies` | `FABRIC_SCRUTINY.VIEW` |
| Planning Approval | Plan Approval | `/plan-approvals` | `PLAN_APPROVAL.VIEW` |
| Cutting | Cut Pieces Receipt | `/cut-pieces-receipts` | `CUT_PIECES_RECEIPT.VIEW` |
| Cutting | Cutting Challan *(API only: no longer raised, no screen)* | `/api/cutting-challans` | `CUTTING_CHALLAN.VIEW` — **see the note below** |
| Cutting | Cutting Issue | `/cutting-issues` | `CUTTING_ISSUE.VIEW`; posting needs `CUTTING_ISSUE.APPROVE` |
| Stitching | Stitching Record · Hourly Monitoring | `/stitching`, `/stitching/hourly` | `STITCHING_RECORD.VIEW`, `HOURLY_MONITORING.VIEW` |
| Stitching | Inline QC · QC Action Needed | `/inline-qc`, `/inline-qc/actions` | `INLINE_QC.VIEW`; recording needs `INLINE_QC.CREATE`; being named in Inform To needs `INLINE_QC.RESOLVE`, and only the person named marks a defect Resolved |
| Finishing | Ironing · External QC · Alteration Unit · Rejected Register | `/ironing`, `/external-qc`, `/alteration`, `/rejected-register` | `IRONING.VIEW`, `EXTERNAL_QC.VIEW`, `ALTERATION.VIEW`, `REJECTED_REGISTER.VIEW` |
| Quality | Internal Quality Check · Finished Checker · Spot Rectification & Scrap | `/internal-quality-checks`, `/finished-checker-records`, `/spot-rectifications` | `INTERNAL_QUALITY_CHECK.VIEW`, `FINISHED_CHECKER.VIEW`, `SPOT_RECTIFICATION.VIEW` |
| Reconciliation | Reconciliation Report | `/reconciliation-reports` | `RECONCILIATION_REPORT.VIEW`; owned by Merchandising & Planning, read by the Director |
| Everywhere | Reports (twenty-six) · Vendor Performance | `/reports`, `/vendor-performance` | `REPORT.VIEW`, then each report's own permission |
| Everywhere | Print | `/print/:kind/:id` | the source document's |
| Admin | Users · Roles · Audit | `/admin/*` | `USER.VIEW`, `ROLE.VIEW`, `AUDIT.VIEW` |

> **Closed — two permissions the routes demanded and the seeder never issued.**
>
> 1. **`CUTTING_CHALLAN` was absent from `MODULES`.** Eleven cutting-challan
>    routes demanded `CUTTING_CHALLAN.VIEW / CREATE / EDIT / DELETE / APPROVE`
>    and none of those rows existed, so no role pattern could match them — not
>    even the Director's `*.APPROVE`, which matches permissions that *exist*.
> 2. **`DYE_ISSUE` was absent from `APPROVABLE`.** The job work order is
>    registered with the approval engine and its routes demand
>    `DYE_ISSUE.APPROVE`, which was never generated. The Director could not
>    approve a job work order.
>
> In both cases only ADMIN got through, because `authenticate.js`
> short-circuits `has()` for that role — the same lockout the file's own
> comment describes for `CUTTING_ISSUE.APPROVE`.
>
> Both are fixed in `prisma/seed/data/rbac.js`: `CUTTING_CHALLAN` added to
> `MODULES`, `CUTTING_CHALLAN` and `DYE_ISSUE` added to `APPROVABLE`, and the
> challan granted to the role that raises it (Store & Cutting Manager) and the
> roles that read it (Merchandising & Planning, Planning GM). Approving a
> challan stays the Director's, like every other authorisation — and
> `assertNotSelfApproval` would refuse a raiser who tried to approve their own.
>
> **The class of bug is now guarded, not just the two instances.**
> `test/rbac.rules.test.js` parses every `can()` and `canAll()` in every route
> file and fails if any code they demand is one the seeder never issues. It
> needs no database, and it asserts a floor on the number of codes it found so
> that a broken parse cannot pass by checking nothing.

---

## 8. The flows that cross every module

These are not stages. They read or write across all of them.

```
  APPROVAL QUEUE   every document awaiting a decision, in one list, across
                   eleven document types — built from `workflowState`, so a
                   module cannot fail to appear by forgetting to register

  REPORTS (14)     one per implemented module, filtered by permission before
                   the catalogue is even sent, CSV export of the whole result

  PRINT (6)        purchase order · gate pass · GRN · purchase invoice ·
                   job work · cutting issue

  AUDIT            ApprovalHistory + DocumentAmendment. `transition()` writes
                   the trail itself, on every transition, so the trail cannot
                   be skipped by a module that forgot

  STAGE TIMING     `document_stage_events`, a view over that same trail.
                   The admin screen has been removed; the
                   `/workflow/stage-durations` endpoint remains

  EXCESS ENGINE    every tolerance is a row, resolved narrowest-scope-first:
                       order → buyer → item category → document type → global
                   `resolveRule()` REFUSES rather than falling back to a
                   hardcoded default — no match means the configuration is
                   wrong, and that is worth saying out loud
```

---

See also: [USE-CASE-DIAGRAM.md](USE-CASE-DIAGRAM.md) for who does each of
these, [BUSINESS-CONTROLS.md](BUSINESS-CONTROLS.md) for the twelve things the
system must prevent and where each is enforced, and
[EXCEL-RECONCILIATION.md](EXCEL-RECONCILIATION.md) for the workbook column
behind every field.
