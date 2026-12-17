import { describe, expect, it } from "vitest";
import {
  ANALYSIS_PROMPT_VERSION,
  DEFAULT_MODELS,
  MAX_HTTP_ATTEMPTS,
  MAX_OUTPUT_TOKENS,
  classifyHttpStatus,
  COPY_VERSION,
  buildAnalysisPrompt,
  buildDiagnosticoBullets,
  buildGeminiRequestBody,
  buildPersistedPayload,
  buildVerifiedFacts,
  classifyBrazilianPhone,
  evaluatePreconditions,
  nextHistory,
  missingSellerProfileFields,
  resolveHistoryStage,
  runGeminiAnalysis,
  sanitizeSellerProfile,
  toStoredDay,
  validateAnalysis,
  type DayChannel,
} from "./lead-analysis";
import { GEMINI_CONTRACT_REVISION, createFakeGeminiFetch, validateGenerateContentBody } from "./gemini-contract";

import { day, goodRaw, lead, profile } from "./test-fixtures";

const ctx = { channels: ["whatsapp", "telefone"] as DayChannel[], profile, stage: "nao_contatado" as const };

describe("perfil do assinante", () => {
  it("sanitiza, limita tamanho e remove caracteres de controle", () => {
    const p = sanitizeSellerProfile({ display_name: "  Ana\u0000   Lima ", offer_description: "x".repeat(900), service_offered: 42 });
    expect(p.display_name).toBe("Ana Lima");
    expect(p.offer_description).toHaveLength(600);
    expect(p.service_offered).toBe("");
  });

  it("não assume serviço: sem serviço e descrição concreta, a geração é bloqueada", () => {
    const empty = sanitizeSellerProfile({ display_name: "Ana" });
    expect(missingSellerProfileFields(empty)).toEqual(["seller_type", "service_offered", "offer_description"]);
    const vague = sanitizeSellerProfile({ display_name: "Ana", service_category: "trafego", service_offered: "Tráfego", offer_description: "tráfego" });
    expect(missingSellerProfileFields(vague)).toContain("offer_description");
    expect(missingSellerProfileFields(profile)).toEqual([]);
  });
});

describe("perfil do assinante (seller_type)", () => {
  const nonDigital = {
    display_name: "Carlos",
    service_offered: "Instalação de câmeras de segurança",
    offer_description: "Instalo câmeras e alarmes com monitoramento 24h e manutenção mensal para lojas e condomínios.",
  };

  it("perfil antigo com categoria digital vira 'Serviços digitais' sem pedir nada de novo", () => {
    const legacy = sanitizeSellerProfile({ ...nonDigital, service_category: "trafego" });
    expect(legacy.seller_type).toBe("servicos_digitais");
    expect(missingSellerProfileFields(legacy)).toEqual([]);
  });

  it("perfil fora do digital não precisa de categoria e descarta categoria que sobrou", () => {
    const p = sanitizeSellerProfile({ ...nonDigital, seller_type: "servicos_empresas", service_category: "trafego" });
    expect(p.seller_type).toBe("servicos_empresas");
    expect(p.service_category).toBe("");
    expect(missingSellerProfileFields(p)).toEqual([]);
  });

  it("perfil 'Serviços digitais' continua exigindo a categoria", () => {
    const p = sanitizeSellerProfile({ ...nonDigital, seller_type: "servicos_digitais" });
    expect(missingSellerProfileFields(p)).toEqual(["service_category"]);
  });

  it("perfil inválido é ignorado e o perfil passa a ser exigido", () => {
    const p = sanitizeSellerProfile({ ...nonDigital, seller_type: "hacker" });
    expect(p.seller_type).toBe("");
    expect(missingSellerProfileFields(p)).toEqual(["seller_type"]);
  });

  it("o prompt informa o perfil do assinante", () => {
    const p = sanitizeSellerProfile({ ...nonDigital, seller_type: "fornecedor" });
    expect(buildAnalysisPrompt(buildVerifiedFacts(lead), p)).toContain('"perfil":"Fornecedor ou distribuidor"');
  });
});

describe("pré-condições (nenhuma chamada Gemini antes delas)", () => {
  const base = { profile, stage: "nao_contatado" as const, existingPlan: null, replaceExisting: false };

  it("exige perfil completo", () => {
    const r = evaluatePreconditions({ ...base, profile: sanitizeSellerProfile({}) });
    expect(r?.code).toBe("REFINE_PROFILE_REQUIRED");
  });
  it("bloqueia lead com opt-out", () => {
    expect(evaluatePreconditions({ ...base, stage: "recusou_ou_optout" })?.code).toBe("REFINE_LEAD_OPTED_OUT");
  });
  it("não sobrescreve plano existente sem confirmação explícita", () => {
    const plan = { plano_prospeccao_7dias: [{ dia: 1 }] };
    expect(evaluatePreconditions({ ...base, existingPlan: plan })?.code).toBe("REFINE_PLAN_EXISTS");
    expect(evaluatePreconditions({ ...base, existingPlan: [{ dia: 1 }] })?.code).toBe("REFINE_PLAN_EXISTS");
    expect(evaluatePreconditions({ ...base, existingPlan: plan, replaceExisting: true })).toBeNull();
  });
  it("libera lead novo com perfil completo", () => {
    expect(evaluatePreconditions(base)).toBeNull();
  });
});

