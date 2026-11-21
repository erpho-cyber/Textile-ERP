-- ===========================================================================
--  CUT PIECES RECEIPT: PIECES CUT PER ROLL
-- ===========================================================================
--
--  The cutting master states how many pieces each roll gave; consumed is
--  then pieces x the style's average fabric per piece. Null on older rolls,
--  whose consumed was typed.
-- ===========================================================================

ALTER TABLE "cut_pieces_receipts" ADD COLUMN "pcs_cut" DECIMAL(18,4);
ALTER TABLE "cut_pieces_receipt_rolls" ADD COLUMN "pcs_cut" DECIMAL(18,4);
