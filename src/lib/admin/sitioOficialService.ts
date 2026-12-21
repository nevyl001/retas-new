import { supabase } from "../supabaseClient";

export interface SitioOficialFicha {
  id: string;
  nombre: string;
  categoria: string | null;
  estado: string | null;
  createdAt: string | null;
  publicado: boolean;
}

export interface SitioOficialListado {
  fichas: SitioOficialFicha[];
  migracionPendiente: boolean;
}

const BASE_COLUMNS = "id, nombre, categoria, estado, created_at";
const MISSING_COLUMN = "42703";

type Row = {
  id: string;
  nombre: string | null;
  categoria: string | null;
  estado: string | null;
  created_at: string | null;
  publicar_sitio_oficial?: boolean | null;
};

export function mapSitioOficialRows(rows: Row[]): SitioOficialFicha[] {
  return rows.map((r) => ({
    id: r.id,
    nombre: r.nombre?.trim() || "Torneo sin nombre",
    categoria: r.categoria,
    estado: r.estado,
    createdAt: r.created_at,
    publicado: r.publicar_sitio_oficial === true,
  }));
}

export async function fetchSitioOficialFichas(): Promise<SitioOficialListado> {
  const withFlag = await supabase
    .from("torneo_express")
    .select(`${BASE_COLUMNS}, publicar_sitio_oficial`)
    .order("created_at", { ascending: false });
  if (!withFlag.error) {
    return {
      fichas: mapSitioOficialRows((withFlag.data ?? []) as Row[]),
      migracionPendiente: false,
    };
  }
  if (withFlag.error.code !== MISSING_COLUMN) throw withFlag.error;
  const base = await supabase
    .from("torneo_express")
    .select(BASE_COLUMNS)
    .order("created_at", { ascending: false });
  if (base.error) throw base.error;
  return {
    fichas: mapSitioOficialRows((base.data ?? []) as Row[]),
    migracionPendiente: true,
  };
}

export async function setSitioOficialPublicacion(
  torneoId: string,
  publicar: boolean
): Promise<boolean> {
  const { data, error } = await supabase.rpc(
    "admin_set_torneo_express_sitio_oficial",
    { p_torneo_id: torneoId, p_publicar: publicar }
  );
  if (error) throw error;
  return data === true;
}
