import { readFileSync } from "fs";
import { join } from "path";

/**
 * Guard: re-sync / backfill de Americano NUNCA debe insertar
 * "Corrección Americano Dinámico…" vía adjustRankingPuntosManual.
 * Soft-archive conserva carrera; el upsert de americano_cierre basta.
 */
describe("americano sync — sin correcciones automáticas", () => {
  const americanoTs = readFileSync(
    join(__dirname, "americano.ts"),
    "utf8"
  );
  const migrationSql = readFileSync(
    join(
      __dirname,
      "../../../../supabase/migrations/0180_repair_americano_correccion_ajustes.sql"
    ),
    "utf8"
  );
  const softArchiveSql = readFileSync(
    join(__dirname, "../../../../supabase/sql/patch-soft-archive-mis-retas.sql"),
    "utf8"
  );

  it("syncAmericanoParticipaciones no llama adjustRankingPuntosManual ni Corrección", () => {
    expect(americanoTs).not.toMatch(/adjustRankingPuntosManual/);
    expect(americanoTs).not.toMatch(/Corrección \$\{eventoNombre\}/);
    expect(americanoTs).not.toMatch(/getParticipacionAmericanoCierre/);
    expect(americanoTs).toMatch(/upsertSubtipo:\s*"americano_cierre"/);
  });

  it("0180 elimina ajustes falsos y bloquea hard-delete de americano", () => {
    expect(migrationSql).toMatch(/Corrección Americano Dinámico%/);
    expect(migrationSql).toMatch(/tipo_evento::text IN \('reta', 'americano'\)/);
    expect(migrationSql).toMatch(/_backup_0180_americano_correccion_ajustes/);
    expect(migrationSql).toMatch(/DELETE FROM public\.jugador_participaciones/);
  });

  it("soft-archive de tournaments no borra carrera", () => {
    expect(softArchiveSql).toMatch(/archived_at/);
    expect(softArchiveSql).toMatch(/_block_hard_delete_event_with_career/);
    expect(softArchiveSql).not.toMatch(
      /DELETE FROM public\.jugador_participaciones/
    );
  });
});