describe("fatos verificados e prompt", () => {
  it("telefone fixo não vira WhatsApp", () => {
    expect(classifyBrazilianPhone("2733221100")).toBe("fixo");
    expect(classifyBrazilianPhone("27996543210")).toBe("celular");
    const facts = buildVerifiedFacts({ ...lead, phone: "2733221100" });
    expect(facts.canais_disponiveis).not.toContain("whatsapp");
    expect(facts.canais_disponiveis).toContain("telefone");
  });

  it("não carrega sinais de inspeção de HTML suspensos pelo #55", () => {
    const polluted = { ...lead, has_meta_pixel: true, has_gtag: true, has_gtm: true, whatsapp_on_site: true } as typeof lead;
    const facts = buildVerifiedFacts(polluted);
    const json = JSON.stringify(facts).toLowerCase();
    expect(json).not.toMatch(/pixel|gtag|gtm|whatsapp_on_site/);
  });

  it("o prompt traz perfil + fatos, proíbe afirmar o que não foi medido e não pede nota de fechamento", () => {
    const prompt = buildAnalysisPrompt(buildVerifiedFacts(lead), profile);
    expect(prompt).toContain("Criação de sites para negócios locais");
    expect(prompt).toContain("Auto Mecânica Irmãos Lima");
    expect(prompt).toContain("Nada foi medido sobre site, Pixel, GTM");
    expect(prompt).toContain("Os sete dias NÃO são sete mensagens");
    expect(prompt).not.toMatch(/probabilidade_conversao|fit_level/);
    expect(prompt).not.toMatch(/gestão de tráfego/i);
  });

  it("incorpora o foco da prospecção nos fatos e no prompt quando especificado", () => {
    const factsWithFocus = buildVerifiedFacts({ ...lead, foco: "Automação de WhatsApp" });
    expect(factsWithFocus.foco_prospeccao).toBe("Automação de WhatsApp");
    const prompt = buildAnalysisPrompt(factsWithFocus, profile);
    expect(prompt).toContain('FOCO DA PROSPECÇÃO: O assinante selecionou o foco "Automação de WhatsApp"');
  });

  it("perfil fora do digital troca a orientação de assunto e não usa o bloco de foco digital", () => {
    const supplier = { ...profile, seller_type: "fornecedor" as const, service_category: "" as const };
    const prompt = buildAnalysisPrompt(buildVerifiedFacts({ ...lead, foco: "Fornecedor ou distribuidor" }), supplier);
    expect(prompt).toContain("O assinante é fornecedor ou distribuidor");
    expect(prompt).not.toContain("FOCO DA PROSPECÇÃO");
    expect(prompt).not.toContain("anúncios: buscas locais");
    // Serviços digitais mantêm o texto de antes
    const digital = buildAnalysisPrompt(buildVerifiedFacts(lead), profile);
    expect(digital).toContain("anúncios: buscas locais");
    expect(digital).not.toContain("O assinante é fornecedor");
  });

  it("resolve o estágio do histórico", () => {
    expect(resolveHistoryStage({ status: "novo", notas: "" })).toBe("nao_contatado");
    expect(resolveHistoryStage({ status: "respondeu", notas: "" })).toBe("respondeu");
    expect(resolveHistoryStage({ status: "novo", notas: "pediu para não contatar" })).toBe("recusou_ou_optout");
  });

  it("inclui instruções especiais de refinamento quando mode === 'refine' e omite em geração normal", () => {
    const facts = buildVerifiedFacts(lead);
    const refinePrompt = buildAnalysisPrompt(facts, profile, { mode: "refine" });
    expect(refinePrompt).toContain("SOLICITAÇÃO DE REFINAMENTO DE COPY");
    expect(refinePrompt).toContain("NOVA VERSÃO / REFINAMENTO");
    expect(refinePrompt).toContain("Dias 1, 3 e 5");

    const normalPrompt = buildAnalysisPrompt(facts, profile, { mode: "generate" });
    expect(normalPrompt).not.toContain("SOLICITAÇÃO DE REFINAMENTO DE COPY");

    const defaultPrompt = buildAnalysisPrompt(facts, profile);
    expect(defaultPrompt).not.toContain("SOLICITAÇÃO DE REFINAMENTO DE COPY");
  });
});

