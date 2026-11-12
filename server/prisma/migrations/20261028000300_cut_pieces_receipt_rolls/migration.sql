-- ===========================================================================
--  CUT PIECES RECEIPT: FABRIC ACCOUNTED FOR ROLL-WISE
-- ===========================================================================
--
--  A lay is spread from several rolls, and the pieces on one receipt are cut
--  from all of them. The receipt could name one fabric issue - one roll - so
--  the cloth of the others had nowhere to be accounted for.
--
--  The receipt's own fabric columns stay roll 1: nothing that reads them
--  changes, and no existing row moves. Each further roll is a row of
--  `cut_pieces_receipt_rolls`, held to the same equation as roll 1:
--
--      issued = consumed + remainder + remnants + wastage + fabric damage
-- ===========================================================================

CREATE TABLE "cut_pieces_receipt_rolls" (
    "id" UUID NOT NULL,
    "receipt_id" UUID NOT NULL,
    "line_no" INTEGER NOT NULL,
    "fabric_issue_id" UUID NOT NULL,
    "fabric_uom" VARCHAR(20) NOT NULL DEFAULT 'Mtrs',
    "issued_qty" DECIMAL(18,4) NOT NULL,
    "consumed_qty" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "remainder_qty" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "remnant_qty" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "wastage_qty" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "fabric_damage_qty" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "remnant_roll_no" VARCHAR(40),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "cut_pieces_receipt_rolls_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "cut_pieces_receipt_rolls_receipt_id_line_no_key" ON "cut_pieces_receipt_rolls"("receipt_id", "line_no");
CREATE UNIQUE INDEX "cut_pieces_receipt_rolls_receipt_id_fabric_issue_id_key" ON "cut_pieces_receipt_rolls"("receipt_id", "fabric_issue_id");
CREATE INDEX "cut_pieces_receipt_rolls_fabric_issue_id_idx" ON "cut_pieces_receipt_rolls"("fabric_issue_id");

ALTER TABLE "cut_pieces_receipt_rolls" ADD CONSTRAINT "cut_pieces_receipt_rolls_receipt_id_fkey" FOREIGN KEY ("receipt_id") REFERENCES "cut_pieces_receipts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "cut_pieces_receipt_rolls" ADD CONSTRAINT "cut_pieces_receipt_rolls_fabric_issue_id_fkey" FOREIGN KEY ("fabric_issue_id") REFERENCES "fabric_issues"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- The rules roll 1 is held to, stated for every further roll.
ALTER TABLE "cut_pieces_receipt_rolls"
  ADD CONSTRAINT "cut_pieces_receipt_rolls_line_no_after_first" CHECK ("line_no" >= 2),
  ADD CONSTRAINT "cut_pieces_receipt_rolls_issued_positive" CHECK ("issued_qty" > 0),
  ADD CONSTRAINT "cut_pieces_receipt_rolls_fabric_non_negative" CHECK (
        "consumed_qty" >= 0 AND "remainder_qty" >= 0 AND "remnant_qty" >= 0
    AND "wastage_qty" >= 0 AND "fabric_damage_qty" >= 0
  ),
  ADD CONSTRAINT "cut_pieces_receipt_rolls_fabric_reconciles" CHECK (
    "issued_qty" = "consumed_qty" + "remainder_qty" + "remnant_qty"
                 + "wastage_qty" + "fabric_damage_qty"
  );
