-- ===========================================================================
--  RETIRE ACCESSORY VARIETY - WITHOUT DELETING IT
-- ===========================================================================
--
--  The variety ("4-hole horn 18L" under Button) is no longer entered or read.
--  Nothing recorded is deleted: the accessory_type columns on the Style BOM,
--  the cost sheet, the material plan, the vendor quotation, the PO and the
--  stock item keep their values, and the AccessoryVariety list stays in the
--  List Master. The schema keeps the columns as retired fields, so a future
--  `migrate dev` does not read them as drift and generate a DROP.
--
--  The one structural change is the stock item's identity, which loses the
--  variety. If two stock items differ ONLY by variety they cannot share the
--  narrower identity, and their balances cannot be merged here, so the old
--  identity index is left in place and the clash is reported. Merge or recode
--  those items (a different colour, size or sub-category), and a later
--  migration can narrow the index then.
-- ===========================================================================

DO $$
DECLARE
  clash TEXT;
BEGIN
  SELECT string_agg(codes, '; ')
    INTO clash
    FROM (
      SELECT string_agg("item_code" || ' (' || COALESCE(NULLIF("accessory_type", ''), '-') || ')', ', ' ORDER BY "item_code") AS codes
        FROM "inventory_items"
       GROUP BY "item_category", "sub_category", "accessories_item", "color_code", "gsm", "count", "uom"
      HAVING COUNT(*) > 1
    ) g;

  IF clash IS NOT NULL THEN
    RAISE NOTICE 'Stock item identity NOT narrowed - these items differ only by accessory variety: %. Merge or recode them first.', clash;
  ELSE
    DROP INDEX "inventory_items_item_category_sub_category_accessories_item_key";
    CREATE UNIQUE INDEX "inventory_items_item_category_sub_category_accessories_item_key"
        ON "inventory_items"("item_category", "sub_category", "accessories_item",
                             "color_code", "gsm", "count", "uom");
  END IF;
END $$;
