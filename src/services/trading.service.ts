import type { Pool, RowDataPacket } from "mysql2/promise";
import { buildCsvLine, parseCsv } from "../lib/csv-parser.js";
import {
  cleanAnchorage,
  cleanTerm,
  clean,
  stowageOrSum,
  toDate,
  toDateTime,
  toDecimal,
} from "../lib/vessel-fields.js";

export type ActionResult =
  | { ok: true; msg: string }
  | { ok: false; msg: string };

export interface TradingRow {
  no_pk: string;
  no_si_vessel: string;
  buyer: string;
  mothervessel: string;
  anchorage: string | null;
  term: string | null;
  laycan_start: string | null;
  laycan_end: string | null;
  ta_vessel: string | null;
  pkk: string | null;
  rkbm: string | null;
  single_mt: string;
  blending_mt: string;
  stowageplan_mt: string;
  loading_rate_kontrak: string;
  created_at: string;
}

export interface TradingInput {
  no_pk: string;
  no_si_vessel: string;
  buyer: string;
  mothervessel: string;
  anchorage: string;
  term: string;
  laycan_start: string;
  laycan_end: string;
  ta_vessel: string;
  pkk: string;
  rkbm: string;
  single_mt: string;
  blending_mt: string;
  stowageplan_mt: string;
  loading_rate_kontrak: string;
}

export async function listTradings(
  pool: Pool,
  keyword: string
): Promise<TradingRow[]> {
  const kw = clean(keyword);
  let sql =
    `SELECT no_pk, no_si_vessel, buyer, mothervessel, anchorage, term, laycan_start, laycan_end, ta_vessel, pkk, rkbm,` +
    ` single_mt, blending_mt, stowageplan_mt, loading_rate_kontrak, created_at FROM trading`;
  const params: string[] = [];

  if (kw !== "") {
    sql +=
      " WHERE no_pk LIKE ? OR no_si_vessel LIKE ? OR buyer LIKE ? OR mothervessel LIKE ? OR anchorage LIKE ? OR term LIKE ?";
    const like = `%${kw}%`;
    params.push(like, like, like, like, like, like);
  }
  sql += " ORDER BY created_at DESC, no_pk DESC LIMIT 500";

  const [rows] = await pool.query<(TradingRow & RowDataPacket)[]>(
    { sql, dateStrings: true },
    params
  );
  return rows;
}

