# Stock & Cost Analysis

Three reports for the owner, on one screen: **Reports Center → Stock & Cost Analysis**, or **Inventory → Stock & Cost Analysis** (`/cost-analysis`). Each report is also listed in the Reports Center, with CSV export and print.

Code: `server/src/services/reports.cost.js`, `client/src/pages/reports/CostAnalysis.jsx`.

---

## 1. Stock movement statement

**Question:** Where did the stock go in this period, and what is it worth?

One row per item: opening, purchased, other in, issued / consumed, closing, each as quantity and value. With no dates chosen, the period runs from the start of this month to today.

| Column | Meaning |
|---|---|
| Opening | Stock (qty, value) on the ledger before the period starts. |
| Purchased | GRNs, less GRN reversals, plus opening-balance entries dated in the period. |
| Other in | Anything else that added stock, such as remnants or value added by dyeing. |
| Issued / consumed | Stock that left: cut, wasted, issued for sampling, lost to shrinkage. |
| Closing | Opening + purchased + other in − issued. This matches the stock value elsewhere in the system. |
| Cover (days) | How long the closing stock lasts at this period's rate of issue. |

**Transfers are not movements.** Moving fabric from the store to the cutting floor is an OUT and an IN on the same document. The report nets ledger rows document by document, so a transfer counts as zero. A cut pieces receipt counts only what was consumed, wasted or damaged; a remainder returned to the store is not counted as issued. Choose a **Location** to see one location's own ins and outs instead.

---

## 2. Consumption vs costing

**Question:** Did the cutting floor use the fabric we costed, and what did the difference cost us?

One row per order, style and fabric, from posted cut pieces receipts and from older posted cutting issues that carried fabric.

- **Costed / pc** is the gross consumption (wastage allowance included) on the style's **approved** cost sheet.
- **Actual / pc** is (consumed + wastage + fabric damage) ÷ pieces cut, counting both good and rejected pieces.
- **Actual rate** is the FIFO rate the ledger used when the cloth left the cutting floor. If the ledger has no rate, the roll's purchase rate is used.
- **Usage variance** = (actual qty − costed qty) × costed rate. This part is the floor's responsibility.
- **Price variance** = actual qty × (actual rate − costed rate). This part is purchasing's responsibility.
- **Usage variance + price variance = total variance** = actual cost − costed cost.

**Choosing the cost sheet line:** If the sheet has one fabric line, that is the line. If it has several, the fabric's sub-category and colour pick the line, then the sub-category alone. If it is still unclear, the row stays unjudged rather than guessed.

A row is left unjudged, with a reason in **Note**, when the style has no approved cost sheet, no fabric line matches, the line is costed in a different UOM, or the line or the cloth has no rate.

Access needs **COST_SHEET.VIEW**.

---

## 3. Below reorder level

**Question:** What do we need to buy?

The report lists items whose total holding, across all locations, is under their reorder level. Items with a reorder level of 0 are not tracked. Set a reorder level on the item to include it.

| Column | Meaning |
|---|---|
| Free to issue / In process | The holding split between stock that can be issued and stock on the cutting floor or with a dyer, printer or job worker. |
| On order | Unreceived balance of approved, open PO lines for the same item: same item, sub-category, colour, GSM, count and UOM. |
| To order | Reorder level − on hand − on order (never below zero). |
| Use / month, Cover (days) | Issues over the last 90 days, and how long the free stock lasts at that rate. |
| Last purchased / supplier / rate | From the latest GRN. **To order value** is priced at that rate. |
| Status | *Out of stock*, *Order now*, or *Covered by open PO*. |
