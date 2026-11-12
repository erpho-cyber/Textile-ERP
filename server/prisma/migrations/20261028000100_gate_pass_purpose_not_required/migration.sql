-- ===========================================================================
--  A GATE PASS NO LONGER NEEDS A PURPOSE TO BE ALLOCATED
-- ===========================================================================
--
--  Allocating an inward pass from its detail page sends only the document, so
--  a pass raised at the gate with no purpose was refused by
--  `gate_passes_allocation_is_complete` the moment it was matched to a PO.
--  What the goods are for is decided in inventory, not at the gate.
--
--  Only purpose leaves the rule. Item, quantity and UOM are still copied from
--  the document and still required together with it.
--
--  To bring the requirement back, re-run the CHECK in
--  20260902000200_inward_gate_pass_is_allocated_later.
-- ===========================================================================

ALTER TABLE "gate_passes" DROP CONSTRAINT "gate_passes_allocation_is_complete";
ALTER TABLE "gate_passes"
  ADD CONSTRAINT "gate_passes_allocation_is_complete"
    CHECK (
      "linked_doc_no" IS NULL
      OR ("item" IS NOT NULL AND "qty" IS NOT NULL AND "uom" IS NOT NULL)
    );
