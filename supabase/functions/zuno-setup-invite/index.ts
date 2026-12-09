import { createClient } from "npm:@supabase/supabase-js@2";

const enc = new TextEncoder();
const response = (status: number, body: object) => Response.json(body, { status, headers: { "Cache-Control":"no-store" } });

Deno.serve(async (req) => {
  if (req.method !== "POST") return response(405, { error: "method_not_allowed" });
  const secret = Deno.env.get("ZUNO_SETUP_INVITE_SECRET") ?? "";
  const url = Deno.env.get("SUPABASE_URL");
  const role = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const redirectTo = Deno.env.get("ZUNO_SETUP_INVITE_REDIRECT_URL") ?? "";
  if (Deno.env.get("ZUNO_SETUP_INVITE_ENABLED") !== "true" || secret.length < 32 || !url || !role ||
      !["https://zunopropect.com.br/meu-setup","https://www.zunopropect.com.br/meu-setup"].includes(redirectTo)) {
    return response(503, { error: "unavailable" });
  }

  const now = Date.now() / 1000;
  const stamp = req.headers.get("x-zuno-setup-invite-timestamp") ?? "";
  const sigHex = req.headers.get("x-zuno-setup-invite-signature") ?? "";
  if (!/^\d{10}$/.test(stamp) || !/^[0-9a-f]{64}$/.test(sigHex) || Math.abs(now - Number(stamp)) > 300) {
    return response(401, { error: "unauthorized" });
  }

  let orderId: string;
  try {
    const reader = req.body?.getReader();
    if (!reader) return response(400, { error: "invalid_request" });
    const buf = new Uint8Array(1024);
    let offset = 0;
    for (;;) {
      const {done,value} = await reader.read();
      if (done) break;
      if (offset + value.length > buf.length) {
        await reader.cancel();
        return response(413, { error: "invalid_request" });
      }
      buf.set(value, offset); offset += value.length;
    }
    const prefix = enc.encode("setup-invite/v1." + stamp + ".");
    const signed = new Uint8Array(prefix.length + offset);
    signed.set(prefix); signed.set(buf.subarray(0,offset),prefix.length);
    const key = await crypto.subtle.importKey("raw",enc.encode(secret),{name:"HMAC",hash:"SHA-256"},false,["verify"]);
    const signature = Uint8Array.from(sigHex.match(/../g)!, (part) => parseInt(part,16));
    if (!await crypto.subtle.verify("HMAC",key,signature,signed)) return response(401,{error:"unauthorized"});
    const body = JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(buf.subarray(0,offset)));
    if (!body || typeof body !== "object" || Object.keys(body).join(",") !== "orderId" ||
        typeof body.orderId !== "string" || body.orderId !== body.orderId.trim() || body.orderId.length < 1 || body.orderId.length > 128) {
      return response(400,{error:"invalid_request"});
    }
    orderId = body.orderId;
  } catch { return response(400,{error:"invalid_request"}); }

  try {
    const db = createClient(url,role,{auth:{persistSession:false}});
    const {data: buyer,error: claimError} = await db.rpc("claim_setup_first_invite",{p_order_id:orderId});
    if (claimError) return response(503,{error:"unavailable"});
    if (typeof buyer !== "string" || !buyer) return response(200,{ok:true});
    // The durable claim predates this call. An ambiguous outcome must not resend automatically.
    const {error: sendError} = await db.auth.admin.inviteUserByEmail(buyer,{redirectTo});
    if (sendError) return response(502,{error:"invite_outcome_requires_review"});
    const {data: marked,error: markError} = await db.rpc("mark_setup_invite_sent",{p_order_id:orderId});
    if (markError || marked !== true) return response(502,{error:"invite_outcome_requires_review"});
    return response(200,{ok:true});
  } catch { return response(502,{error:"invite_outcome_requires_review"}); }
});
