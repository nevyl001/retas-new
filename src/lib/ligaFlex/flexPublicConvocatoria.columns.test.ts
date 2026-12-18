import fs from "fs";
import path from "path";

const read = (relative: string) =>
  fs.readFileSync(path.join(__dirname, relative), "utf8");

describe("convocatoria pública Flex — columnas estrictas", () => {
  it("no usa select('*') en la carga pública ni en el alta por Riviera ID", () => {
    const service = read("../../services/ligaFlexService.ts");
    const client = read("./flexPublicConvocatoria.ts");
    const page = read("../../components/liga/flex-public/FlexPublicJornada.tsx");
    for (const source of [service, client, page]) {
      expect(source).not.toMatch(/\.select\(\s*['"]\*['"]\s*\)/);
    }
    expect(client).toContain('supabase.rpc("flex_public_preview_riviera_id"');
    expect(client).toContain('supabase.rpc("flex_public_join_convocatoria"');
    expect(client).toContain('supabase.rpc("flex_public_leave_convocatoria"');
    expect(service).toContain("jugadores_min,jugadores_max");
  });
});
