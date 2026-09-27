import type { FastifyInstance } from "fastify";
import { requireAnyDivisi } from "../plugins/session.js";

export async function financeRoutes(app: FastifyInstance) {
  const requireGate = requireAnyDivisi(["IT", "VM&FAT"]);

  app.get("/finance/tagihan", { preHandler: requireGate }, async (req, reply) => {
    return reply.view("finance-tagihan.ejs", {
      username: req.session.username,
      divisi: req.session.divisi,
    });
  });

  app.get(
    "/finance/lampiran-perhitungan",
    { preHandler: requireGate },
    async (req, reply) => {
      return reply.view("finance-lampiran-perhitungan.ejs", {
        username: req.session.username,
        divisi: req.session.divisi,
      });
    }
  );

  app.get("/finance/kuitansi", { preHandler: requireGate }, async (req, reply) => {
    return reply.view("finance-kuitansi.ejs", {
      username: req.session.username,
      divisi: req.session.divisi,
    });
  });
}
