import { describe, expect, it } from "vitest";
import { LANDING_CONTACT_CONSENT_VERSION, parseLandingContact } from "../../../supabase/functions/_shared/landing-whatsapp-contact";

const sample = { name: " Pessoa Teste ", email: "TESTE@example.invalid", whatsapp: "(27) 99900-1234", website: "", consent: true };

describe("pedido de contato no WhatsApp", () => {
  it("normaliza somente o pedido com opt-in explícito", () => {
    expect(parseLandingContact(sample)).toEqual({ name: "Pessoa Teste", email: "teste@example.invalid", whatsapp: "+5527999001234" });
    expect(LANDING_CONTACT_CONSENT_VERSION).toBe("landing-whatsapp-contact-v1");
  });
  it("recusa sem checkbox, com honeypot ou com número inválido", () => {
    expect(parseLandingContact({ ...sample, consent: false })).toBeNull();
    expect(parseLandingContact({ ...sample, consent: "true" })).toBeNull();
    expect(parseLandingContact({ ...sample, website: "https://example.invalid" })).toBeNull();
    expect(parseLandingContact({ ...sample, whatsapp: "1234" })).toBeNull();
    expect(parseLandingContact({ ...sample, email: "invalido" })).toBeNull();
  });
});