describe("validador", () => {
  it("aceita um plano misto (mensagens, tarefa e dias sem mensagem)", () => {
    const r = validateAnalysis(goodRaw(), ctx);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const types = r.analysis.plano.map((d) => d.tipo);
    expect(types.filter((t) => t === "mensagem" || t === "acompanhamento").length).toBe(2);
    expect(types).toContain("tarefa");
    expect(types.filter((t) => t === "sem_mensagem").length).toBe(4);
    expect(r.demoted_days).toEqual([]);
  });

  it("rejeita resposta que não tem sete dias ou diagnóstico", () => {
    const raw = goodRaw();
    raw.plano = raw.plano.slice(0, 5);
    expect(validateAnalysis(raw, ctx).ok).toBe(false);
    const raw2 = goodRaw();
    raw2.diagnostico.hipotese_comercial = "";
    expect(validateAnalysis(raw2, ctx).ok).toBe(false);
    expect(validateAnalysis(null, ctx).ok).toBe(false);
  });

  it("rejeita diagnóstico com porcentagem de fechamento ou sinal de Pixel", () => {
    const a = goodRaw();
    a.diagnostico.permite_concluir = "Probabilidade de fechamento de 80% para esta empresa.";
    expect(validateAnalysis(a, ctx).ok).toBe(false);
    const b = goodRaw();
    b.diagnostico.observado = ["Site com Pixel do Meta instalado, indicando campanhas."];
    expect(validateAnalysis(b, ctx).ok).toBe(false);
  });

  it.each([
    ["placeholder", "Oi, aqui é o [seu nome], da [sua empresa]. Faço sites simples para oficinas e queria saber se vocês têm um."],
    ["promessa de vídeo", "Oi, aqui é a Marina. Preparei um vídeo mostrando como ficaria o site da oficina. Posso te enviar?"],
    ["porcentagem", "Oi, aqui é a Marina. Sites aumentam em 40% os contatos de oficinas como a sua. Posso explicar?"],
    ["pixel", "Oi, aqui é a Marina. Vi que a oficina não tem Pixel instalado no site. Posso explicar como isso ajuda?"],
    ["acusação", "Oi, aqui é a Marina. A oficina está perdendo clientes por não ter site. Posso te ajudar com isso?"],
  ])("descarta mensagem com %s e transforma o dia em tarefa, sem perder o plano", (_n, text) => {
    const raw = goodRaw();
    raw.plano[3] = day(4, { tipo: "acompanhamento", canal: "whatsapp", condicao: "se sem resposta", mensagem: text });
    const r = validateAnalysis(raw, ctx);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.demoted_days).toEqual([4]);
    const d4 = r.analysis.plano[3];
    expect(d4.tipo).toBe("tarefa");
    expect(d4.mensagem).toBe("");
    expect(d4.acao).toContain("descartado");
  });

  it("canal indisponível (Instagram não cadastrado) rebaixa o dia; e-mail sem assunto também", () => {
    const raw = goodRaw();
    raw.plano[3] = day(4, { tipo: "mensagem", canal: "instagram", mensagem: "Oi! Te mandei um direct no Instagram da oficina. Vocês já têm um site?" });
    raw.plano[5] = day(6, { tipo: "mensagem", canal: "email", mensagem: "Olá! Sou a Marina e faço sites simples para oficinas. Posso explicar em 5 minutos?" });
    const r = validateAnalysis(raw, { ...ctx, channels: ["whatsapp", "telefone", "email"] });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.demoted_days.sort()).toEqual([4, 6]);
  });

  it("mensagem longa demais é descartada; um pouco longa vira aviso", () => {
    const raw = goodRaw();
    raw.plano[0].mensagem = "Oi, aqui é a Marina. " + "palavra ".repeat(120) + "Vocês já têm site?";
    raw.plano[2] = day(3, { tipo: "mensagem", canal: "whatsapp", mensagem: "Oi, aqui é a Marina. " + "palavra ".repeat(66) + "Posso explicar como funcionam os sites?" });
    const r = validateAnalysis(raw, ctx);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.demoted_days).toEqual([1]);
    expect(r.warnings.join(" ")).toMatch(/dia 3: \d+ palavras/);
  });

  it("Cenário 1: lead novo somente com WhatsApp/telefone: canal Instagram com texto apropriado é adaptado para WhatsApp", () => {
    const raw = goodRaw();
    raw.plano[2] = day(3, { tipo: "mensagem", canal: "instagram", mensagem: "Oi! Aqui é a Marina, faço sites para oficinas. Vocês já têm um site?" });
    const r = validateAnalysis(raw, { ...ctx, channels: ["whatsapp", "telefone"] });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.analysis.plano[2].canal).toBe("whatsapp");
    expect(r.demoted_days).not.toContain(3);
    expect(r.warnings.some((w) => w.includes("canal instagram adaptado para whatsapp"))).toBe(true);
  });

  it("Cenário 2: Dia 1 inválido, Dia 3 acompanhamento: Dia 3 convertido em tarefa interna de planejamento sem fingir conversa anterior", () => {
    const raw = goodRaw();
    raw.plano[0] = day(1, { tipo: "mensagem", canal: "whatsapp", mensagem: "Oi, tudo bem? Preparei um vídeo para a oficina, quer ver?" });
    raw.plano[2] = day(3, { tipo: "acompanhamento", canal: "whatsapp", mensagem: "Oi, como conversamos antes, vocês viram minha mensagem anterior?" });
    const r = validateAnalysis(raw, ctx);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.demoted_days).toContain(1);
    expect(r.demoted_days).toContain(3);
    const d3 = r.analysis.plano[2];
    expect(d3.tipo).toBe("tarefa");
    expect(d3.canal).toBe("nenhum");
    expect(d3.mensagem).toBe("");
    expect(d3.acao).toBe("Como a primeira abordagem precisa ser definida antes do envio, esta etapa foi convertida em tarefa interna de planejamento.");
  });

  it("Cenário 3: mensagem em canal não disponível com dependência de Instagram/E-mail: rejeita adaptação e converte em tarefa de revisão", () => {
    const raw = goodRaw();
    raw.plano[3] = day(4, { tipo: "mensagem", canal: "instagram", mensagem: "Oi! Te mandei um direct no seu Instagram e deixei o link na bio. Vocês viram?" });
    raw.plano[5] = day(6, { tipo: "mensagem", canal: "email", mensagem: "Prezado, segue em anexo o PDF com a proposta completa. Atenciosamente." });
    const r = validateAnalysis(raw, { ...ctx, channels: ["whatsapp", "telefone"] });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.demoted_days).toContain(4);
    expect(r.demoted_days).toContain(6);
    expect(r.analysis.plano[3].tipo).toBe("tarefa");
    expect(r.analysis.plano[3].acao).toContain("tarefa interna de revisão");
    expect(r.analysis.plano[5].tipo).toBe("tarefa");
    expect(r.analysis.plano[5].acao).toContain("tarefa interna de revisão");
  });

  it("Cenário 4: diagnóstico útil com nenhuma mensagem segura para envio: ok: true, plano salvo como tarefas táticas, sem erro 502", () => {
    const raw = goodRaw();
    raw.plano[0] = day(1, { tipo: "mensagem", canal: "whatsapp", mensagem: "Preparei um vídeo para a oficina, quer ver?" });
    raw.plano[3] = day(4);
    const r = validateAnalysis(raw, ctx);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.warnings).toContain("nenhuma mensagem aprovada para envio direto: as etapas foram preservadas como tarefas internas");
    expect(r.analysis.diagnostico.observado.length).toBeGreaterThan(0);
    expect(r.analysis.plano).toHaveLength(7);
  });

  it("Cenário 5: plano completamente inválido (sem 7 dias, diagnóstico vazio): ok: false, rejeitado com erro correto", () => {
    const brokenPlan = goodRaw();
    brokenPlan.plano = brokenPlan.plano.slice(0, 3);
    const r1 = validateAnalysis(brokenPlan, ctx);
    expect(r1.ok).toBe(false);
    expect(r1.issues.some((i) => i.includes("plano deve ter 7 dias"))).toBe(true);

    const emptyDiag = goodRaw();
    emptyDiag.diagnostico.observado = [];
    emptyDiag.diagnostico.permite_concluir = "";
    const r2 = validateAnalysis(emptyDiag, ctx);
    expect(r2.ok).toBe(false);
    expect(r2.issues.some((i) => i.includes("diagnostico.observado vazio"))).toBe(true);
  });

  it("dia de tarefa/sem mensagem nunca carrega texto enviável", () => {
    const raw = goodRaw();
    raw.plano[1].mensagem = "Texto que não deveria existir num dia de tarefa.";
    const r = validateAnalysis(raw, ctx);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.analysis.plano[1].mensagem).toBe("");
  });

  it("acompanhamento antes de qualquer contato é rebaixado", () => {
    const raw = goodRaw();
    raw.plano[0] = day(1, { tipo: "acompanhamento", canal: "whatsapp", condicao: "x", mensagem: "Oi, aqui é a Marina de novo, sobre os sites para oficinas. Vocês já têm um?" });
    raw.plano[2] = day(3, { tipo: "mensagem", canal: "whatsapp", mensagem: "Oi, aqui é a Marina, da Costa Digital. Faço sites para oficinas. Vocês já têm um?" });
    const r = validateAnalysis(raw, ctx);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.demoted_days).toEqual([1]);
  });

  it("cadência comercial: rebaixa contatos em dias consecutivos para garantir intervalo mínimo de 48h", () => {
    const raw = goodRaw();
    raw.plano[0] = day(1, { tipo: "mensagem", canal: "whatsapp", mensagem: "Oi, aqui é a Marina, da Costa Digital. Faço sites para oficinas. Vocês já têm um?" });
    raw.plano[1] = day(2, { tipo: "mensagem", canal: "whatsapp", mensagem: "Oi, aqui é a Marina de novo. Posso explicar como o site ajudaria a Irmãos Lima?" });
    const r = validateAnalysis(raw, ctx);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.demoted_days).toContain(2);
    const d2 = r.analysis.plano[1];
    expect(d2.tipo).toBe("tarefa");
    expect(d2.canal).toBe("nenhum");
    expect(d2.mensagem).toBe("");
    expect(d2.acao).toMatch(/dias 2, 4, 6 e 7|intervalo mínimo/);
  });

  it("cadência comercial: rebaixa contatos excedentes para garantir limite de no máximo 3 contatos ativos", () => {
    const raw = goodRaw();
    raw.plano[0] = day(1, { tipo: "mensagem", canal: "whatsapp", mensagem: "Oi, tudo bem? Aqui é a Marina, da Costa Digital. Faço sites para oficinas. Vocês já têm um?" });
    raw.plano[2] = day(3, { tipo: "acompanhamento", canal: "whatsapp", condicao: "se sem resposta", mensagem: "Oi, aqui é a Marina. Conseguiu ver a mensagem anterior sobre o site da oficina?" });
    raw.plano[4] = day(5, { tipo: "acompanhamento", canal: "whatsapp", condicao: "se sem resposta", mensagem: "Oi, aqui é a Marina. Vocês estão avaliando frentes de divulgação neste mês?" });
    raw.plano[6] = day(7, { tipo: "acompanhamento", canal: "whatsapp", condicao: "se sem resposta", mensagem: "Oi, aqui é a Marina. Vou encerrar os contatos para não atrapalhar a rotina." });
    const r = validateAnalysis(raw, ctx);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.demoted_days).toContain(7);
    const d7 = r.analysis.plano[6];
    expect(d7.tipo).toBe("tarefa");
    expect(d7.canal).toBe("nenhum");
    expect(d7.mensagem).toBe("");
    expect(d7.acao).toMatch(/dias 2, 4, 6 e 7|limite máximo/);
    const sendable = r.analysis.plano.filter((d) => d.mensagem.length > 0);
    expect(sendable.length).toBe(3);
    expect(sendable.map((d) => d.dia)).toEqual([1, 3, 5]);
  });

  it("cadência comercial determinística: independentemente do que o modelo gerar nos dias 2, 4, 6 e 7, o validador rebaixa para tarefa e limita aos dias 1, 3 e 5", () => {
    const raw = goodRaw();
    // Força mensagens em TODOS os 7 dias
    raw.plano[0] = day(1, { tipo: "mensagem", canal: "whatsapp", mensagem: "Oi, tudo bem? Aqui é a Marina, da Costa Digital. Faço sites para oficinas. Vocês já têm um?" });
    raw.plano[1] = day(2, { tipo: "mensagem", canal: "whatsapp", mensagem: "Oi, aqui é a Marina. Vi que muitas oficinas de Campinas recebem pedidos no WhatsApp." });
    raw.plano[2] = day(3, { tipo: "acompanhamento", canal: "whatsapp", condicao: "se sem resposta", mensagem: "Oi, aqui é a Marina. Conseguiu ver a mensagem anterior sobre o site da oficina?" });
    raw.plano[3] = day(4, { tipo: "acompanhamento", canal: "whatsapp", condicao: "se sem resposta", mensagem: "Oi, aqui é a Marina. O maior gargalo hoje está em atrair clientes ou em atender?" });
    raw.plano[4] = day(5, { tipo: "acompanhamento", canal: "whatsapp", condicao: "se sem resposta", mensagem: "Oi, aqui é a Marina. Vocês estão avaliando frentes de divulgação neste mês?" });
    raw.plano[5] = day(6, { tipo: "acompanhamento", canal: "whatsapp", condicao: "se sem resposta", mensagem: "Oi, aqui é a Marina. Só uma pergunta sobre o momento da oficina para novas frentes." });
    raw.plano[6] = day(7, { tipo: "acompanhamento", canal: "whatsapp", condicao: "se sem resposta", mensagem: "Oi, aqui é a Marina. Vou encerrar os contatos para não atrapalhar a rotina." });

    const r = validateAnalysis(raw, ctx);
    expect(r.ok).toBe(true);
    if (!r.ok) return;

    // Dias 2, 4, 6 e 7 DEVEM ser despromovidos determinísticamente
    expect(r.demoted_days).toEqual(expect.arrayContaining([2, 4, 6, 7]));
    for (const d of [2, 4, 6, 7]) {
      const dayObj = r.analysis.plano[d - 1];
      expect(dayObj.tipo).toBe("tarefa");
      expect(dayObj.canal).toBe("nenhum");
      expect(dayObj.mensagem).toBe("");
      expect(dayObj.acao).toContain("tarefas internas");
    }

    // Apenas os dias 1, 3 e 5 permanecem com mensagens enviáveis (máximo 3 contatos)
    const sendable = r.analysis.plano.filter((d) => d.mensagem.length > 0);
    expect(sendable.length).toBe(3);
    expect(sendable.map((d) => d.dia)).toEqual([1, 3, 5]);
  });

  it("cadência comercial determinística: mensagens nos dias 2, 4 e 6 são 100% despromovidas para tarefas", () => {
    const raw = goodRaw();
    raw.plano[0] = day(1, { tipo: "tarefa", canal: "nenhum", mensagem: "" });
    raw.plano[1] = day(2, { tipo: "mensagem", canal: "whatsapp", mensagem: "Oi, tudo bem? Aqui é a Marina, da Costa Digital. Faço sites para oficinas. Vocês já têm um?" });
    raw.plano[3] = day(4, { tipo: "mensagem", canal: "whatsapp", mensagem: "Oi, aqui é a Marina. O maior gargalo hoje está em atrair clientes ou em atender?" });
    raw.plano[5] = day(6, { tipo: "mensagem", canal: "whatsapp", mensagem: "Oi, aqui é a Marina. Só uma pergunta sobre o momento da oficina para novas frentes." });

    const r = validateAnalysis(raw, ctx);
    expect(r.ok).toBe(true);
    if (!r.ok) return;

    expect(r.demoted_days).toEqual(expect.arrayContaining([2, 4, 6]));
    const sendable = r.analysis.plano.filter((d) => d.mensagem.length > 0);
    expect(sendable.length).toBe(0);
  });

  it("reação do lead e opt-out: recusa_ou_optout bloqueia determinísticamente 100% das mensagens", () => {
    const raw = goodRaw();
    raw.plano[0] = day(1, { tipo: "mensagem", canal: "whatsapp", mensagem: "Oi, tudo bem? Aqui é a Marina, da Costa Digital. Faço sites para oficinas. Vocês já têm um?" });
    raw.plano[2] = day(3, { tipo: "acompanhamento", canal: "whatsapp", condicao: "se sem resposta", mensagem: "Oi, aqui é a Marina. Conseguiu ver a mensagem anterior sobre o site da oficina?" });
    raw.plano[4] = day(5, { tipo: "acompanhamento", canal: "whatsapp", condicao: "se sem resposta", mensagem: "Oi, aqui é a Marina. Vocês estão avaliando frentes de divulgação neste mês?" });

    const r = validateAnalysis(raw, { ...ctx, stage: "recusou_ou_optout" });
    expect(r.ok).toBe(true);
    if (!r.ok) return;

    // Nenhuma mensagem permitida sob opt-out
    expect(r.demoted_days).toEqual(expect.arrayContaining([1, 3, 5]));
    const sendable = r.analysis.plano.filter((d) => d.mensagem.length > 0);
    expect(sendable.length).toBe(0);
    expect(r.analysis.plano.every((d) => d.tipo === "tarefa" || d.tipo === "sem_mensagem")).toBe(true);
  });

  it("reação do lead e opt-out: lead descartado bloqueia determinísticamente 100% das mensagens", () => {
    const raw = goodRaw();
    raw.plano[0] = day(1, { tipo: "mensagem", canal: "whatsapp", mensagem: "Oi, tudo bem? Aqui é a Marina, da Costa Digital. Faço sites para oficinas. Vocês já têm um?" });
    raw.plano[2] = day(3, { tipo: "acompanhamento", canal: "whatsapp", condicao: "se sem resposta", mensagem: "Oi, aqui é a Marina. Conseguiu ver a mensagem anterior sobre o site da oficina?" });

    const r = validateAnalysis(raw, { ...ctx, stage: "descartado" });
    expect(r.ok).toBe(true);
    if (!r.ok) return;

    const sendable = r.analysis.plano.filter((d) => d.mensagem.length > 0);
    expect(sendable.length).toBe(0);
  });

  it("reação do lead: empresa que já respondeu permite no máximo 1 mensagem de condução e zero sequência fria", () => {
    const raw = goodRaw();
    raw.plano[0] = day(1, { tipo: "mensagem", canal: "whatsapp", mensagem: "Oi, tudo bem? Aqui é a Marina, da Costa Digital. Faço sites para oficinas. Vocês já têm um?" });
    raw.plano[2] = day(3, { tipo: "acompanhamento", canal: "whatsapp", condicao: "se sem resposta", mensagem: "Oi, aqui é a Marina. Conseguiu ver a mensagem anterior sobre o site da oficina?" });
    raw.plano[4] = day(5, { tipo: "acompanhamento", canal: "whatsapp", condicao: "se sem resposta", mensagem: "Oi, aqui é a Marina. Vocês estão avaliando frentes de divulgação neste mês?" });

    const r = validateAnalysis(raw, { ...ctx, stage: "respondeu" });
    expect(r.ok).toBe(true);
    if (!r.ok) return;

    // Dia 1 conduz a conversa; Dias 3 e 5 viram tarefa sem envio frio
    expect(r.demoted_days).toContain(3);
    expect(r.demoted_days).toContain(5);
    const sendable = r.analysis.plano.filter((d) => d.mensagem.length > 0);
    expect(sendable.length).toBe(1);
    expect(sendable[0].dia).toBe(1);
  });
});

