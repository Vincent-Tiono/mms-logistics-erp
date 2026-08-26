import type { Pool, RowDataPacket } from "mysql2/promise";

/**
 * Shared field-parsing/validation logic for Vessel and Trading — Trading
 * was scaffolded as an exact field-shape clone of Vessel, so both services
 * consume this instead of carrying their own copies (see CONTEXT.md's
 * Trading entry).
 */

export const ANCHORAGES = ["MUARA BERAU", "MUARA JAWA", "PRIMA ANCHORAGE"];
export const TERMS = ["FOB", "FAS", "CIF"];

export function clean(s: string | undefined): string {
  return (s ?? "").trim();
}

export async function cleanAnchorage(
  pool: Pool,
  s: string | undefined
): Promise<string> {
  const value = clean(s).toUpperCase();
  if (!value) return "";
  if (ANCHORAGES.includes(value)) return value;

  const [rows] = await pool.query<RowDataPacket[]>(
    "SELECT COUNT(*) AS c FROM jetty WHERE jetty=?",
    [value]
  );
  return Number(rows[0]?.c ?? 0) > 0 ? value : "";
}

export function cleanTerm(s: string | undefined): string {
  const value = clean(s).toUpperCase();
  return TERMS.includes(value) ? value : "";
}

export function toDate(s: string | undefined): string | null {
  const v = clean(s);
  if (v === "") return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return v;

  const ts = Date.parse(v);
  if (!Number.isNaN(ts)) return new Date(ts).toISOString().slice(0, 10);
  return null;
}

export function toDateTime(s: string | undefined): string | null {
  const v = clean(s);
  if (v === "") return null;

  const m = v.match(/^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})(:\d{2})?$/);
  if (m) return `${m[1]} ${m[2]}${m[3] ?? ":00"}`;

  const ts = Date.parse(v);
  if (!Number.isNaN(ts)) {
    return new Date(ts).toISOString().slice(0, 19).replace("T", " ");
  }
  return null;
}

export function toDecimal(s: string | undefined): number {
  const v = clean(s);
  if (v === "" || v === "-") return 0;
  const stripped = v.replace(/[, ]/g, "");
  const n = Number(stripped);
  return stripped !== "" && Number.isFinite(n) ? n : 0;
}

export function stowageOrSum(
  rawStowage: string,
  single: number,
  blending: number
): number {
  const stowage = toDecimal(rawStowage);
  return stowage === 0 ? single + blending : stowage;
}
