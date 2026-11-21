# Copy changed by the Hallmark polish (2026-11-12)

Gates 19 (dashes) and 63 (middle dots). Lines rewritten by hand are listed here, before and after. Two mechanical rules ran across client/src as well, and the git diff shows each one:

- A dash standing for an empty value (`—`) is now `-`, which some screens already used.
- A middle dot joining values is now a comma, or a slash between identifiers and in labels (`Order No / Style`).
- Three dots (`...`) are now an ellipsis (`…`).

## client/src/components/mobile.jsx

- before: `' — this is more than that.'`
  after: `', less than you entered.'`

## client/src/components/RankedBars.jsx

- before: `ˋBars run 0–${max}%ˋ`
  after: `ˋBars run from 0 to ${max}%ˋ`
- before: `ˋBars run 0–${max} ${`
  after: `ˋBars run from 0 to ${max} ${`

## client/src/components/DateRangeFilter.jsx

- before: `<span aria-hidden="true">–</span>`
  after: `<span aria-hidden="true">to</span>`

## client/src/pages/admin/audit/ChangeTable.jsx

- before: `— empty —`
  after: `(empty)`

## client/src/pages/admin/audit/EntryDetail.jsx

- before: `deleted — a deletion here`
  after: `deleted. A deletion here`

## client/src/pages/admin/ExcessRules.jsx

- before: `can help — only a smaller quantity.`
  after: `can help, only a smaller quantity.`

## client/src/pages/assistant/AssistantPage.jsx

- before: `Enter to send · Shift+Enter for a new line · Only data you may see is used`
  after: `Enter sends. Shift+Enter adds a new line. Only data you may see is used.`

## client/src/pages/cutting/CuttingChallanPages.jsx

- before: `ˋ${row.challanNo} — cutting challanˋ`
  after: `ˋCutting challan ${row.challanNo}ˋ`
- before: `on the record — say why.`
  after: `on the record, so say why.`

## client/src/pages/cutting/CuttingIssueForm.jsx

- before: `permanent — there is nothing `
  after: `permanent. There is nothing `

## client/src/pages/cutting/CuttingIssuePages.jsx

- before: `approved plan — authorised`
  after: `approved plan, authorised`
- before: `to correct it — the challan`
  after: `to correct it. The challan`
- before: `still a draft — nothing has`
  after: `still a draft. Nothing has`

## client/src/pages/cutting/IssueFabricModal.jsx

- before: `ˋIssue fabric — line ${`
  after: `ˋIssue fabric for line ${`

## client/src/pages/Dashboard.jsx

- before: `{ageLabel(approvals.oldest.ageDays)} — the longest`
  after: `{ageLabel(approvals.oldest.ageDays)}, the longest`

## client/src/pages/inventory/OpeningStockPage.jsx

- before: `posted — {done.rows.length}`
  after: `posted: {done.rows.length}`
- before: `</span> — {r.description}`
  after: `</span> {r.description}`
- before: `purchase order — <strong>this is for`
  after: `purchase order. <strong>This is for`
- before: `looked like a row — each line`
  after: `looked like a row. Each line`
- before: `looked like a row — three columns`
  after: `looked like a row. Three columns`
- before: `cannot be posted — see the Checked column.`
  after: `cannot be posted (see the Checked column).`
- before: `allowed — but it is`
  after: `allowed, but it is`

## client/src/pages/inventory/RollDetail.jsx

- before: `sometimes are not — the sheet`
  after: `sometimes are not, because the sheet`
- before: `the ledger — that only happens`
  after: `the ledger. That only happens`

## client/src/pages/orders/OrderForm.jsx

- before: `"Bill To — from the buyer"`
  after: `"Bill To, from the buyer"`

## client/src/pages/orders/OrderDetail.jsx

- before: `{l.style?.styleNo} {l.colorCode ? ˋ· ${l.colorCode}ˋ : ''}`
  after: `{l.style?.styleNo}{l.colorCode ? ˋ, ${l.colorCode}ˋ : ''}`

## client/src/pages/planning/MaterialPlanPages.jsx

- before: `''} — {s.reason}`
  after: `''}: {s.reason}`
- before: `ˋ${row.planNo} — material planˋ`
  after: `ˋMaterial plan ${row.planNo}ˋ`
- before: `these figures — raise`
  after: `these figures. Raise`

## client/src/pages/planning/PlanApprovalPages.jsx

- before: `ˋ${p.planNo} — ${`
  after: `ˋ${p.planNo}, ${`
- before: `ˋ${a.approvalNo} — version ${a.version}ˋ`
  after: `ˋ${a.approvalNo}, version ${a.version}ˋ`
- before: `ˋRectify ${a.approvalNo} — raise version`
  after: `ˋRectify ${a.approvalNo}: raise version`
- before: `Rectify — raise version`
  after: `Rectify: raise version`
- before: `ˋ} — version {approval.version},`
  after: `ˋ}, version {approval.version},`

## client/src/pages/print/DocumentPrint.jsx

- before: `DRAFT — {doc.printWarning}`
  after: `DRAFT: {doc.printWarning}`
- before: `}) — ${authorisation`
  after: `}), ${authorisation`
