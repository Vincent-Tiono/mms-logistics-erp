import path from "node:path";
import { fileURLToPath } from "node:url";
import archiver from "archiver";
import type { Pool, RowDataPacket } from "mysql2/promise";
import PDFDocument from "pdfkit";
import { addDaysYmd } from "../lib/date.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.join(__dirname, "..", "..");
const LOGO_DIR = path.join(projectRoot, "assets", "img", "logo");

const MONTH_ABBR = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

const PDF_ROW_COLUMNS = `
  t.id, t.si_no, t.si_type,
  t.shipper AS shipper_code, shipper.pt AS shipper_pt, shipper.nama_lengkap AS shipper_name,
  t.consignee, t.notify_party,
  t.port_of_loading AS port_of_loading_code, pol.nama_panjang AS port_of_loading_name,
  t.port_of_discharge AS port_of_discharge_code, pod.nama_panjang AS port_of_discharge_name,
  t.tugboat, t.barge,
  t.laycan_start, t.laycan_end,
  t.description_of_goods, t.quantity, t.term_of_delivery,
  t.created_at
`;

export interface SibargesTradingPdfRow extends RowDataPacket {
  id: number;
  si_no: string;
  si_type: string;
  shipper_code: string;
  shipper_pt: string | null;
  shipper_name: string | null;
  consignee: string;
  notify_party: string | null;
  port_of_loading_code: string;
  port_of_loading_name: string | null;
  port_of_discharge_code: string;
  port_of_discharge_name: string | null;
  tugboat: string;
  barge: string;
  laycan_start: string | null;
  laycan_end: string | null;
  description_of_goods: string | null;
  quantity: number;
  term_of_delivery: string | null;
  created_at: string;
}

export async function fetchTradingPdfRow(
  pool: Pool,
  id: number
): Promise<SibargesTradingPdfRow | null> {
  const [rows] = await pool.query<SibargesTradingPdfRow[]>(
    {
      sql: `SELECT ${PDF_ROW_COLUMNS} FROM sibarges_trading t
            LEFT JOIN shipper ON shipper.shipper = t.shipper
            LEFT JOIN jetty pol ON pol.jetty = t.port_of_loading
            LEFT JOIN jetty pod ON pod.jetty = t.port_of_discharge
            WHERE t.id=? LIMIT 1`,
      dateStrings: true,
    },
    [id]
  );
  return rows[0] ?? null;
}

export async function fetchTradingPdfRows(
  pool: Pool,
  ids: number[]
): Promise<SibargesTradingPdfRow[]> {
  if (ids.length === 0) return [];
  const [rows] = await pool.query<SibargesTradingPdfRow[]>(
    {
      sql: `SELECT ${PDF_ROW_COLUMNS} FROM sibarges_trading t
            LEFT JOIN shipper ON shipper.shipper = t.shipper
            LEFT JOIN jetty pol ON pol.jetty = t.port_of_loading
            LEFT JOIN jetty pod ON pod.jetty = t.port_of_discharge
            WHERE t.id IN (?)`,
      dateStrings: true,
    },
    [ids]
  );
  return rows;
}

function formatDmySpace(ymd: string | null): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec((ymd ?? "").trim());
  if (!m) return "";
  return `${m[3]} ${MONTH_ABBR[Number(m[2]) - 1] ?? ""} ${m[1].slice(2)}`;
}

function formatDocumentDate(ymd: string | null): string {
  const prev = addDaysYmd((ymd ?? "").trim().slice(0, 10), -1);
  const m = prev ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(prev) : null;
  if (!m) return "";
  return `${m[3]} ${(MONTH_ABBR[Number(m[2]) - 1] ?? "").toUpperCase()} ${m[1]}`;
}

