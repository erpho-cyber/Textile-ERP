-- ===========================================================================
--  CUTTING CHALLAN: THE PLAN IS OPTIONAL
-- ===========================================================================
--
--  Planning is no longer a precondition anywhere in production: a cutting
--  requirement may be raised before a plan is drawn or approved. A challan
--  that names a plan still has to name an approved one - the service checks
--  that - but one may now name none.
--
--  The foreign key is unchanged (RESTRICT): a plan a challan quotes still
--  cannot be deleted from under it.
-- ===========================================================================

ALTER TABLE "cutting_challans" ALTER COLUMN "planning_id" DROP NOT NULL;
