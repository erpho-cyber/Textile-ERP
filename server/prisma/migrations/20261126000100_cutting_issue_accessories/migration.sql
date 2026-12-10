-- ===========================================================================
--  CUTTING ISSUE - ACCESSORIES SENT WITH THE CUT PIECES
-- ===========================================================================
--
--  Thread, labels and other trims that go to the stitching unit with the cut
--  pieces (e.g. Thread 3 Ply 1000 Mtr - 4 Box; Organic cotton label - 1150
--  Pcs). Stored as [{ item, description, qty, uom }] and printed on the
--  challan. Information only: no stock movement is posted for them.

ALTER TABLE "cutting_issues"
  ADD COLUMN "accessories" JSONB NOT NULL DEFAULT '[]'::jsonb;
