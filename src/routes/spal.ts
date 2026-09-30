import type { FastifyInstance } from "fastify";
import { dbPool } from "../config/database.js";
import { contentDispositionAttachment } from "../lib/http-headers.js";
import { buildQueryString } from "../lib/query-string.js";
import { requireAnyDivisi } from "../plugins/session.js";
import { listBarges } from "../services/barges.service.js";
import { listJetties } from "../services/jetty.service.js";
import { listShippers } from "../services/shipper.service.js";
import {
  createSpalVendorContract,
  deleteSpalVendorContract,
  getSpalVendorContractFile,
  listSpalVendorContracts,
} from "../services/spal-vendor-contract.service.js";
import {
  buildSpalDocx,
  buildSpalFilename,
  createSpalAgreement,
  deleteSpalAgreement,
  formatRupiahAmount,
  getSpalAgreementById,
  listSpalAgreements,
  SPAL_PAGE_SIZES,
  updateSpalAgreement,
  type SpalKapalPair,
  type SpalUpdateInput,
} from "../services/spal.service.js";
import {
  getSpalRevisionFile,
  listSpalRevisionMeta,
  upsertSpalRevision,
} from "../services/spal-revision.service.js";
import { listVendors } from "../services/vendor.service.js";

interface SpalFormValues {
  operator: string;
  kode_customer: string;
  nama_pt: string;
  alamat: string;
  uang_tambang: string;
  deadfreight: string;
  jetty_muat: string;
  jetty_bongkar: string;
  kesediaan_kapal_mulai: string;
  kesediaan_kapal_selesai: string;
  posisi_kapal: string;
  total_hari_muat_bongkar: string;
  kesediaan_kapal_digabung: string;
  denda_demurrage: string;
  nama_penandatangan: string;
  jabatan: string;
  nama_bank: string;
  pemilik_rekening: string;
  nomor_rekening: string;
  asuransi_kapal: string;
  asuransi_cargo: string;
  keagenan_kapal: string;
  kapalPairs: SpalKapalPair[];
}

interface SpalQuerystring {
  dari?: string;
  sampai?: string;
  customer?: string;
  page?: string;
  per_page?: string;
  mhu_page?: string;
  mhu_per_page?: string;
  download?: string;
  id?: string;
  mode?: string;
  inline?: string;
  operator?: string;
  shipper?: string;
  tugboat?: string | string[];
  barge?: string | string[];
  laycan_start?: string | string[];
  laycan_end?: string | string[];
  jetty_muat?: string;
  jetty_bongkar?: string;
}

interface SpalBody {
  operator?: string;
  kode_customer?: string;
  nama_pt?: string;
  alamat?: string;
  uang_tambang?: string;
  deadfreight?: string;
  jetty_muat?: string;
  jetty_bongkar?: string;
  kesediaan_kapal_mulai?: string;
  kesediaan_kapal_selesai?: string;
  posisi_kapal?: string;
  total_hari_muat_bongkar?: string;
  kesediaan_kapal_digabung?: string;
  denda_demurrage?: string;
  nama_penandatangan?: string;
  jabatan?: string;
  nama_bank?: string;
  pemilik_rekening?: string;
  nomor_rekening?: string;
  asuransi_kapal?: string;
  asuransi_cargo?: string;
  keagenan_kapal?: string;
  kapal_tugboat?: string | string[];
  kapal_barge?: string | string[];
  kapal_kesediaan_mulai?: string | string[];
  kapal_kesediaan_selesai?: string | string[];
}

interface SpalPatchBody {
  operator?: string;
  kode_customer?: string;
  nama_pt?: string;
  alamat?: string;
  uang_tambang?: string;
  deadfreight?: string;
  jetty_muat?: string;
  jetty_bongkar?: string;
  kesediaan_kapal_mulai?: string;
  kesediaan_kapal_selesai?: string;
  posisi_kapal?: string;
  total_hari_muat_bongkar?: string;
  kesediaan_kapal_digabung?: string;
  denda_demurrage?: string;
  nama_penandatangan?: string;
  jabatan?: string;
  nama_bank?: string;
  pemilik_rekening?: string;
  nomor_rekening?: string;
  asuransi_kapal?: string;
  asuransi_cargo?: string;
  keagenan_kapal?: string;
  kapal_tugboat?: string | string[];
  kapal_barge?: string | string[];
  kapal_kesediaan_mulai?: string | string[];
  kapal_kesediaan_selesai?: string | string[];
}

