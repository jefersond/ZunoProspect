import { createClient } from "npm:@supabase/supabase-js@2";

const encoder = new TextEncoder();
const maxBytes = 4096;
const reply = (status: number, body: object) => Response.json(body, {
  status, headers: { "Cache-Control": "no-store" },
});

Deno.serve(async (req) => {
  if (req.method !== "POST") return reply(405, { error: "method_not_allowed" });
  const secret = Deno.env.get("ZUNO_SETUP_BRIDGE_SECRET") ?? "";
  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRole = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (secret.length < 32 || !supabaseUrl || !serviceRole) return reply(503, { error: "unavailable" });
  const stamp = req.headers.get("x-zuno-setup-timestamp") ?? "";
  const signature = req.headers.get("x-zuno-setup-signature") ?? "";
  if (!/^\d{10}$/.test(stamp) || !/^[0-9a-f]{64}$/.test(signature) ||
      Math.abs(Date.now() / 1000 - Number(stamp)) > 300) {
    return reply(401, { error: "unauthorized" });
  }
  try {
    const reader = req.body?.getReader();
    if (!reader) return reply(400, { error: "invalid_request" });
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > maxBytes) {
        await reader.cancel();
        return reply(413, { error: "invalid_request" });
      }
      chunks.push(value);
    }
    const data = new Uint8Array(size + 11);
    data.set(encoder.encode(stamp + "."));
    let offset = 11;
    for (const chunk of chunks) { data.set(chunk, offset); offset += chunk.length; }
    const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name:"HMAC", hash:"SHA-256" }, false, ["verify"]);
    const sig = Uint8Array.from(signature.match(/../g)!, (part) => parseInt(part, 16));
    if (!await crypto.subtle.verify("HMAC", key, sig, data)) return reply(401, { error: "unauthorized" });
    const body = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(data.subarray(11)));
    if (!body || typeof body !== "object" || Array.isArray(body) ||
        Object.keys(body).sort().join(",") !== "approvedAt,buyerEmail,orderId,paymentState" ||
        typeof body.orderId !== "string" || body.orderId !== body.orderId.trim() || body.orderId.length < 1 || body.orderId.length > 128 ||
        !["approved","revoked"].includes(body.paymentState) ||
        (body.paymentState === "approved" && (typeof body.buyerEmail !== "string" || typeof body.approvedAt !== "string")) ||
        (body.buyerEmail !== null && (typeof body.buyerEmail !== "string" || body.buyerEmail.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.buyerEmail.trim()))) ||
        (body.approvedAt !== null && (typeof body.approvedAt !== "string" || !/^\d{4}-\d{2}-\d{2}T/.test(body.approvedAt) ||
           !Number.isFinite(Date.parse(body.approvedAt)) || Date.parse(body.approvedAt) > Date.now() + 300000))) {
      return reply(400, { error: "invalid_request" });
    }
    const supabase = createClient(supabaseUrl, serviceRole, { auth: { persistSession: false } });
    const { data: result, error } = await supabase.rpc("record_setup_payment", {
      p_order_id: body.orderId, p_buyer_email: body.buyerEmail?.trim() ?? null,
      p_approved_at: body.approvedAt, p_payment_state: body.paymentState,
    });
    if (error || !["approved","revoked"].includes(result)) return reply(503, { error: "not_recorded" });
    return reply(200, { ok: true });
  } catch {
    return reply(400, { error: "invalid_request" });
  }
});
