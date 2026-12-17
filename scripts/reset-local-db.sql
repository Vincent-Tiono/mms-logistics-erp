-- Fresh local databases for MLP Logistic.
-- Run as MySQL root: mysql -u root -p < scripts/reset-local-db.sql
-- The account below matches .env.example (DB_USER / DB_PASS).

DROP DATABASE IF EXISTS databarging;
DROP DATABASE IF EXISTS databasemlp;
DROP DATABASE IF EXISTS datacoalbarging;

CREATE DATABASE databarging DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE DATABASE databasemlp DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE USER IF NOT EXISTS 'logistic_app'@'127.0.0.1' IDENTIFIED BY 'user123';
CREATE USER IF NOT EXISTS 'logistic_app'@'localhost' IDENTIFIED BY 'user123';
ALTER USER 'logistic_app'@'127.0.0.1' IDENTIFIED BY 'user123';
ALTER USER 'logistic_app'@'localhost' IDENTIFIED BY 'user123';

GRANT CREATE ON *.* TO 'logistic_app'@'127.0.0.1';
GRANT CREATE ON *.* TO 'logistic_app'@'localhost';
GRANT ALL PRIVILEGES ON databarging.* TO 'logistic_app'@'127.0.0.1';
GRANT ALL PRIVILEGES ON databarging.* TO 'logistic_app'@'localhost';
GRANT ALL PRIVILEGES ON databasemlp.* TO 'logistic_app'@'127.0.0.1';
GRANT ALL PRIVILEGES ON databasemlp.* TO 'logistic_app'@'localhost';
GRANT ALL PRIVILEGES ON datacoalbarging.* TO 'logistic_app'@'127.0.0.1';
GRANT ALL PRIVILEGES ON datacoalbarging.* TO 'logistic_app'@'localhost';
FLUSH PRIVILEGES;

USE databasemlp;

CREATE TABLE usermlp (
  username VARCHAR(50) NOT NULL,
  password VARCHAR(255) NOT NULL,
  jabatan VARCHAR(100) DEFAULT NULL,
  divisi VARCHAR(100) DEFAULT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (username)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

USE databarging;

CREATE TABLE vessel (
  no_pk VARCHAR(100) NOT NULL,
  no_si_vessel VARCHAR(100) NOT NULL,
  buyer VARCHAR(255) NOT NULL,
  mothervessel VARCHAR(255) DEFAULT NULL,
  anchorage VARCHAR(150) DEFAULT NULL,
  term VARCHAR(20) DEFAULT NULL,
  laycan_start DATE DEFAULT NULL,
  laycan_end DATE DEFAULT NULL,
  ta_vessel DATETIME DEFAULT NULL,
  pkk DATETIME DEFAULT NULL,
  rkbm DATETIME DEFAULT NULL,
  single_mt DECIMAL(15,2) DEFAULT 0,
  blending_mt DECIMAL(15,2) DEFAULT 0,
  stowageplan_mt DECIMAL(15,2) DEFAULT 0,
  loading_rate_kontrak DECIMAL(15,2) DEFAULT 0,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (no_pk)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE shipper (
  shipper VARCHAR(150) NOT NULL,
  pt VARCHAR(255) NOT NULL,
  nama_lengkap VARCHAR(255) NOT NULL,
  laytime DECIMAL(10,2) DEFAULT NULL,
  PRIMARY KEY (shipper)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE jetty (
  jetty VARCHAR(150) NOT NULL,
  nama_panjang VARCHAR(255) NOT NULL,
  PRIMARY KEY (jetty)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE flf (
  floating_crane VARCHAR(150) NOT NULL,
  vendor_flf VARCHAR(255) NOT NULL,
  pbm VARCHAR(255) NOT NULL,
  anchorage VARCHAR(255) NOT NULL,
  PRIMARY KEY (floating_crane)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE barges (
  id INT NOT NULL AUTO_INCREMENT,
  tugboat VARCHAR(150) NOT NULL,
  barge VARCHAR(150) NOT NULL,
  vendor VARCHAR(150) DEFAULT NULL,
  kontrak VARCHAR(150) DEFAULT NULL,
  muatan DECIMAL(15,2) DEFAULT NULL,
  penalty VARCHAR(50) DEFAULT NULL,
  PRIMARY KEY (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE sibarges (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  no_pk VARCHAR(100) NOT NULL,
  no_si_vessel VARCHAR(100) DEFAULT NULL,
  buyer VARCHAR(255) DEFAULT NULL,
  mothervessel VARCHAR(255) DEFAULT NULL,
  si_type VARCHAR(10) DEFAULT NULL,
  month_num INT DEFAULT NULL,
  year_num INT DEFAULT NULL,
  barge_seq INT DEFAULT NULL,
  si_barges VARCHAR(255) DEFAULT NULL,
  tugboat VARCHAR(150) DEFAULT NULL,
  barge VARCHAR(150) DEFAULT NULL,
  term VARCHAR(20) DEFAULT NULL,
  anchorage VARCHAR(150) DEFAULT NULL,
  qty_plan DECIMAL(15,2) DEFAULT NULL,
  laycan_start DATE DEFAULT NULL,
  laycan_end DATE DEFAULT NULL,
  jetty_code VARCHAR(150) DEFAULT NULL,
  jetty_name VARCHAR(255) DEFAULT NULL,
  shipper_code VARCHAR(150) DEFAULT NULL,
  shipper_name VARCHAR(255) DEFAULT NULL,
  record_status VARCHAR(20) DEFAULT NULL,
  remarks TEXT,
  created_by VARCHAR(50) DEFAULT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NULL DEFAULT NULL ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_si_barges (si_barges),
  KEY idx_sibarges_no_pk (no_pk)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE barge_operations (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  sibarges_id BIGINT UNSIGNED NOT NULL,
  arrival_jetty DATETIME DEFAULT NULL,
  commence_loading DATETIME DEFAULT NULL,
  completed_loading DATETIME DEFAULT NULL,
  departure_jetty DATETIME DEFAULT NULL,
  arrival_anchorage DATETIME DEFAULT NULL,
  mooring DATETIME DEFAULT NULL,
  commence_discharging DATETIME DEFAULT NULL,
  completed_discharging DATETIME DEFAULT NULL,
  clear_pass DATETIME DEFAULT NULL,
  qty_ds DECIMAL(15,2) DEFAULT NULL,
  flf VARCHAR(150) DEFAULT NULL,
  operation_status VARCHAR(50) DEFAULT NULL,
  operation_data JSON DEFAULT NULL,
  remarks TEXT,
  created_by VARCHAR(50) DEFAULT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NULL DEFAULT NULL ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_barge_operations_sibarges (sibarges_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
