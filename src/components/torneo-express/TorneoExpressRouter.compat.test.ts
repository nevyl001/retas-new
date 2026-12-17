import {
  isTorneoExpressPublicPath,
  parseTorneoExpressPath,
} from "./TorneoExpressRouter";
import { buildTorneoExpressOgMeta } from "../../lib/torneoExpress/syncPublicOgMeta";
import { pathRequiresUserSession } from "../../lib/appRouting";
import { isPublicWebPath } from "../../lib/pwa/publicWebPath";
import { shouldKeepDocumentMotherBrand } from "../../branding/documentMotherBrandPath";
import {
  publicGruposUrl,
  publicJugadoresUrl,
} from "../../services/torneoExpressService";

describe("TorneoExpressRouter compatibilidad y URL principal", () => {
  it("resuelve /torneo-express/:id hacia la vista previa inicio y preserva ?vista=grupos/?grupo= y /grupos hacia TEPublicGrupos", () => {
    expect(parseTorneoExpressPath("/torneo-express/te-99", "")).toEqual({
      kind: "inicio",
      torneoId: "te-99",
    });
    expect(
      parseTorneoExpressPath("/torneo-express/te-99", "?vista=grupos&grupo=A")
    ).toEqual({
      kind: "grupos",
      torneoId: "te-99",
    });
    expect(
      parseTorneoExpressPath("/torneo-express/te-99", "?grupo=g-2")
    ).toEqual({
      kind: "grupos",
      torneoId: "te-99",
    });
    expect(
      parseTorneoExpressPath("/torneo-express/te-99", "?vista=eliminatoria")
    ).toEqual({
      kind: "eliminatoria",
      torneoId: "te-99",
    });
    expect(parseTorneoExpressPath("/torneo-express/te-99/grupos")).toEqual({
      kind: "grupos",
      torneoId: "te-99",
    });
    expect(isTorneoExpressPublicPath("/torneo-express/te-99")).toBe(true);
    expect(isTorneoExpressPublicPath("/torneo-express/te-99/grupos")).toBe(
      true
    );
  });

  it("no rompe rutas reservadas de gestión ni enlaces existentes", () => {
    expect(parseTorneoExpressPath("/torneo-express/nuevo")).toEqual({
      kind: "nuevo",
    });
    expect(parseTorneoExpressPath("/torneo-express/lista")).toEqual({
      kind: "lista-express",
    });
    expect(parseTorneoExpressPath("/torneo-express/eventos")).toEqual({
      kind: "eventos",
    });
    expect(parseTorneoExpressPath("/torneo-express/te-99/gestionar")).toEqual({
      kind: "gestionar",
      torneoId: "te-99",
    });
    expect(parseTorneoExpressPath("/torneo-express/te-99/general")).toEqual({
      kind: "general",
      torneoId: "te-99",
    });
    expect(parseTorneoExpressPath("/torneo-express/te-99/en-vivo")).toEqual({
      kind: "torneo-en-vivo",
      torneoId: "te-99",
    });
    expect(parseTorneoExpressPath("/torneo-express/te-99/grupo/g-1")).toEqual({
      kind: "grupo",
      torneoId: "te-99",
      grupoId: "g-1",
    });
    expect(
      parseTorneoExpressPath("/torneo-express/te-99/eliminatoria")
    ).toEqual({
      kind: "eliminatoria",
      torneoId: "te-99",
    });
  });

  it("publicJugadoresUrl apunta a la nueva vista previa /torneo-express/:id y publicGruposUrl conserva /grupos", () => {
    expect(publicJugadoresUrl("te-99")).toBe(
      `${window.location.origin}/torneo-express/te-99`
    );
    expect(publicGruposUrl("te-99")).toBe(
      `${window.location.origin}/torneo-express/te-99/grupos`
    );
    expect(publicJugadoresUrl("te-99")).not.toBe(publicGruposUrl("te-99"));
  });

  it("genera metadatos OG completos con banner horizontal y fallback oficial", () => {
    const withBanner = buildTorneoExpressOgMeta({
      torneoNombre: "Daamn The Last Shot",
      categoria: "Suma 9",
      gruposCount: 5,
      parejasCount: 15,
      bannerUrl: "https://cdn.example.com/flyer.webp",
    });
    expect(withBanner.title).toBe("Daamn The Last Shot · Suma 9 | Riviera Open");
    expect(withBanner.description).toBe(
      "Consulta 15 parejas, 5 grupos, horarios y resultados en vivo en Riviera Open."
    );
    expect(withBanner.image).toBe("https://cdn.example.com/flyer.webp");
    expect(withBanner.twitterCard).toBe("summary_large_image");

    const withoutBanner = buildTorneoExpressOgMeta({
      torneoNombre: "Daamn The Last Shot",
      categoria: "Suma 9",
    });
    expect(withoutBanner.title).toBe(
      "Daamn The Last Shot · Suma 9 | Riviera Open"
    );
    expect(withoutBanner.description).toBe(
      "Consulta parejas, grupos, horarios y resultados en vivo en Riviera Open."
    );
    expect(withoutBanner.image).toBe(
      `${window.location.origin}/logo-riviera.png`
    );
    expect(withoutBanner.twitterCard).toBe("summary");
  });

  it("permite acceso anónimo sin sesión en /torneo-express/:id y protege rutas administrativas", () => {
    const publicRoot = "/torneo-express/5c177319-5021-4123-befc-d2a3aaf7b853";
    expect(pathRequiresUserSession(publicRoot)).toBe(false);
    expect(isTorneoExpressPublicPath(publicRoot)).toBe(true);
    expect(isPublicWebPath(publicRoot)).toBe(true);
    expect(shouldKeepDocumentMotherBrand(publicRoot)).toBe(true);

    expect(pathRequiresUserSession(`${publicRoot}/grupos`)).toBe(false);
    expect(pathRequiresUserSession(`${publicRoot}/general`)).toBe(false);
    expect(pathRequiresUserSession(`${publicRoot}/en-vivo`)).toBe(false);
    expect(shouldKeepDocumentMotherBrand(`${publicRoot}/en-vivo`)).toBe(true);

    expect(pathRequiresUserSession("/torneo-express")).toBe(true);
    expect(pathRequiresUserSession("/torneo-express/nuevo")).toBe(true);
    expect(pathRequiresUserSession("/torneo-express/lista")).toBe(true);
    expect(pathRequiresUserSession("/torneo-express/eventos")).toBe(true);
    expect(pathRequiresUserSession("/torneo-express/evento/ev-1")).toBe(true);
    expect(
      pathRequiresUserSession("/torneo-express/evento/ev-1/nueva-categoria")
    ).toBe(true);
    expect(pathRequiresUserSession(`${publicRoot}/gestionar`)).toBe(true);
    expect(shouldKeepDocumentMotherBrand(`${publicRoot}/gestionar`)).toBe(
      false
    );
  });
});
