import React from "react";
import {
  calcularPuntosEvento,
  PUNTOS_AMERICANO,
  PUNTOS_DUELO_2V2,
  PUNTOS_EXPRESS,
  PUNTOS_LIGA,
  PUNTOS_RETA,
  PUNTOS_RETA_EQUIPOS,
} from "../../lib/rivieraJugadores/rivieraRankingPoints";
import { navigateToAppHome } from "../../lib/appRouting";
import { TablerIcon } from "../ui/TablerIcon";
import { JugadoresPublicShell } from "./JugadoresPublicShell";
import "./ranking-como-funciona.css";

type PuntosTone = "base" | "win" | "gold" | "silver" | "bronze" | "zero" | "default";

interface PuntosRow {
  concepto: string;
  cuando: string;
  puntos: string;
  tone?: PuntosTone;
}

interface FormatoCardProps {
  iconName: string;
  title: string;
  subtitle?: string;
  star?: boolean;
  note?: string;
  rows: PuntosRow[];
  footer: { label: string; value: string }[];
  delayMs: number;
}

const OFFICIAL_ISOTIPO = "/riviera-open-isotipo-white.png";

const L = PUNTOS_LIGA;
const R = PUNTOS_RETA;
const RE = PUNTOS_RETA_EQUIPOS;
const A = PUNTOS_AMERICANO;
const E = PUNTOS_EXPRESS;
const D = PUNTOS_DUELO_2V2;

const dueloGanador = D.GANADOR;
const dueloPerdedor = D.PERDEDOR;

const expressEliminatoria = {
  paso_fase_grupos: true as const,
  paso_semifinal: true as const,
};

const expressCampeon = calcularPuntosEvento({
  formato: "express",
  posicion_final: 1,
  ...expressEliminatoria,
  llego_final: true,
});
const expressFinalista = calcularPuntosEvento({
  formato: "express",
  posicion_final: 2,
  ...expressEliminatoria,
  llego_final: true,
});
const expressSemiPodio = calcularPuntosEvento({
  formato: "express",
  posicion_final: 3,
  ...expressEliminatoria,
});
const expressCuartos = calcularPuntosEvento({
  formato: "express",
  paso_fase_grupos: true,
});

function PuntosValue({ text, tone = "default" }: { text: string; tone?: PuntosTone }) {
  return <span className={`rkcf-pts rkcf-pts--${tone}`}>{text}</span>;
}

function FormatoCard({
  iconName,
  title,
  subtitle,
  star,
  note,
  rows,
  footer,
  delayMs,
}: FormatoCardProps) {
  return (
    <article
      className={`rkcf-card${star ? " rkcf-card--star" : ""}`}
      style={{ animationDelay: `${delayMs}ms` }}
    >
      <header className="rkcf-card__head">
        <span className="rkcf-card__icon" aria-hidden>
          <TablerIcon name={iconName} size={20} />
        </span>
        <div className="rkcf-card__titles">
          <h3 className="rkcf-card__title">{title}</h3>
          {subtitle ? <p className="rkcf-card__sub">{subtitle}</p> : null}
        </div>
        {star ? <span className="rkcf-card__badge">Formato estrella</span> : null}
      </header>
      {note ? <p className="rkcf-card__note">{note}</p> : null}
      <div className="rkcf-table-wrap">
        <table className="rkcf-table rkcf-table--3col">
          <thead>
            <tr>
              <th scope="col">Concepto</th>
              <th scope="col">Cuándo</th>
              <th scope="col">Puntos</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={`${row.concepto}-${row.cuando}`}>
                <td className="rkcf-table__concepto">{row.concepto}</td>
                <td className="rkcf-table__meta" data-label="Cuándo">
                  {row.cuando}
                </td>
                <td
                  className="rkcf-table__meta rkcf-table__meta--pts"
                  data-label="Puntos"
                >
                  <PuntosValue text={row.puntos} tone={row.tone} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <footer className="rkcf-card__footer">
        {footer.map((f) => (
          <div key={f.label} className="rkcf-card__stat">
            <span className="rkcf-card__stat-lbl">{f.label}</span>
            <span className="rkcf-card__stat-val">{f.value}</span>
          </div>
        ))}
      </footer>
    </article>
  );
}