function parseRupiahInput(raw: string | undefined): number {
  return Number(String(raw ?? "0").replace(/[^\d.-]/g, "")) || 0;
}

function toArray(raw: string | string[] | undefined): string[] {
  if (raw === undefined) return [];
  return Array.isArray(raw) ? raw : [raw];
}

/** Tugboat/barge are independent selects (one row = one array index each) —
 * zipped by position rather than a combined dropdown, so any tugboat can
 * pair with any barge. */
function zipKapalInputs(
  tugboatRaw: string | string[] | undefined,
  bargeRaw: string | string[] | undefined,
  mulaiRaw?: string | string[] | undefined,
  selesaiRaw?: string | string[] | undefined
): SpalKapalPair[] {
  const tugboats = toArray(tugboatRaw);
  const barges = toArray(bargeRaw);
  const mulais = toArray(mulaiRaw);
  const selesais = toArray(selesaiRaw);
  const len = Math.max(tugboats.length, barges.length);
  const pairs: SpalKapalPair[] = [];
  for (let i = 0; i < len; i++) {
    pairs.push({
      tugboat: (tugboats[i] ?? "").trim(),
      barge: (barges[i] ?? "").trim(),
      mulai: (mulais[i] ?? "").trim(),
      selesai: (selesais[i] ?? "").trim(),
    });
  }
  return pairs;
}

