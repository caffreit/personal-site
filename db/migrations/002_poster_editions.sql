BEGIN;

ALTER TABLE poster_orders ADD CONSTRAINT poster_orders_catalogue_check
  CHECK ((poster_id = 'greek-theogony' AND variant_id IN ('translucent', 'outlines'))
      OR (poster_id = 'transit-theogony' AND variant_id IN ('ring', 'left-to-right')));

-- Remove the original unnamed catalogue check, regardless of its generated name.
DO $$
DECLARE
  old_constraint name;
BEGIN
  SELECT conname INTO STRICT old_constraint
  FROM pg_constraint
  WHERE conrelid = 'poster_orders'::regclass
    AND contype = 'c'
    AND conname <> 'poster_orders_catalogue_check'
    AND pg_get_constraintdef(oid) LIKE '%poster_id%'
    AND pg_get_constraintdef(oid) LIKE '%variant_id%';
  EXECUTE format('ALTER TABLE poster_orders DROP CONSTRAINT %I', old_constraint);
END $$;

COMMIT;
