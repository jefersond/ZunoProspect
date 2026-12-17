import { describe, expect, it } from "vitest";
import { appendNiche, nicheSuggestionsFor, searchFocusFromProfile, searchFocusSummary } from "@/lib/searchFocus";

describe("foco da busca a partir do perfil", () => {
  it("sem perfil, mantém o foco padrão antigo", () => {
    expect(searchFocusFromProfile(null)).toBe("Full Service");
    expect(searchFocusFromProfile({ seller_type: "", service_category: "" })).toBe("Full Service");
    expect(searchFocusSummary(null).hasProfile).toBe(false);
  });

  it("perfil salvo antes da mudança (só categoria) continua com o foco digital", () => {
    expect(searchFocusFromProfile({ seller_type: "", service_category: "trafego" })).toBe("Tráfego");
    expect(searchFocusFromProfile({ seller_type: "servicos_digitais", service_category: "sites" })).toBe("Sites/Landing");
    expect(searchFocusFromProfile({ seller_type: "servicos_digitais", service_category: "outro" })).toBe("Full Service");
  });

  it("perfis fora do digital ganham foco próprio", () => {
    expect(searchFocusFromProfile({ seller_type: "fornecedor", service_category: "" })).toBe("Fornecedor ou distribuidor");
    expect(searchFocusFromProfile({ seller_type: "servicos_empresas", service_category: "" })).toBe("Serviços para empresas");
    expect(searchFocusFromProfile({ seller_type: "representante", service_category: "" })).toBe("Representante ou vendedor autônomo");
    expect(searchFocusFromProfile({ seller_type: "outro", service_category: "" })).toBe("Outro perfil");
    expect(searchFocusSummary({ seller_type: "fornecedor", service_category: "" }).label).toBe("Fornecedor ou distribuidor");
  });

  it("sugere nichos conforme o perfil e o país", () => {
    expect(nicheSuggestionsFor({ seller_type: "fornecedor", service_category: "" }, "BR")).toContain("padaria");
    expect(nicheSuggestionsFor({ seller_type: "servicos_empresas", service_category: "" }, "US")).toContain("trucking company");
    expect(nicheSuggestionsFor(null, "BR").length).toBeGreaterThan(0);
  });

  it("acrescenta nicho sem repetir", () => {
    expect(appendNiche("", "padaria")).toBe("padaria");
    expect(appendNiche("mercado", "padaria")).toBe("mercado, padaria");
    expect(appendNiche("mercado, Padaria", "padaria")).toBe("mercado, Padaria");
  });
});
