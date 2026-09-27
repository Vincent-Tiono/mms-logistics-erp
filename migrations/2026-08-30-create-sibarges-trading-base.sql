-- Base table for sibarges_trading in its final shape (includes the changes from
-- 2026-08-31-create-sibarges-trading.sql). For fresh DBs loaded from databarging.sql,
-- which predates this table. Run against `databarging`; skip the 08-31 ALTER migration.
CREATE TABLE IF NOT EXISTS `sibarges_trading` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `si_no` varchar(60) NOT NULL DEFAULT '',
  `si_type` enum('SJN','SNP') NOT NULL,
  `shipper` varchar(20) NOT NULL,
  `consignee` text NOT NULL,
  `notify_party` text NULL,
  `port_of_loading` varchar(20) NOT NULL,
  `port_of_discharge` varchar(20) NOT NULL,
  `tugboat` varchar(120) NOT NULL,
  `barge` varchar(160) NOT NULL,
  `laycan_start` date NULL,
  `laycan_end` date NULL,
  `description_of_goods` text NULL,
  `quantity` decimal(12,2) NOT NULL DEFAULT '0.00',
  `term_of_delivery` enum('FOB','FAS','CIF') NULL,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
