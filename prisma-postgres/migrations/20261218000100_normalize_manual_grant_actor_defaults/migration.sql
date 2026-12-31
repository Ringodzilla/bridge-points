-- Preserve existing actor values. The earlier default is only for backfilling
-- rows that predate the actor columns; new grants must supply both fields.
ALTER TABLE "ManualGrantLog"
  ALTER COLUMN "staffUserId" DROP DEFAULT,
  ALTER COLUMN "staffEmail" DROP DEFAULT;