describe("saída salva", () => {
  it("monta bullets legíveis, sem porcentagem, e dias no formato do app", () => {
    const r = validateAnalysis(goodRaw(), ctx);
    if (!r.ok) throw new Error("fixture inválida");
    const bullets = buildDiagnosticoBullets(r.analysis.diagnostico);
    expect(bullets).toHaveLength(5);
    expect(bullets.join(" ")).not.toMatch(/%/);
    const stored = r.analysis.plano.map(toStoredDay);
    expect(stored[0]).toMatchObject({ dia: 1, tipo_dia: "mensagem", canal: "whatsapp", copy_version: COPY_VERSION, fonte: "gemini", is_custom_edited: false });
    expect(stored[3].mensagem).toBe("");
    expect(stored[3].acao_sugerida).toBeTruthy();
  });

  it("payload registra tentativas, versão do prompt e não contém score", () => {
    const r = validateAnalysis(goodRaw(), ctx);
    if (!r.ok) throw new Error("fixture inválida");
    const payload = buildPersistedPayload({
      leadId: "l1", requestId: "r1", model: "gemini-x", generatedAt: "2026-10-27T00:00:00Z",
      facts: buildVerifiedFacts(lead), profile, analysis: r.analysis, days: r.analysis.plano.map(toStoredDay),
      history: [], warnings: r.warnings,
      telemetry: { attempts: [], http_attempts: 1, generations_with_content: 1, model_used: "gemini-x", finish_reason: "STOP", usage: null, billing: "billed" },
    });
    expect(payload.prompt_version).toBe(ANALYSIS_PROMPT_VERSION);
    expect(payload.debug.http_attempts).toBe(1);
    expect(payload.debug.generations_with_content).toBe(1);
    expect(JSON.stringify(payload)).not.toMatch(/probabilidade|fit_level|score/);
    expect(payload.plano_prospeccao_7dias).toHaveLength(7);
  });
});

