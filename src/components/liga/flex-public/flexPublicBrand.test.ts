import fs from "fs";
import path from "path";
import { resolveBrandingKeyForOrganizador } from "../../../club-experience/organizerBindingResolver";

const live = fs.readFileSync(
  path.join(__dirname, "flex-public-live.css"),
  "utf8"
);
const jornada = fs.readFileSync(
  path.join(__dirname, "flex-public-jornada.css"),
  "utf8"
);
const liga = fs.readFileSync(
  path.join(__dirname, "flex-public-liga.css"),
  "utf8"
);
const ui = fs.readFileSync(path.join(__dirname, "flexPublicUi.tsx"), "utf8");

describe("identidad pública de Flex", () => {
  it("Club Test sin upgrade resuelve la marca Riviera Open", () => {
    expect(
      resolveBrandingKeyForOrganizador("cd45cea7-a8ac-4596-b0ee-24959b4cbb5d")
    ).toBe("riviera");
  });

  it("una cuenta con upgrade conserva su manifiesto", () => {
    expect(
      resolveBrandingKeyForOrganizador("e724de97-3552-4a01-a269-f621e6f1ed26")
    ).toBe("hack-padel");
  });

  it("la vista no impone otra fuente ni otro fondo encima del sistema público", () => {
    for (const css of [live, jornada, liga, ui]) {
      expect(css).not.toMatch(/Bebas Neue|Manrope|Arial Narrow/);
      expect(css).not.toMatch(/fonts\.googleapis/);
      expect(css).not.toMatch(/ro-public-view::before/);
      expect(css).not.toMatch(/ro-public-view::after/);
      expect(css).not.toContain("--liga-pub-gold");
      expect(css).not.toMatch(/!important/);
    }
    for (const css of [live, jornada, liga]) {
      expect(css).toContain("var(--font-display)");
      expect(css).toContain("var(--font-body)");
    }
    expect(liga).toContain("var(--brand-accent");
    expect(liga).not.toContain("max-width: 1240px");
    expect(jornada).toContain("var(--brand-accent");
    expect(jornada).not.toContain("max-width: 1280px");
    expect(jornada).not.toContain("max-width: 1024px");
    expect(jornada).not.toMatch(/#d4ff00|212,\s*255,\s*0/i);
    expect(jornada).toMatch(/\.flex-pub-matches-grid--4\s*\{[^}]*repeat\(4,/);
    expect(live).toMatch(/\.flex-pub-live__courts--4\s*\{[^}]*repeat\(4,/);
    expect(ui).toContain("/riviera-open-isotipo-white.png");
    expect(fs.existsSync(path.join(__dirname, "flex-public-neutral.css"))).toBe(
      false
    );
  });
});
