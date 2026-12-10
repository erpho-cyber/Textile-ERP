-- ===========================================================================
--  GRN - THE VENDOR'S INVOICE NUMBER
-- ===========================================================================
--
--  A vendor often sends goods on a bill / delivery challan and the tax invoice
--  under a different number. Bill No stays as it is (required, unique per PO);
--  Invoice No is a separate, optional number receipts are tracked by. It sits
--  on the GRN header (one per delivery) and is copied onto every line.

ALTER TABLE "grn_headers" ADD COLUMN "invoice_no" VARCHAR(60);
ALTER TABLE "grns"        ADD COLUMN "invoice_no" VARCHAR(60);

CREATE INDEX "grn_headers_invoice_no_idx" ON "grn_headers"("invoice_no");
CREATE INDEX "grns_invoice_no_idx"        ON "grns"("invoice_no");
