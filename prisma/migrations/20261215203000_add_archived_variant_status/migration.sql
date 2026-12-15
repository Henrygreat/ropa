-- Forward migration: Add ARCHIVED status for unpublished drafts so obsolete entries
-- can be removed cleanly from the active queue without deleting audit history.

ALTER TYPE "VariantStatus" ADD VALUE IF NOT EXISTS 'ARCHIVED';
