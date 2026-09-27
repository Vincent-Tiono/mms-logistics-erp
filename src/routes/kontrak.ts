import type { FastifyInstance } from "fastify";
import { dbPool } from "../config/database.js";
import { contentDispositionAttachment } from "../lib/http-headers.js";
import { requireAnyDivisi } from "../plugins/session.js";
import {
  createKontrakCustomerContract,
  deleteKontrakCustomerContract,
  getKontrakCustomerContractFile,
  listKontrakCustomerContracts,
} from "../services/kontrak-customer-contract.service.js";
import {
  createKontrakVendorContract,
  deleteKontrakVendorContract,
  getKontrakVendorContractFile,
  listKontrakVendorContracts,
} from "../services/kontrak-vendor-contract.service.js";
import { listShippers } from "../services/shipper.service.js";
import { listVendors } from "../services/vendor.service.js";

interface KontrakDownloadQuerystring {
  download?: string;
  id?: string;
  inline?: string;
}

export async function kontrakRoutes(app: FastifyInstance) {
  const requireGate = requireAnyDivisi(["IT", "VM&FAT"]);

  app.get<{ Querystring: KontrakDownloadQuerystring }>(
    "/kontrak/customer",
    { preHandler: requireGate },
    async (req, reply) => {
      const pool = dbPool("databarging");

      if (req.query.download === "customer_contract") {
        const id = Number.parseInt(req.query.id ?? "", 10);
        if (!(id > 0)) return reply.code(400).send("ID tidak valid.");
        const file = await getKontrakCustomerContractFile(pool, id);
        if (!file) {
          return reply.code(404).send("Kontrak customer tidak ditemukan.");
        }
        const disposition =
          req.query.inline === "1"
            ? `inline; filename="${file.filename.replace(/[^\x20-\x7e]/g, "_")}"`
            : contentDispositionAttachment(file.filename);
        return reply
          .type(file.mimeType)
          .header("Content-Disposition", disposition)
          .send(file.data);
      }

      const [shipperRows, customerContracts] = await Promise.all([
        listShippers(pool, ""),
        listKontrakCustomerContracts(pool),
      ]);
      const customerNames = [...new Set(shipperRows.map((s) => s.shipper))].sort();

      return reply.view("kontrak-customer.ejs", {
        username: req.session.username,
        divisi: req.session.divisi,
        customerNames,
        customerContracts,
      });
    }
  );

  app.post(
    "/kontrak/customer/customer-contract",
    { preHandler: requireGate },
    async (req, reply) => {
      const pool = dbPool("databarging");
      if (!req.isMultipart()) {
        return reply
          .code(400)
          .send({ ok: false, msg: "Permintaan harus multipart/form-data." });
      }

      const file = await req.file({ limits: { fileSize: 20 * 1024 * 1024 } });
      if (!file) {
        return reply.send({ ok: false, msg: "File PDF wajib diunggah." });
      }

      const operatorField = file.fields?.operator;
      const customerField = file.fields?.customer;
      const operator =
        operatorField && "value" in operatorField ? String(operatorField.value) : "";
      const customer =
        customerField && "value" in customerField ? String(customerField.value) : "";

      const buffer = await file.toBuffer();
      const result = await createKontrakCustomerContract(pool, {
        operator,
        customer,
        filename: file.filename,
        mimeType: file.mimetype,
        data: buffer,
        uploadedBy: req.session.username,
      });

      return reply.send(result);
    }
  );

  app.delete<{ Params: { id: string } }>(
    "/kontrak/customer/customer-contract/:id",
    { preHandler: requireGate },
    async (req, reply) => {
      const pool = dbPool("databarging");
      const result = await deleteKontrakCustomerContract(pool, req.params.id);
      if (!result.ok) {
        return reply.code(404).send(result);
      }
      return reply.send(result);
    }
  );

  app.get<{ Querystring: KontrakDownloadQuerystring }>(
    "/kontrak/vendor",
    { preHandler: requireGate },
    async (req, reply) => {
      const pool = dbPool("databarging");

      if (req.query.download === "vendor_contract") {
        const id = Number.parseInt(req.query.id ?? "", 10);
        if (!(id > 0)) return reply.code(400).send("ID tidak valid.");
        const file = await getKontrakVendorContractFile(pool, id);
        if (!file) {
          return reply.code(404).send("Kontrak vendor tidak ditemukan.");
        }
        const disposition =
          req.query.inline === "1"
            ? `inline; filename="${file.filename.replace(/[^\x20-\x7e]/g, "_")}"`
            : contentDispositionAttachment(file.filename);
        return reply
          .type(file.mimeType)
          .header("Content-Disposition", disposition)
          .send(file.data);
      }

      const [vendorRows, vendorContracts] = await Promise.all([
        listVendors(pool, "", undefined, undefined),
        listKontrakVendorContracts(pool),
      ]);
      const vendorNames = [...new Set(vendorRows.map((v) => v.vendor))].sort();

      return reply.view("kontrak-vendor.ejs", {
        username: req.session.username,
        divisi: req.session.divisi,
        vendorNames,
        vendorContracts,
      });
    }
  );

  app.post(
    "/kontrak/vendor/vendor-contract",
    { preHandler: requireGate },
    async (req, reply) => {
      const pool = dbPool("databarging");
      if (!req.isMultipart()) {
        return reply
          .code(400)
          .send({ ok: false, msg: "Permintaan harus multipart/form-data." });
      }

      const file = await req.file({ limits: { fileSize: 20 * 1024 * 1024 } });
      if (!file) {
        return reply.send({ ok: false, msg: "File PDF wajib diunggah." });
      }

      const customerField = file.fields?.customer;
      const vendorField = file.fields?.vendor;
      const customer =
        customerField && "value" in customerField ? String(customerField.value) : "";
      const vendor =
        vendorField && "value" in vendorField ? String(vendorField.value) : "";

      const buffer = await file.toBuffer();
      const result = await createKontrakVendorContract(pool, {
        customer,
        vendor,
        filename: file.filename,
        mimeType: file.mimetype,
        data: buffer,
        uploadedBy: req.session.username,
      });

      return reply.send(result);
    }
  );

  app.delete<{ Params: { id: string } }>(
    "/kontrak/vendor/vendor-contract/:id",
    { preHandler: requireGate },
    async (req, reply) => {
      const pool = dbPool("databarging");
      const result = await deleteKontrakVendorContract(pool, req.params.id);
      if (!result.ok) {
        return reply.code(404).send(result);
      }
      return reply.send(result);
    }
  );
}
