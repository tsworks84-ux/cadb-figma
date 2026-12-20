import { createHmac, timingSafeEqual } from "crypto";

/**
 * Free-form WhatsApp messages for the attendance conversation.
 *
 * Unlike leave/claim notices these need NO pre-approved templates: the employee
 * always messages first ("IN"), which opens WhatsApp's 24-hour customer-service
 * window, and every reply here lands inside it.
 *
 * Environment (shared with the notification channel):
 *   WHATSAPP_PHONE_NUMBER_ID, WHATSAPP_TOKEN, WHATSAPP_API_VERSION
 * Inbound webhook:
 *   WHATSAPP_APP_SECRET    Meta app secret, verifies X-Hub-Signature-256
 *   WHATSAPP_VERIFY_TOKEN  any string; typed into Meta's webhook setup page
 * Testing without Meta:
 *   WHATSAPP_DRY_RUN=1     log outbound messages instead of sending them
 */

const API_VERSION = process.env.WHATSAPP_API_VERSION ?? "v25.0";

export type SendResult = { ok: true } | { ok: false; error: string };

/** Outbound messages captured in dry-run mode — read by the dev simulator. */
export const dryRunOutbox: { to: string; at: string; body: unknown }[] = [];

async function post(to: string, message: Record<string, unknown>): Promise<SendResult> {
  const body = { messaging_product: "whatsapp", recipient_type: "individual", to: to.replace(/^\+/, ""), ...message };

  if (process.env.WHATSAPP_DRY_RUN === "1") {
    dryRunOutbox.push({ to, at: new Date().toISOString(), body: message });
    if (dryRunOutbox.length > 200) dryRunOutbox.shift();
    console.log(`[whatsapp dry-run] → ${to}: ${JSON.stringify(message)}`);
    return { ok: true };
  }
  if (!process.env.WHATSAPP_PHONE_NUMBER_ID || !process.env.WHATSAPP_TOKEN) {
    return { ok: false, error: "WhatsApp is not configured" };
  }

  try {
    const res = await fetch(
      `https://graph.facebook.com/${API_VERSION}/${process.env.WHATSAPP_PHONE_NUMBER_ID}/messages`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${process.env.WHATSAPP_TOKEN}`, "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(15_000),
      },
    );
    if (res.ok) return { ok: true };
    return { ok: false, error: `Meta ${res.status}: ${(await res.text()).slice(0, 300)}` };
  } catch (err: any) {
    return { ok: false, error: `Network: ${err?.message ?? String(err)}` };
  }
}

/** One retry after a short pause — the "retrial" step before a failure is logged. */
async function withRetry(fn: () => Promise<SendResult>): Promise<SendResult> {
  const first = await fn();
  if (first.ok) return first;
  await new Promise((r) => setTimeout(r, 1500));
  return fn();
}

export function sendText(to: string, text: string) {
  return withRetry(() => post(to, { type: "text", text: { body: text, preview_url: false } }));
}

/** The "Send location" button. Opens the location picker on the phone. */
export function sendLocationRequest(to: string, text: string) {
  return withRetry(() =>
    post(to, {
      type: "interactive",
      interactive: { type: "location_request_message", body: { text }, action: { name: "send_location" } },
    }),
  );
}

/** Meta signs every webhook body with the app secret. Reject anything unsigned. */
export function verifySignature(raw: Buffer, header: string | undefined): boolean {
  const secret = process.env.WHATSAPP_APP_SECRET;
  if (!secret || !header?.startsWith("sha256=")) return false;
  const expected = Buffer.from(createHmac("sha256", secret).update(raw).digest("hex"));
  const given = Buffer.from(header.slice(7));
  return expected.length === given.length && timingSafeEqual(expected, given);
}