export function buildSibargesTradingPdfFilename(row: SibargesTradingPdfRow): string {
  const tugboat = (row.tugboat ?? "").trim();
  const barge = (row.barge ?? "").trim();

  const siType = (row.si_type ?? "").trim();

  let name = [
    `${row.id}. ${siType}`.trim(),
    "SI",
    tugboat,
    barge,
    formatDmySpace(row.laycan_start),
    formatDmySpace(row.laycan_end),
  ]
    .filter((part) => part !== "")
    .join(" - ");
  name = name.replace(/[\\/:*?"<>|]+/g, "_");
  name = name.replace(/\s+/g, " ");

  return name.trim() + ".pdf";
}

function logoFileFor(siType: string): { file: string; width: number } {
  return siType === "SNP" ? { file: "snp.png", width: 160 } : { file: "sjn.png", width: 210 };
}

const SHIPPING_DOCUMENTS: Array<{ text: string; indent?: boolean }> = [
  {
    text: '1. Bill of Lading "Clean on Board" (3 Original + 7 Copy Non Negotiable) Marked Freight Payable',
  },
  { text: "2. Cargo Manifest (3 Original + 7 Copy Non Negotiable)" },
  { text: "3. IIA Certificates ( ASTM Standard )" },
  {
    text: "a. Certificate of Sampling and Analysis (COA); issued by SURVEYOR (1 Original + 7 Copy)",
    indent: true,
  },
  {
    text: "b. Certificate of Weight (COW); issued by SURVEYOR (1 Original + 7 Copy)",
    indent: true,
  },
  {
    text: "c. Draft Survey Report (DSR); issued by SURVEYOR (1 Original + 7 Copy)",
    indent: true,
  },
  {
    text: "d. Certificate of Hold Cleanliness ; issued by SURVEYOR (1 Original + 7 Copy)",
    indent: true,
  },
  {
    text: "e. Certificate of Origin; issued by SURVEYOR (1 original + 7 Copy)",
    indent: true,
  },
  {
    text: "4. Certificate of Origin (COO); issued by Chamber of Commerce (1 Original + 1 Triplicate + 7 Copy NonNegotiable)",
  },
  { text: "5. Copy Surat Keterangan Asal Barang ( SKAB )" },
  { text: "6. Copy Bukti Bayar Royalti" },
  { text: "7. Copy LHV" },
];

/** Renders the SI Barges Trading "Shipping Instruction" letter PDF for one row. */
export function renderSibargesTradingPdf(row: SibargesTradingPdfRow): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: "A4",
      margins: { top: 30, bottom: 60, left: 60, right: 60 },
    });
    const chunks: Buffer[] = [];
    doc.on("data", (chunk: Buffer) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);

    const pageWidth = doc.page.width;
    const marginLeft = doc.page.margins.left;
    const marginRight = doc.page.margins.right;
    const rightEdge = pageWidth - marginRight;

    const { file, width: logoWidth } = logoFileFor((row.si_type ?? "").toUpperCase());
    try {
      const logoPath = path.join(LOGO_DIR, file);
      const { width: srcWidth, height: srcHeight } = (
        doc as unknown as { openImage(src: string): { width: number; height: number } }
      ).openImage(logoPath);
      const logoHeight = (srcHeight / srcWidth) * logoWidth;
      doc.image(logoPath, rightEdge - logoWidth, doc.page.margins.top, { width: logoWidth });
      doc.y = doc.page.margins.top + logoHeight;
    } catch {
      // logo missing/unreadable: continue without it
    }

    const date = formatDocumentDate(row.laycan_start) || "[Date]";
    const siNo = (row.si_no ?? "").trim() || "[No.]";
    const shipperPt = (row.shipper_pt ?? "").trim();
    const shipperName = (row.shipper_name ?? "").trim();
    const shipper = [shipperPt, shipperName].filter(Boolean).join("\n") || "[Shipper]";
    const consignee = (row.consignee ?? "").trim() || "TO ORDER";
    const notifyParty = (row.notify_party ?? "").trim() || "TO ORDER";
    const portOfLoading =
      (row.port_of_loading_name || row.port_of_loading_code || "").trim() ||
      "[Port of Loading]";
    const portOfDischarge =
      (row.port_of_discharge_name || row.port_of_discharge_code || "").trim() ||
      "[Port of Discharge]";
    const tugboat = (row.tugboat ?? "").trim();
    const barge = (row.barge ?? "").trim();
    const bargeNomination = `${tugboat} / ${barge} Or Subs`.trim() || "[Barge Nomination]";
    const laycanStart = formatDmySpace(row.laycan_start);
    const laycanEnd = formatDmySpace(row.laycan_end);
    const laycan = laycanStart || laycanEnd ? `${laycanStart} - ${laycanEnd}` : "[Laycan]";
    const bargeWindow = formatDmySpace(row.laycan_start) || "[Barge Window]";
    const descriptionOfGoods = (row.description_of_goods ?? "").trim() || "[Description of Goods]";
    const qty = Number(row.quantity ?? 0);
    const quantity =
      qty > 0
        ? `${qty.toLocaleString("en-US", { maximumFractionDigits: 0 })} MT+/-10%`
        : "-";
    const termOfDelivery = (row.term_of_delivery ?? "").trim() || "[Term of Delivery]";

    doc.moveDown(1.5);
    doc.font("Helvetica-Bold").fontSize(18).text("SHIPPING INSTRUCTION", marginLeft, doc.y, {
      width: rightEdge - marginLeft,
      align: "center",
    });

    doc.moveDown(2);
    doc.fontSize(9);
    const labelWidth = 150;
    const valueX = marginLeft + labelWidth + 12;
    const valueWidth = rightEdge - valueX;

    const addRow = (label: string, value: string) => {
      const y = doc.y;
      const text = value || " ";
      doc.font("Helvetica");
      const lineHeight = doc.currentLineHeight();
      const valueHeight = doc.heightOfString(text, { width: valueWidth });
      // multi-line value: vertically center label and colon against it
      const labelY = valueHeight >= lineHeight * 1.5 ? y + (valueHeight - lineHeight) / 2 : y;
      doc.text(label, marginLeft, labelY, { width: labelWidth, lineBreak: false });
      doc.text(":", marginLeft + labelWidth, labelY, { lineBreak: false });
      doc.text(text, valueX, y, { width: valueWidth });
      doc.moveDown(0.5);
    };

    addRow("Date", date);
    addRow("No.", siNo);

    doc.moveDown(0.5);
    doc.text("Dear Sir / Madam,", marginLeft, doc.y, { width: rightEdge - marginLeft });
    doc.text("Please find our shipment detail as follows :", marginLeft, doc.y, {
      width: rightEdge - marginLeft,
    });

    doc.moveDown(1);
    const items: Array<[string, string]> = [
      ["1. Shipper", shipper],
      ["2. Consignee", consignee],
      ["3. Notify Party", notifyParty],
      ["4. Port of Loading", portOfLoading],
      ["5. Port of Discharge", portOfDischarge],
      ["6. Barge Nomination", bargeNomination],
      ["7. Laycan", laycan],
      ["8. Barge Window", bargeWindow],
      ["9. Description of Goods", descriptionOfGoods],
      ["10. Quantity", quantity],
      ["11. Term of Delivery", termOfDelivery],
    ];
    for (const [label, value] of items) {
      addRow(label, value);
    }

    doc.moveDown(0.5);
    doc.text("Shipping documents :", marginLeft, doc.y, { width: rightEdge - marginLeft });
    doc.moveDown(0.3);
    doc.fontSize(8.2);
    for (const line of SHIPPING_DOCUMENTS) {
      const x = line.indent ? marginLeft + 18 : marginLeft;
      doc.text(line.text, x, doc.y, { width: rightEdge - x, lineGap: 0 });
      doc.moveDown(0.3);
    }

    doc.moveDown(1.5);
    doc.fontSize(9);
    doc.text("Please use appropriately.", marginLeft, doc.y, { width: rightEdge - marginLeft });

    doc.moveDown(4);
    doc.text("Yours Faithfully,", marginLeft, doc.y, { width: rightEdge - marginLeft });
    doc.text("Admin", marginLeft, doc.y, { width: rightEdge - marginLeft });

    doc.end();
  });
}

/** Bundles multiple rows' PDFs into a single ZIP under "All SI/", suffixing
 * colliding filenames. */
export async function renderSibargesTradingZip(rows: SibargesTradingPdfRow[]): Promise<Buffer> {
  const archive = archiver("zip");
  const chunks: Buffer[] = [];
  archive.on("data", (chunk: Buffer) => chunks.push(chunk));

  const done = new Promise<Buffer>((resolve, reject) => {
    archive.on("end", () => resolve(Buffer.concat(chunks)));
    archive.on("error", reject);
  });

  const usedNames = new Map<string, number>();
  for (const row of rows) {
    const pdfBytes = await renderSibargesTradingPdf(row);
    let name = buildSibargesTradingPdfFilename(row);
    const count = usedNames.get(name);
    if (count !== undefined) {
      const next = count + 1;
      usedNames.set(name, next);
      name = name.replace(/\.pdf$/, "") + `_${next}.pdf`;
    } else {
      usedNames.set(name, 1);
    }
    archive.append(pdfBytes, { name: `All SI/${name}` });
  }

  await archive.finalize();
  return done;
}
