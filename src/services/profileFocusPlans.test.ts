import { describe, expect, it } from "vitest";
import { auditMessageNaturalness, buildIntelligentPlan, buildStructuredDiagnosis, resolveServiceArgumentProfile } from "./intelligentSevenDayPlan";
import { buildCommercialContingencies } from "@/utils/commercialContingencies";
import { generateSmartProspectingCopy } from "@/utils/smartProspectingCopy";
import { normalizeDiagnosticoBullets } from "@/utils/normalizeLead";
import type { LeadProspeccao } from "@/types/lead";
import type { SellerProfile } from "../../supabase/functions/_shared/lead-analysis";

const lead: Partial<LeadProspeccao> = {
  id: "lead-padaria",
  nome: "Padaria Pão Quente",
  nicho: "padaria",
  cidade: "Vitória",
  telefone: "27999881122",
  total_reviews: 80,
  rating: 4.6,
};

const MARKETING_TALK = /capta[çc][ãa]o|an[úu]ncio|tr[áa]fego|instagram|redes sociais|\bsite\b|landing|presen[çc]a digital/i;

describe("planos montados sem IA seguem o perfil do assinante", () => {
  it("fornecedor: os 7 dias falam de fornecimento, sem assunto de marketing", () => {
    const plan = buildIntelligentPlan({ lead: { ...lead, foco: "Fornecedor ou distribuidor" }, userServiceName: "Fornecedor ou distribuidor" });
    const messages = plan.days.map((d) => d.mensagem).filter((m) => m && m.trim());
    expect(messages.length).toBeGreaterThan(0);
    expect(plan.days.find((d) => d.dia === 1)?.mensagem).toContain("quem cuida das compras");
    for (const message of messages) {
      expect(message).not.toMatch(MARKETING_TALK);
      expect(auditMessageNaturalness(message).hasBannedPhrases).toBe(false);
    }
    expect(plan.diagnostico.join(" ")).toContain("quem cuida das compras");
  });

  it("representante e serviços para empresas ganham argumento próprio", () => {
    expect(resolveServiceArgumentProfile("Representante ou vendedor autônomo", "pet shop", "Serra").category).toBe("representacao");
    expect(resolveServiceArgumentProfile("Serviços para empresas", "condomínio", "Serra").category).toBe("servicos_empresas");
    // Focos digitais continuam como antes
    expect(resolveServiceArgumentProfile("Tráfego", "clínica", "Serra").category).toBe("gestao_trafego");
    const diag = buildStructuredDiagnosis({ ...lead, nicho: "pet shop" }, "Representante ou vendedor autônomo");
    expect(diag.diagnostico.join(" ")).toContain("linha representada");
  });

  it("respostas de contingência usam os passos do perfil", () => {
    const seller: SellerProfile = {
      seller_type: "fornecedor",
      display_name: "Marina",
      company_name: "Distribuidora Boa Massa",
      service_category: "",
      service_offered: "Farinhas e insumos para panificação",
      offer_description: "Distribuo farinhas, fermentos e insumos para padarias da Grande Vitória com entrega semanal.",
      target_audience: "Padarias e confeitarias",
    };
    const contingencies = buildCommercialContingencies({ lead, sellerProfile: seller, foco: "Fornecedor ou distribuidor" });
    const info = contingencies.items.find((i) => i.id === "mais_informacoes")?.respostaSugerida ?? "";
    expect(info).toContain("pedido mínimo");
    expect(info).not.toMatch(/campanhas|postagens|p[áa]gina r[áa]pida/i);
  });

  it("copy rápida e diagnóstico de reserva não falam de marketing para representante", () => {
    const copy = generateSmartProspectingCopy({ lead, focus: "Representante ou vendedor autônomo" });
    expect(copy.message).toContain("visita");
    expect(copy.message).not.toMatch(MARKETING_TALK);
    const bullets = normalizeDiagnosticoBullets(null, { ...lead, foco: "Representante ou vendedor autônomo" });
    expect(bullets.join(" ")).toContain("linha representada");
    expect(bullets.join(" ")).not.toContain("entrada de novos clientes");
  });
});