describe("histórico das análises", () => {
  it("guarda a versão anterior inteira, inclusive edições, no início do histórico", () => {
    const previous = {
      generated_at: "2026-10-01T00:00:00Z", prompt_version: "v4", diagnostico_bullets: ["antigo"],
      plano_prospeccao_7dias: [
        { dia: 1, mensagem: "Minha mensagem editada.", canal: "whatsapp", is_custom_edited: true },
        { dia: 3, mensagem: "Enviado", canal: "whatsapp", status_dia: "concluido" },
      ],
    };
    const history = nextHistory(previous, "2026-10-27T00:00:00Z");
    expect(history[0]).toMatchObject({ prompt_version: "v4", saved_at: "2026-10-27T00:00:00Z" });
    expect((history[0].plano_prospeccao_7dias as Array<{ mensagem: string }>)[0].mensagem).toBe("Minha mensagem editada.");
  });

  it("aceita plano legado em array, ignora plano vazio e limita o histórico a 3 versões", () => {
    expect(nextHistory([{ dia: 1, mensagem: "x" }], "t1")).toHaveLength(1);
    expect(nextHistory(null, "t")).toEqual([]);
    expect(nextHistory({ plano_prospeccao_7dias: [] }, "t")).toEqual([]);
    let payload: Record<string, unknown> = { plano_prospeccao_7dias: [{ dia: 1, mensagem: "y" }], history: [] };
    for (let i = 0; i < 5; i++) payload = { plano_prospeccao_7dias: [{ dia: 1, mensagem: `v${i}` }], history: nextHistory(payload, `t${i}`) };
    expect((payload.history as unknown[]).length).toBe(3);
  });
});

