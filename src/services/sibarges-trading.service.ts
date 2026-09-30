import type { Pool, ResultSetHeader, RowDataPacket } from "mysql2/promise";
import { addDaysYmd, romanMonth } from "../lib/date.js";
import { clean, cleanTerm, toDate, toDecimal } from "../lib/vessel-fields.js";

export type ActionResult =
  | { ok: true; msg: string }
  | { ok: false; msg: string };

export interface SibargesTradingRow {
  id: number;
  si_no: string;
  si_type: string;
  shipper: string;
  consignee: string;
  notify_party: string | null;
  port_of_loading: string;
  port_of_discharge: string;
  tugboat: string;
  barge: string;
  laycan_start: string | null;
  laycan_end: string | null;
  description_of_goods: string | null;
  quantity: string;
  term_of_delivery: string | null;
  created_at: string;
}

export interface SibargesTradingInput {
  id?: string;
  si_type?: string;
  shipper?: string;
  consignee?: string;
  notify_party?: string;
  port_of_loading?: string;
  port_of_discharge?: string;
  tugboat?: string;
  barge?: string;
  laycan_start?: string;
  laycan_end?: string;
  description_of_goods?: string;
  quantity?: string;
  term_of_delivery?: string;
}

const SI_TYPES = ["SJN", "SNP"];

function deriveLaycanEnd(laycanStart: string | null): string | null {
  return laycanStart ? addDaysYmd(laycanStart, 1) : null;
}

/** SI-{si_type}/{roman laycan month}/{laycan year}/{id, 3-digit min}/1 */
function buildSiNo(siType: string, laycanStart: string | null, id: number): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(laycanStart ?? "");
  if (!m) return "";
  const year = m[1];
  const month = romanMonth(Number(m[2]));
  const seq = String(id).padStart(3, "0");
  return `SI-${siType}/${month}/${year}/${seq}/1`;
}

function cleanSiType(s: string | undefined): string {
  const value = clean(s).toUpperCase();
  return SI_TYPES.includes(value) ? value : "";
}

async function cleanShipperCode(pool: Pool, s: string | undefined): Promise<string> {
  const value = clean(s).toUpperCase();
  if (!value) return "";
  const [rows] = await pool.query<RowDataPacket[]>(
    "SELECT COUNT(*) AS c FROM shipper WHERE shipper=?",
    [value]
  );
  return Number(rows[0]?.c ?? 0) > 0 ? value : "";
}

async function cleanJettyCode(pool: Pool, s: string | undefined): Promise<string> {
  const value = clean(s).toUpperCase();
  if (!value) return "";
  const [rows] = await pool.query<RowDataPacket[]>(
    "SELECT COUNT(*) AS c FROM jetty WHERE jetty=?",
    [value]
  );
  return Number(rows[0]?.c ?? 0) > 0 ? value : "";
}

export async function listSibargesTrading(
  pool: Pool,
  keyword: string
): Promise<SibargesTradingRow[]> {
  const kw = clean(keyword);
  let sql =
    `SELECT id, si_no, si_type, shipper, consignee, notify_party, port_of_loading, port_of_discharge, tugboat, barge,` +
    ` laycan_start, laycan_end, description_of_goods, quantity, term_of_delivery, created_at FROM sibarges_trading`;
  const params: string[] = [];

  if (kw !== "") {
    sql +=
      " WHERE si_type LIKE ? OR shipper LIKE ? OR consignee LIKE ? OR notify_party LIKE ? OR port_of_loading LIKE ? OR port_of_discharge LIKE ? OR tugboat LIKE ? OR barge LIKE ?";
    const like = `%${kw}%`;
    params.push(like, like, like, like, like, like, like, like);
  }
  sql += " ORDER BY created_at DESC, id DESC LIMIT 500";

  const [rows] = await pool.query<(SibargesTradingRow & RowDataPacket)[]>(
    { sql, dateStrings: true },
    params
  );
  return rows;
}

