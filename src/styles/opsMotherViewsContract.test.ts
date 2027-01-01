import { readFileSync } from "node:fs";
import { join } from "node:path";

const readRel = (relPath: string) =>
  readFileSync(join(__dirname, "..", relPath), "utf8");

describe("Sistema madre operativo — ancho 1680px, aislamiento por cuenta y sin halos", () => {
  it("define los tokens compartidos de ancho 1680px y padding simétrico", () => {
    const tokens = readRel("styles/riviera-tokens.css");
    expect(tokens).toContain("--ops-shell-max: 1680px");
    expect(tokens).toContain("--ops-shell-pad-x: clamp(16px, 2.5vw, 36px)");
  });

  it("aplica --ops-shell-max y --ops-shell-pad-x en todas las vistas operativas", () => {
    const files = [
      "components/UserHeader.css",
      "components/home/dashboard/dashboard.css",
      "components/liga/liga-page.css",
      "components/coaching/coaching.css",
      "components/wallet/network.css",
      "components/mis-retas/mis-retas.css",
      "components/jugadores/riviera-jugadores.css",
      "components/rewards/rewards.css",
      "components/torneo-express/te-inicio-page.css",
    ];
    for (const file of files) {
      const css = readRel(file);
      expect(css).toContain("--ops-shell-max");
    }
  });

  it("elimina el halo verdoso/lima en hover del UserHeader para cuentas con acento neón", () => {
    const padelito = readRel("styles/brand/brand-padelito-warehouse-accents.css");
    const acapulco = readRel("styles/brand/brand-acapulco-padel-tour-accents.css");
    expect(padelito).not.toMatch(/\.user-profile-btn:hover[\s\S]{0,160}var\(--ro-accent-dim\)/);
    expect(acapulco).not.toMatch(/\.user-profile-btn:hover[\s\S]{0,160}var\(--ro-accent-dim\)/);
  });

  it("Mis ligas usa grilla fluida sin huecos y CTA adaptado por tema de cuenta", () => {
    const ligaCss = readRel("components/liga/liga-page.css");
    expect(ligaCss).toContain("repeat(auto-fit, minmax(min(100%, 320px), 1fr))");
    expect(ligaCss).toContain(".liga-home .liga-home__create");
    expect(ligaCss).toContain('html[data-brand="valvidub-sports"] .liga-home .liga-home__create');
  });

  it("Plan y upgrades usa grilla alineada para chips y adapta colores claros/oscuros", () => {
    const modalCss = readRel("components/home/account-upgrade-modal.css");
    expect(modalCss).toContain("grid-template-columns: repeat(auto-fit, minmax(145px, 1fr))");
    expect(modalCss).toContain('html[data-brand="valvidub-sports"] .ops-upgrade-dialog');
  });
});
