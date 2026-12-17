import {
  SELLER_TYPE_LABELS,
  effectiveSellerType,
  type SellerProfile,
  type SellerType,
} from "@/lib/sellerProfile";

/**
 * O foco da busca vem do perfil do assinante. O valor continua sendo gravado em `leads.foco`
 * (relatórios, filtros e textos usam esse campo), então os focos digitais mantêm os nomes antigos.
 */
export const DEFAULT_SEARCH_FOCUS = "Full Service";

const FOCUS_BY_DIGITAL_CATEGORY: Record<string, string> = {
  trafego: "Tráfego",
  social_media: "Social",
  sites: "Sites/Landing",
  crm: "CRM",
  automacao: "Automação",
  seo: "SEO",
  design: "Design",
  full_service: "Full Service",
  outro: "Full Service",
};

/** Focos novos, um por perfil que não vende serviços digitais. */
export const FOCUS_BY_SELLER_TYPE: Record<Exclude<SellerType, "" | "servicos_digitais">, string> = {
  servicos_empresas: "Serviços para empresas",
  fornecedor: "Fornecedor ou distribuidor",
  representante: "Representante ou vendedor autônomo",
  outro: "Outro perfil",
};

export const PROFILE_SEARCH_FOCUSES = Object.values(FOCUS_BY_SELLER_TYPE);

type ProfileForFocus = Pick<SellerProfile, "seller_type" | "service_category"> | null | undefined;

/** Foco a enviar para a busca. Sem perfil escolhido, mantém o padrão antigo (Full Service). */
export function searchFocusFromProfile(profile: ProfileForFocus): string {
  if (!profile) return DEFAULT_SEARCH_FOCUS;
  const type = effectiveSellerType(profile);
  if (!type) return DEFAULT_SEARCH_FOCUS;
  if (type === "servicos_digitais") {
    return FOCUS_BY_DIGITAL_CATEGORY[profile.service_category] ?? DEFAULT_SEARCH_FOCUS;
  }
  return FOCUS_BY_SELLER_TYPE[type];
}

/** Texto curto para mostrar na tela de busca: o que a Zuno vai considerar. */
export function searchFocusSummary(profile: ProfileForFocus): { label: string; hasProfile: boolean } {
  const type = profile ? effectiveSellerType(profile) : "";
  if (!type) return { label: "Perfil ainda não escolhido", hasProfile: false };
  const focus = searchFocusFromProfile(profile);
  if (type === "servicos_digitais") return { label: `${SELLER_TYPE_LABELS[type]} · ${focus}`, hasProfile: true };
  return { label: SELLER_TYPE_LABELS[type], hasProfile: true };
}

type CountryCode = "BR" | "US";

const NICHE_SUGGESTIONS: Record<SellerType, Record<CountryCode, string[]>> = {
  "": {
    BR: ["restaurante", "clínica odontológica", "academia", "imobiliária", "salão de beleza"],
    US: ["restaurant", "dental clinic", "gym", "real estate agency", "hair salon"],
  },
  servicos_digitais: {
    BR: ["restaurante", "clínica odontológica", "academia", "imobiliária", "salão de beleza", "loja de roupas"],
    US: ["restaurant", "dental clinic", "gym", "real estate agency", "hair salon", "clothing store"],
  },
  servicos_empresas: {
    BR: ["indústria", "transportadora", "condomínio", "construtora", "escritório de advocacia", "supermercado"],
    US: ["manufacturer", "trucking company", "property management", "construction company", "law firm", "supermarket"],
  },
  fornecedor: {
    BR: ["restaurante", "padaria", "mercado", "farmácia", "oficina mecânica", "hotel"],
    US: ["restaurant", "bakery", "grocery store", "pharmacy", "auto repair shop", "hotel"],
  },
  representante: {
    BR: ["loja de materiais de construção", "autopeças", "pet shop", "farmácia", "mercado", "loja de roupas"],
    US: ["hardware store", "auto parts store", "pet store", "pharmacy", "grocery store", "clothing store"],
  },
  outro: {
    BR: ["restaurante", "clínica", "academia", "loja", "escritório", "indústria"],
    US: ["restaurant", "clinic", "gym", "retail store", "office", "manufacturer"],
  },
};

/** Sugestões de nicho para o perfil do assinante. São só atalhos: a busca aceita qualquer nicho. */
export function nicheSuggestionsFor(profile: ProfileForFocus, country: CountryCode): string[] {
  const type = profile ? effectiveSellerType(profile) : "";
  return NICHE_SUGGESTIONS[type][country] ?? NICHE_SUGGESTIONS[""].BR;
}

/** Acrescenta um nicho ao campo (separado por vírgula), sem repetir. */
export function appendNiche(current: string, niche: string): string {
  const parts = current.split(",").map((part) => part.trim()).filter(Boolean);
  if (parts.some((part) => part.toLowerCase() === niche.toLowerCase())) return parts.join(", ");
  return [...parts, niche].join(", ");
}

// ───────────── Textos por perfil (usados pelos planos e respostas montados sem IA) ─────────────

export type ProfileFocusKey = Exclude<SellerType, "" | "servicos_digitais">;

