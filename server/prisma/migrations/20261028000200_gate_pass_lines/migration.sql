-- ===========================================================================
--  ONE GATE PASS FOR A LORRY THAT BRINGS SEVERAL LINES
-- ===========================================================================
--
--  A vendor's lorry often brings several lines of one PO at once - fabric,
--  handles and buttons - and the gate writes one pass for it, and the store
--  one GRN. A pass could only name one document, so the delivery had to be
--  split into a pass per line.
--
--  The pass's own columns stay line 1: nothing that reads them changes, and no
--  existing row moves. Each further line a delivery is allocated to is a row
--  of `gate_pass_lines`, carrying the same quantities and held to the same
--  rules as line 1.
-- ===========================================================================

CREATE TABLE "gate_pass_lines" (
    "id" UUID NOT NULL,
    "gate_pass_id" UUID NOT NULL,
    "line_no" INTEGER NOT NULL,
    "linked_doc_no" VARCHAR(40) NOT NULL,
    "purchase_order_id" UUID,
    "dye_issue_id" UUID,
    "item" VARCHAR(80) NOT NULL,
    "qty" DECIMAL(18,4) NOT NULL,
    "uom" VARCHAR(20) NOT NULL,
    "received_qty" DECIMAL(18,4),
    "variation_pct" DECIMAL(9,6) NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "gate_pass_lines_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "gate_pass_lines_purchase_order_id_idx" ON "gate_pass_lines"("purchase_order_id");
CREATE INDEX "gate_pass_lines_dye_issue_id_idx" ON "gate_pass_lines"("dye_issue_id");
CREATE UNIQUE INDEX "gate_pass_lines_gate_pass_id_line_no_key" ON "gate_pass_lines"("gate_pass_id", "line_no");

ALTER TABLE "gate_pass_lines" ADD CONSTRAINT "gate_pass_lines_gate_pass_id_fkey" FOREIGN KEY ("gate_pass_id") REFERENCES "gate_passes"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "gate_pass_lines" ADD CONSTRAINT "gate_pass_lines_purchase_order_id_fkey" FOREIGN KEY ("purchase_order_id") REFERENCES "purchase_orders"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "gate_pass_lines" ADD CONSTRAINT "gate_pass_lines_dye_issue_id_fkey" FOREIGN KEY ("dye_issue_id") REFERENCES "dye_issues"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- The rules line 1 is held to, stated for every further line.
ALTER TABLE "gate_pass_lines"
  ADD CONSTRAINT "gate_pass_lines_line_no_after_first" CHECK ("line_no" >= 2),
  ADD CONSTRAINT "gate_pass_lines_qty_positive" CHECK ("qty" > 0),
  ADD CONSTRAINT "gate_pass_lines_received_non_negative" CHECK ("received_qty" IS NULL OR "received_qty" >= 0),
  ADD CONSTRAINT "gate_pass_lines_variation_is_the_formula"
    CHECK (
      ("received_qty" IS NULL AND "variation_pct" = 0)
      OR abs("variation_pct" - (("qty" - "received_qty") / "qty")) <= 0.000001
    );
