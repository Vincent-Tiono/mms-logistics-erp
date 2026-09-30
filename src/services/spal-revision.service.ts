import type { Pool, RowDataPacket } from "mysql2/promise";

export interface SpalRevisionMeta {
  agreementId: number;
  filename: string;
  mimeType: string;
  fileSize: number;
  uploadedAt: string;
}

export interface SpalRevisionFile {
  filename: string;
  mimeType: string;
  data: Buffer;
}

export const SPAL_REVISION_MIME_TYPES: Record<string, string> = {
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
};

export function resolveSpalRevisionMime(filename: string): string | null {
  const ext = filename.toLowerCase().split(".").pop() ?? "";
  return SPAL_REVISION_MIME_TYPES[ext] ?? null;
}

export async function listSpalRevisionMeta(
  pool: Pool,
  agreementIds: number[]
): Promise<Map<number, SpalRevisionMeta>> {
  const byId = new Map<number, SpalRevisionMeta>();
  if (agreementIds.length === 0) return byId;
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT agreement_id, filename, mime_type, file_size, uploaded_at
     FROM spal_revisions WHERE agreement_id IN (?)`,
    [agreementIds]
  );
  for (const r of rows) {
    byId.set(Number(r.agreement_id), {
      agreementId: Number(r.agreement_id),
      filename: String(r.filename),
      mimeType: String(r.mime_type),
      fileSize: Number(r.file_size),
      uploadedAt: String(r.uploaded_at),
    });
  }
  return byId;
}

/** Upload or replace (reupload) the revision document of one SPAL. */
export async function upsertSpalRevision(
  pool: Pool,
  input: {
    agreementId: number;
    filename: string;
    data: Buffer;
    uploadedBy: string | undefined;
  }
): Promise<{ ok: true; filename: string } | { ok: false; msg: string }> {
  const filename = input.filename.trim();
  const mimeType = resolveSpalRevisionMime(filename);
  if (filename === "" || input.data.length === 0) {
    return { ok: false, msg: "File wajib diunggah." };
  }
  if (!mimeType) {
    return { ok: false, msg: "File wajib berformat PDF atau DOCX." };
  }
  const [exists] = await pool.query<RowDataPacket[]>(
    "SELECT id FROM spal_agreements WHERE id=?",
    [input.agreementId]
  );
  if (exists.length === 0) {
    return { ok: false, msg: "Data SPAL tidak ditemukan." };
  }
  await pool.query(
    `INSERT INTO spal_revisions
       (agreement_id, filename, mime_type, file_size, file_data, uploaded_by)
     VALUES (?,?,?,?,?,?)
     ON DUPLICATE KEY UPDATE filename=VALUES(filename), mime_type=VALUES(mime_type),
       file_size=VALUES(file_size), file_data=VALUES(file_data),
       uploaded_by=VALUES(uploaded_by), uploaded_at=CURRENT_TIMESTAMP`,
    [
      input.agreementId,
      filename,
      mimeType,
      input.data.length,
      input.data,
      input.uploadedBy ?? null,
    ]
  );
  return { ok: true, filename };
}

export async function getSpalRevisionFile(
  pool: Pool,
  agreementId: number
): Promise<SpalRevisionFile | null> {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT filename, mime_type AS mimeType, file_data AS data
     FROM spal_revisions WHERE agreement_id=?`,
    [agreementId]
  );
  const row = rows[0];
  if (!row) return null;
  return {
    filename: String(row.filename),
    mimeType: String(row.mimeType),
    data: row.data as Buffer,
  };
}
