import { readFileSync } from "fs";
import { join } from "path";

/**
 * Guard: el sync de Flex debe acreditar Ranking del Club en el ledger ROMC.
 * Sin try_write, el historial muestra +N pts pero el total del perfil queda
 * desfasado (caso RIV-00000587: historial 110 / header 85).
 */
describe("flex league official ledger sync", () => {
  it("0177 sync_flex llama try_write_riviera_official_ledger tras insert/update", () => {
    const sql = readFileSync(
      join(
        __dirname,
        "../../../supabase/migrations/0177_flex_league_official_ledger_points.sql"
      ),
      "utf8"
    );
    expect(sql).toMatch(/try_write_riviera_official_ledger\(v_existing_id\)/);
    expect(sql.match(/try_write_riviera_official_ledger/g)?.length).toBeGreaterThanOrEqual(
      3
    );
    expect(sql).toMatch(/metadata->>'modalidad' = 'flex_league'/);
    expect(sql).not.toMatch(/flex_puntos_jornada\s*=/);
  });
});