export async function spalRoutes(app: FastifyInstance) {
  const requireGate = requireAnyDivisi(["IT", "VM&FAT"]);

  app.get<{ Querystring: SpalQuerystring }>(
    "/spal",
    { preHandler: requireGate },
    async (req, reply) => {
      const pool = dbPool("databarging");

      if (req.query.download === "agreement") {
        const id = Number.parseInt(req.query.id ?? "", 10);
        if (!(id > 0)) return reply.code(400).send("ID tidak valid.");
        const agreement = await getSpalAgreementById(pool, id);
        if (!agreement) {
          return reply.code(404).send("Data SPAL tidak ditemukan.");
        }
        const buffer = buildSpalDocx(agreement);
        return reply
          .type(
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
          )
          .header(
            "Content-Disposition",
            contentDispositionAttachment(buildSpalFilename(agreement))
          )
          .send(buffer);
      }

      if (req.query.download === "revisi") {
        const id = Number.parseInt(req.query.id ?? "", 10);
        if (!(id > 0)) return reply.code(400).send("ID tidak valid.");
        const file = await getSpalRevisionFile(pool, id);
        if (!file) {
          return reply.code(404).send("Revisi SPAL tidak ditemukan.");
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

      if (req.query.download === "vendor_contract") {
        const id = Number.parseInt(req.query.id ?? "", 10);
        if (!(id > 0)) return reply.code(400).send("ID tidak valid.");
        const file = await getSpalVendorContractFile(pool, id);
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

      const dari = req.query.dari ?? "";
      const sampai = req.query.sampai ?? "";
      const customer = req.query.customer ?? "";
      const page = Math.max(1, Number.parseInt(req.query.page ?? "1", 10) || 1);
      const perPage = Number.parseInt(req.query.per_page ?? "", 10);
      const mhuPage = Math.max(1, Number.parseInt(req.query.mhu_page ?? "1", 10) || 1);
      const mhuPerPage = Number.parseInt(req.query.mhu_per_page ?? "", 10);
      const [
        result,
        mhuResult,
        shipperRows,
        bargesRows,
        jettyRows,
        vendorRows,
        vendorContracts,
      ] = await Promise.all([
          listSpalAgreements(pool, {
            dari: dari || undefined,
            sampai: sampai || undefined,
            customer: customer || undefined,
            mhu: "exclude",
            page,
            perPage: Number.isFinite(perPage) ? perPage : undefined,
          }),
          listSpalAgreements(pool, {
            dari: dari || undefined,
            sampai: sampai || undefined,
            customer: customer || undefined,
            mhu: "only",
            page: mhuPage,
            perPage: Number.isFinite(mhuPerPage) ? mhuPerPage : undefined,
          }),
          listShippers(pool, ""),
          listBarges(pool, "", undefined, undefined),
          listJetties(pool, ""),
          listVendors(pool, "", undefined, undefined),
          listSpalVendorContracts(pool),
        ]);
      const tugboatOptions = [...new Set(bargesRows.map((b) => b.tugboat))].sort();
      const bargeOptions = [...new Set(bargesRows.map((b) => b.barge))].sort();
      const vendorNames = [...new Set(vendorRows.map((v) => v.vendor))].sort();
      const revisions = await listSpalRevisionMeta(
        pool,
        [...result.pageData, ...mhuResult.pageData].map((r) => r.id)
      );
      const pageUrl = (p: number) =>
        buildQueryString({
          dari,
          sampai,
          customer,
          page: String(p),
          per_page: String(result.perPage),
          mhu_page: String(mhuResult.page),
          mhu_per_page: String(mhuResult.perPage),
        });
      const mhuPageUrl = (p: number) =>
        buildQueryString({
          dari,
          sampai,
          customer,
          page: String(result.page),
          per_page: String(result.perPage),
          mhu_page: String(p),
          mhu_per_page: String(mhuResult.perPage),
        }) + "#spalMhuCard";

      const prefillOperator =
        req.query.operator === "SJN" || req.query.operator === "SNP"
          ? req.query.operator
          : "";
      const prefillShipper = shipperRows.find((s) => s.shipper === req.query.shipper);
      const prefillKapalPairs: SpalKapalPair[] = zipKapalInputs(
        req.query.tugboat,
        req.query.barge,
        req.query.laycan_start,
        req.query.laycan_end
      );

      return reply.view("spal.ejs", {
        username: req.session.username,
        divisi: req.session.divisi,
        spalMode: req.query.mode ?? "",
        dariInput: dari,
        sampaiInput: sampai,
        customerInput: customer,
        rows: result.pageData,
        mhuRows: mhuResult.pageData,
        revisions,
        page: result.page,
        totalPages: result.totalPages,
        totalRows: result.totalRows,
        perPage: result.perPage,
        pageSizes: SPAL_PAGE_SIZES,
        pageUrl,
        mhuPage: mhuResult.page,
        mhuTotalPages: mhuResult.totalPages,
        mhuTotalRows: mhuResult.totalRows,
        mhuPerPage: mhuResult.perPage,
        mhuPageUrl,
        formatRupiahAmount,
        shipperRows,
        jettyRows,
        tugboatOptions,
        bargeOptions,
        vendorNames,
        vendorContracts,
        formValues: {
          operator: prefillOperator,
          kode_customer: prefillShipper ? prefillShipper.shipper : "",
          nama_pt: prefillShipper
            ? prefillShipper.pt.replace(/^PT\.?\s*/i, "")
            : "",
          alamat: prefillShipper ? prefillShipper.nama_lengkap : "",
          uang_tambang: "",
          deadfreight: "",
          jetty_muat: req.query.jetty_muat ?? "",
          jetty_bongkar: req.query.jetty_bongkar ?? "",
          kesediaan_kapal_mulai: "",
          kesediaan_kapal_selesai: "",
          posisi_kapal: "",
          total_hari_muat_bongkar: "",
          kesediaan_kapal_digabung: prefillKapalPairs.length > 0 ? "tidak" : "",
          denda_demurrage: "",
          nama_penandatangan: "",
          jabatan: "",
          nama_bank: "",
          pemilik_rekening: "",
          nomor_rekening: "",
          asuransi_kapal: "",
          asuransi_cargo: "",
          keagenan_kapal: "",
          kapalPairs: prefillKapalPairs,
        } satisfies SpalFormValues,
        error: null,
      });
    }
  );

  app.post<{ Body: SpalBody; Querystring: SpalQuerystring }>(
    "/spal",
    { preHandler: requireGate },
    async (req, reply) => {
      const pool = dbPool("databarging");
      const wantsJson = (req.headers.accept ?? "").includes("application/json");
      const kapalPairs = zipKapalInputs(
        req.body.kapal_tugboat,
        req.body.kapal_barge,
        req.body.kapal_kesediaan_mulai,
        req.body.kapal_kesediaan_selesai
      ).filter((pair) => pair.tugboat || pair.barge);

      const result = await createSpalAgreement(pool, {
        operator: req.body.operator ?? "",
        kodeCustomer: req.body.kode_customer ?? "",
        namaPt: req.body.nama_pt ?? "",
        alamat: req.body.alamat ?? "",
        uangTambang: parseRupiahInput(req.body.uang_tambang),
        deadfreight: parseRupiahInput(req.body.deadfreight),
        jettyMuat: req.body.jetty_muat ?? "",
        jettyBongkar: req.body.jetty_bongkar ?? "",
        kesediaanKapalMulai: req.body.kesediaan_kapal_mulai ?? "",
        kesediaanKapalSelesai: req.body.kesediaan_kapal_selesai ?? "",
        posisiKapal: req.body.posisi_kapal ?? "",
        totalHariMuatBongkar: req.body.total_hari_muat_bongkar ?? "",
        kesediaanKapalDigabung: req.body.kesediaan_kapal_digabung ?? "",
        dendaDemurrage: parseRupiahInput(req.body.denda_demurrage),
        namaPenandatangan: req.body.nama_penandatangan ?? "",
        jabatan: req.body.jabatan ?? "",
        namaBank: req.body.nama_bank ?? "",
        pemilikRekening: req.body.pemilik_rekening ?? "",
        nomorRekening: req.body.nomor_rekening ?? "",
        asuransiKapal: req.body.asuransi_kapal ?? "",
        asuransiCargo: req.body.asuransi_cargo ?? "",
        keagenanKapal: req.body.keagenan_kapal ?? "",
        kapal: kapalPairs,
        createdBy: req.session.username,
      });

      if (!result.ok) {
        if (wantsJson) {
          return reply.code(400).send({ ok: false, error: result.error });
        }
        const [listResult, mhuListResult, shipperRows, bargesRows, jettyRows, vendorRows, vendorContracts] =
          await Promise.all([
            listSpalAgreements(pool, { mhu: "exclude" }),
            listSpalAgreements(pool, { mhu: "only" }),
            listShippers(pool, ""),
            listBarges(pool, "", undefined, undefined),
            listJetties(pool, ""),
            listVendors(pool, "", undefined, undefined),
            listSpalVendorContracts(pool),
          ]);
        const tugboatOptions = [...new Set(bargesRows.map((b) => b.tugboat))].sort();
        const bargeOptions = [...new Set(bargesRows.map((b) => b.barge))].sort();
        const vendorNames = [...new Set(vendorRows.map((v) => v.vendor))].sort();
        return reply.code(400).view("spal.ejs", {
          username: req.session.username,
          divisi: req.session.divisi,
          spalMode: "customer",
          dariInput: "",
          sampaiInput: "",
          customerInput: "",
          rows: listResult.pageData,
          mhuRows: mhuListResult.pageData,
          revisions: await listSpalRevisionMeta(
            pool,
            [...listResult.pageData, ...mhuListResult.pageData].map((r) => r.id)
          ),
          page: listResult.page,
          totalPages: listResult.totalPages,
          totalRows: listResult.totalRows,
          perPage: listResult.perPage,
          pageSizes: SPAL_PAGE_SIZES,
          pageUrl: (p: number) =>
            buildQueryString({ page: String(p), per_page: String(listResult.perPage) }),
          mhuPage: mhuListResult.page,
          mhuTotalPages: mhuListResult.totalPages,
          mhuTotalRows: mhuListResult.totalRows,
          mhuPerPage: mhuListResult.perPage,
          mhuPageUrl: (p: number) =>
            buildQueryString({ mhu_page: String(p), mhu_per_page: String(mhuListResult.perPage) }) +
            "#spalMhuCard",
          formatRupiahAmount,
          shipperRows,
          jettyRows,
          tugboatOptions,
          bargeOptions,
          vendorNames,
          vendorContracts,
          formValues: {
            operator: req.body.operator ?? "",
            kode_customer: req.body.kode_customer ?? "",
            nama_pt: req.body.nama_pt ?? "",
            alamat: req.body.alamat ?? "",
            uang_tambang: req.body.uang_tambang ?? "",
            deadfreight: req.body.deadfreight ?? "",
            jetty_muat: req.body.jetty_muat ?? "",
            jetty_bongkar: req.body.jetty_bongkar ?? "",
            kesediaan_kapal_mulai: req.body.kesediaan_kapal_mulai ?? "",
            kesediaan_kapal_selesai: req.body.kesediaan_kapal_selesai ?? "",
            posisi_kapal: req.body.posisi_kapal ?? "",
            total_hari_muat_bongkar: req.body.total_hari_muat_bongkar ?? "",
            kesediaan_kapal_digabung: req.body.kesediaan_kapal_digabung ?? "",
            denda_demurrage: req.body.denda_demurrage ?? "",
            nama_penandatangan: req.body.nama_penandatangan ?? "",
            jabatan: req.body.jabatan ?? "",
            nama_bank: req.body.nama_bank ?? "",
            pemilik_rekening: req.body.pemilik_rekening ?? "",
            nomor_rekening: req.body.nomor_rekening ?? "",
            asuransi_kapal: req.body.asuransi_kapal ?? "",
            asuransi_cargo: req.body.asuransi_cargo ?? "",
            keagenan_kapal: req.body.keagenan_kapal ?? "",
            kapalPairs,
          } satisfies SpalFormValues,
          error: result.error,
        });
      }

      const agreement = await getSpalAgreementById(pool, result.id);

      if (wantsJson) {
        return reply.send({
          ok: true,
          id: agreement!.id,
          downloadUrl: `/spal?download=agreement&id=${agreement!.id}`,
          row: {
            operator: agreement!.operator,
            nomor: agreement!.nomor,
            namaPt: agreement!.namaPt,
            kapal: agreement!.kapal,
            uangTambang: formatRupiahAmount(agreement!.uangTambang),
            jettyMuat: agreement!.jettyMuat,
            jettyBongkar: agreement!.jettyBongkar,
            dendaDemurrage: formatRupiahAmount(agreement!.dendaDemurrage),
            kesediaanKapalMulai: agreement!.kesediaanKapalMulai,
            kesediaanKapalSelesai: agreement!.kesediaanKapalSelesai,
            posisiKapal: agreement!.posisiKapal,
            totalHariMuatBongkar: agreement!.totalHariMuatBongkar,
            namaPenandatangan: agreement!.namaPenandatangan,
            jabatan: agreement!.jabatan,
          },
        });
      }

      const buffer = buildSpalDocx(agreement!);
      return reply
        .type(
          "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        )
        .header(
          "Content-Disposition",
          contentDispositionAttachment(buildSpalFilename(agreement!))
        )
        .send(buffer);
    }
  );

  app.patch<{ Params: { id: string }; Body: SpalPatchBody }>(
    "/spal/:id",
    { preHandler: requireGate },
    async (req, reply) => {
      const pool = dbPool("databarging");
      const id = Number.parseInt(req.params.id, 10);
      if (!(id > 0)) {
        return reply.code(400).send({ ok: false, error: "ID tidak valid." });
      }

      const body = req.body;
      const patch: SpalUpdateInput = {};
      if (body.operator !== undefined) patch.operator = body.operator;
      if (body.kode_customer !== undefined) patch.kodeCustomer = body.kode_customer;
      if (body.nama_pt !== undefined) patch.namaPt = body.nama_pt;
      if (body.alamat !== undefined) patch.alamat = body.alamat;
      if (body.uang_tambang !== undefined) patch.uangTambang = parseRupiahInput(body.uang_tambang);
      if (body.deadfreight !== undefined) patch.deadfreight = parseRupiahInput(body.deadfreight);
      if (body.jetty_muat !== undefined) patch.jettyMuat = body.jetty_muat;
      if (body.jetty_bongkar !== undefined) patch.jettyBongkar = body.jetty_bongkar;
      if (body.kesediaan_kapal_mulai !== undefined) patch.kesediaanKapalMulai = body.kesediaan_kapal_mulai;
      if (body.kesediaan_kapal_selesai !== undefined) patch.kesediaanKapalSelesai = body.kesediaan_kapal_selesai;
      if (body.posisi_kapal !== undefined) patch.posisiKapal = body.posisi_kapal;
      if (body.total_hari_muat_bongkar !== undefined) patch.totalHariMuatBongkar = body.total_hari_muat_bongkar;
      if (body.kesediaan_kapal_digabung !== undefined) patch.kesediaanKapalDigabung = body.kesediaan_kapal_digabung;
      if (body.denda_demurrage !== undefined) patch.dendaDemurrage = parseRupiahInput(body.denda_demurrage);
      if (body.nama_penandatangan !== undefined) patch.namaPenandatangan = body.nama_penandatangan;
      if (body.jabatan !== undefined) patch.jabatan = body.jabatan;
      if (body.nama_bank !== undefined) patch.namaBank = body.nama_bank;
      if (body.pemilik_rekening !== undefined) patch.pemilikRekening = body.pemilik_rekening;
      if (body.nomor_rekening !== undefined) patch.nomorRekening = body.nomor_rekening;
      if (body.asuransi_kapal !== undefined) patch.asuransiKapal = body.asuransi_kapal;
      if (body.asuransi_cargo !== undefined) patch.asuransiCargo = body.asuransi_cargo;
      if (body.keagenan_kapal !== undefined) patch.keagenanKapal = body.keagenan_kapal;
      if (body.kapal_tugboat !== undefined || body.kapal_barge !== undefined) {
        patch.kapal = zipKapalInputs(
          body.kapal_tugboat,
          body.kapal_barge,
          body.kapal_kesediaan_mulai,
          body.kapal_kesediaan_selesai
        ).filter((pair) => pair.tugboat || pair.barge);
      }

      const result = await updateSpalAgreement(pool, id, patch);
      if (!result.ok) {
        return reply.code(400).send(result);
      }

      const agreement = await getSpalAgreementById(pool, id);
      return reply.send({
        ok: true,
        row: {
          id: agreement!.id,
          nomor: agreement!.nomor,
          namaPt: agreement!.namaPt,
          kapal: agreement!.kapal,
          uangTambang: formatRupiahAmount(agreement!.uangTambang),
          jettyMuat: agreement!.jettyMuat,
          jettyBongkar: agreement!.jettyBongkar,
          dendaDemurrage: formatRupiahAmount(agreement!.dendaDemurrage),
          kesediaanKapalMulai: agreement!.kesediaanKapalMulai,
          kesediaanKapalSelesai: agreement!.kesediaanKapalSelesai,
          posisiKapal: agreement!.posisiKapal,
          totalHariMuatBongkar: agreement!.totalHariMuatBongkar,
          namaPenandatangan: agreement!.namaPenandatangan,
          jabatan: agreement!.jabatan,
        },
      });
    }
  );

  app.delete<{ Params: { id: string } }>(
    "/spal/:id",
    { preHandler: requireGate },
    async (req, reply) => {
      const pool = dbPool("databarging");
      const id = Number.parseInt(req.params.id, 10);
      if (!(id > 0)) {
        return reply.code(400).send({ ok: false, error: "ID tidak valid." });
      }
      const result = await deleteSpalAgreement(pool, id);
      if (!result.ok) {
        return reply.code(404).send(result);
      }
      return reply.send(result);
    }
  );

  app.post<{ Params: { id: string } }>(
    "/spal/:id/revisi",
    { preHandler: requireGate },
    async (req, reply) => {
      const pool = dbPool("databarging");
      const id = Number.parseInt(req.params.id, 10);
      if (!(id > 0)) {
        return reply.code(400).send({ ok: false, msg: "ID tidak valid." });
      }
      if (!req.isMultipart()) {
        return reply
          .code(400)
          .send({ ok: false, msg: "Permintaan harus multipart/form-data." });
      }
      const file = await req.file({ limits: { fileSize: 20 * 1024 * 1024 } });
      if (!file) {
        return reply.send({ ok: false, msg: "File wajib diunggah." });
      }
      const buffer = await file.toBuffer();
      if (file.file.truncated) {
        return reply.send({ ok: false, msg: "Ukuran file maksimal 20 MB." });
      }
      const result = await upsertSpalRevision(pool, {
        agreementId: id,
        filename: file.filename,
        data: buffer,
        uploadedBy: req.session.username,
      });
      return reply.send(result);
    }
  );

  app.post(
    "/spal/vendor-contract",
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
      const result = await createSpalVendorContract(pool, {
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
    "/spal/vendor-contract/:id",
    { preHandler: requireGate },
    async (req, reply) => {
      const pool = dbPool("databarging");
      const result = await deleteSpalVendorContract(pool, req.params.id);
      if (!result.ok) {
        return reply.code(404).send(result);
      }
      return reply.send(result);
    }
  );
}