describe("contrato HTTP oficial do generateContent (sem chamadas reais)", () => {
  const prompt = buildAnalysisPrompt(buildVerifiedFacts(lead), profile);
  const goodJson = JSON.stringify(goodRaw());

  it(`o corpo enviado respeita o contrato oficial (revisão ${GEMINI_CONTRACT_REVISION})`, () => {
    expect(validateGenerateContentBody(buildGeminiRequestBody(prompt))).toEqual([]);
    for (const level of ["MINIMAL", "LOW", "MEDIUM", "HIGH"] as const) {
      expect(validateGenerateContentBody(buildGeminiRequestBody(prompt, { thinkingLevel: level }))).toEqual([]);
    }
    expect(validateGenerateContentBody(buildGeminiRequestBody(prompt, { thinkingLevel: null }))).toEqual([]);
  });

  it("usa responseFormat.text com mimeType em ENUM (APPLICATION_JSON) e não o campo obsoleto", () => {
    const body = buildGeminiRequestBody(prompt) as { generationConfig: Record<string, unknown> };
    expect(body.generationConfig.responseFormat).toMatchObject({ text: { mimeType: "APPLICATION_JSON" } });
    expect(body.generationConfig).not.toHaveProperty("responseSchema");
    expect(body.generationConfig).not.toHaveProperty("responseMimeType");
    expect(body.generationConfig).not.toHaveProperty("temperature"); // ignorado no Gemini 3.6 Flash e posteriores
  });

  it("REGRESSÃO: o formato anterior ('application/json') é recusado pelo contrato (seria HTTP 400)", () => {
    const old = buildGeminiRequestBody(prompt) as { generationConfig: { responseFormat: { text: { mimeType: string } } } };
    old.generationConfig.responseFormat.text.mimeType = "application/json";
    const errors = validateGenerateContentBody(old);
    expect(errors.join(" ")).toMatch(/mime_type: Invalid value "application\/json"/);
  });

  type Mutable = { foo?: number; generationConfig: { responseMimeTyp?: string; responseSchema?: unknown; thinkingConfig: { thinkingLevel: string }; responseFormat: { text: { mimeType: string; schema: { properties: { resumo_estrategia: { pattern?: string } } } } } } };
  it.each([
    ["campo desconhecido no generationConfig", (b: Mutable) => { b.generationConfig.responseMimeTyp = "x"; }, /Unknown name "responseMimeTyp"/],
    ["thinkingLevel inválido", (b: Mutable) => { b.generationConfig.thinkingConfig.thinkingLevel = "low"; }, /thinking_level/],
    ["palavra-chave de schema sem suporte (pattern)", (b: Mutable) => { b.generationConfig.responseFormat.text.schema.properties.resumo_estrategia.pattern = "^a"; }, /não suportada "pattern"/],
    ["campos obsoletos de formato", (b: Mutable) => { b.generationConfig.responseSchema = {}; }, /obsoletos/],
    ["schema sem mimeType JSON", (b: Mutable) => { b.generationConfig.responseFormat.text.mimeType = "TEXT_PLAIN"; }, /só se aplica com mime_type APPLICATION_JSON/],
    ["campo desconhecido no topo", (b: Mutable) => { b.foo = 1; }, /Unknown name "foo"/],
  ])("o contrato recusa: %s", (_n, mutate, expected) => {
    const body = JSON.parse(JSON.stringify(buildGeminiRequestBody(prompt))) as Mutable;
    mutate(body);
    expect(validateGenerateContentBody(body).join(" ")).toMatch(expected);
  });

  it("o schema usa só palavras-chave suportadas e todo 'required' existe em 'properties'", () => {
    // validateGenerateContentBody já percorre o schema; garante que nosso schema real passa sem erros.
    expect(validateGenerateContentBody(buildGeminiRequestBody("x"))).toEqual([]);
  });

  it("cadeia de modelos: sem o alias aposentado gemini-3.5-flash e sem repetição", () => {
    expect(DEFAULT_MODELS).toEqual(["gemini-3.6-flash", "gemini-3.5-flash-lite"]);
    expect(DEFAULT_MODELS).not.toContain("gemini-3.5-flash");
    expect(new Set(DEFAULT_MODELS).size).toBe(DEFAULT_MODELS.length);
  });
});

