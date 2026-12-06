export const LANDING_CONTACT_CONSENT = "Autorizo a Zuno Propect a me chamar no WhatsApp para responder a este pedido. Posso pedir para parar a qualquer momento.";
export const LANDING_CONTACT_CONSENT_VERSION = "landing-whatsapp-contact-v1";

export function parseLandingContact(input: unknown) {
  if (!input || typeof input !== "object") return null;
  const data = input as Record<string, unknown>;
  if (data.consent !== true || data.website !== "" || typeof data.name !== "string" ||
    typeof data.email !== "string" || typeof data.whatsapp !== "string") return null;
  const name = data.name.trim();
  const email = data.email.trim().toLowerCase();
  const raw = data.whatsapp.trim();
  if (!/^[+()\d\s-]{10,28}$/.test(raw)) return null;
  const digits = raw.replace(/\D/g, "");
  const whatsapp = digits.length === 11 ? "55" + digits : digits;
  if (name.length < 2 || name.length > 100 || /[\x00-\x1f\x7f]/.test(name) ||
    email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
    !/^55[1-9]\d9\d{8}$/.test(whatsapp)) return null;
  return { name, email, whatsapp: "+" + whatsapp };
}