- before: `'BREACHED — over`
  after: `'BREACHED: over`
- before: `'Short receipt — the excess`
  after: `'Short receipt: the excess`

## client/src/pages/procurement/GatePassDetail.jsx

- before: `'Over delivery'} —{' '}`
  after: `'Over delivery'}:{' '}`
- before: `ˋ — ${cleared.variationPctDisplay}%`
  after: `ˋ, ${cleared.variationPctDisplay}%`

## client/src/pages/procurement/GatePassForm.jsx

- before: `'Inward — goods coming in'`
  after: `'Inward: goods coming in'`
- before: `'Outward — goods going out'`
  after: `'Outward: goods going out'`
- before: `ˋShort delivery — ${`
  after: `ˋShort delivery: ${`
- before: `ˋOver delivery — ${`
  after: `ˋOver delivery: ${`
- before: `Clear the pass now — the goods`
  after: `Clear the pass now: the goods`
- before: `match the document — ${`
  after: `match the document: ${`

## client/src/pages/procurement/GrnDetail.jsx

- before: `left as it was — it was posted`
  after: `left as it was: it was posted`
- before: `{reversal.reversalNo} —{' '}`
  after: `{reversal.reversalNo}:{' '}`
- before: `not a keystroke — this is`
  after: `not a keystroke: this is`
- before: `moved yet — the stock`
  after: `moved yet. The stock`
- before: `roll(s) — created in`
  after: `roll(s), created in`
- before: `same transaction — the receipt`
  after: `same transaction: the receipt`

## client/src/pages/procurement/GrnList.jsx

- before: `> {'·'} {describeLine`
  after: `>, {describeLine`

## client/src/pages/procurement/GrnReversalDetail.jsx

- before: `'not yet — nothing has moved'`
  after: `'not yet, nothing has moved'`

## client/src/pages/procurement/PurchaseOrderDetail.jsx

- before: `${po.uom} — recorded, not enforced (bulk order)`
  after: `${po.uom}, recorded but not enforced (bulk order)`
- before: `</strong> — {fmtNum(po.orderQty)}`
  after: `</strong>: {fmtNum(po.orderQty)}`

## client/src/pages/procurement/PurchaseOrderForm.jsx

- before: `'As per style — capped`
  after: `'As per style: capped`
- before: `'Bulk — deliberately not capped'`
  after: `'Bulk: deliberately not capped'`
- before: `ˋ${q.quotationNo} — ${q.vendor?.vendorName ?? ''} — ${`
  after: `ˋ${q.quotationNo}, ${q.vendor?.vendorName ?? ''}, ${`
- before: `${preview.nextPoId} — the vendor`
  after: `${preview.nextPoId}, the vendor`
- before: `Bulk is exempt — deliberately, and`
  after: `Bulk is exempt deliberately, and`
- before: `ˋCeiling ${preview.excess.ceilingPct}% — ${`
  after: `ˋCeiling ${preview.excess.ceilingPct}%: ${`

## client/src/pages/production/IssueJobWorkRollsModal.jsx

- before: `ˋIssue fabric — ${job.dyeIssueNo}ˋ`
  after: `ˋIssue fabric for ${job.dyeIssueNo}ˋ`

## client/src/pages/production/JobWorkDetail.jsx

- before: `from Fabric Issue — rolls issued`
  after: `from Fabric Issue. Rolls issued`
- before: `rolls — see belowˋ`
  after: `rolls, listed belowˋ`
- before: `receipt(s) — each writes`
  after: `receipt(s). Each writes`
- before: `booked — ${`
  after: `booked: ${`
- before: `ˋ${r.rollNo} — ${`
  after: `ˋ${r.rollNo}: ${`

## client/src/pages/production/JobWorkForm.jsx

- before: `${preview.nextJobNo} — the ${`
  after: `${preview.nextJobNo}, the ${`
- before: `</strong> — goes to a`
  after: `</strong> goes to a`
- before: `ˋ${i.issueNo} — ${`
  after: `ˋ${i.issueNo}, ${`
- before: `Choose a roll — these come from it.`
  after: `Choose a roll. These come from it.`

## client/src/pages/production/JobWorkList.jsx

- before: `raised — ${saved`
  after: `raised: ${saved`

## client/src/pages/production/ScrutinyPages.jsx

- before: `'Proposed — not yet finalised'`
  after: `'Proposed, not yet finalised'`
- before: `{scrutiny.roll?.rollNo} —{' '}`
  after: `{scrutiny.roll?.rollNo}:{' '}`
- before: `one finding — which roll`
  after: `one finding: which roll`
- before: `the change — so the original`
  after: `the change, so the original`
- before: `moves the roll — an amendment`
  after: `moves the roll: an amendment`

## client/src/pages/quotations/QuotationDetail.jsx

- before: `lowestRate)} — ˋ +`
  after: `lowestRate)}, ˋ +`

## client/src/pages/stitching/IroningPages.jsx

- before: `</strong> · Waiting at ironing`
  after: `</strong>. Waiting at ironing`

## client/src/pages/Login.jsx

- removed: "Access is granted by role. If a screen is missing, your role does not include it - ask the administrator rather than sharing an account." (11.5px at 3.2:1, and helper text the owner keeps off screens)
