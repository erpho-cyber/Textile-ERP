-- ===========================================================================
--  CUTTING ISSUE: PIECES CUT FROM SEVERAL FABRIC ISSUES
-- ===========================================================================
--
--  A lot going to stitching is often cut from more than one roll, and so from
--  more than one fabric issue, but a challan could name only one.
--
--  The challan's own fabric_issue_id stays the first: nothing that reads it
--  changes, and no existing row moves. Each further issue is a row here.
-- ===========================================================================

CREATE TABLE "cutting_issue_fabric_issues" (
    "id" UUID NOT NULL,
    "cutting_issue_id" UUID NOT NULL,
    "line_no" INTEGER NOT NULL,
    "fabric_issue_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "cutting_issue_fabric_issues_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "cutting_issue_fabric_issues_cutting_issue_id_line_no_key" ON "cutting_issue_fabric_issues"("cutting_issue_id", "line_no");
CREATE UNIQUE INDEX "cutting_issue_fabric_issues_cutting_issue_id_fabric_issue_id_key" ON "cutting_issue_fabric_issues"("cutting_issue_id", "fabric_issue_id");
CREATE INDEX "cutting_issue_fabric_issues_fabric_issue_id_idx" ON "cutting_issue_fabric_issues"("fabric_issue_id");

ALTER TABLE "cutting_issue_fabric_issues" ADD CONSTRAINT "cutting_issue_fabric_issues_cutting_issue_id_fkey" FOREIGN KEY ("cutting_issue_id") REFERENCES "cutting_issues"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "cutting_issue_fabric_issues" ADD CONSTRAINT "cutting_issue_fabric_issues_fabric_issue_id_fkey" FOREIGN KEY ("fabric_issue_id") REFERENCES "fabric_issues"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "cutting_issue_fabric_issues"
  ADD CONSTRAINT "cutting_issue_fabric_issues_line_no_after_first" CHECK ("line_no" >= 2);
