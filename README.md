# MMS Logistics ERP System

Web app for coal-barging work. It keeps master data, shipping instructions, loading and discharge records, freight agreements, and finance documents in one place.

The server is Node.js (Fastify). Data lives in MySQL. Sign-in is a username and password, and each user belongs to a division that controls which menus they see.

## What you can do

**Operation** (division `IT` or `Operation`)

- Maintain jetty, vessel, shipper, vendor, barge, and floating-crane (FLF) records
- Issue SI Barges for ecosystem and trading cargo
- Record TLU loading and discharge times
- Track coal-barging operations

**VM & FAT** (division `IT` or `VM&FAT`)

- Pull JISDOR and Kurs Tengah rates
- Keep fuel and ICI prices, and fuel-kurs calculations
- Write SPAL agreements for customers and vendors, and generate the documents
- Store customer and vendor contracts
- Produce finance papers: invoice (tagihan), calculation sheet (lampiran perhitungan), and receipt (kuitansi)

**IT**

- Create and edit user accounts

On startup the app creates the newer tables itself (vendor, trading, fuel, SPAL, contracts, coal-barging, and the rate tables). The reset script below creates the databases and the older tables the server expects to already exist.

## Run locally

You need Node.js 20 or newer and MySQL 8, with MySQL running on your machine.

### 1. Install

```bash
npm install
```

### 2. Configure

```bash
cp .env.example .env
```

`.env.example` is enough to start. `SESSION_SECRET` must be at least 32 characters. If you change `DB_USER` or `DB_PASS`, use the same values in `scripts/reset-local-db.sql`.

If the app connects to the wrong database, check your shell. `DB_HOST`, `DB_PORT`, `DB_USER`, and `DB_PASS` already set there override `.env`.

### 3. Reset the database

Stop the app first. This drops `databarging`, `databasemlp`, and `datacoalbarging`, then recreates the first two and a MySQL account of `logistic_app` / `user123` (the `.env.example` values). Any data in those databases is deleted.

```bash
mysql -u root -p < scripts/reset-local-db.sql
```

If your MySQL root account has no password, leave off `-p`.

### 4. Create your login

Pick your own username and password. `divisi` must be `IT` so every menu is available, including Create User.

```bash
mysql -u root -p databasemlp -e \
  "INSERT INTO usermlp (username, password, jabatan, divisi) VALUES ('admin', 'choose-a-password', 'Admin', 'IT');"
```

Type the password as plain text. The app hashes it the first time you sign in.

### 5. Start

```bash
npm run dev
```

Open http://localhost:3000. You are sent to the login page. After signing in, the home page shows your name, division, and job title.