/** Converte o foco gravado no lead de volta para o perfil, se for um foco de perfil. */
export function profileKeyFromFocus(focus?: string | null): ProfileFocusKey | null {
  const value = (focus || "").trim().toLowerCase();
  if (!value) return null;
  for (const [key, label] of Object.entries(FOCUS_BY_SELLER_TYPE)) {
    if (label.toLowerCase() === value) return key as ProfileFocusKey;
  }
  return null;
}

export interface ProfileFocusCopy {
  categoryLabel: string;
  /** Frase em primeira pessoa, começando em minúscula: "trabalho com fornecimento para empresas de X em Y". */
  oQueFaco: (nicho: string, cidade: string) => string;
  /** Pergunta sobre a pessoa certa, sem o ponto de interrogação: "quem cuida das compras". */
  responsavel: string;
  /** Assunto da conversa, para "conversar sobre ___". */
  assunto: string;
  /** Pergunta curta de retomada, sem pressão. */
  retomada: string;
  /** Hipótese honesta para o diagnóstico, em minúscula. */
  angulo: (nicho: string, cidade: string) => string;
  /** Pergunta simples de próximo passo. */
  pergunta: string;
  /** Como o assinante trabalha, em 3 passos curtos. */
  passos: [string, string, string];
}

export const PROFILE_FOCUS_COPY: Record<ProfileFocusKey, ProfileFocusCopy> = {
  servicos_empresas: {
    categoryLabel: "Serviços para empresas",
    oQueFaco: (nicho, cidade) => `presto serviços para empresas de ${nicho} em ${cidade}`,
    responsavel: "quem cuida da contratação de serviços",
    assunto: "o serviço que eu presto",
    retomada: "hoje vocês já têm alguém cuidando disso, ou faz sentido conhecer outra opção?",
    angulo: (nicho, cidade) => `avaliar se o serviço se encaixa na rotina de empresas de ${nicho} em ${cidade} e quem decide a contratação`,
    pergunta: "Faz sentido conversarmos rapidamente para ver se o serviço se encaixa na rotina de vocês?",
    passos: [
      "Entendo como a empresa resolve isso hoje e quem cuida do assunto.",
      "Explico como o serviço funciona na prática: frequência, formato e o que fica com cada lado.",
      "Se fizer sentido, monto uma proposta simples para vocês avaliarem.",
    ],
  },
  fornecedor: {
    categoryLabel: "Fornecedor ou distribuidor",
    oQueFaco: (nicho, cidade) => `trabalho com fornecimento para empresas de ${nicho} em ${cidade}`,
    responsavel: "quem cuida das compras",
    assunto: "fornecimento",
    retomada: "vocês já têm fornecedor fixo para esses produtos, ou costumam comparar condições?",
    angulo: (nicho, cidade) => `avaliar o que empresas de ${nicho} em ${cidade} compram para o dia a dia e quem cuida das compras`,
    pergunta: "Faz sentido eu te passar as condições de fornecimento para vocês avaliarem?",
    passos: [
      "Entendo o que vocês compram hoje e com que frequência.",
      "Passo as condições: pedido mínimo, prazo de entrega e forma de pagamento.",
      "Se fizer sentido, combinamos um primeiro pedido pequeno para vocês testarem.",
    ],
  },
  representante: {
    categoryLabel: "Representante ou vendedor autônomo",
    oQueFaco: (nicho, cidade) => `represento linhas de produtos para empresas de ${nicho} em ${cidade}`,
    responsavel: "quem escolhe os fornecedores e as linhas de produto",
    assunto: "a linha de produtos que eu represento",
    retomada: "vocês costumam abrir espaço para linhas novas, ou o mix de produtos já está fechado?",
    angulo: (nicho, cidade) => `avaliar se a linha representada combina com o que empresas de ${nicho} em ${cidade} vendem e quem decide as compras`,
    pergunta: "Faz sentido combinarmos uma visita rápida para eu mostrar a linha?",
    passos: [
      "Entendo o que a loja trabalha hoje e o que mais sai.",
      "Mostro os produtos da linha que combinam com esse perfil, com as condições de compra.",
      "Se fizer sentido, fazemos um pedido inicial e eu acompanho a reposição.",
    ],
  },
  outro: {
    categoryLabel: "Outro perfil",
    oQueFaco: (nicho, cidade) => `trabalho com empresas de ${nicho} em ${cidade}`,
    responsavel: "quem é a pessoa certa para falar sobre isso",
    assunto: "o que eu ofereço",
    retomada: "isso é algo que vocês já resolvem hoje, ou faz sentido conhecer outra opção?",
    angulo: (nicho, cidade) => `avaliar se a oferta do assinante se encaixa na rotina de empresas de ${nicho} em ${cidade}`,
    pergunta: "Faz sentido conversarmos rapidamente para ver se isso se encaixa para vocês?",
    passos: [
      "Entendo como vocês fazem isso hoje.",
      "Explico como a minha oferta funciona na prática.",
      "Se fizer sentido, combinamos um próximo passo simples.",
    ],
  },
};

export const capitalizeFirst = (text: string) => (text ? text.charAt(0).toUpperCase() + text.slice(1) : text);
