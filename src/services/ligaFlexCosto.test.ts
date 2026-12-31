import { supabase } from "../lib/supabaseClient";
import { loadFlexLeague, saveFlexJornadaSetup } from "./ligaFlexService";

jest.mock("../lib/supabaseClient", () => ({
  supabase: {
    auth: { getUser: async () => ({ data: { user: { id: "org" } }, error: null }) },
    rpc: jest.fn(),
    from: jest.fn(),
  },
}));
jest.mock("../lib/rivieraJugadores/playerPoolSync", () => ({}));

const horario = {
  fecha: "2027-01-02", canchas: 3, rondas: 5, duracionRondaMin: 20, descansoMin: 3,
  horaInicio: "08:00", horaFin: "10:00",
};

describe("loadFlexLeague", () => {
  it.each([true, false])("conserva el precio base y el cupo con columna costo_mxn disponible = %s", async (migrada) => {
    const columnas: string[] = [];
    (supabase.from as jest.Mock).mockImplementation((table: string) => ({
      select: (fields: string) => ({
        eq: () => table === "liga_jornadas"
          ? { data: [{ id: "j8" }, { id: "j9" }] }
          : { maybeSingle: () => ({
              data: table === "liga_flex_config" ? { participacion_jornada_mxn: "300" } : null,
            }) },
        in: () => {
          if (table === "liga_flex_posiciones") return { data: [] };
          if (table !== "liga_jornada_flex") return { order: () => ({ data: [] }) };
          columnas.push(fields);
          if (!migrada && fields.includes("costo_mxn")) return { error: { code: "42703" } };
          return { data: [
            { jornada_id: "j8", cupo_max: 12, costo_mxn: migrada ? "0.00" : undefined },
            { jornada_id: "j9", cupo_max: 16, costo_mxn: migrada ? "250.50" : undefined },
          ] };
        },
      }),
    }));
    const { config, jornadas } = await loadFlexLeague("liga");
    expect(config.participacionJornadaMxn).toBe(300);
    expect(jornadas.map((j) => j.cupoMax)).toEqual([12, 16]);
    expect(jornadas.map((j) => j.costoMxn)).toEqual(migrada ? [0, 250.5] : [null, null]);
    expect(columnas.map((fields) => fields.includes("costo_mxn")))
      .toEqual(migrada ? [true] : [true, false]);
  });
});

describe("saveFlexJornadaSetup", () => {
  beforeEach(() => {
    (supabase.rpc as jest.Mock).mockReset().mockResolvedValue({ data: { ok: true }, error: null });
  });

  it.each([250.5, 0, null])("persiste el costo %s en la misma operación que el horario", async (costoMxn) => {
    await saveFlexJornadaSetup("j8", { ...horario, costoMxn });
    expect(supabase.rpc).toHaveBeenCalledTimes(1);
    expect(supabase.rpc).toHaveBeenCalledWith("flex_programar_jornada_con_costo", {
      p_jornada_id: "j8", p_costo_mxn: costoMxn, p_fecha: "2027-01-02", p_inicio: "08:00",
      p_fin: "10:00", p_canchas: 3, p_rondas: 5, p_duracion: 20, p_descanso: 3,
    });
  });

  it("los cambios de horario desde WhatsApp no envían un costo", async () => {
    await saveFlexJornadaSetup("j8", horario);
    expect(supabase.rpc).toHaveBeenCalledWith("flex_programar_jornada",
      expect.not.objectContaining({ p_costo_mxn: null }));
    expect((supabase.rpc as jest.Mock).mock.calls[0][1]).not.toHaveProperty("p_costo_mxn");
  });

  it("no simula guardado ni hace una segunda escritura si falta la migración", async () => {
    (supabase.rpc as jest.Mock).mockResolvedValueOnce({ data: null, error: { code: "PGRST202" } });
    await expect(saveFlexJornadaSetup("j8", { ...horario, costoMxn: 100 })).rejects.toThrow("guardar el costo");
    expect(supabase.rpc).toHaveBeenCalledTimes(1);
  });
});