describe("custo: tentativas, tokens e cobrança (servidor falso que valida o contrato)", () => {
  const prompt = buildAnalysisPrompt(buildVerifiedFacts(lead), profile);
  const good = JSON.stringify(goodRaw());
  const run = (script: Parameters<typeof createFakeGeminiFetch>[0]["script"], extra: Partial<Parameters<typeof runGeminiAnalysis>[0]> = {}) => {
    const fake = createFakeGeminiFetch({ script });
    return runGeminiAnalysis({ apiKey: "k", prompt, fetchFn: fake.fetchFn as never, ...extra }).then((result) => ({ result, calls: fake.calls }));
  };

  it("caminho normal: UMA requisição, UMA geração, tokens separados (inclui raciocínio) e modelo usado", async () => {
    const { result, calls } = await run([{ status: 200, text: good, thoughtText: "raciocínio interno", usage: { promptTokenCount: 1600, candidatesTokenCount: 1400, thoughtsTokenCount: 700, totalTokenCount: 3700 } }]);
    expect(calls).toHaveLength(1);
    expect(calls[0].contractErrors).toEqual([]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.raw).toEqual(JSON.parse(good)); // a parte "thought" não entra na resposta
    expect(result.usage).toEqual({ prompt_tokens: 1600, output_tokens: 1400, thoughts_tokens: 700, total_tokens: 3700, cached_tokens: null });
    expect(result.telemetry).toMatchObject({ http_attempts: 1, generations_with_content: 1, model_used: "gemini-3.6-flash", finish_reason: "STOP", billing: "billed" });
  });

  it("HTTP 400 (configuração inválida): encerra na hora, 1 tentativa, não faturada, sem tentar outro modelo", async () => {
    const fake = createFakeGeminiFetch({ script: [{ status: 200, text: good }] });
    // força um corpo inválido: modelo recebe thinkingLevel fora do enum
    const result = await runGeminiAnalysis({ apiKey: "k", prompt, fetchFn: fake.fetchFn as never, request: { thinkingLevel: "invalido" as never } });
    expect(fake.calls).toHaveLength(1);
    expect(result).toMatchObject({ ok: false, kind: "invalid_request", telemetry: { http_attempts: 1, billing: "not_billed", generations_with_content: 0 } });
    expect(fake.calls[0].contractErrors.join(" ")).toMatch(/thinking_level/);
  });

  it("401/403 encerram (chave/permissão) sem repetir", async () => {
    for (const status of [401, 403]) {
      const { result, calls } = await run([{ status }]);
      expect(calls).toHaveLength(1);
      expect(result).toMatchObject({ ok: false, kind: "auth_error", telemetry: { billing: "not_billed" } });
    }
  });

  it("429 passa ao modelo de reserva, dentro do teto de tentativas", async () => {
    const { result, calls } = await run([{ status: 429 }, { status: 200, text: good }]);
    expect(calls.map((c) => c.model)).toEqual(["gemini-3.6-flash", "gemini-3.5-flash-lite"]);
    expect(result).toMatchObject({ ok: true, model: "gemini-3.5-flash-lite", telemetry: { http_attempts: 2, generations_with_content: 1, billing: "billed" } });
  });

  it(`teto: nunca mais que ${MAX_HTTP_ATTEMPTS} requisições HTTP, mesmo se todas falharem`, async () => {
    const { result, calls } = await run([{ status: 503 }], { models: ["a", "b", "c", "d"] });
    expect(calls).toHaveLength(MAX_HTTP_ATTEMPTS);
    expect(result).toMatchObject({ ok: false, kind: "provider_unavailable", telemetry: { http_attempts: MAX_HTTP_ATTEMPTS } });
  });

  it("5xx e timeout têm consumo DESCONHECIDO (não é o mesmo que 'não faturada')", async () => {
    const down = await run([{ status: 503 }]);
    expect(down.result.telemetry.billing).toBe("unknown");
    const slow = await run([{ throws: "timeout" }]);
    expect(slow.result.telemetry).toMatchObject({ billing: "unknown", attempts: expect.arrayContaining([expect.objectContaining({ outcome: "timeout" })]) });
    const rateLimited = await run([{ status: 429 }]);
    expect(rateLimited.result.telemetry.billing).toBe("not_billed");
  });

  it.each([
    ["JSON inválido", { status: 200 as const, text: "{não é json" }, "invalid_json", "billed"],
    ["resposta vazia", { status: 200 as const, text: null }, "empty", "unknown"],
    ["truncada por limite de tokens", { status: 200 as const, text: '{"diagnostico":', finishReason: "MAX_TOKENS" }, "truncated", "billed"],
  ])("200 com %s: NUNCA dispara nova requisição", async (_n, step, outcome, billing) => {
    const { result, calls } = await run([step, { status: 200, text: good }]);
    expect(calls).toHaveLength(1);
    expect(result).toMatchObject({ ok: false, kind: "invalid_output" });
    expect(result.telemetry.attempts[0]).toMatchObject({ outcome, billing });
  });

  it("limite de saída explícito no pedido", async () => {
    const { calls } = await run([{ status: 200, text: good }]);
    expect((calls[0].body as { generationConfig: { maxOutputTokens: number } }).generationConfig.maxOutputTokens).toBe(MAX_OUTPUT_TOKENS);
  });

  it.each([
    [400, "not_billed", false], [401, "not_billed", false], [403, "not_billed", false],
    [404, "not_billed", true], [429, "not_billed", true], [500, "unknown", true], [503, "unknown", true], [504, "unknown", true],
  ])("classificação do HTTP %i: %s, próximo modelo=%s", (status, billing, next) => {
    expect(classifyHttpStatus(status)).toMatchObject({ billing, nextModel: next });
  });
});

