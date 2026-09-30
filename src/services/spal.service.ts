import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Pool, RowDataPacket } from "mysql2/promise";
import PizZip from "pizzip";
import { formatTanggalID, formatTanggalRangeID } from "../lib/bi-kurs.js";
import { romanMonth } from "../lib/date.js";
import { terbilang } from "../lib/terbilang.js";
import type { PageResult } from "../lib/bi-kurs.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// Deliberately outside assets/ — fastifyStatic serves that whole tree
// unauthenticated at /assets/, and this template shouldn't be fetchable
// without the /spal route's divisi gate.
const TEMPLATE_PATHS: Record<SpalOperator, string> = {
  SJN: path.join(__dirname, "../../templates/spal-sjn-template.docx"),
  SNP: path.join(__dirname, "../../templates/spal-snp-template.docx"),
};
const MHU_TEMPLATE_PATHS: Record<SpalOperator, string> = {
  SJN: path.join(__dirname, "../../templates/mhu-spal-sjn-template.docx"),
  SNP: path.join(__dirname, "../../templates/mhu-spal-snp-template.docx"),
};

export const ASURANSI_KAPAL_OPTIONS = ["Pemilik Kapal", "Operator"] as const;
export const ASURANSI_CARGO_OPTIONS = ["Penyewa Ruang Kapal", "Shipper"] as const;

export const MHU_KODE_CUSTOMER = "MHU";

export const DEFAULT_DENDA_DEMURRAGE = 35_000_000;

export const SPAL_OPERATORS = ["SJN", "SNP"] as const;
export type SpalOperator = (typeof SPAL_OPERATORS)[number];

export interface SpalKapalPair {
  tugboat: string;
  barge: string;
  /** Only meaningful when kesediaanKapalDigabung === "tidak" — each Kapal
   * gets its own availability window instead of the shared agreement-level
   * one. */
  mulai?: string;
  selesai?: string;
}

export interface SpalAgreementInput {
  operator: string;
  namaPt: string;
  alamat: string;
  uangTambang: number;
  deadfreight: number;
  jettyMuat: string;
  jettyBongkar: string;
  kesediaanKapalMulai: string;
  kesediaanKapalSelesai: string;
  posisiKapal: string;
  totalHariMuatBongkar: string;
  kesediaanKapalDigabung: string;
  dendaDemurrage: number;
  namaPenandatangan: string;
  jabatan: string;
  namaBank: string;
  pemilikRekening: string;
  nomorRekening: string;
  asuransiKapal: string;
  asuransiCargo: string;
  keagenanKapal: string;
  kapal: SpalKapalPair[];
  createdBy?: string;
}

/** kodeCustomer feeds nomor generation (and is stored on the row so MHU
 * agreements can be split out) — kept off SpalAgreementInput, which
 * SpalAgreement extends. */
export interface SpalCreateInput extends SpalAgreementInput {
  kodeCustomer: string;
}

export interface SpalAgreement extends SpalAgreementInput {
  id: number;
  nomor: string;
  kodeCustomer: string;
  tanggal: string;
  createdAt: string;
}

export type ActionResult =
  | { ok: true; id: number }
  | { ok: false; error: string };

function required(value: string, label: string): string | null {
  return value.trim() ? null : `${label} wajib diisi.`;
}

function digabungError(input: SpalAgreementInput): string | null {
  return ["ya", "tidak"].includes(input.kesediaanKapalDigabung)
    ? null
    : "Kesediaan Kapal Digabung wajib dipilih.";
}

/** Shared (digabung = "ya") Kesediaan Kapal window. */
function kesediaanWindowError(input: SpalAgreementInput): string | null {
  if (input.kesediaanKapalDigabung !== "ya") return null;
  return (
    required(input.kesediaanKapalMulai, "Kesediaan Kapal (Mulai)") ??
    required(input.kesediaanKapalSelesai, "Kesediaan Kapal (Selesai)") ??
    (!input.kesediaanKapalMulai ||
    !input.kesediaanKapalSelesai ||
    input.kesediaanKapalMulai <= input.kesediaanKapalSelesai
      ? null
      : "Kesediaan Kapal: tanggal mulai harus sebelum atau sama dengan tanggal selesai.")
  );
}

function kapalError(input: SpalAgreementInput): string | null {
  return input.kapal.length > 0 &&
    input.kapal.every((k) => k.tugboat.trim() && k.barge.trim())
    ? null
    : "Kapal (Tugboat/Barge) wajib dipilih, minimal 1 pasang.";
}

/** Per-kapal Kesediaan window (digabung = "tidak"). */
function kapalKesediaanError(input: SpalAgreementInput): string | null {
  return input.kesediaanKapalDigabung === "ya" ||
    input.kapal.every(
      (k) =>
        (k.mulai ?? "").trim() !== "" &&
        (k.selesai ?? "").trim() !== "" &&
        (k.mulai ?? "") <= (k.selesai ?? "")
    )
    ? null
    : "Kesediaan Kapal Untuk Dimuat (Mulai/Selesai) wajib diisi untuk setiap kapal, dan tanggal mulai harus sebelum atau sama dengan tanggal selesai.";
}

function validateAgreementFields(
  input: SpalAgreementInput,
  kodeCustomer: string
): string | null {
  // MHU has its own template whose remaining input cells aren't defined yet —
  // only the fields it already fills are required.
  if (kodeCustomer === MHU_KODE_CUSTOMER) {
    return (
      required(input.namaPt, "Nama PT Customer") ??
      required(input.alamat, "Alamat") ??
      required(input.posisiKapal, "Posisi Kapal Saat Ini") ??
      required(input.jettyMuat, "Pelabuhan Muat") ??
      required(input.jettyBongkar, "Pelabuhan Bongkar") ??
      required(input.namaBank, "Nama Bank") ??
      required(input.pemilikRekening, "Pemilik Rekening") ??
      required(input.nomorRekening, "Nomor Rekening") ??
      ((ASURANSI_KAPAL_OPTIONS as readonly string[]).includes(input.asuransiKapal)
        ? null
        : "Asuransi Kapal / Tongkang wajib Pemilik Kapal atau Operator.") ??
      ((ASURANSI_CARGO_OPTIONS as readonly string[]).includes(input.asuransiCargo)
        ? null
        : "Asuransi Barang (Cargo) wajib Penyewa Ruang Kapal atau Shipper.") ??
      ((ASURANSI_KAPAL_OPTIONS as readonly string[]).includes(input.keagenanKapal)
        ? null
        : "Keagenan Kapal / Tongkang wajib Pemilik Kapal atau Operator.") ??
      (input.uangTambang > 0 ? null : "Uang Tambang harus lebih dari 0.") ??
      (input.deadfreight > 0 ? null : "Deadfreight harus lebih dari 0.") ??
      digabungError(input) ??
      kesediaanWindowError(input) ??
      kapalError(input) ??
      kapalKesediaanError(input)
    );
  }
  return (
    required(input.namaPt, "Nama PT Customer") ??
    required(input.alamat, "Alamat") ??
    required(input.jettyMuat, "Pelabuhan Muat") ??
    required(input.jettyBongkar, "Pelabuhan Bongkar") ??
    kesediaanWindowError(input) ??
    required(input.posisiKapal, "Posisi Kapal Saat Ini") ??
    required(input.totalHariMuatBongkar, "Total Hari Muat / Bongkar") ??
    digabungError(input) ??
    required(input.namaPenandatangan, "Nama Penandatangan") ??
    required(input.jabatan, "Jabatan") ??
    (input.uangTambang > 0 ? null : "Uang Tambang harus lebih dari 0.") ??
    (input.operator !== "SNP" || input.deadfreight > 0
      ? null
      : "Deadfreight harus lebih dari 0.") ??
    kapalError(input) ??
    kapalKesediaanError(input)
  );
}