export const RankingComoFuncionaPage: React.FC = () => {
  return (
    <JugadoresPublicShell variant="ranking" layout="rules">
      <div className="rkcf rkcf--page">
        <nav className="rkcf-topbar" aria-label="Navegación de ranking">
          <div className="rkcf-topbar__brand">
            <img
              src={OFFICIAL_ISOTIPO}
              alt="Riviera Open"
              className="rkcf-topbar__logo"
            />
            <span className="rkcf-topbar__wordmark">Riviera Open</span>
          </div>
          <button
            type="button"
            className="rkcf-topbar__back"
            onClick={() => navigateToAppHome()}
          >
            <TablerIcon name="arrow-left" size={15} />
            <span>Volver al inicio</span>
          </button>
        </nav>

        <section className="rkcf-hero">
          <div className="rkcf-hero__inner">
            <span className="rkcf-hero__badge">
              <span className="rkcf-hero__badge-dot" aria-hidden />
              Temporada activa · Sistema oficial de puntos
            </span>
            <h1 className="rkcf-hero__title">Ranking Riviera Open</h1>
            <p className="rkcf-hero__sub">
              Todo lo que juegas suma. Sin puntos negativos.
            </p>
          </div>

          <ul className="rkcf-rules__list" aria-label="Reglas generales">
            <li className="rkcf-rules__chip rkcf-reveal" style={{ animationDelay: "0ms" }}>
              <span className="rkcf-rules__icon" aria-hidden>
                <TablerIcon name="calendar-check" size={18} />
              </span>
              <span>Los puntos se asignan al terminar cada evento</span>
            </li>
            <li className="rkcf-rules__chip rkcf-reveal" style={{ animationDelay: "60ms" }}>
              <span className="rkcf-rules__icon" aria-hidden>
                <TablerIcon name="trophy" size={18} />
              </span>
              <span>Todo suma al mismo ranking global</span>
            </li>
            <li className="rkcf-rules__chip rkcf-reveal" style={{ animationDelay: "120ms" }}>
              <span className="rkcf-rules__icon" aria-hidden>
                <TablerIcon name="trending-up" size={18} />
              </span>
              <span>Sin puntos negativos — siempre ganas algo</span>
            </li>
          </ul>
        </section>

        <section className="rkcf-formats" aria-labelledby="rkcf-formats-title">
          <div className="rkcf-formats__head">
            <h2 id="rkcf-formats-title" className="rkcf-section-title rkcf-reveal">
              Puntos por formato
            </h2>
            <p className="rkcf-section-sub rkcf-reveal">
              Mismas reglas que usa la app al cerrar retas, ligas, americanos y torneos.
            </p>
          </div>

          <div className="rkcf-formats__grid">
            <FormatoCard
              iconName="trophy"
              title="Liga Riviera Open"
              subtitle="Temporada con jornadas y tabla acumulada"
              star
              note="Sin tope de jornadas: el calendario se genera según inscritos (p. ej. 8 jugadores → 7 jornadas). Cada vez que tu pareja gana la jornada sumas +50 al cerrarla."
              delayMs={0}
              rows={[
                {
                  concepto: "Liga inscripción",
                  cuando: "Al inscribir jugador",
                  puntos: `+${L.BASE_INSCRIPCION} (una vez, no duplica)`,
                  tone: "base",
                },
                {
                  concepto: "Liga jornada",
                  cuando: "Al finalizar jornada",
                  puntos: `+${L.GANAR_JORNADA} si ganó la jornada (pareja ganadora)`,
                  tone: "win",
                },
                {
                  concepto: "Jornada sin ganar",
                  cuando: "Al finalizar jornada",
                  puntos: "+0",
                  tone: "zero",
                },
                {
                  concepto: "Liga podio — 1.º",
                  cuando: "Al cerrar la liga",
                  puntos: `+${L.PRIMER_LUGAR}`,
                  tone: "gold",
                },
                {
                  concepto: "Liga podio — 2.º",
                  cuando: "Al cerrar la liga",
                  puntos: `+${L.SEGUNDO_LUGAR}`,
                  tone: "silver",
                },
                {
                  concepto: "Liga podio — 3.º",
                  cuando: "Al cerrar la liga",
                  puntos: `+${L.TERCER_LUGAR}`,
                  tone: "bronze",
                },
                {
                  concepto: "4.º en adelante",
                  cuando: "Al cerrar la liga",
                  puntos: "+0",
                  tone: "zero",
                },
              ]}
              footer={[
                { label: "Solo inscripción", value: `${L.BASE_INSCRIPCION}` },
                {
                  label: "Campeón sin jornadas",
                  value: `${L.BASE_INSCRIPCION + L.PRIMER_LUGAR}`,
                },
                {
                  label: "Ej. 5 jornadas + 1.º",
                  value: `${L.BASE_INSCRIPCION + 5 * L.GANAR_JORNADA + L.PRIMER_LUGAR}`,
                },
              ]}
            />

            <FormatoCard
              iconName="bolt"
              title="Torneo Express"
              subtitle="Fase de grupos y llaves de eliminatoria"
              delayMs={60}
              rows={[
                {
                  concepto: "Participar (base)",
                  cuando: "Al cerrar torneo",
                  puntos: `+${E.PARTICIPACION}`,
                  tone: "base",
                },
                {
                  concepto: "Pasar fase de grupos",
                  cuando: "Clasificar (cuartos o semis directas)",
                  puntos: `+${E.PASAR_FASE_GRUPOS}`,
                  tone: "win",
                },
                {
                  concepto: "No pasa fase de grupos",
                  cuando: "Al cerrar torneo",
                  puntos: "+0",
                  tone: "zero",
                },
                {
                  concepto: "Pasar a semifinales",
                  cuando: "Al jugar semifinal",
                  puntos: `+${E.PASAR_SEMIFINAL}`,
                  tone: "win",
                },
                {
                  concepto: "Llegar a la final",
                  cuando: "Campeón o finalista",
                  puntos: `+${E.LLEGAR_FINAL}`,
                  tone: "win",
                },
                {
                  concepto: "Podio campeón",
                  cuando: "Al cerrar torneo",
                  puntos: `+${E.PRIMER_LUGAR}`,
                  tone: "gold",
                },
                {
                  concepto: "Podio finalista",
                  cuando: "Al cerrar torneo",
                  puntos: `+${E.SEGUNDO_LUGAR}`,
                  tone: "silver",
                },
                {
                  concepto: "Podio 3.º–4.º",
                  cuando: "Al cerrar torneo",
                  puntos: `+${E.TERCER_LUGAR}`,
                  tone: "bronze",
                },
              ]}
              footer={[
                { label: "Solo jugar", value: `${E.PARTICIPACION}` },
                { label: "Cuartos", value: `${expressCuartos}` },
                { label: "Campeón", value: `${expressCampeon}` },
                { label: "Finalista", value: `${expressFinalista}` },
                { label: "3.º–4.º", value: `${expressSemiPodio}` },
              ]}
            />

            <FormatoCard
              iconName="refresh"
              title="Reta / Round Robin"
              subtitle="Todos contra todos por parejas"
              delayMs={120}
              rows={[
                {
                  concepto: "Podio — 1.º",
                  cuando: "Al finalizar reta",
                  puntos: `+${R.PRIMER_LUGAR}`,
                  tone: "gold",
                },
                {
                  concepto: "Podio — 2.º",
                  cuando: "Al finalizar reta",
                  puntos: `+${R.SEGUNDO_LUGAR}`,
                  tone: "silver",
                },
                {
                  concepto: "Podio — 3.º",
                  cuando: "Al finalizar reta",
                  puntos: `+${R.TERCER_LUGAR}`,
                  tone: "bronze",
                },
                {
                  concepto: "4.º en adelante",
                  cuando: "Al finalizar reta",
                  puntos: `+${R.PARTICIPACION} (participar)`,
                  tone: "base",
                },
              ]}
              footer={[
                { label: "Solo participar", value: `${R.PARTICIPACION}` },
                { label: "Campeón (1.º)", value: `${R.PRIMER_LUGAR}` },
                { label: "Subcampeón (2.º)", value: `${R.SEGUNDO_LUGAR}` },
              ]}
            />

            <FormatoCard
              iconName="users"
              title="Reta por equipos"
              subtitle="Parejas agrupadas por equipos"
              delayMs={180}
              rows={[
                {
                  concepto: "Podio — 1.º equipo",
                  cuando: "Al finalizar reta",
                  puntos: `+${RE.PRIMER_LUGAR} c/u`,
                  tone: "gold",
                },
                {
                  concepto: "Podio — 2.º equipo",
                  cuando: "Al finalizar reta",
                  puntos: `+${RE.SEGUNDO_LUGAR} c/u`,
                  tone: "silver",
                },
                {
                  concepto: "Podio — 3.º equipo",
                  cuando: "Al finalizar reta",
                  puntos: `+${RE.TERCER_LUGAR} c/u`,
                  tone: "bronze",
                },
                {
                  concepto: "4.º equipo en adelante",
                  cuando: "Al finalizar reta",
                  puntos: `+${RE.PARTICIPACION} c/u (participar)`,
                  tone: "base",
                },
              ]}
              footer={[
                { label: "Solo participar", value: `${RE.PARTICIPACION}` },
                { label: "Equipo campeón", value: `${RE.PRIMER_LUGAR}` },
              ]}
            />

            <FormatoCard
              iconName="ball-tennis"
              title="Americano"
              subtitle="Rotación dinámica por rondas"
              delayMs={240}
              rows={[
                {
                  concepto: "Participar",
                  cuando: "Al finalizar sesión",
                  puntos: `+${A.PARTICIPACION}`,
                  tone: "base",
                },
                {
                  concepto: "Por victoria (PG)",
                  cuando: "Al finalizar sesión",
                  puntos: `+${A.POR_VICTORIA} c/u`,
                  tone: "win",
                },
                {
                  concepto: "Podio 1.º",
                  cuando: "Al finalizar sesión",
                  puntos: `+${A.PRIMER_LUGAR}`,
                  tone: "gold",
                },
                {
                  concepto: "Podio 2.º",
                  cuando: "Al finalizar sesión",
                  puntos: `+${A.SEGUNDO_LUGAR}`,
                  tone: "silver",
                },
                {
                  concepto: "Podio 3.º",
                  cuando: "Al finalizar sesión",
                  puntos: `+${A.TERCER_LUGAR}`,
                  tone: "bronze",
                },
              ]}
              footer={[
                { label: "Solo jugar", value: `${A.PARTICIPACION}` },
                {
                  label: "Ej. campeón 6 vict.",
                  value: `${A.PARTICIPACION + 6 * A.POR_VICTORIA + A.PRIMER_LUGAR}`,
                },
              ]}
            />

            <FormatoCard
              iconName="swords"
              title="Duelo 2 vs 2"
              subtitle="Encuentro entre dos parejas del registro"
              delayMs={300}
              rows={[
                {
                  concepto: "Victoria",
                  cuando: "Pareja ganadora al finalizar",
                  puntos: `+${D.GANADOR}`,
                  tone: "gold",
                },
                {
                  concepto: "Derrota",
                  cuando: "Pareja perdedora al finalizar",
                  puntos: `+${D.PERDEDOR}`,
                  tone: "base",
                },
              ]}
              footer={[
                { label: "Perdedor", value: `${dueloPerdedor}` },
                { label: "Ganador", value: `${dueloGanador}` },
              ]}
            />
          </div>
        </section>

        <section className="rkcf-cta rkcf-reveal">
          <button
            type="button"
            className="rkcf-cta__btn"
            onClick={() => navigateToAppHome()}
          >
            Volver al inicio
          </button>
          <p className="rkcf-cta__note">
            Los puntos se actualizan automáticamente al cerrar cada evento.
          </p>
        </section>

        <footer className="rkcf-foot">Riviera Open · Elevando el nivel del pádel.</footer>
      </div>
    </JugadoresPublicShell>
  );
};