describe("Invariantes Comerciais e Validação de Tarefas vs Mensagens", () => {
  it("Test C: Geração inicial útil sem copy pronta é aceita como tarefas internas com aviso explícito", () => {
    const rawNoMsg = goodRaw();
    // Limpa as mensagens de todos os dias transformando em tarefas de qualificação
    rawNoMsg.plano.forEach((d) => {
      d.tipo = "tarefa";
      d.canal = "nenhum";
      d.mensagem = "";
    });

    const result = validateAnalysis(
      rawNoMsg,
      { channels: ["telefone"] as DayChannel[], profile, stage: "nao_contatado" },
      { mode: "generate" },
    );

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.analysis.plano).toHaveLength(7);
      expect(result.warnings.some((w) => w.includes("tarefas internas"))).toBe(true);
      // Nenhuma mensagem direta foi inventada
      expect(result.analysis.plano.every((d) => !d.mensagem || !d.mensagem.trim())).toBe(true);
    }
  });

  it("Test E: Lead apenas com WhatsApp -> adaptação segura se copy concisa; conversão em tarefa se inadequada", () => {
    // 1. Copy concisa e apropriada para WhatsApp
    const rawClean = goodRaw();
    rawClean.plano[0].mensagem = "Oi, tudo bem? Aqui é a Marina. Vi a oficina no Google com ótimas avaliações, mas não achei o site de vocês. Vocês já têm um site para os clientes verem os serviços?";
    const resClean = validateAnalysis(
      rawClean,
      { channels: ["whatsapp"] as DayChannel[], profile, stage: "nao_contatado" },
      { mode: "generate" },
    );
    expect(resClean.ok).toBe(true);
    if (resClean.ok) {
      expect(resClean.analysis.plano[0].canal).toBe("whatsapp");
      expect(resClean.analysis.plano[0].mensagem).toBeTruthy();
    }

    // 2. Copy inadequada para WhatsApp (> 110 palavras e termos proibidos de e-mail/Instagram)
    const rawInadequate = goodRaw();
    rawInadequate.plano[0].canal = "whatsapp";
    rawInadequate.plano[0].mensagem = "Prezados senhores, segue o relatório em anexo referente à proposta técnica comercial de assessoria corporativa. " +
      "Solicitamos verificar o anexo em PDF e nos enviar um e-mail de retorno com cópia para o departamento jurídico. ".repeat(6) +
      "Acesse o link da nossa bio no Instagram.";

    const resInadequate = validateAnalysis(
      rawInadequate,
      { channels: ["whatsapp"] as DayChannel[], profile, stage: "nao_contatado" },
      { mode: "generate" },
    );

    expect(resInadequate.ok).toBe(true);
    if (resInadequate.ok) {
      // A etapa 1 não deve manter a mensagem inadequada como mensagem pronta de WhatsApp
      const day1 = resInadequate.analysis.plano[0];
      expect(day1.canal === "nenhum" || !day1.mensagem || day1.tipo === "tarefa").toBe(true);
    }
  });

  it("Test F: Lead não contatado sem primeira abordagem -> Dia 3 convertido em planejamento tático sem fingir contato prévio", () => {
    const raw = goodRaw();
    // Dia 1 como tarefa sem mensagem enviável
    raw.plano[0].tipo = "tarefa";
    raw.plano[0].canal = "nenhum";
    raw.plano[0].mensagem = "";

    // Dia 3 tenta fingir que já conversou
    raw.plano[2].tipo = "acompanhamento";
    raw.plano[2].canal = "whatsapp";
    raw.plano[2].mensagem = "Oi, tudo bem? Conforme conversamos ontem no WhatsApp, estou enviando a proposta.";

    const result = validateAnalysis(
      raw,
      { channels: ["whatsapp"] as DayChannel[], profile, stage: "nao_contatado" },
      { mode: "generate" },
    );

    expect(result.ok).toBe(true);
    if (result.ok) {
      const day3 = result.analysis.plano[2];
      // Não pode manter mensagem simulando conversa prévia
      expect(day3.tipo).toBe("tarefa");
      expect(day3.canal).toBe("nenhum");
      expect(day3.mensagem).toBe("");
      expect(day3.acao).toMatch(/planejamento|qualificação|pesquisa|Revisar/i);
    }
  });
});