function validate(input: SpalCreateInput): string | null {
  return (
    (SPAL_OPERATORS.includes(input.operator as SpalOperator)
      ? null
      : "Operator wajib SJN atau SNP.") ??
    required(input.kodeCustomer, "Customer") ??
    validateAgreementFields(input, input.kodeCustomer)
  );
}

/** "001/{kodeCustomer}-{operator}/{romanMonth}/{year}" — seq restarts at 001
 * per operator+customer+month+year combo, continuing from however many OTHER
 * rows already share that exact base (e.g. "MHU-SNP/VIII/2026"). Excluding
 * `excludeId` makes this idempotent: recomputing on every save (even when
 * nothing about the combo actually changed) reproduces the same nomor
 * instead of counting the row's own prior nomor and drifting upward. */
async function nextSpalNomor(
  pool: Pool,
  operator: string,
  kodeCustomer: string,
  tanggal: string,
  excludeId?: number
): Promise<string> {
  const month = Number(tanggal.slice(5, 7));
  const year = tanggal.slice(0, 4);
  const base = `${kodeCustomer}-${operator}/${romanMonth(month)}/${year}`;
  const [rows] = await pool.query<RowDataPacket[]>(
    excludeId
      ? "SELECT COUNT(*) AS c FROM spal_agreements WHERE nomor LIKE ? AND id != ?"
      : "SELECT COUNT(*) AS c FROM spal_agreements WHERE nomor LIKE ?",
    excludeId ? [`%/${base}`, excludeId] : [`%/${base}`]
  );
  const count = Number(rows[0]!.c);
  return `${String(count + 1).padStart(3, "0")}/${base}`;
}