async function validateInput(pool: Pool, input: SibargesTradingInput) {
  const si_type = cleanSiType(input.si_type);
  const shipper = await cleanShipperCode(pool, input.shipper);
  const consignee = clean(input.consignee) || "TO ORDER";
  const notify_party = clean(input.notify_party) || "TO ORDER";
  const port_of_loading = await cleanJettyCode(pool, input.port_of_loading);
  const port_of_discharge = await cleanJettyCode(pool, input.port_of_discharge);
  const tugboat = clean(input.tugboat);
  const barge = clean(input.barge);
  const laycan_start = toDate(input.laycan_start);
  const laycan_end = toDate(input.laycan_end) ?? deriveLaycanEnd(laycan_start);
  const description_of_goods = clean(input.description_of_goods);
  const quantity = toDecimal(input.quantity);
  const term_of_delivery = cleanTerm(input.term_of_delivery);

  const valid =
    !!si_type &&
    !!shipper &&
    !!consignee &&
    !!port_of_loading &&
    !!port_of_discharge &&
    !!tugboat &&
    !!barge &&
    !!laycan_start &&
    !!laycan_end &&
    !!term_of_delivery;

  return {
    valid,
    si_type,
    shipper,
    consignee,
    notify_party,
    port_of_loading,
    port_of_discharge,
    tugboat,
    barge,
    laycan_start,
    laycan_end,
    description_of_goods,
    quantity,
    term_of_delivery,
  };
}

export async function createSibargesTrading(
  pool: Pool,
  input: SibargesTradingInput
): Promise<ActionResult> {
  const f = await validateInput(pool, input);
  if (!f.valid) {
    return {
      ok: false,
      msg: "SI Type, Shipper, Consignee, Port of Loading, Port of Discharge, Tugboat, Barge, Laycan Start, dan Term of Delivery wajib diisi/valid.",
    };
  }

  const [result] = await pool.query<ResultSetHeader>(
    `INSERT INTO sibarges_trading
      (si_type, shipper, consignee, notify_party, port_of_loading, port_of_discharge, tugboat, barge, laycan_start, laycan_end, description_of_goods, quantity, term_of_delivery)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [
      f.si_type,
      f.shipper,
      f.consignee,
      f.notify_party || null,
      f.port_of_loading,
      f.port_of_discharge,
      f.tugboat,
      f.barge,
      f.laycan_start,
      f.laycan_end,
      f.description_of_goods || null,
      f.quantity,
      f.term_of_delivery,
    ]
  );

  const siNo = buildSiNo(f.si_type, f.laycan_start, result.insertId);
  await pool.query("UPDATE sibarges_trading SET si_no=? WHERE id=?", [siNo, result.insertId]);

  return { ok: true, msg: "Data SI Barges Trading berhasil ditambah." };
}

export async function updateSibargesTrading(
  pool: Pool,
  input: SibargesTradingInput
): Promise<ActionResult> {
  const id = Number(input.id ?? 0);
  if (!(id > 0)) return { ok: false, msg: "ID tidak valid." };

  const f = await validateInput(pool, input);
  if (!f.valid) {
    return { ok: false, msg: "Data update tidak valid." };
  }

  const [existing] = await pool.query<RowDataPacket[]>(
    "SELECT COUNT(*) AS c FROM sibarges_trading WHERE id=?",
    [id]
  );
  if (Number(existing[0]?.c ?? 0) === 0) {
    return { ok: false, msg: "Data tidak ditemukan." };
  }

  const siNo = buildSiNo(f.si_type, f.laycan_start, id);

  await pool.query(
    `UPDATE sibarges_trading
     SET si_no=?, si_type=?, shipper=?, consignee=?, notify_party=?, port_of_loading=?, port_of_discharge=?, tugboat=?, barge=?,
         laycan_start=?, laycan_end=?, description_of_goods=?, quantity=?, term_of_delivery=?
     WHERE id=?`,
    [
      siNo,
      f.si_type,
      f.shipper,
      f.consignee,
      f.notify_party || null,
      f.port_of_loading,
      f.port_of_discharge,
      f.tugboat,
      f.barge,
      f.laycan_start,
      f.laycan_end,
      f.description_of_goods || null,
      f.quantity,
      f.term_of_delivery,
      id,
    ]
  );

  return { ok: true, msg: "Data SI Barges Trading berhasil diupdate." };
}

export async function deleteSibargesTrading(
  pool: Pool,
  idRaw: string
): Promise<ActionResult> {
  const id = Number(idRaw ?? 0);
  if (!(id > 0)) return { ok: false, msg: "ID tidak valid." };

  await pool.query("DELETE FROM sibarges_trading WHERE id=?", [id]);
  return { ok: true, msg: "Data SI Barges Trading berhasil dihapus." };
}

export async function deleteAllSibargesTrading(
  pool: Pool
): Promise<ActionResult> {
  await pool.query("DELETE FROM sibarges_trading");
  return { ok: true, msg: "Semua data SI Barges Trading berhasil dihapus." };
}
