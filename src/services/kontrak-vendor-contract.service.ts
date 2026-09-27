import type { Pool, ResultSetHeader, RowDataPacket } from "mysql2/promise";

export const KONTRAK_CUSTOMERS = ["SJN", "SNP"] as const;
export type KontrakCustomer = (typeof KONTRAK_CUSTOMERS)[number];

export type ActionResult =
  | { ok: true; msg: string }
  | { ok: false; msg: string };

export interface KontrakVendorContractRow {
  id: number;
  customer: KontrakCustomer;
  vendor: string;
  filename: string;
  fileSize: number;
  uploadedBy: string | null;
  uploadedAt: string;
}

export interface KontrakVendorContractFile {
  filename: string;
  mimeType: string;
  data: Buffer;
}

function clean(s: string | undefined): string {
  return (s ?? "").trim();
}

export async function listKontrakVendorContracts(
  pool: Pool
): Promise<KontrakVendorContractRow[]> {
  const [rows] = await pool.query<(KontrakVendorContractRow & RowDataPacket)[]>(
    `SELECT id, customer, vendor, filename, file_size AS fileSize,
            uploaded_by AS uploadedBy, uploaded_at AS uploadedAt
     FROM kontrak_vendor_contracts
     ORDER BY uploaded_at DESC, id DESC`
  );
  return rows;
}

export async function createKontrakVendorContract(
  pool: Pool,
  input: {
    customer: string;
    vendor: string;
    filename: string;
    mimeType: string;
    data: Buffer;
    uploadedBy: string | undefined;
  }
): Promise<{ ok: true; id: number } | { ok: false; msg: string }> {
  const customer = clean(input.customer).toUpperCase();
  const vendor = clean(input.vendor);
  const filename = clean(input.filename);

  if (!KONTRAK_CUSTOMERS.includes(customer as KontrakCustomer)) {
    return { ok: false, msg: "Customer wajib SJN atau SNP." };
  }
  if (vendor === "") {
    return { ok: false, msg: "Vendor wajib dipilih." };
  }
  if (filename === "" || input.data.length === 0) {
    return { ok: false, msg: "File PDF wajib diunggah." };
  }
  if (input.mimeType !== "application/pdf") {
    return { ok: false, msg: "File wajib berformat PDF." };
  }

  const [result] = await pool.query<ResultSetHeader>(
    `INSERT INTO kontrak_vendor_contracts
       (customer, vendor, filename, mime_type, file_size, file_data, uploaded_by)
     VALUES (?,?,?,?,?,?,?)`,
    [
      customer,
      vendor,
      filename,
      input.mimeType,
      input.data.length,
      input.data,
      input.uploadedBy ?? null,
    ]
  );

  return { ok: true, id: result.insertId };
}

export async function getKontrakVendorContractFile(
  pool: Pool,
  id: number
): Promise<KontrakVendorContractFile | null> {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT filename, mime_type AS mimeType, file_data AS data
     FROM kontrak_vendor_contracts WHERE id=?`,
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

export async function deleteKontrakVendorContract(
  pool: Pool,
  idRaw: string
): Promise<ActionResult> {
  const id = Number(idRaw);
  if (!(id > 0)) {
    return { ok: false, msg: "ID kosong / tidak valid." };
  }
  const [result] = await pool.query<ResultSetHeader>(
    "DELETE FROM kontrak_vendor_contracts WHERE id=?",
    [id]
  );
  if (result.affectedRows === 0) {
    return { ok: false, msg: "Data kontrak tidak ditemukan." };
  }
  return { ok: true, msg: "Kontrak berhasil dihapus." };
}
