-- ===========================================================================
--  EXTERNAL QC: STITCHING UNIT
-- ===========================================================================
--
--  The stitching unit whose pieces an inspection was offered (L_StitchingUnit),
--  so External QC results can be compared unit by unit. Required on every new
--  entry by the service; blank on every entry made before it existed.
-- ===========================================================================

ALTER TABLE "external_qc_entries" ADD COLUMN "stitching_unit" VARCHAR(80);

CREATE INDEX "external_qc_entries_stitching_unit_idx" ON "external_qc_entries"("stitching_unit");
