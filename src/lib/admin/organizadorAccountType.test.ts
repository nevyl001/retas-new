import {
  countByOrganizadorTipo,
  matchesOrganizadorTipoFilter,
  organizadorTipoLabel,
  parseOrganizadorAccountType,
} from "./organizadorAccountType";

describe("organizadorAccountType", () => {
  it("parsea tipos válidos y trata vacío como sin clasificar", () => {
    expect(parseOrganizadorAccountType("club")).toBe("club");
    expect(parseOrganizadorAccountType("CIRCUITO")).toBe("circuito");
    expect(parseOrganizadorAccountType("comunidad")).toBe("comunidad");
    expect(parseOrganizadorAccountType("usuario_individual")).toBe(
      "usuario_individual"
    );
    expect(parseOrganizadorAccountType(null)).toBeNull();
    expect(parseOrganizadorAccountType("")).toBeNull();
    expect(parseOrganizadorAccountType("sin_clasificar")).toBeNull();
    expect(parseOrganizadorAccountType("otro")).toBeNull();
  });

  it("cuenta todos los grupos, incluidos vacíos", () => {
    const counts = countByOrganizadorTipo([
      { organizador_tipo: null },
      { organizador_tipo: "club" },
      { organizador_tipo: "circuito" },
      { organizador_tipo: null },
    ]);
    expect(counts.all).toBe(4);
    expect(counts.club).toBe(1);
    expect(counts.circuito).toBe(1);
    expect(counts.comunidad).toBe(0);
    expect(counts.usuario_individual).toBe(0);
    expect(counts.sin_clasificar).toBe(2);
  });

  it("filtra sin clasificar y por tipo", () => {
    expect(matchesOrganizadorTipoFilter(null, "all")).toBe(true);
    expect(matchesOrganizadorTipoFilter(null, "sin_clasificar")).toBe(true);
    expect(matchesOrganizadorTipoFilter("club", "sin_clasificar")).toBe(false);
    expect(matchesOrganizadorTipoFilter("circuito", "circuito")).toBe(true);
    expect(matchesOrganizadorTipoFilter("club", "circuito")).toBe(false);
  });

  it("etiquetas legibles", () => {
    expect(organizadorTipoLabel(null)).toBe("Sin clasificar");
    expect(organizadorTipoLabel("circuito")).toBe("Circuito de torneos");
    expect(organizadorTipoLabel("usuario_individual")).toBe(
      "Usuario individual"
    );
  });
});
