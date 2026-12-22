import type { FastifyInstance } from "fastify";
import type { JwtPayload } from "@cadb/types";
import { authenticate } from "../../middleware/authenticate.js";
import { handleInbound, type InboundMessage } from "../../utils/attendance/conversation.js";
import { dryRunOutbox, verifySignature } from "../../utils/attendance/whatsapp.js";

/**
 * Meta WhatsApp Cloud API webhook — inbound messages for staff attendance.
 *
 *   GET  /api/v1/whatsapp/webhook   Meta's one-time subscription check
 *   POST /api/v1/whatsapp/webhook   messages; must carry a valid X-Hub-Signature-256
 *
 * Exempt from the global rate limit: every employee punching IN at 09:30 arrives
 * from the same handful of Meta IPs and would trip a per-IP 100/min bucket.
 */
export async function whatsappWebhookRoutes(fastify: FastifyInstance) {
  // The signature is over the exact bytes Meta sent, so keep the raw body. This
  // parser is scoped to this plugin and does not affect any other route.
  fastify.addContentTypeParser("application/json", { parseAs: "buffer" }, (_req, body, done) => {
    done(null, body);
  });

  fastify.get("/webhook", { config: { rateLimit: false } }, async (request, reply) => {
    const q = request.query as Record<string, string>;
    const expected = process.env.WHATSAPP_VERIFY_TOKEN;
    if (expected && q["hub.mode"] === "subscribe" && q["hub.verify_token"] === expected) {
      return reply.type("text/plain").send(q["hub.challenge"] ?? "");
    }
    return reply.status(403).send("Forbidden");
  });

  fastify.post("/webhook", { config: { rateLimit: false } }, async (request, reply) => {
    const raw = request.body as Buffer;
    if (!Buffer.isBuffer(raw) || !verifySignature(raw, request.headers["x-hub-signature-256"] as string | undefined)) {
      return reply.status(401).send({ success: false, error: "Bad signature" });
    }

    let payload: any;
    try {
      payload = JSON.parse(raw.toString("utf8"));
    } catch {
      return reply.status(400).send({ success: false, error: "Invalid JSON" });
    }

    const messages: InboundMessage[] = [];
    for (const entry of payload?.entry ?? []) {
      for (const change of entry?.changes ?? []) {
        for (const m of change?.value?.messages ?? []) messages.push(m);
      }
    }

    // Always 200 once the signature checks out: a non-200 makes Meta re-send the
    // same message for hours. Per-message failures are recorded, not thrown.
    for (const m of messages) {
      try {
        await handleInbound(m);
      } catch (err) {
        request.log.error({ err, messageId: m?.id }, "Attendance: inbound WhatsApp message failed");
      }
    }
    return reply.send({ success: true });
  });

  /**
   * Dry-run simulator — Super Admin only, and only when WHATSAPP_DRY_RUN=1.
   * Feeds a fake inbound message through the real handler and returns what CADB
   * would have sent back. Lets the whole flow be tested before a WABA exists.
   */
  fastify.post("/simulate", { preHandler: [authenticate] }, async (request, reply) => {
    if (process.env.WHATSAPP_DRY_RUN !== "1") {
      return reply.status(404).send({ success: false, error: "Not found" });
    }
    const user = request.user as JwtPayload;
    if (user.role !== "SUPER_ADMIN") return reply.status(403).send({ success: false, error: "Forbidden" });

    let body: any;
    try {
      body = JSON.parse((request.body as Buffer).toString("utf8"));
    } catch {
      return reply.status(400).send({ success: false, error: "Invalid JSON" });
    }
    const from = String(body.from ?? "").replace(/\D/g, "");
    if (!from) return reply.status(400).send({ success: false, error: "from is required" });

    const msg: InboundMessage = {
      id: `sim.${Date.now()}.${Math.random().toString(36).slice(2, 8)}`,
      from,
      timestamp: String(Math.floor((body.at ? new Date(body.at).getTime() : Date.now()) / 1000)),
      type: body.location ? "location" : body.type ?? "text",
      ...(body.text != null ? { text: { body: String(body.text) } } : {}),
      ...(body.location ? { location: body.location } : {}),
      ...(body.forwarded ? { context: { forwarded: true } } : {}),
    };

    const before = dryRunOutbox.length;
    await handleInbound(msg);
    return reply.send({ success: true, data: { sent: dryRunOutbox.slice(before) } });
  });
}
