ALTER TABLE "ShopSettings" ADD COLUMN IF NOT EXISTS "operationsAlertEmail" TEXT;

ALTER TABLE "GrantExecutionLock" ADD COLUMN IF NOT EXISTS "failureCategory" TEXT;
ALTER TABLE "GrantExecutionLock" ADD COLUMN IF NOT EXISTS "lastErrorMessage" TEXT;
ALTER TABLE "GrantExecutionLock" ADD COLUMN IF NOT EXISTS "retryEligibleUntil" TIMESTAMP(3);
ALTER TABLE "GrantExecutionLock" ADD COLUMN IF NOT EXISTS "nextRetryAt" TIMESTAMP(3);
ALTER TABLE "GrantExecutionLock" ADD COLUMN IF NOT EXISTS "retryCount" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "GrantExecutionLock" ADD COLUMN IF NOT EXISTS "lastNotifiedAt" TIMESTAMP(3);
