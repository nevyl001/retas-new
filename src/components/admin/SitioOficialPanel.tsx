import React, { useCallback, useEffect, useState } from "react";
import { TablerIcon } from "../ui/TablerIcon";
import {
  fetchSitioOficialFichas,
  setSitioOficialPublicacion,
  type SitioOficialFicha,
} from "../../lib/admin/sitioOficialService";
import "./SitioOficialPanel.css";

function formatFecha(iso: string | null): string {
  const t = iso ? Date.parse(iso) : NaN;
  if (!Number.isFinite(t)) return "—";
  return new Date(t).toLocaleDateString("es-MX", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

export const SitioOficialPanel: React.FC = () => {
  const [fichas, setFichas] = useState<SitioOficialFicha[] | null>(null);
  const [pendiente, setPendiente] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [guardando, setGuardando] = useState<string | null>(null);

  const cargar = useCallback(async () => {
    setError(null);
    try {
      const r = await fetchSitioOficialFichas();
      setFichas(r.fichas);
      setPendiente(r.migracionPendiente);
    } catch {
      setError("No se pudieron cargar los torneos. Intenta de nuevo.");
      setFichas([]);
    }
  }, []);

  useEffect(() => {
    void cargar();
  }, [cargar]);

  const alternar = async (ficha: SitioOficialFicha) => {
    if (pendiente || guardando) return;
    setGuardando(ficha.id);
    setError(null);
    try {
      const publicado = await setSitioOficialPublicacion(
        ficha.id,
        !ficha.publicado
      );
      setFichas((prev) =>
        (prev ?? []).map((f) => (f.id === ficha.id ? { ...f, publicado } : f))
      );
    } catch {
      setError("No se guardó el cambio. La ficha conserva su estado anterior.");
    } finally {
      setGuardando(null);
    }
  };

  const publicados = fichas?.filter((f) => f.publicado).length ?? 0;

  return (
    <section className="ro-sitio-oficial" aria-labelledby="ro-sitio-oficial-title">
      <header className="ro-sitio-oficial__head">
        <div>
          <span className="ro-sitio-oficial__eyebrow">Torneo Express</span>
          <h2 id="ro-sitio-oficial-title" className="ro-sitio-oficial__title">
            Publicación en el sitio oficial
          </h2>
          <p className="ro-sitio-oficial__lead">
            Elige qué torneos aparecen en rivieraopen.com. Ninguno se publica por
            defecto y la visibilidad dentro de Retas New no cambia.
          </p>
        </div>
        {fichas ? (
          <span className="ro-sitio-oficial__count">
            {publicados} de {fichas.length} publicados
          </span>
        ) : null}
      </header>

      {pendiente ? (
        <p className="ro-sitio-oficial__notice" role="status">
          <TablerIcon name="info-circle" size={15} />
          Falta aplicar la migración 0199 en la base de datos. Los selectores
          permanecen apagados hasta entonces.
        </p>
      ) : null}
      {error ? (
        <p className="ro-sitio-oficial__error" role="alert">
          {error}
        </p>
      ) : null}

      {!fichas ? (
        <p className="ro-sitio-oficial__empty">Cargando torneos…</p>
      ) : fichas.length === 0 ? (
        <p className="ro-sitio-oficial__empty">No hay torneos registrados.</p>
      ) : (
        <ul className="ro-sitio-oficial__list">
          {fichas.map((f) => (
            <li key={f.id} className="ro-sitio-oficial__item">
              <div className="ro-sitio-oficial__info">
                <span className="ro-sitio-oficial__name">{f.nombre}</span>
                <span className="ro-sitio-oficial__meta">
                  {[f.categoria, f.estado, formatFecha(f.createdAt)]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={f.publicado}
                aria-label={`Publicar ${f.nombre} en el sitio oficial`}
                className="ro-sitio-oficial__switch"
                disabled={pendiente || guardando !== null}
                onClick={() => void alternar(f)}
              >
                <span className="ro-sitio-oficial__knob" aria-hidden="true" />
                <span className="ro-sitio-oficial__switch-label">
                  {guardando === f.id
                    ? "Guardando…"
                    : f.publicado
                      ? "Publicado"
                      : "Oculto"}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
};

export default SitioOficialPanel;
