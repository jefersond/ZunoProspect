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
