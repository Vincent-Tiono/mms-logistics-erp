import type { Pool, ResultSetHeader, RowDataPacket } from "mysql2/promise";

export const KONTRAK_OPERATORS = ["SJN", "SNP"] as const;
export type KontrakOperator = (typeof KONTRAK_OPERATORS)[number];

export type ActionResult =
  | { ok: true; msg: string }
  | { ok: false; msg: string };

export interface KontrakCustomerContractRow {
  id: number;
  operator: KontrakOperator;
  customer: string;
  filename: string;
  fileSize: number;
  uploadedBy: string | null;
  uploadedAt: string;
}

export interface KontrakCustomerContractFile {
  filename: string;
  mimeType: string;
  data: Buffer;
}

function clean(s: string | undefined): string {
  return (s ?? "").trim();
}

export async function listKontrakCustomerContracts(
  pool: Pool
): Promise<KontrakCustomerContractRow[]> {
  const [rows] = await pool.query<(KontrakCustomerContractRow & RowDataPacket)[]>(
    `SELECT id, operator, customer, filename, file_size AS fileSize,
            uploaded_by AS uploadedBy, uploaded_at AS uploadedAt
     FROM kontrak_customer_contracts
     ORDER BY uploaded_at DESC, id DESC`
  );
  return rows;
}

export async function createKontrakCustomerContract(
  pool: Pool,
  input: {
    operator: string;
    customer: string;
    filename: string;
    mimeType: string;
    data: Buffer;
    uploadedBy: string | undefined;
  }
): Promise<{ ok: true; id: number } | { ok: false; msg: string }> {
  const operator = clean(input.operator).toUpperCase();
  const customer = clean(input.customer);
  const filename = clean(input.filename);

  if (!KONTRAK_OPERATORS.includes(operator as KontrakOperator)) {
    return { ok: false, msg: "Operator wajib SJN atau SNP." };
  }
  if (customer === "") {
    return { ok: false, msg: "Customer wajib dipilih." };
  }
  if (filename === "" || input.data.length === 0) {
    return { ok: false, msg: "File PDF wajib diunggah." };
  }
  if (input.mimeType !== "application/pdf") {
    return { ok: false, msg: "File wajib berformat PDF." };
  }

  const [result] = await pool.query<ResultSetHeader>(
    `INSERT INTO kontrak_customer_contracts
       (operator, customer, filename, mime_type, file_size, file_data, uploaded_by)
     VALUES (?,?,?,?,?,?,?)`,
    [
      operator,
      customer,
      filename,
      input.mimeType,
      input.data.length,
      input.data,
      input.uploadedBy ?? null,
    ]
  );

  return { ok: true, id: result.insertId };
}

export async function getKontrakCustomerContractFile(
  pool: Pool,
  id: number
): Promise<KontrakCustomerContractFile | null> {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT filename, mime_type AS mimeType, file_data AS data
     FROM kontrak_customer_contracts WHERE id=?`,
    [id]
  );
  const row = rows[0];
  if (!row) return null;
  return {
    filename: String(row.filename),
    mimeType: String(row.mimeType),
    data: row.data as Buffer,
  };
}

export async function deleteKontrakCustomerContract(
  pool: Pool,
  idRaw: string
): Promise<ActionResult> {
  const id = Number(idRaw);
  if (!(id > 0)) {
    return { ok: false, msg: "ID kosong / tidak valid." };
  }
  const [result] = await pool.query<ResultSetHeader>(
    "DELETE FROM kontrak_customer_contracts WHERE id=?",
    [id]
  );
  if (result.affectedRows === 0) {
    return { ok: false, msg: "Data kontrak tidak ditemukan." };
  }
  return { ok: true, msg: "Kontrak berhasil dihapus." };
}
