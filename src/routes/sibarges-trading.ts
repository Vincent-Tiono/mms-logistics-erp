import type { FastifyInstance, FastifyRequest } from "fastify";
import { dbPool } from "../config/database.js";
import { contentDispositionAttachment } from "../lib/http-headers.js";
import { requireAnyDivisi } from "../plugins/session.js";
import { listJetties } from "../services/jetty.service.js";
import { listShippers } from "../services/shipper.service.js";
import {
  buildSibargesTradingPdfFilename,
  fetchTradingPdfRow,
  fetchTradingPdfRows,
  renderSibargesTradingPdf,
  renderSibargesTradingZip,
} from "../services/sibarges-trading-pdf.service.js";
import { listBargeTypeahead, listTugTypeahead } from "../services/sibarges.service.js";
import {
  createSibargesTrading,
  deleteAllSibargesTrading,
  deleteSibargesTrading,
  listSibargesTrading,
  updateSibargesTrading,
  type SibargesTradingInput,
} from "../services/sibarges-trading.service.js";

interface AjaxBody extends SibargesTradingInput {
  action?: string;
}

interface ListQuery {
  ajax?: string;
  action?: string;
  q?: string;
  download?: string;
  id?: string;
  ids?: string;
}

function isIT(req: FastifyRequest): boolean {
  return (req.session.divisi ?? "").toUpperCase() === "IT";
}

export async function sibargesTradingRoutes(app: FastifyInstance) {
  const requireGate = requireAnyDivisi(["IT", "Operation"]);

  app.get<{ Querystring: ListQuery }>(
    "/sibarges-trading",
    { preHandler: requireGate },
    async (req, reply) => {
      const pool = dbPool("databarging");

      if (req.query.download === "si_pdf") {
        const id = Number(req.query.id ?? 0);
        if (!(id > 0)) {
          return reply.code(400).send("ID tidak valid.");
        }
        const row = await fetchTradingPdfRow(pool, id);
        if (!row) {
          return reply.code(404).send("Data SI Barges Trading tidak ditemukan.");
        }
        const buffer = await renderSibargesTradingPdf(row);
        return reply
          .type("application/pdf")
          .header(
            "Content-Disposition",
            contentDispositionAttachment(buildSibargesTradingPdfFilename(row))
          )
          .send(buffer);
      }

      if (req.query.download === "si_pdf_all") {
        const ids = (req.query.ids ?? "")
          .split(",")
          .map((s) => Number(s.trim()))
          .filter((n) => n > 0);
        if (ids.length === 0) {
          return reply
            .code(400)
            .send("Tidak ada data SI Barges Trading yang dipilih untuk diunduh.");
        }
        const rows = await fetchTradingPdfRows(pool, ids);
        if (rows.length === 0) {
          return reply.code(404).send("Tidak ada data SI Barges Trading untuk diunduh.");
        }
        const buffer = await renderSibargesTradingZip(rows);
        return reply
          .type("application/zip")
          .header("Content-Disposition", 'attachment; filename="All SI.zip"')
          .send(buffer);
      }

      if (req.query.ajax === "1") {
        const action = req.query.action ?? "";

        if (action === "list") {
          const data = await listSibargesTrading(pool, req.query.q ?? "");
          return reply.send({ ok: true, data });
        }

        if (action === "tug_list") {
          const data = await listTugTypeahead(pool, req.query.q ?? "");
          return reply.send({ ok: true, data });
        }

        if (action === "barge_list") {
          const data = await listBargeTypeahead(pool, req.query.q ?? "");
          return reply.send({ ok: true, data });
        }

        return reply.send({ ok: false, msg: "Unknown action" });
      }

      const [jettyRows, shipperRows] = await Promise.all([
        listJetties(pool, ""),
        listShippers(pool, ""),
      ]);

      return reply.view("sibarges-trading.ejs", {
        username: req.session.username,
        divisi: req.session.divisi,
        jettyRows,
        shipperRows,
      });
    }
  );

  app.post<{ Body: AjaxBody }>(
    "/sibarges-trading",
    { preHandler: requireGate },
    async (req, reply) => {
      const pool = dbPool("databarging");
      const { action } = req.body;

      if (action === "create") {
        const result = await createSibargesTrading(pool, req.body);
        return reply.send(result);
      }

      if (action === "update") {
        const result = await updateSibargesTrading(pool, req.body);
        return reply.send(result);
      }

      if (action === "delete") {
        const result = await deleteSibargesTrading(pool, req.body.id ?? "");
        return reply.send(result);
      }

      if (action === "delete_all") {
        if (!isIT(req)) {
          return reply.send({
            ok: false,
            msg: "Akses ditolak. Hanya Divisi IT yang boleh menghapus semua data.",
          });
        }
        const result = await deleteAllSibargesTrading(pool);
        return reply.send(result);
      }

      return reply.send({ ok: false, msg: "Unknown action" });
    }
  );
}
