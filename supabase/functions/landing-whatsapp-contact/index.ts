import { createClient } from "npm:@supabase/supabase-js@2.83.0";
import { LANDING_CONTACT_CONSENT, LANDING_CONTACT_CONSENT_VERSION, parseLandingContact } from "../_shared/landing-whatsapp-contact.ts";

const defaultOrigins = ["https://www.zunopropect.com.br", "https://zunopropect.com.br"];
const allowedOrigins = new Set((Deno.env.get("LANDING_CONTACT_ALLOWED_ORIGINS") || defaultOrigins.join(",")).split(",").map((value) => value.trim()).filter(Boolean));
const MAX_BODY_BYTES = 4096;

async function readLimitedJson(req: Request) {
  const reader = req.body?.getReader();
  if (!reader) return null;
  const bytes = new Uint8Array(MAX_BODY_BYTES);
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (size + value.length > MAX_BODY_BYTES) {
        await reader.cancel();
        return null;
      }
      bytes.set(value, size);
      size += value.length;
    }
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, size)));
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}

Deno.serve(async (req: Request) => {
  const origin = req.headers.get("origin");
  if (!origin || !allowedOrigins.has(origin)) return new Response(null, { status: 403 });
  const headers = {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Headers": "authorization, apikey, x-client-info, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Cache-Control": "no-store",
    Vary: "Origin",
  };
  const json = (body: unknown, status: number) => Response.json(body, { status, headers });
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers });
  if (req.method !== "POST") return json({ ok: false }, 405);
  if (Deno.env.get("LANDING_CONTACT_INTAKE_ENABLED") !== "true") return json({ ok: false }, 503);
  if (!/^application\/json(?:;|$)/i.test(req.headers.get("content-type") || "")) return json({ ok: false }, 415);
  const contact = parseLandingContact(await readLimitedJson(req));
  if (!contact) return json({ ok: false }, 400);

  const url = Deno.env.get("SUPABASE_URL");
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) return json({ ok: false }, 503);
  const db = createClient(url, key, { auth: { persistSession: false } });
  const { data, error } = await db.rpc("record_landing_whatsapp_contact", {
    p_name: contact.name, p_email: contact.email, p_whatsapp: contact.whatsapp,
    p_consent_version: LANDING_CONTACT_CONSENT_VERSION, p_consent_text: LANDING_CONTACT_CONSENT,
  });
  if (error) return json({ ok: false }, 503);
  if (data === "limit") return json({ ok: false }, 429);
  if (data !== "accepted") return json({ ok: false }, 503);
  return json({ ok: true }, 202);
});