export async function createTrading(
  pool: Pool,
  input: TradingInput
): Promise<ActionResult> {
  const no_pk = clean(input.no_pk);
  const no_si_vessel = clean(input.no_si_vessel);
  const buyer = clean(input.buyer);
  const mothervessel = clean(input.mothervessel);
  const anchorage = await cleanAnchorage(pool, input.anchorage);
  const term = cleanTerm(input.term);

  if (
    !no_pk ||
    !no_si_vessel ||
    !buyer ||
    !anchorage ||
    !term
  ) {
    return {
      ok: false,
      msg: "No. Reff, No SI Vessel, Buyer, Anchorage, dan Term wajib diisi.",
    };
  }

  const single = toDecimal(input.single_mt);
  const blending = toDecimal(input.blending_mt);
  const stowage = stowageOrSum(input.stowageplan_mt, single, blending);

  try {
    await pool.query(
      `INSERT INTO trading
        (no_pk, no_si_vessel, buyer, mothervessel, anchorage, term, laycan_start, laycan_end, ta_vessel, pkk, rkbm, single_mt, blending_mt, stowageplan_mt, loading_rate_kontrak)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [
        no_pk,
        no_si_vessel,
        buyer,
        mothervessel,
        anchorage,
        term,
        toDate(input.laycan_start),
        toDate(input.laycan_end),
        toDateTime(input.ta_vessel),
        toDateTime(input.pkk),
        toDateTime(input.rkbm),
        single,
        blending,
        stowage,
        toDecimal(input.loading_rate_kontrak),
      ]
    );
  } catch (err) {
    if (err && typeof err === "object" && "code" in err && err.code === "ER_DUP_ENTRY") {
      return { ok: false, msg: "No. Reff sudah ada. Harus unik." };
    }
    throw err;
  }

  return { ok: true, msg: "Data trading berhasil ditambah." };
}

export async function updateTrading(
  pool: Pool,
  input: TradingInput
): Promise<ActionResult> {
  const no_pk = clean(input.no_pk);
  const no_si_vessel = clean(input.no_si_vessel);
  const buyer = clean(input.buyer);
  const mothervessel = clean(input.mothervessel);
  const anchorage = await cleanAnchorage(pool, input.anchorage);
  const term = cleanTerm(input.term);

  if (
    !no_pk ||
    !no_si_vessel ||
    !buyer ||
    !anchorage ||
    !term
  ) {
    return { ok: false, msg: "Data update tidak valid." };
  }

  const [existing] = await pool.query<RowDataPacket[]>(
    "SELECT COUNT(*) AS c FROM trading WHERE no_pk=?",
    [no_pk]
  );
  if (Number(existing[0]?.c ?? 0) === 0) {
    return { ok: false, msg: "No. Reff tidak ditemukan." };
  }

  const single = toDecimal(input.single_mt);
  const blending = toDecimal(input.blending_mt);
  const stowage = stowageOrSum(input.stowageplan_mt, single, blending);

  await pool.query(
    `UPDATE trading
     SET no_si_vessel=?, buyer=?, mothervessel=?, anchorage=?, term=?, laycan_start=?, laycan_end=?, ta_vessel=?, pkk=?, rkbm=?,
         single_mt=?, blending_mt=?, stowageplan_mt=?, loading_rate_kontrak=?
     WHERE no_pk=?`,
    [
      no_si_vessel,
      buyer,
      mothervessel,
      anchorage,
      term,
      toDate(input.laycan_start),
      toDate(input.laycan_end),
      toDateTime(input.ta_vessel),
      toDateTime(input.pkk),
      toDateTime(input.rkbm),
      single,
      blending,
      stowage,
      toDecimal(input.loading_rate_kontrak),
      no_pk,
    ]
  );

  return { ok: true, msg: "Data trading berhasil diupdate." };
}

export async function deleteTrading(
  pool: Pool,
  noPk: string
): Promise<ActionResult> {
  const no_pk = clean(noPk);
  if (!no_pk) {
    return { ok: false, msg: "No. Reff kosong." };
  }

  await pool.query("DELETE FROM trading WHERE no_pk=?", [no_pk]);
  return { ok: true, msg: "Data trading berhasil dihapus." };
}

export async function deleteAllTradings(pool: Pool): Promise<ActionResult> {
  await pool.query("DELETE FROM trading");
  return { ok: true, msg: "Semua data trading berhasil dihapus." };
}

const IMPORT_REQUIRED_COLUMNS = [
  "no_pk",
  "no_si_vessel",
  "buyer",
  "mothervessel",
  "anchorage",
  "term",
  "laycan_start",
  "laycan_end",
  "ta_vessel",
  "single_mt",
  "blending_mt",
  "stowageplan_mt",
  "loading_rate_kontrak",
];

export const TRADING_TEMPLATE_COLUMNS: readonly string[] = [
  "no_pk",
  "no_si_vessel",
  "buyer",
  "mothervessel",
  "anchorage",
  "term",
  "laycan_start",
  "laycan_end",
  "ta_vessel",
  "pkk",
  "rkbm",
  "single_mt",
  "blending_mt",
  "stowageplan_mt",
  "loading_rate_kontrak",
];

export function buildTradingTemplateCsv(): { filename: string; csv: string } {
  const lines = [
    buildCsvLine(TRADING_TEMPLATE_COLUMNS),
    buildCsvLine([
      "G.25-052", "060", "BCPCL", "MV. KENZEN", "MUARA BERAU", "FOB",
      "2025-11-05", "2025-11-14", "2025-11-07 08:00", "2025-11-08 09:00",
      "2025-11-09 10:00", "60500", "0", "60500", "10000",
    ]),
  ];
  return { filename: "trading_template.csv", csv: lines.join("\n") + "\n" };
}

export async function importTradingCsv(
  pool: Pool,
  csvText: string
): Promise<ActionResult> {
  const rows = parseCsv(csvText);
  const header = rows[0];
  if (!header || header.length === 0) {
    return { ok: false, msg: "CSV kosong / header tidak ditemukan." };
  }

  const normalizedHeader = header.map((h) => h.trim().toLowerCase());
  for (const col of IMPORT_REQUIRED_COLUMNS) {
    if (!normalizedHeader.includes(col)) {
      return {
        ok: false,
        msg: `Header CSV salah. Wajib ada kolom: ${IMPORT_REQUIRED_COLUMNS.join(", ")}`,
      };
    }
  }

  const colIndex = new Map(normalizedHeader.map((h, i) => [h, i]));
  const cell = (row: string[], col: string) =>
    row[colIndex.get(col) ?? -1] ?? "";

  let inserted = 0;
  let skipped = 0;
  let errors = 0;

  for (const row of rows.slice(1)) {
    if (row.length === 1 && row[0] === "") continue; // trailing blank line

    const no_pk = clean(cell(row, "no_pk"));
    const no_si_vessel = clean(cell(row, "no_si_vessel"));
    const buyer = clean(cell(row, "buyer"));
    const mothervessel = clean(cell(row, "mothervessel"));
    const anchorage = await cleanAnchorage(pool, cell(row, "anchorage"));
    const term = cleanTerm(cell(row, "term"));

    if (
      !no_pk ||
      !no_si_vessel ||
      !buyer ||
      !anchorage ||
      !term
    ) {
      errors++;
      continue;
    }

    const [existing] = await pool.query<RowDataPacket[]>(
      "SELECT COUNT(*) AS c FROM trading WHERE no_pk=?",
      [no_pk]
    );
    if (Number(existing[0]?.c ?? 0) > 0) {
      skipped++;
      continue;
    }

    const single = toDecimal(cell(row, "single_mt"));
    const blending = toDecimal(cell(row, "blending_mt"));
    const stowage = stowageOrSum(cell(row, "stowageplan_mt"), single, blending);

    try {
      await pool.query(
        `INSERT INTO trading
          (no_pk, no_si_vessel, buyer, mothervessel, anchorage, term, laycan_start, laycan_end, ta_vessel, pkk, rkbm, single_mt, blending_mt, stowageplan_mt, loading_rate_kontrak)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [
          no_pk,
          no_si_vessel,
          buyer,
          mothervessel,
          anchorage,
          term,
          toDate(cell(row, "laycan_start")),
          toDate(cell(row, "laycan_end")),
          toDateTime(cell(row, "ta_vessel")),
          toDateTime(cell(row, "pkk")),
          toDateTime(cell(row, "rkbm")),
          single,
          blending,
          stowage,
          toDecimal(cell(row, "loading_rate_kontrak")),
        ]
      );
      inserted++;
    } catch {
      errors++;
    }
  }

  return {
    ok: true,
    msg: `Import selesai. Inserted: ${inserted}, Skipped (duplicate No. Reff): ${skipped}, Error: ${errors}`,
  };
}
