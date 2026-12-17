import { useEffect, useState } from "react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { ShieldCheck } from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";
import { useToast } from "@/hooks/use-toast";
import {
  EMPTY_SELLER_PROFILE,
  MIN_OFFER_DESCRIPTION_CHARS,
  SELLER_PROFILE_FIELD_LABELS,
  SELLER_PROFILE_REMOTE_ENABLED,
  SELLER_TYPES,
  SELLER_TYPE_HINTS,
  SELLER_TYPE_LABELS,
  SERVICE_CATEGORIES,
  SERVICE_CATEGORY_LABELS,
  closeSellerProfileDialog,
  configureSellerProfileStorage,
  createMigratingSellerProfileStorage,
  createRemoteSellerProfileStorage,
  loadSellerProfileForUser,
  localSellerProfileStorage,
  missingSellerProfileFields,
  saveSellerProfile,
  useSellerProfileState,
  type SellerProfile,
  type SellerType,
} from "@/lib/sellerProfile";

/** Exemplos de preenchimento por perfil, para a pessoa entender o que escrever. */
const PLACEHOLDERS: Record<SellerType, { service: string; offer: string; audience: string }> = {
  "": {
    service: "Ex.: Criação de sites para negócios locais",
    offer: "O que exatamente você entrega? Ex.: faço sites de uma página com serviços, horário, mapa e botão de WhatsApp para oficinas e lojas.",
    audience: "Ex.: oficinas e comércio local da Grande Vitória",
  },
  servicos_digitais: {
    service: "Ex.: Criação de sites para negócios locais",
    offer: "O que exatamente você entrega? Ex.: faço sites de uma página com serviços, horário, mapa e botão de WhatsApp para oficinas e lojas.",
    audience: "Ex.: oficinas e comércio local da Grande Vitória",
  },
  servicos_empresas: {
    service: "Ex.: Instalação e monitoramento de câmeras de segurança",
    offer: "O que exatamente você entrega? Ex.: instalo câmeras e alarmes com monitoramento 24h e manutenção mensal para lojas e condomínios.",
    audience: "Ex.: lojas, condomínios e galpões da região",
  },
  fornecedor: {
    service: "Ex.: Distribuição de embalagens para restaurantes",
    offer: "O que exatamente você vende? Ex.: forneço embalagens para delivery com entrega semanal e pedido mínimo baixo para restaurantes e lanchonetes.",
    audience: "Ex.: restaurantes, lanchonetes e padarias da capital",
  },
  representante: {
    service: "Ex.: Representante de linha de produtos de limpeza profissional",
    offer: "O que exatamente você vende? Ex.: represento uma marca de produtos de limpeza profissional e atendo empresas com visita e entrega na região.",
    audience: "Ex.: clínicas, escritórios e indústrias da região",
  },
  outro: {
    service: "Descreva o que você vende",
    offer: "O que exatamente você entrega? Conte de forma concreta o que o cliente recebe.",
    audience: "Ex.: que tipo de empresa compra de você",
  },
};

