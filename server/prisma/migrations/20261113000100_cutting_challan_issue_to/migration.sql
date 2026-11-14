-- ===========================================================================
--  CUTTING CHALLAN: ISSUE TO
-- ===========================================================================
--
--  Who the challan's material is to be issued to - the cutting contractor or
--  master. Optional, and blank on every challan raised before it existed.
-- ===========================================================================

ALTER TABLE "cutting_challans" ADD COLUMN "issue_to_name" VARCHAR(120);
