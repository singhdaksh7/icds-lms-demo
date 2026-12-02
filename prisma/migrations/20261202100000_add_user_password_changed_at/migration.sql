-- Additive only: nullable column, no data change.
ALTER TABLE `users` ADD COLUMN `passwordChangedAt` DATETIME(3) NULL;
