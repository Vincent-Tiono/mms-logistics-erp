-- sibarges_trading existed already but was missing si_no/si_type columns
-- required by src/services/sibarges-trading.service.ts, causing every
-- create/update to fail with "Unknown column 'si_type'".
ALTER TABLE `sibarges_trading`
  ADD COLUMN `si_no` varchar(60) NOT NULL DEFAULT '' AFTER `id`,
  ADD COLUMN `si_type` enum('SJN','SNP') NOT NULL AFTER `si_no`;

-- Table was created with default utf8mb4_0900_ai_ci, but shipper/jetty
-- (joined by the PDF query) use utf8mb4_unicode_ci -> ER_CANT_AGGREGATE_2COLLATIONS.
ALTER TABLE `sibarges_trading`
  CONVERT TO CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- varchar(150) too short for real company addresses (strict SQL mode ->
-- ER_DATA_TOO_LONG on save); addresses are free text, widen to TEXT.
ALTER TABLE `sibarges_trading`
  MODIFY `consignee` TEXT NOT NULL,
  MODIFY `notify_party` TEXT NULL;