export const SellerProfileDialog = () => {
  const { dialogOpen, profile, loadError, isDemoMode } = useSellerProfileState();
  const { toast } = useToast();
  const [draft, setDraft] = useState<SellerProfile>(EMPTY_SELLER_PROFILE);
  const [saving, setSaving] = useState(false);
  const [touched, setTouched] = useState(false);

  useEffect(() => {
    if (dialogOpen) {
      setDraft(profile);
      setTouched(false);
    }
  }, [dialogOpen, profile]);

  const missing = missingSellerProfileFields(draft);
  const sellerType: SellerType = draft.seller_type || "";
  const placeholders = PLACEHOLDERS[sellerType];
  const isDigital = sellerType === "servicos_digitais";
  const changeSellerType = (event: React.ChangeEvent<HTMLSelectElement>) => {
    const next = event.target.value as SellerType;
    // A categoria digital só existe no perfil "Serviços digitais"; ao trocar de perfil ela é limpa.
    setDraft((prev) => ({ ...prev, seller_type: next, service_category: next === "servicos_digitais" ? prev.service_category : "" }));
  };
  const update = (key: keyof SellerProfile) => (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) =>
    setDraft((prev) => ({ ...prev, [key]: event.target.value }));

  const handleSave = async () => {
    setTouched(true);
    if (missing.length) return;
    setSaving(true);
    try {
      await saveSellerProfile(draft);
      toast(
        isDemoMode
          ? {
              title: "Perfil comercial salvo (Demonstração)",
              description: "Alterações mantidas em memória para esta sessão. Nenhuma gravação feita no servidor.",
            }
          : {
              title: "Perfil comercial salvo",
              description: "As próximas análises vão usar o que você descreveu.",
            }
      );
      closeSellerProfileDialog();
    } catch (error) {
      toast({ variant: "destructive", title: "Não foi possível salvar", description: error instanceof Error ? error.message : "Tente novamente." });
    } finally {
      setSaving(false);
    }
  };

  const fieldError = (key: keyof SellerProfile) =>
    touched && missing.includes(key) ? (
      <p className="text-xs text-destructive">
        {key === "offer_description"
          ? `Descreva com pelo menos ${MIN_OFFER_DESCRIPTION_CHARS} caracteres o que você faz de concreto.`
          : `${SELLER_PROFILE_FIELD_LABELS[key]} é obrigatório.`}
      </p>
    ) : null;

  return (
    <Dialog open={dialogOpen} onOpenChange={(open) => !open && closeSellerProfileDialog()}>
      <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Seu perfil comercial</DialogTitle>
          <DialogDescription>
            O Zuno usa estas informações para escrever mensagens em seu nome. Sem elas, ele não gera mensagens comerciais, para não inventar o que você vende.
          </DialogDescription>
        </DialogHeader>

        {isDemoMode && (
          <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 flex items-start gap-2.5 text-xs text-amber-300">
            <ShieldCheck className="h-4 w-4 text-amber-400 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold text-amber-300">Modo de Homologação Local (isDemoMode)</p>
              <p className="text-zinc-300 mt-0.5">
                Alterações neste perfil comercial são simuladas exclusivamente em memória. Nenhuma informação será gravada no banco ou consumirá créditos.
              </p>
            </div>
          </div>
        )}

        {loadError && (
          <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/5 p-2.5 text-xs text-destructive" data-testid="seller-profile-load-error">
            {loadError} Se você já tinha um perfil salvo, ele não foi alterado; tente reabrir esta janela em instantes antes de salvar um novo.
          </p>
        )}
        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="seller-type">{SELLER_PROFILE_FIELD_LABELS.seller_type}</Label>
            <select
              id="seller-type"
              value={sellerType}
              onChange={changeSellerType}
              className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <option value="">Selecione o seu perfil</option>
              {SELLER_TYPES.map((key) => (
                <option key={key} value={key}>{SELLER_TYPE_LABELS[key]}</option>
              ))}
            </select>
            {sellerType && <p className="text-xs text-muted-foreground">{SELLER_TYPE_HINTS[sellerType]}</p>}
            {fieldError("seller_type")}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="seller-display-name">{SELLER_PROFILE_FIELD_LABELS.display_name}</Label>
            <Input id="seller-display-name" value={draft.display_name} onChange={update("display_name")} placeholder="Como você se apresenta (ex.: Marina)" maxLength={60} />
            {fieldError("display_name")}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="seller-company">{SELLER_PROFILE_FIELD_LABELS.company_name} <span className="text-muted-foreground">(opcional)</span></Label>
            <Input id="seller-company" value={draft.company_name} onChange={update("company_name")} placeholder="Nome da sua empresa ou marca" maxLength={80} />
          </div>
          {isDigital && (
            <div className="space-y-1.5">
              <Label htmlFor="seller-category">{SELLER_PROFILE_FIELD_LABELS.service_category}</Label>
              <select
                id="seller-category"
                value={draft.service_category}
                onChange={update("service_category")}
                className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <option value="">Selecione o que você vende</option>
                {SERVICE_CATEGORIES.map((key) => (
                  <option key={key} value={key}>{SERVICE_CATEGORY_LABELS[key]}</option>
                ))}
              </select>
              {fieldError("service_category")}
            </div>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="seller-service">{SELLER_PROFILE_FIELD_LABELS.service_offered}</Label>
            <Input id="seller-service" value={draft.service_offered} onChange={update("service_offered")} placeholder={isDigital && draft.service_category === "outro" ? "Descreva o serviço (obrigatório em Outro)" : placeholders.service} maxLength={120} />
            {fieldError("service_offered")}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="seller-offer">{SELLER_PROFILE_FIELD_LABELS.offer_description}</Label>
            <Textarea id="seller-offer" value={draft.offer_description} onChange={update("offer_description")} rows={4} maxLength={600}
              placeholder={placeholders.offer} />
            <p className="text-xs text-muted-foreground">{draft.offer_description.length}/600</p>
            {fieldError("offer_description")}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="seller-audience">{SELLER_PROFILE_FIELD_LABELS.target_audience} <span className="text-muted-foreground">(opcional)</span></Label>
            <Textarea id="seller-audience" value={draft.target_audience} onChange={update("target_audience")} rows={2} maxLength={300} placeholder={placeholders.audience} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="seller-maturity">{SELLER_PROFILE_FIELD_LABELS.commercial_maturity} <span className="text-muted-foreground">(opcional)</span></Label>
            <select
              id="seller-maturity"
              value={draft.commercial_maturity || "equilibrado"}
              onChange={update("commercial_maturity")}
              className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <option value="equilibrado">Equilibrado (Padrão)</option>
              <option value="iniciante">Iniciante — Estou começando a prospectar</option>
              <option value="intermediario">Intermediário — Já vendo e prospecto, quero melhorar rotina</option>
              <option value="avancado">Avançado — Operação comercial estruturada</option>
            </select>
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={closeSellerProfileDialog} disabled={saving}>Cancelar</Button>
          <Button onClick={handleSave} disabled={saving}>{saving ? "Salvando..." : isDemoMode ? "Salvar em memória (Demo)" : "Salvar perfil"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

/** Montado uma vez no App: escolhe o armazenamento, carrega o perfil do usuário logado e hospeda o formulário. */
export const SellerProfileHost = () => {
  const { user } = useAuth();
  const userId = user?.id ?? null;

  useEffect(() => {
    configureSellerProfileStorage(
      SELLER_PROFILE_REMOTE_ENABLED
        ? createMigratingSellerProfileStorage(createRemoteSellerProfileStorage(supabase as never), localSellerProfileStorage)
        : localSellerProfileStorage,
    );
    void loadSellerProfileForUser(userId);
  }, [userId]);

  return <SellerProfileDialog />;
};
