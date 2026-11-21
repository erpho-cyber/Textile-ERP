-- ===========================================================================
--  CUTTING ISSUE: THE PLAN APPROVAL IS OPTIONAL
-- ===========================================================================
--
--  A missing or unapproved plan is a warning on the cutting issue, not a
--  block. The service still links an approved version where one exists and
--  still refuses a version the caller names that is not approved.
-- ===========================================================================

ALTER TABLE "cutting_issues" DROP CONSTRAINT IF EXISTS "cutting_issues_needs_plan_approval";
