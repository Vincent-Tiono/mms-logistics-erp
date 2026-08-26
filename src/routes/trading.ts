import type { FastifyInstance, FastifyRequest } from "fastify";
import { dbPool } from "../config/database.js";
import { contentDispositionAttachment } from "../lib/http-headers.js";
import { requireAnyDivisi } from "../plugins/session.js";
import {
  buildTradingTemplateCsv,
  createTrading,
  deleteAllTradings,
  deleteTrading,
  importTradingCsv,
  listTradings,
  updateTrading,
  type TradingInput,
} from "../services/trading.service.js";
import { listJetties } from "../services/jetty.service.js";

interface AjaxBody extends Partial<TradingInput> {
  action?: string;
}

interface ListQuery {
  ajax?: string;
  action?: string;
  download?: string;
  q?: string;
}

function isIT(req: FastifyRequest): boolean {
  return (req.session.divisi ?? "").toUpperCase() === "IT";
}

function toTradingInput(body: AjaxBody): TradingInput {
  return {
    no_pk: body.no_pk ?? "",
    no_si_vessel: body.no_si_vessel ?? "",
    buyer: body.buyer ?? "",
    mothervessel: body.mothervessel ?? "",
    anchorage: body.anchorage ?? "",
    term: body.term ?? "",
    laycan_start: body.laycan_start ?? "",
    laycan_end: body.laycan_end ?? "",
    ta_vessel: body.ta_vessel ?? "",
    pkk: body.pkk ?? "",
    rkbm: body.rkbm ?? "",
    single_mt: body.single_mt ?? "",
    blending_mt: body.blending_mt ?? "",
    stowageplan_mt: body.stowageplan_mt ?? "",
    loading_rate_kontrak: body.loading_rate_kontrak ?? "",
  };
}

export async function tradingRoutes(app: FastifyInstance) {
  const requireGate = requireAnyDivisi(["IT", "Operation"]);

  app.get<{ Querystring: ListQuery }>(
    "/trading",
    { preHandler: requireGate },
    async (req, reply) => {
      if (req.query.download === "trading_template") {
        const { filename, csv } = buildTradingTemplateCsv();
        return reply
          .type("text/csv; charset=utf-8")
          .header("Content-Disposition", contentDispositionAttachment(filename))
          .send(csv);
      }

      if (req.query.ajax === "1") {
        if (req.query.action === "list") {
          const pool = dbPool("databarging");
          const data = await listTradings(pool, req.query.q ?? "");
          return reply.send({ ok: true, data });
        }
        return reply.send({ ok: false, msg: "Unknown action" });
      }

      const pool = dbPool("databarging");
      const jetties = await listJetties(pool, "");

      return reply.view("trading.ejs", {
        username: req.session.username,
        divisi: req.session.divisi,
        jetties,
      });
    }
  );

  app.post<{ Body: AjaxBody }>(
    "/trading",
    { preHandler: requireGate },
    async (req, reply) => {
      const pool = dbPool("databarging");

      if (req.isMultipart()) {
        const file = await req.file();
        if (!file) {
          return reply.send({
            ok: false,
            msg: "File CSV tidak valid / gagal upload.",
          });
        }
        const actionField = file.fields?.action;
        const action =
          actionField && "value" in actionField
            ? String(actionField.value)
            : "";
        if (action !== "import_csv") {
          return reply.send({ ok: false, msg: "Unknown action" });
        }
        if (!isIT(req)) {
          return reply.send({
            ok: false,
            msg: "Akses ditolak. Hanya Divisi IT yang boleh import CSV.",
          });
        }
        const buffer = await file.toBuffer();
        const result = await importTradingCsv(pool, buffer.toString("utf-8"));
        return reply.send(result);
      }

      const { action } = req.body;

      if (action === "create") {
        const result = await createTrading(pool, toTradingInput(req.body));
        return reply.send(result);
      }

      if (action === "update") {
        const result = await updateTrading(pool, toTradingInput(req.body));
        return reply.send(result);
      }

      if (action === "delete") {
        const result = await deleteTrading(pool, req.body.no_pk ?? "");
        return reply.send(result);
      }

      if (action === "delete_all") {
        if (!isIT(req)) {
          return reply.send({
            ok: false,
            msg: "Akses ditolak. Hanya Divisi IT yang boleh menghapus semua data.",
          });
        }
        const result = await deleteAllTradings(pool);
        return reply.send(result);
      }

      return reply.send({ ok: false, msg: "Unknown action" });
    }
  );
}