export async function createSpalAgreement(
  pool: Pool,
  input: SpalCreateInput
): Promise<ActionResult> {
  const error = validate(input);
  if (error) return { ok: false, error };

  const tanggal = new Date().toISOString().slice(0, 10);

  // Retries on a unique-key collision (concurrent submissions racing for the
  // same seq) by recomputing the count and trying the next nomor.
  for (let attempt = 0; attempt < 10; attempt++) {
    const nomor = await nextSpalNomor(
      pool,
      input.operator,
      input.kodeCustomer,
      tanggal
    );

    try {
      const [result] = await pool.query(
        `INSERT INTO spal_agreements
          (operator, nomor, kode_customer, tanggal, nama_pt, alamat, uang_tambang, deadfreight, jetty_muat, jetty_bongkar, kesediaan_kapal_mulai, kesediaan_kapal_selesai, posisi_kapal, total_hari_muat_bongkar, kesediaan_kapal_digabung, denda_demurrage, nama_penandatangan, jabatan, nama_bank, pemilik_rekening, nomor_rekening, asuransi_kapal, asuransi_cargo, keagenan_kapal, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          input.operator,
          nomor,
          input.kodeCustomer,
          tanggal,
          input.namaPt,
          input.alamat,
          input.uangTambang,
          input.operator === "SNP" || input.kodeCustomer === MHU_KODE_CUSTOMER
            ? input.deadfreight
            : null,
          input.jettyMuat,
          input.jettyBongkar,
          input.kesediaanKapalMulai || null,
          input.kesediaanKapalSelesai || null,
          input.posisiKapal,
          input.totalHariMuatBongkar,
          input.kesediaanKapalDigabung || "tidak",
          input.dendaDemurrage,
          input.namaPenandatangan,
          input.jabatan,
          input.namaBank ?? "",
          input.pemilikRekening ?? "",
          input.nomorRekening ?? "",
          input.asuransiKapal ?? "",
          input.asuransiCargo ?? "",
          input.keagenanKapal ?? "",
          input.createdBy ?? null,
        ]
      );
      const id = (result as { insertId: number }).insertId;

      for (const pair of input.kapal) {
        await pool.query(
          `INSERT INTO spal_kapal (spal_agreement_id, tugboat, barge, kesediaan_kapal_mulai, kesediaan_kapal_selesai) VALUES (?, ?, ?, ?, ?)`,
          [id, pair.tugboat, pair.barge, pair.mulai || null, pair.selesai || null]
        );
      }

      return { ok: true, id };
    } catch (err) {
      if ((err as { code?: string }).code === "ER_DUP_ENTRY") {
        continue;
      }
      throw err;
    }
  }

  return {
    ok: false,
    error: "Gagal membuat Nomor Perjanjian, silakan coba lagi.",
  };
}

/** mysql2 returns DATE columns as local-time JS Date objects, not strings —
 * String(date) yields "Thu Aug 20 2026 ..." which corrupts downstream
 * formatting. Route Date instances through local Y/M/D instead of a blind
 * String().slice(0, 10). */
function toIsoDateOnly(value: unknown): string {
  if (!value) return "";
  if (value instanceof Date) {
    const y = value.getFullYear();
    const m = value.getMonth() + 1;
    const d = value.getDate();
    return `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  }
  return String(value).slice(0, 10);
}

function rowToAgreement(row: RowDataPacket, kapal: SpalKapalPair[]): SpalAgreement {
  return {
    id: Number(row.id),
    operator: String(row.operator),
    nomor: String(row.nomor),
    kodeCustomer: String(row.kode_customer ?? ""),
    tanggal: toIsoDateOnly(row.tanggal),
    namaPt: String(row.nama_pt),
    alamat: String(row.alamat),
    uangTambang: Number(row.uang_tambang),
    deadfreight: Number(row.deadfreight ?? 0),
    jettyMuat: String(row.jetty_muat),
    jettyBongkar: String(row.jetty_bongkar),
    kesediaanKapalMulai: toIsoDateOnly(row.kesediaan_kapal_mulai),
    kesediaanKapalSelesai: toIsoDateOnly(row.kesediaan_kapal_selesai),
    posisiKapal: String(row.posisi_kapal ?? ""),
    totalHariMuatBongkar: String(row.total_hari_muat_bongkar ?? ""),
    kesediaanKapalDigabung: String(row.kesediaan_kapal_digabung ?? "tidak"),
    dendaDemurrage: Number(row.denda_demurrage),
    namaPenandatangan: String(row.nama_penandatangan),
    jabatan: String(row.jabatan),
    namaBank: String(row.nama_bank ?? ""),
    pemilikRekening: String(row.pemilik_rekening ?? ""),
    nomorRekening: String(row.nomor_rekening ?? ""),
    asuransiKapal: String(row.asuransi_kapal ?? ""),
    asuransiCargo: String(row.asuransi_cargo ?? ""),
    keagenanKapal: String(row.keagenan_kapal ?? ""),
    kapal,
    createdBy: row.created_by ? String(row.created_by) : undefined,
    createdAt: String(row.created_at),
  };
}

async function listKapalByAgreementIds(
  pool: Pool,
  ids: number[]
): Promise<Map<number, SpalKapalPair[]>> {
  const byId = new Map<number, SpalKapalPair[]>();
  if (ids.length === 0) return byId;

  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT spal_agreement_id, tugboat, barge, kesediaan_kapal_mulai, kesediaan_kapal_selesai FROM spal_kapal
     WHERE spal_agreement_id IN (?) ORDER BY id ASC`,
    [ids]
  );
  for (const row of rows) {
    const agreementId = Number(row.spal_agreement_id);
    const list = byId.get(agreementId) ?? [];
    list.push({
      tugboat: String(row.tugboat),
      barge: String(row.barge),
      mulai: toIsoDateOnly(row.kesediaan_kapal_mulai),
      selesai: toIsoDateOnly(row.kesediaan_kapal_selesai),
    });
    byId.set(agreementId, list);
  }
  return byId;
}

export interface SpalListFilters {
  dari?: string;
  sampai?: string;
  customer?: string;
  /** "only" = MHU rows only, "exclude" = everything but MHU. */
  mhu?: "only" | "exclude";
  page?: number;
  perPage?: number;
}

export const SPAL_PAGE_SIZES = [10, 20, 50, 100] as const;
const DEFAULT_PER_PAGE = 10;

export async function listSpalAgreements(
  pool: Pool,
  filters: SpalListFilters
): Promise<PageResult<SpalAgreement> & { perPage: number }> {
  const conditions: string[] = [];
  const params: Array<string | number> = [];

  if (filters.dari) {
    conditions.push("tanggal >= ?");
    params.push(filters.dari);
  }
  if (filters.sampai) {
    conditions.push("tanggal <= ?");
    params.push(filters.sampai);
  }
  if (filters.customer) {
    conditions.push("nama_pt LIKE ?");
    params.push(`%${filters.customer}%`);
  }
  if (filters.mhu === "only") {
    conditions.push("kode_customer = ?");
    params.push(MHU_KODE_CUSTOMER);
  } else if (filters.mhu === "exclude") {
    conditions.push("kode_customer <> ?");
    params.push(MHU_KODE_CUSTOMER);
  }
  const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";

  const perPage = SPAL_PAGE_SIZES.includes(
    filters.perPage as (typeof SPAL_PAGE_SIZES)[number]
  )
    ? filters.perPage!
    : DEFAULT_PER_PAGE;

  const [countRows] = await pool.query<RowDataPacket[]>(
    `SELECT COUNT(*) AS total FROM spal_agreements ${where}`,
    params
  );
  const totalRows = Number(countRows[0]?.total ?? 0);
  const totalPages = Math.max(1, Math.ceil(totalRows / perPage));
  const page = Math.min(Math.max(1, filters.page ?? 1), totalPages);
  const offset = (page - 1) * perPage;

  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT * FROM spal_agreements ${where} ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`,
    [...params, perPage, offset]
  );
  const kapalById = await listKapalByAgreementIds(
    pool,
    rows.map((row) => Number(row.id))
  );

  return {
    pageData: rows.map((row) =>
      rowToAgreement(row, kapalById.get(Number(row.id)) ?? [])
    ),
    page,
    totalPages,
    totalRows,
    perPage,
  };
}

export interface SpalUpdateInput {
  operator?: string;
  kodeCustomer?: string;
  namaPt?: string;
  alamat?: string;
  uangTambang?: number;
  deadfreight?: number;
  jettyMuat?: string;
  jettyBongkar?: string;
  kesediaanKapalMulai?: string;
  kesediaanKapalSelesai?: string;
  posisiKapal?: string;
  totalHariMuatBongkar?: string;
  kesediaanKapalDigabung?: string;
  dendaDemurrage?: number;
  namaPenandatangan?: string;
  jabatan?: string;
  namaBank?: string;
  pemilikRekening?: string;
  nomorRekening?: string;
  asuransiKapal?: string;
  asuransiCargo?: string;
  keagenanKapal?: string;
  kapal?: SpalKapalPair[];
}

/** Table-cell edits. `kodeCustomer` isn't a stored column (same as create) —
 * when the caller passes it, the nomor is regenerated against the new
 * customer combo so it stays consistent with the row it's displayed on. */
export async function updateSpalAgreement(
  pool: Pool,
  id: number,
  input: SpalUpdateInput
): Promise<ActionResult> {
  const existing = await getSpalAgreementById(pool, id);
  if (!existing) return { ok: false, error: "Data SPAL tidak ditemukan." };

  const operator = input.operator ?? existing.operator;
  if (!SPAL_OPERATORS.includes(operator as SpalOperator)) {
    return { ok: false, error: "Operator wajib SJN atau SNP." };
  }

  const merged: SpalAgreementInput = {
    operator,
    namaPt: input.namaPt ?? existing.namaPt,
    alamat: input.alamat ?? existing.alamat,
    uangTambang: input.uangTambang ?? existing.uangTambang,
    deadfreight: input.deadfreight ?? existing.deadfreight,
    jettyMuat: input.jettyMuat ?? existing.jettyMuat,
    jettyBongkar: input.jettyBongkar ?? existing.jettyBongkar,
    kesediaanKapalMulai: input.kesediaanKapalMulai ?? existing.kesediaanKapalMulai,
    kesediaanKapalSelesai: input.kesediaanKapalSelesai ?? existing.kesediaanKapalSelesai,
    posisiKapal: input.posisiKapal ?? existing.posisiKapal,
    totalHariMuatBongkar: input.totalHariMuatBongkar ?? existing.totalHariMuatBongkar,
    kesediaanKapalDigabung: input.kesediaanKapalDigabung ?? existing.kesediaanKapalDigabung,
    dendaDemurrage: input.dendaDemurrage ?? existing.dendaDemurrage,
    namaPenandatangan: input.namaPenandatangan ?? existing.namaPenandatangan,
    jabatan: input.jabatan ?? existing.jabatan,
    namaBank: input.namaBank ?? existing.namaBank,
    pemilikRekening: input.pemilikRekening ?? existing.pemilikRekening,
    nomorRekening: input.nomorRekening ?? existing.nomorRekening,
    asuransiKapal: input.asuransiKapal ?? existing.asuransiKapal,
    asuransiCargo: input.asuransiCargo ?? existing.asuransiCargo,
    keagenanKapal: input.keagenanKapal ?? existing.keagenanKapal,
    kapal: input.kapal ?? existing.kapal,
  };

  const kodeCustomer = input.kodeCustomer || existing.kodeCustomer;
  const error = validateAgreementFields(merged, kodeCustomer);
  if (error) return { ok: false, error };

  const nomor =
    input.kodeCustomer && input.kodeCustomer !== ""
      ? await nextSpalNomor(
          pool,
          merged.operator,
          input.kodeCustomer,
          new Date().toISOString().slice(0, 10),
          id
        )
      : existing.nomor;

  await pool.query(
    `UPDATE spal_agreements SET
       operator = ?, nomor = ?, kode_customer = ?, nama_pt = ?, alamat = ?, uang_tambang = ?, deadfreight = ?, jetty_muat = ?, jetty_bongkar = ?,
       kesediaan_kapal_mulai = ?, kesediaan_kapal_selesai = ?, posisi_kapal = ?,
       total_hari_muat_bongkar = ?, kesediaan_kapal_digabung = ?, denda_demurrage = ?, nama_penandatangan = ?, jabatan = ?,
       nama_bank = ?, pemilik_rekening = ?, nomor_rekening = ?, asuransi_kapal = ?, asuransi_cargo = ?, keagenan_kapal = ?
     WHERE id = ?`,
    [
      merged.operator,
      nomor,
      kodeCustomer,
      merged.namaPt,
      merged.alamat,
      merged.uangTambang,
      merged.operator === "SNP" || kodeCustomer === MHU_KODE_CUSTOMER
        ? merged.deadfreight
        : null,
      merged.jettyMuat,
      merged.jettyBongkar,
      merged.kesediaanKapalMulai || null,
      merged.kesediaanKapalSelesai || null,
      merged.posisiKapal,
      merged.totalHariMuatBongkar,
      merged.kesediaanKapalDigabung || "tidak",
      merged.dendaDemurrage,
      merged.namaPenandatangan,
      merged.jabatan,
      merged.namaBank,
      merged.pemilikRekening,
      merged.nomorRekening,
      merged.asuransiKapal,
      merged.asuransiCargo,
      merged.keagenanKapal,
      id,
    ]
  );

  if (input.kapal) {
    await pool.query(`DELETE FROM spal_kapal WHERE spal_agreement_id = ?`, [id]);
    for (const pair of merged.kapal) {
      await pool.query(
        `INSERT INTO spal_kapal (spal_agreement_id, tugboat, barge, kesediaan_kapal_mulai, kesediaan_kapal_selesai) VALUES (?, ?, ?, ?, ?)`,
        [id, pair.tugboat, pair.barge, pair.mulai || null, pair.selesai || null]
      );
    }
  }

  return { ok: true, id };
}

export async function deleteSpalAgreement(
  pool: Pool,
  id: number
): Promise<ActionResult> {
  const [result] = await pool.query(
    "DELETE FROM spal_agreements WHERE id = ?",
    [id]
  );
  if ((result as { affectedRows: number }).affectedRows === 0) {
    return { ok: false, error: "Data SPAL tidak ditemukan." };
  }
  return { ok: true, id };
}

export async function getSpalAgreementById(
  pool: Pool,
  id: number
): Promise<SpalAgreement | null> {
  const [rows] = await pool.query<RowDataPacket[]>(
    "SELECT * FROM spal_agreements WHERE id = ?",
    [id]
  );
  if (!rows[0]) return null;
  const kapalById = await listKapalByAgreementIds(pool, [id]);
  return rowToAgreement(rows[0], kapalById.get(id) ?? []);
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/** Dot-grouped thousands, no decimals (e.g. 1500000000 -> "1.500.000.000").
 * Hand-rolled rather than toLocaleString("id-ID") — same reasoning as
 * formatRupiah in bi-kurs.ts: Node builds without full-icu silently fall
 * back to a different grouping, which would corrupt a signed legal amount. */
export function formatRupiahAmount(n: number): string {
  return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
}

/** Splits the template run containing `%%ALAMAT%%` into one run per address
 * line, joined by `<w:br/>` elements, reusing that run's original `<w:rPr>`
 * formatting — a plain string.replace can't render line breaks in Word. */
function injectAlamatRuns(documentXml: string, alamat: string): string {
  // The inner lookahead stops the lazy scan from backtracking past a
  // `</w:rPr>` it doesn't like and swallowing a neighboring run/paragraph
  // in search of a later one — without it this can match clear across
  // paragraph boundaries when a preceding run also opens with `<w:rPr>`.
  const runPattern =
    /<w:r>(<w:rPr>(?:(?!<\/w:rPr>)[\s\S])*?<\/w:rPr>)?<w:t[^>]*>%%ALAMAT%%<\/w:t><\/w:r>/;
  const match = runPattern.exec(documentXml);
  if (!match) return documentXml;

  const rPr = match[1] ?? "";
  const lines = alamat.split(/\r?\n/).filter((line) => line.trim() !== "");
  const runs = lines
    .map((line) => `<w:r>${rPr}<w:t xml:space="preserve">${escapeXml(line)}</w:t></w:r>`)
    .join(`<w:r>${rPr}<w:br/></w:r>`);

  return documentXml.replace(match[0], runs);
}

/** Splits the template run containing `%%NAMA_DATA_KAPAL%%` into one run per
 * tugboat/barge pair, reusing that run's original `<w:rPr>` formatting —
 * same technique as injectAlamatRuns. A single pair renders as plain text;
 * two or more render as a numbered list, one number per pair. */
function injectKapalRuns(documentXml: string, kapal: SpalKapalPair[]): string {
  const runPattern =
    /<w:r>(<w:rPr>(?:(?!<\/w:rPr>)[\s\S])*?<\/w:rPr>)?<w:t[^>]*>%%NAMA_DATA_KAPAL%%<\/w:t><\/w:r>/;
  const match = runPattern.exec(documentXml);
  if (!match) return documentXml;

  const rPr = match[1] ?? "";
  const numbered = kapal.length > 1;
  const lines = kapal.map(
    (pair, i) =>
      `${numbered ? `${i + 1}. ` : ""}${pair.tugboat} / ${pair.barge}`
  );
  const runs = lines
    .map((line) => `<w:r>${rPr}<w:t xml:space="preserve">${escapeXml(line)}</w:t></w:r>`)
    .join(`<w:r>${rPr}<w:br/></w:r>`);

  return documentXml.replace(match[0], runs);
}

/** Splits the template run containing `%%KESEDIAAN_KAPAL%%` the same way as
 * injectKapalRuns — when "Kesediaan Kapal Digabung?" is "tidak", each Kapal's
 * own Mulai/Selesai renders on its own (numbered, if more than one) line
 * lined up with its row in %%NAMA_DATA_KAPAL%%, instead of the single
 * shared agreement-level range. */
function injectKesediaanKapalRuns(
  documentXml: string,
  agreement: SpalAgreement
): string {
  const runPattern =
    /<w:r>(<w:rPr>(?:(?!<\/w:rPr>)[\s\S])*?<\/w:rPr>)?<w:t[^>]*>%%KESEDIAAN_KAPAL%%<\/w:t><\/w:r>/;
  const match = runPattern.exec(documentXml);
  if (!match) return documentXml;

  const rPr = match[1] ?? "";
  const perKapal =
    agreement.kesediaanKapalDigabung === "tidak" && agreement.kapal.length > 0;
  const numbered = perKapal && agreement.kapal.length > 1;
  const lines = perKapal
    ? agreement.kapal.map(
        (pair, i) =>
          `${numbered ? `${i + 1}. ` : ""}${formatTanggalRangeID(pair.mulai ?? "", pair.selesai ?? "")}`
      )
    : [formatTanggalRangeID(agreement.kesediaanKapalMulai, agreement.kesediaanKapalSelesai)];
  const runs = lines
    .map((line) => `<w:r>${rPr}<w:t xml:space="preserve">${escapeXml(line)}</w:t></w:r>`)
    .join(`<w:r>${rPr}<w:br/></w:r>`);

  return documentXml.replace(match[0], runs);
}

const HARI_ID = ["Minggu", "Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu"];
const BULAN_NAMA_ID = [
  "Januari", "Februari", "Maret", "April", "Mei", "Juni",
  "Juli", "Agustus", "September", "Oktober", "November", "Desember",
];

/** Fills the MHU templates' "pada hari ini, [**], tanggal [**], bulan [**],
 * tahun [**], ([**]-[**]-[**])" sentence with today's date (Asia/Jakarta —
 * the server clock is UTC, which lags a day for early-morning signings).
 * The template splits every bracket and its red "**" into separate runs, so
 * the seven placeholders after "dibuat dan ditandatangani pada hari ini" are
 * replaced in order (hari, tanggal, bulan, tahun, DD, MM, YYYY), dropping the
 * brackets and the red highlight, and bolding the inserted values. The nomor placeholder earlier in the
 * paragraph is left untouched. */
/** Fills the MHU templates' two "No. [**]" placeholders (the centered title
 * and the opening sentence) with the agreement nomor — same run-splitting
 * approach as injectMhuTanggalRuns: the first red "**" run in each paragraph
 * becomes a bold nomor run and the surrounding brackets are dropped. */
function injectMhuNomorRuns(documentXml: string, nomor: string): string {
  const paragraphs = /<w:p [^>]*>(?:(?!<\/w:p>)[\s\S])*?No\. \[(?:(?!<\/w:p>)[\s\S])*?<\/w:p>/g;
  const starRun =
    /<w:r( [^>]*)?><w:rPr>((?:(?!<\/w:rPr>)[\s\S])*?)<w:color w:val="C00000"\/>((?:(?!<\/w:rPr>)[\s\S])*?)<\/w:rPr><w:t>\*\*<\/w:t><\/w:r>/;
  return documentXml.replace(paragraphs, (paragraph) => {
    let filled = false;
    let out = paragraph.replace(
      starRun,
      (_m, attrs: string | undefined, before: string, after: string) => {
        filled = true;
        const bold = /<w:b\/>/.test(before + after) ? "" : "<w:b/><w:bCs/>";
        return `<w:r${attrs ?? ""}><w:rPr>${before}${bold}${after}</w:rPr><w:t xml:space="preserve">${escapeXml(nomor)}</w:t></w:r>`;
      }
    );
    if (!filled) return paragraph;
    out = out.replace(/No\. \[<\/w:t>/, 'No. </w:t>');
    out = out.replace(/<w:t(?: [^>]*)?>\]/, '<w:t xml:space="preserve">');
    // keep the space before "No." / after the nomor from being trimmed
    return out.replace(/<w:t>([^<]*No\. )<\/w:t>/, '<w:t xml:space="preserve">$1</w:t>');
  });
}

/** Fills the MHU templates' "TB [**]/ BG [**]" paragraph. One paragraph per
 * tugboat/barge pair (the whole paragraph is cloned, so several pairs stack
 * as separate lines); the values are bold, the brackets/red highlight are
 * dropped, and a leading "TB."/"BG." on the stored name is stripped since
 * the template already prints "TB"/"BG". */
function injectMhuKapalRuns(documentXml: string, kapal: SpalKapalPair[]): string {
  const paragraphPattern =
    /<w:p [^>]*>(?:(?!<\/w:p>)[\s\S])*?<w:t>TB \[<\/w:t>(?:(?!<\/w:p>)[\s\S])*?<\/w:p>/;
  const match = paragraphPattern.exec(documentXml);
  if (!match || kapal.length === 0) return documentXml;

  const starRun =
    /<w:r( [^>]*)?><w:rPr>((?:(?!<\/w:rPr>)[\s\S])*?)<w:color w:val="C00000"\/>((?:(?!<\/w:rPr>)[\s\S])*?)<\/w:rPr><w:t>\*\*<\/w:t><\/w:r>/g;
  const stripPrefix = (name: string, prefix: string) =>
    name.replace(new RegExp(`^${prefix}\\.?\\s*`, "i"), "").trim();

  const numbered = kapal.length > 1;
  const paragraphs = kapal.map((pair, idx) => {
    const values = [stripPrefix(pair.tugboat, "TB"), stripPrefix(pair.barge, "BG")];
    let i = 0;
    let out = match[0].replace(
      starRun,
      (_m, attrs: string | undefined, before: string, after: string) =>
        `<w:r${attrs ?? ""}><w:rPr>${before}<w:b/><w:bCs/>${after}</w:rPr><w:t xml:space="preserve">${escapeXml(values[i++] ?? "")}</w:t></w:r>`
    );
    out = out
      .replace(/<w:t>TB \[<\/w:t>/, `<w:t xml:space="preserve">${numbered ? `${idx + 1}. ` : ""}TB </w:t>`)
      .replace(/<w:t>\]\/ BG \[<\/w:t>/, '<w:t xml:space="preserve"> / BG </w:t>')
      .replace(/<w:t>\]<\/w:t>/, "<w:t></w:t>");
    // clones must not share Word's per-paragraph ids
    return out.replace(/ w14:(?:paraId|textId)="[^"]*"/g, "");
  });

  return documentXml.replace(match[0], paragraphs.join(""));
}

/** Fills the MHU templates' "[**]." line under "POSISI KAPAL DAN/ATAU
 * TONGKANG SAAT INI" with a bold Posisi Kapal, dropping the brackets and red
 * highlight (the trailing period stays). */
function injectMhuPosisiRuns(documentXml: string, posisi: string): string {
  const anchor = documentXml.indexOf("SAAT INI</w:t>");
  if (anchor === -1) return documentXml;
  const headingEnd = documentXml.indexOf("</w:p>", anchor) + "</w:p>".length;
  const valueEnd = documentXml.indexOf("</w:p>", headingEnd) + "</w:p>".length;
  let paragraph = documentXml.slice(headingEnd, valueEnd);

  const starRun =
    /<w:r( [^>]*)?><w:rPr>((?:(?!<\/w:rPr>)[\s\S])*?)<w:color w:val="C00000"\/>((?:(?!<\/w:rPr>)[\s\S])*?)<\/w:rPr><w:t>\*\*<\/w:t><\/w:r>/;
  if (!starRun.test(paragraph)) return documentXml;
  paragraph = paragraph
    .replace(
      starRun,
      (_m, attrs: string | undefined, before: string, after: string) =>
        `<w:r${attrs ?? ""}><w:rPr>${before}<w:b/><w:bCs/>${after}</w:rPr><w:t xml:space="preserve">${escapeXml(posisi)}</w:t></w:r>`
    )
    .replace("<w:t>[</w:t>", "<w:t></w:t>")
    .replace("<w:t>]</w:t>", "<w:t></w:t>");

  return documentXml.slice(0, headingEnd) + paragraph + documentXml.slice(valueEnd);
}

/** Fills the MHU templates' "LAYCAN / [**]." line with the Kesediaan Kapal
 * window(s), bold, brackets/red dropped — one shared range when "Kesediaan
 * Kapal Digabung?" is ya, otherwise one line per kapal (numbered when more
 * than one), same rules as injectKesediaanKapalRuns. */
function injectMhuLaycanRuns(documentXml: string, agreement: SpalAgreement): string {
  const anchor = documentXml.indexOf(">LAYCAN</w:t>");
  if (anchor === -1) return documentXml;
  const headingEnd = documentXml.indexOf("</w:p>", anchor) + "</w:p>".length;
  const valueEnd = documentXml.indexOf("</w:p>", headingEnd) + "</w:p>".length;
  let paragraph = documentXml.slice(headingEnd, valueEnd);

  const starRun =
    /<w:r( [^>]*)?><w:rPr>((?:(?!<\/w:rPr>)[\s\S])*?)<w:color w:val="C00000"\/>((?:(?!<\/w:rPr>)[\s\S])*?)<\/w:rPr><w:t>\*\*<\/w:t><\/w:r>/;
  if (!starRun.test(paragraph)) return documentXml;

  const perKapal =
    agreement.kesediaanKapalDigabung === "tidak" && agreement.kapal.length > 0;
  const numbered = perKapal && agreement.kapal.length > 1;
  const lines = perKapal
    ? agreement.kapal.map(
        (pair, i) =>
          `${numbered ? `${i + 1}. ` : ""}${formatTanggalRangeID(pair.mulai ?? "", pair.selesai ?? "")}`
      )
    : [formatTanggalRangeID(agreement.kesediaanKapalMulai, agreement.kesediaanKapalSelesai)];

  paragraph = paragraph
    .replace(
      starRun,
      (_m, attrs: string | undefined, before: string, after: string) => {
        const rPr = `<w:rPr>${before}<w:b/><w:bCs/>${after}</w:rPr>`;
        return lines
          .map((line) => `<w:r${attrs ?? ""}>${rPr}<w:t xml:space="preserve">${escapeXml(line)}</w:t></w:r>`)
          .join(`<w:r>${rPr}<w:br/></w:r>`);
      }
    )
    .replace("<w:t>[</w:t>", "<w:t></w:t>")
    .replace("<w:t>].</w:t>", "<w:t>.</w:t>");

  return documentXml.slice(0, headingEnd) + paragraph + documentXml.slice(valueEnd);
}

/** Fills the MHU templates' "Deadfreight [**] MT (±10%) ..." cell with the
 * deadfreight tonnage, bold, brackets/red highlight dropped. */
function injectMhuDeadfreightRuns(documentXml: string, deadfreight: number): string {
  const anchor = documentXml.indexOf(">Deadfreight</w:t>");
  if (anchor === -1) return documentXml;
  const end = documentXml.indexOf("</w:p>", anchor);
  let paragraph = documentXml.slice(anchor, end);

  const starRun =
    /<w:r( [^>]*)?><w:rPr>((?:(?!<\/w:rPr>)[\s\S])*?)<w:color w:val="C00000"\/>((?:(?!<\/w:rPr>)[\s\S])*?)<\/w:rPr><w:t>\*\*<\/w:t><\/w:r>/;
  if (!starRun.test(paragraph)) return documentXml;
  paragraph = paragraph
    .replace(
      starRun,
      (_m, attrs: string | undefined, before: string, after: string) =>
        `<w:r${attrs ?? ""}><w:rPr>${before}<w:b/><w:bCs/>${after}</w:rPr><w:t xml:space="preserve">${escapeXml(formatRupiahAmount(deadfreight))}</w:t></w:r>`
    )
    .replace('<w:t xml:space="preserve"> [</w:t>', '<w:t xml:space="preserve"> </w:t>')
    .replace("<w:t>] MT (</w:t>", '<w:t xml:space="preserve"> MT (</w:t>');

  return documentXml.slice(0, anchor) + paragraph + documentXml.slice(end);
}

/** Fills the MHU templates' "Rp[**],-/MT ([**] Rupiah per Metrik Ton)" line
 * under UANG TAMBANG: first placeholder = the number, second = its Indonesian
 * reading (the template already prints "Rupiah per Metrik Ton"). Bold, brackets
 * and red highlight dropped. */
function injectMhuUangTambangRuns(documentXml: string, uangTambang: number): string {
  const anchor = documentXml.indexOf("<w:t>Rp[</w:t>");
  if (anchor === -1) return documentXml;
  const start = documentXml.lastIndexOf("<w:p ", anchor);
  const end = documentXml.indexOf("</w:p>", anchor);
  let paragraph = documentXml.slice(start, end);

  const values = [formatRupiahAmount(uangTambang), terbilang(Math.round(uangTambang))];
  let i = 0;
  paragraph = paragraph.replace(
    /<w:r( [^>]*)?><w:rPr>((?:(?!<\/w:rPr>)[\s\S])*?)<w:color w:val="C00000"\/>((?:(?!<\/w:rPr>)[\s\S])*?)<\/w:rPr><w:t>\*\*<\/w:t><\/w:r>/g,
    (m, attrs: string | undefined, before: string, after: string) => {
      const value = values[i++];
      if (value === undefined) return m;
      return `<w:r${attrs ?? ""}><w:rPr>${before}<w:b/><w:bCs/>${after}</w:rPr><w:t xml:space="preserve">${escapeXml(value)}</w:t></w:r>`;
    }
  );
  if (i !== values.length) return documentXml;
  paragraph = paragraph
    .replace("<w:t>Rp[</w:t>", '<w:t xml:space="preserve">Rp</w:t>')
    .replace("<w:t>],-/MT</w:t>", '<w:t xml:space="preserve">,-/MT</w:t>')
    .replace('<w:t xml:space="preserve"> ([</w:t>', '<w:t xml:space="preserve"> (</w:t>')
    .replace('<w:t xml:space="preserve">] Rupiah per Metrik Ton)', '<w:t xml:space="preserve"> Rupiah per Metrik Ton)');

  return documentXml.slice(0, start) + paragraph + documentXml.slice(end);
}

/** Fills the MHU templates' "[**]." line under a numbered heading (e.g.
 * "PELABUHAN MUAT") with a bold value, dropping the brackets and red highlight. */
function injectMhuHeadingValueRuns(documentXml: string, heading: string, value: string): string {
  const anchor = documentXml.indexOf(`${heading}</w:t>`);
  if (anchor === -1) return documentXml;
  const headingEnd = documentXml.indexOf("</w:p>", anchor) + "</w:p>".length;
  const valueEnd = documentXml.indexOf("</w:p>", headingEnd) + "</w:p>".length;
  let paragraph = documentXml.slice(headingEnd, valueEnd);

  const starRun =
    /<w:r( [^>]*)?><w:rPr>((?:(?!<\/w:rPr>)[\s\S])*?)<w:color w:val="C00000"\/>((?:(?!<\/w:rPr>)[\s\S])*?)<\/w:rPr><w:t>\*\*<\/w:t><\/w:r>/;
  if (!starRun.test(paragraph)) return documentXml;
  paragraph = paragraph
    .replace(
      starRun,
      (_m, attrs: string | undefined, before: string, after: string) =>
        `<w:r${attrs ?? ""}><w:rPr>${before}<w:b/><w:bCs/>${after}</w:rPr><w:t xml:space="preserve">${escapeXml(value)}</w:t></w:r>`
    )
    .replace("<w:t>[</w:t>", "<w:t></w:t>")
    .replace("<w:t>]</w:t>", "<w:t></w:t>");

  return documentXml.slice(0, headingEnd) + paragraph + documentXml.slice(valueEnd);
}

/** Fills the MHU templates' NOMOR REKENING block ("Nama Bank : [**]",
 * "Pemilik Rekening : [**]", "Nomor Rekening : [**]") — the three red "**"
 * runs after the heading are replaced in order with bold values, dropping the
 * brackets. */
function injectMhuRekeningRuns(
  documentXml: string,
  values: [string, string, string]
): string {
  const anchor = documentXml.indexOf("NOMOR REKENING</w:t>");
  if (anchor === -1) return documentXml;
  const cellEnd = documentXml.indexOf("</w:tbl>", anchor);
  let block = documentXml.slice(anchor, cellEnd);

  let i = 0;
  block = block.replace(
    /<w:r( [^>]*)?><w:rPr>((?:(?!<\/w:rPr>)[\s\S])*?)<w:color w:val="C00000"\/>((?:(?!<\/w:rPr>)[\s\S])*?)<\/w:rPr><w:t>\*\*<\/w:t><\/w:r>/g,
    (m, attrs: string | undefined, before: string, after: string) => {
      const value = values[i++];
      if (value === undefined) return m;
      return `<w:r${attrs ?? ""}><w:rPr>${before}<w:b/><w:bCs/>${after}</w:rPr><w:t xml:space="preserve">${escapeXml(value)}</w:t></w:r>`;
    }
  );
  if (i !== values.length) return documentXml;
  block = block
    .replace(/<w:t(?: [^>]*)?>\[<\/w:t>/g, '<w:t xml:space="preserve"></w:t>')
    .replace(/<w:t(?: [^>]*)?>\]<\/w:t>/g, '<w:t xml:space="preserve"></w:t>');

  return documentXml.slice(0, anchor) + block + documentXml.slice(cellEnd);
}

/** Fills the MHU templates' "Ditanggung oleh [X atau Y]." line under an
 * ASURANSI heading: the red placeholder text is replaced by the chosen party
 * (bold, no red), brackets dropped. `heading` matches the heading paragraph
 * (several headings share words, e.g. TONGKANG). */
function injectMhuAsuransiRuns(documentXml: string, heading: RegExp, asuransi: string): string {
  const anchor = documentXml.search(heading);
  if (anchor === -1) return documentXml;
  const headingEnd = documentXml.indexOf("</w:p>", anchor) + "</w:p>".length;
  const valueEnd = documentXml.indexOf("</w:p>", headingEnd) + "</w:p>".length;
  let paragraph = documentXml.slice(headingEnd, valueEnd);

  const redRun =
    /<w:r( [^>]*)?><w:rPr>((?:(?!<\/w:rPr>)[\s\S])*?)<w:color w:val="C00000"\/>((?:(?!<\/w:rPr>)[\s\S])*?)<\/w:rPr><w:t(?: [^>]*)?>[^<]*<\/w:t><\/w:r>/g;
  let i = 0;
  paragraph = paragraph.replace(
    redRun,
    (_m, attrs: string | undefined, before: string, after: string) =>
      i++ === 0
        ? `<w:r${attrs ?? ""}><w:rPr>${before}<w:b/><w:bCs/>${after}</w:rPr><w:t xml:space="preserve">${escapeXml(asuransi)}</w:t></w:r>`
        : ""
  );
  if (i === 0) return documentXml;
  paragraph = paragraph
    .replace("<w:t>Ditanggung oleh [</w:t>", '<w:t xml:space="preserve">Ditanggung oleh </w:t>')
    .replace("<w:t>].</w:t>", "<w:t>.</w:t>");

  return documentXml.slice(0, headingEnd) + paragraph + documentXml.slice(valueEnd);
}

function demurrageClauseText(dendaDemurrage: number): string {
  return dendaDemurrage > 0
    ? `Rp. ${formatRupiahAmount(
        dendaDemurrage
      )} / Hari Pro Rata (${terbilang(
        Math.round(dendaDemurrage)
      )} Rupiah Per Hari Pro Rata) Exclude PPN, Include PPH pasal 15 (1,2%)`
    : "Tidak ada";
}

/** Fills the MHU templates' "[N/A]." line under DENDA KETERLAMBATAN
 * (DEMURRAGE): the red "N/A" is replaced by the clause when a nominal is set
 * (bold, no red), otherwise it stays "N/A" without red; brackets dropped. */
function injectMhuDemurrageRuns(documentXml: string, dendaDemurrage: number): string {
  const anchor = documentXml.indexOf("DENDA KETERLAMBATAN");
  if (anchor === -1) return documentXml;
  const headingEnd = documentXml.indexOf("</w:p>", anchor) + "</w:p>".length;
  const valueEnd = documentXml.indexOf("</w:p>", headingEnd) + "</w:p>".length;
  let paragraph = documentXml.slice(headingEnd, valueEnd);

  const value = dendaDemurrage > 0 ? demurrageClauseText(dendaDemurrage) : "N/A";
  const redRun =
    /<w:r( [^>]*)?><w:rPr>((?:(?!<\/w:rPr>)[\s\S])*?)<w:color w:val="C00000"\/>((?:(?!<\/w:rPr>)[\s\S])*?)<\/w:rPr><w:t(?: [^>]*)?>[^<]*<\/w:t><\/w:r>/;
  if (!redRun.test(paragraph)) return documentXml;
  paragraph = paragraph
    .replace(
      redRun,
      (_m, attrs: string | undefined, before: string, after: string) =>
        `<w:r${attrs ?? ""}><w:rPr>${before}<w:b/><w:bCs/>${after}</w:rPr><w:t xml:space="preserve">${escapeXml(value)}</w:t></w:r>`
    )
    .replace("<w:t>[</w:t>", "<w:t></w:t>")
    .replace("<w:t>].</w:t>", "<w:t>.</w:t>");

  return documentXml.slice(0, headingEnd) + paragraph + documentXml.slice(valueEnd);
}

function injectMhuTanggalRuns(documentXml: string, now: Date): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jakarta",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const get = (type: string) => Number(parts.find((p) => p.type === type)!.value);
  const year = get("year");
  const month = get("month");
  const day = get("day");
  const hari = HARI_ID[new Date(Date.UTC(year, month - 1, day)).getUTCDay()]!;

  const values = [
    hari,
    terbilang(day),
    BULAN_NAMA_ID[month - 1]!,
    terbilang(year),
    String(day).padStart(2, "0"),
    String(month).padStart(2, "0"),
    String(year),
  ];

  const anchor = documentXml.indexOf("dibuat dan ditandatangani pada hari ini");
  if (anchor === -1) return documentXml;
  const tailStart = documentXml.lastIndexOf("<w:r ", anchor);
  const tailEnd = documentXml.indexOf("</w:p>", anchor);
  let tail = documentXml.slice(tailStart, tailEnd);

  let i = 0;
  tail = tail.replace(
    /<w:r( [^>]*)?><w:rPr>((?:(?!<\/w:rPr>)[\s\S])*?)<w:color w:val="C00000"\/>((?:(?!<\/w:rPr>)[\s\S])*?)<\/w:rPr><w:t>\*\*<\/w:t><\/w:r>/g,
    (_m, attrs: string | undefined, before: string, after: string) => {
      const value = values[i++];
      if (value === undefined) return _m;
      return `<w:r${attrs ?? ""}><w:rPr>${before}<w:b/><w:bCs/>${after}</w:rPr><w:t>${escapeXml(value)}</w:t></w:r>`;
    }
  );
  if (i !== values.length) return documentXml;
  // Stripping "[" / "]" leaves trailing/leading spaces (", tanggal "), which
  // Word drops unless the run declares xml:space="preserve".
  tail = tail.replace(/<w:t(?: [^>]*)?>([^<]*)<\/w:t>/g, (_m, text: string) =>
    `<w:t xml:space="preserve">${text.replace(/[[\]]/g, "")}</w:t>`
  );

  return documentXml.slice(0, tailStart) + tail + documentXml.slice(tailEnd);
}

export function buildSpalDocx(agreement: SpalAgreement): Buffer {
  const templates =
    agreement.kodeCustomer === MHU_KODE_CUSTOMER
      ? MHU_TEMPLATE_PATHS
      : TEMPLATE_PATHS;
  const templatePath =
    templates[agreement.operator as SpalOperator] ?? templates.SJN;
  const templateBuffer = readFileSync(templatePath);
  const zip = new PizZip(templateBuffer);
  let xml = zip.file("word/document.xml")!.asText();

  if (agreement.kodeCustomer === MHU_KODE_CUSTOMER) {
    xml = injectMhuNomorRuns(xml, agreement.nomor);
    xml = injectMhuKapalRuns(xml, agreement.kapal);
    xml = injectMhuPosisiRuns(xml, agreement.posisiKapal);
    xml = injectMhuLaycanRuns(xml, agreement);
    xml = injectMhuDeadfreightRuns(xml, agreement.deadfreight);
    xml = injectMhuUangTambangRuns(xml, agreement.uangTambang);
    xml = injectMhuDemurrageRuns(xml, agreement.dendaDemurrage);
    xml = injectMhuAsuransiRuns(
      xml,
      /ASURANSI <\/w:t><\/w:r>(?:(?!<\/w:p>)[\s\S])*?KAPAL DAN\/ATAU TONGKANG<\/w:t>/,
      agreement.asuransiKapal
    );
    xml = injectMhuAsuransiRuns(xml, /ASURANSI BARANG \(<\/w:t>/, agreement.asuransiCargo);
    xml = injectMhuAsuransiRuns(xml, /KEAGENAN /, agreement.keagenanKapal);
    xml = injectMhuRekeningRuns(xml, [agreement.namaBank, agreement.pemilikRekening, agreement.nomorRekening]);
    xml = injectMhuHeadingValueRuns(xml, "PELABUHAN MUAT", agreement.jettyMuat);
    xml = injectMhuHeadingValueRuns(xml, "PELABUHAN BONGKAR", agreement.jettyBongkar);
    xml = injectMhuTanggalRuns(xml, new Date());
  }

  xml = injectAlamatRuns(xml, agreement.alamat);
  xml = injectKapalRuns(xml, agreement.kapal);
  xml = injectKesediaanKapalRuns(xml, agreement);

  const demurrageClause = demurrageClauseText(agreement.dendaDemurrage);

  const replacements: Record<string, string> = {
    "%%NOMOR%%": agreement.nomor,
    "%%TANGGAL%%": formatTanggalID(new Date().toISOString().slice(0, 10)),
    "%%NAMA_PT%%": agreement.namaPt,
    "%%UANG_TAMBANG%%": formatRupiahAmount(agreement.uangTambang),
    "%%UANG_TAMBANG_TERBILANG%%": `${terbilang(
      Math.round(agreement.uangTambang)
    )} Rupiah Per Metrik Ton`,
    "%%DEADFREIGHT%%": `${formatRupiahAmount(agreement.deadfreight)} MT`,
    "%%JETTY_MUAT%%": agreement.jettyMuat,
    "%%JETTY_BONGKAR%%": agreement.jettyBongkar,
    "%%POSISI_KAPAL%%": agreement.posisiKapal,
    "%%TOTAL_HARI_MUAT_BONGKAR%%": agreement.totalHariMuatBongkar,
    "%%DEMURRAGE_CLAUSE%%": demurrageClause,
    "%%PENANDATANGAN%%": agreement.namaPenandatangan,
    "%%JABATAN%%": agreement.jabatan,
  };

  for (const [token, value] of Object.entries(replacements)) {
    xml = xml.split(token).join(escapeXml(value));
  }

  zip.file("word/document.xml", xml);

  if (agreement.kodeCustomer === MHU_KODE_CUSTOMER) {
    // The running footer ("Nomor: [**]") lives outside document.xml.
    for (const name of Object.keys(zip.files)) {
      if (!/^word\/footer\d*\.xml$/.test(name)) continue;
      const footer = zip.file(name)!.asText();
      if (footer.includes("Nomor: [**]")) {
        zip.file(name, footer.replace("Nomor: [**]", `Nomor: ${escapeXml(agreement.nomor)}`));
      }
    }
  }
  return zip.generate({ type: "nodebuffer", compression: "DEFLATE" });
}

export function buildSpalFilename(agreement: SpalAgreement): string {
  const safeNomor = agreement.nomor.replace(/[^a-zA-Z0-9-]+/g, "_");
  return `${agreement.operator}-SPAL-${safeNomor}.docx`;
}
