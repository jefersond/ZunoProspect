import { useEffect, useState, type FormEvent } from "react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { buildWhatsAppUrl } from "@/config/whatsapp";
import { supabase } from "@/integrations/supabase/client";
import { LANDING_CONTACT_CONSENT, parseLandingContact } from "../../../supabase/functions/_shared/landing-whatsapp-contact";

declare const __ZUNO_LANDING_CONTACT_DEMO__: boolean;

const seenKey = "zuno-landing-contact-v1-seen";
const AUTO_OPEN_DELAY_MS = 3000;

export function LandingWhatsAppContact() {
  const [open, setOpen] = useState(false);
  const [portalContainer, setPortalContainer] = useState<HTMLDivElement | null>(null);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [consent, setConsent] = useState(false);
  const isDemo = __ZUNO_LANDING_CONTACT_DEMO__;
  const enabled = isDemo || import.meta.env.VITE_LANDING_CONTACT_POPUP_ENABLED === "true";

  useEffect(() => {
    if (!enabled) return;
    try { if (sessionStorage.getItem(seenKey)) return; } catch { return; }
    const timer = window.setTimeout(() => {
      try {
        if (sessionStorage.getItem(seenKey)) return;
        sessionStorage.setItem(seenKey, "1");
      } catch { /* storage can be blocked */ }
      setOpen(true);
    }, AUTO_OPEN_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [enabled]);

  if (!enabled) return null;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    const input = {
      name: form.get("name"), email: form.get("email"), whatsapp: form.get("whatsapp"),
      consent, website: form.get("website"),
    };
    if (!parseLandingContact(input)) {
      const digits = String(input.whatsapp ?? "").replace(/\D/g, "");
      const localDigits = digits.length > 11 && digits.startsWith("55") ? digits.slice(2) : digits;
      setError(localDigits.length !== 11 || localDigits[2] !== "9"
        ? "WhatsApp: informe o DDD e os 9 dígitos do celular. Ex.: (27) 99900-1234."
        : "Confira o nome, o e-mail e a autorização para enviar o pedido.");
      return;
    }
    if (isDemo) {
      setError("");
      setSaved(true);
      return;
    }
    setBusy(true);
    setError("");
    try {
      const result = await supabase.functions.invoke("landing-whatsapp-contact", { body: input });
      if (result.error || result.data?.ok !== true) throw new Error("request not confirmed");
      setSaved(true);
    } catch {
      setError("Não conseguimos registrar o pedido agora. Tente novamente ou use o WhatsApp.");
    } finally {
      setBusy(false);
    }
  }

  const whatsapp = buildWhatsAppUrl("Olá, vim pelo site e quero conhecer a Zuno.");
  return (
    <Dialog open={open} onOpenChange={(value) => {
      try { sessionStorage.setItem(seenKey, "1"); } catch { /* storage can be blocked */ }
      setOpen(value);
    }}>
      <div ref={setPortalContainer} className="mx-auto flex max-w-6xl justify-center px-4 pb-6">
        <DialogTrigger asChild>
          <Button type="button" variant="outline">Quero conhecer a Zuno</Button>
        </DialogTrigger>
      </div>
      <DialogContent portalContainer={portalContainer} className="max-h-[90dvh] w-[calc(100%-2rem)] max-w-md overflow-y-auto text-foreground">
        <DialogHeader>
          <DialogTitle>Quer conhecer a Zuno?</DialogTitle>
          <DialogDescription>Deixe seus dados para pedir contato. Você pode fechar e continuar no site.</DialogDescription>
        </DialogHeader>
        {isDemo && <p className="text-sm text-muted-foreground">Prévia. Use dados fictícios: nada é salvo ou enviado.</p>}
        {saved ? <p role="status">{isDemo ? "Simulação concluída. Nenhum dado foi salvo ou enviado." : "Pedido registrado. Se preferir, você já pode chamar a Zuno no WhatsApp."}</p> : (
          <form onSubmit={submit} className="space-y-3">
            <div><Label htmlFor="zuno-contact-name">Nome</Label><Input id="zuno-contact-name" name="name" autoComplete="name" minLength={2} maxLength={100} required /></div>
            <div><Label htmlFor="zuno-contact-email">E-mail</Label><Input id="zuno-contact-email" name="email" type="email" autoComplete="email" maxLength={254} required /></div>
            <div><Label htmlFor="zuno-contact-whatsapp">WhatsApp com DDD</Label><Input id="zuno-contact-whatsapp" name="whatsapp" type="tel" autoComplete="tel" placeholder="(27) 99900-1234" aria-describedby="zuno-contact-whatsapp-help" maxLength={28} required onChange={() => setError("")} /><p id="zuno-contact-whatsapp-help" className="mt-1 text-xs text-muted-foreground">Use o DDD + 9 dígitos do celular.</p></div>
            <div hidden><label>Website<input name="website" tabIndex={-1} autoComplete="off" /></label></div>
            <label className="flex gap-2 text-sm leading-snug">
              <input type="checkbox" className="mt-0.5" required checked={consent} onChange={(event) => setConsent(event.target.checked)} />
              <span>{LANDING_CONTACT_CONSENT}</span>
            </label>
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            <Button type="submit" className="w-full" disabled={busy || !consent}>{busy ? "Enviando…" : "Pedir contato"}</Button>
          </form>
        )}
        <a href={whatsapp} target="_blank" rel="noopener noreferrer" className="text-sm underline">Prefiro chamar no WhatsApp</a>
      </DialogContent>
    </Dialog>
  );
}
