import React, { useMemo } from "react";
import type { TorneoExpress } from "../../lib/torneoExpress/types";
import type {
  EliminatoriaDuraciones,
  EliminatoriaRondaKey,
} from "../../lib/torneoExpress/eliminatoriaCategoriaOrden";
import {
  categoriaOrdenLabel,
  ELIMINATORIA_CANCHAS_MAX,
  ELIMINATORIA_RONDA_FIELDS,
  ELIMINATORIA_RONDA_MINUTES_MAX,
  ELIMINATORIA_RONDA_MINUTES_MIN,
  faseBloqueKey,
  isCategoriaEliminatoriaLocked,
  rondaPathLabel,
  rondasFromFase,
  toggleEliminatoriaRonda,
  unionEliminatoriaRondas,
  type EliminatoriaFaseBloque,
} from "../../lib/torneoExpress/eliminatoriaCategoriaOrden";
import "./te-evento-detalle.css";

export type EventoEliminatoriaHorarioFormProps = {
  inicioLocal: string;
  onInicioLocalChange: (value: string) => void;
  timezone?: string | null;
  categorias: TorneoExpress[];
  ordenIds: string[];
  onOrdenIdsChange: (ids: string[]) => void;
  canchas: string[];
  onCanchasChange: (canchas: string[]) => void;
  duraciones: EliminatoriaDuraciones;
  onDuracionesChange: (duraciones: EliminatoriaDuraciones) => void;
  categoriaRondas: Record<string, EliminatoriaRondaKey[]>;
  onCategoriaRondasChange: (
    torneoId: string,
    rondas: EliminatoriaRondaKey[]
  ) => void;
  faseBloques: EliminatoriaFaseBloque[];
  onFaseBloquesChange: (bloques: EliminatoriaFaseBloque[]) => void;
  /** Torneo de una sola categoría: sin orden entre categorías ni fases. */
  singleCategory?: boolean;
  footer?: React.ReactNode;
};

function moveBloques(
  bloques: EliminatoriaFaseBloque[],
  index: number,
  delta: number
): EliminatoriaFaseBloque[] {
  const next = bloques.slice();
  const target = index + delta;
  if (target < 0 || target >= next.length) return bloques;
  const [item] = next.splice(index, 1);
  next.splice(target, 0, item);
  return next;
}

function moveId(ids: string[], index: number, delta: number): string[] {
  const next = ids.slice();
  const target = index + delta;
  if (target < 0 || target >= next.length) return ids;
  const [item] = next.splice(index, 1);
  next.splice(target, 0, item);
  return next;
}

function nextCourtName(canchas: readonly string[]): string {
  const used = new Set(canchas.map((name) => name.trim().toLowerCase()));
  for (let n = 1; n <= ELIMINATORIA_CANCHAS_MAX; n += 1) {
    const candidate = String(n);
    if (!used.has(candidate)) return candidate;
  }
  return String(canchas.length + 1);
}

function splitInicioLocal(value: string): { date: string; time: string } {
  const [date = "", time = ""] = value.split("T");
  return { date, time: time.slice(0, 5) };
}

function joinInicioLocal(date: string, time: string): string {
  if (!date) return "";
  return `${date}T${time || "00:00"}`;
}

export const EventoEliminatoriaHorarioForm: React.FC<
  EventoEliminatoriaHorarioFormProps
> = ({
  inicioLocal,
  onInicioLocalChange,
  timezone,
  categorias,
  ordenIds,
  onOrdenIdsChange,
  canchas,
  onCanchasChange,
  duraciones,
  onDuracionesChange,
  categoriaRondas,
  onCategoriaRondasChange,
  faseBloques,
  onFaseBloquesChange,
  singleCategory = false,
  footer,
}) => {
  const byId = new Map(categorias.map((cat) => [cat.id, cat]));
  const ordered = ordenIds
    .map((id) => byId.get(id))
    .filter((cat): cat is TorneoExpress => Boolean(cat));
  const { date, time } = splitInicioLocal(inicioLocal);
  const rondasUsadas = useMemo(
    () => unionEliminatoriaRondas(categoriaRondas),
    [categoriaRondas]
  );

  return (
    <div className="te-evd-elim-horario">
      <section className="te-evd-elim-block">
        <header className="te-evd-elim-block__head">
          <h3 className="te-evd-elim-block__title">Inicio</h3>
          <p className="te-evd-elim-horario__hint">
            {singleCategory
              ? "La eliminatoria arranca a esta hora. Cada ronda empieza cuando termina la anterior."
              : "La primera categoría arranca a esta hora. La siguiente empieza cuando termina el cuadro de la anterior."}
          </p>
        </header>
        <div className="te-evd-elim-inicio">
          <label className="te-evd-elim-horario__field" htmlFor="te-evd-elim-fecha">
            <span className="te-evd-elim-horario__label">Fecha</span>
            <input
              id="te-evd-elim-fecha"
              type="date"
              className="te-evd-elim-horario__input"
              value={date}
              onChange={(event) =>
                onInicioLocalChange(joinInicioLocal(event.target.value, time))
              }
            />
          </label>
          <label className="te-evd-elim-horario__field" htmlFor="te-evd-elim-hora">
            <span className="te-evd-elim-horario__label">Hora</span>
            <input
              id="te-evd-elim-hora"
              type="time"
              className="te-evd-elim-horario__input"
              value={time}
              onChange={(event) =>
                onInicioLocalChange(joinInicioLocal(date, event.target.value))
              }
            />
          </label>
        </div>
        {timezone ? (
          <p className="te-evd-elim-horario__meta">{timezone.replace(/_/g, " ")}</p>
        ) : null}
      </section>

      <section className="te-evd-elim-block">
        <header className="te-evd-elim-block__head">
          <h3 className="te-evd-elim-block__title">
            {singleCategory ? "Cuadro" : "Categorías y cuadro"}
          </h3>
          <p className="te-evd-elim-horario__hint">
            {singleCategory
              ? "Elige si arranca en octavos, cuartos o directo a semifinales. Semis y final siempre se juegan."
              : "Cada categoría elige sus rondas. Las flechas cambian quién juega antes dentro de la misma fase. Semis y final siempre se juegan."}
          </p>
        </header>
        {ordered.length === 0 ? (
          <p className="te-evd-elim-horario__empty">
            Agrega categorías para definir el orden de juego.
          </p>
        ) : (
          <ol className="te-evd-elim-horario__list">
            {ordered.map((cat, index) => {
              const rondas =
                categoriaRondas[cat.id] ?? rondasFromFase(cat.fase_eliminacion);
              const locked = isCategoriaEliminatoriaLocked(cat.fase_torneo);
              return (
                <li key={cat.id} className="te-evd-elim-cat">
                  <div className="te-evd-elim-cat__top">
                    {singleCategory ? null : (
                      <span className="te-evd-elim-horario__index">
                        {index + 1}
                      </span>
                    )}
                    <span className="te-evd-elim-horario__copy">
                      <span className="te-evd-elim-horario__name">
                        {categoriaOrdenLabel(cat)}
                      </span>
                      <span className="te-evd-elim-horario__path">
                        {locked
                          ? "Cuadro ya publicado"
                          : rondaPathLabel(rondas)}
                      </span>
                    </span>
                    {singleCategory ? null : (
                    <span className="te-evd-elim-horario__move">
                      <button
                        type="button"
                        className="te-evd-elim-horario__btn"
                        disabled={index === 0}
                        aria-label={`Subir ${categoriaOrdenLabel(cat)}`}
                        onClick={() =>
                          onOrdenIdsChange(moveId(ordenIds, index, -1))
                        }
                      >
                        ↑
                      </button>
                      <button
                        type="button"
                        className="te-evd-elim-horario__btn"
                        disabled={index === ordered.length - 1}
                        aria-label={`Bajar ${categoriaOrdenLabel(cat)}`}
                        onClick={() =>
                          onOrdenIdsChange(moveId(ordenIds, index, 1))
                        }
                      >
                        ↓
                      </button>
                    </span>
                    )}
                  </div>
                  <div
                    className="te-evd-elim-cat__rondas"
                    role="group"
                    aria-label={`Rondas de ${categoriaOrdenLabel(cat)}`}
                  >
                    {ELIMINATORIA_RONDA_FIELDS.map((field) => {
                      const checked = rondas.includes(field.key);
                      const inputId = `te-evd-elim-${cat.id}-${field.key}`;
                      return (
                        <label
                          key={field.key}
                          className={`te-evd-elim-cat__chip${
                            checked ? " is-on" : ""
                          }`}
                          htmlFor={inputId}
                        >
                          <input
                            id={inputId}
                            type="checkbox"
                            checked={checked}
                            disabled={locked || field.required}
                            onChange={(event) =>
                              onCategoriaRondasChange(
                                cat.id,
                                toggleEliminatoriaRonda(
                                  rondas,
                                  field.key,
                                  event.target.checked
                                )
                              )
                            }
                          />
                          {field.label}
                        </label>
                      );
                    })}
                  </div>
                </li>
              );
            })}
          </ol>
        )}
      </section>

      {singleCategory ? null : (
      <section className="te-evd-elim-block">
        <header className="te-evd-elim-block__head">
          <h3 className="te-evd-elim-block__title">Orden de las fases</h3>
          <p className="te-evd-elim-horario__hint">
            Este es el orden en que se juegan. Por ejemplo, cuartos de Mixtos
            D, luego cuartos de 6ta, y las semis solo cuando terminen todos
            los cuartos.
          </p>
        </header>
        {faseBloques.length === 0 ? (
          <p className="te-evd-elim-horario__empty">
            Marca rondas en las categorías para armar el orden.
          </p>
        ) : (
          <ol className="te-evd-elim-horario__list">
            {faseBloques.map((bloque, index) => {
              const cat = byId.get(bloque.torneoId);
              const ronda = ELIMINATORIA_RONDA_FIELDS.find(
                (field) => field.key === bloque.ronda
              );
              const label = `${ronda?.label ?? bloque.ronda} · ${
                cat ? categoriaOrdenLabel(cat) : "Categoría"
              }`;
              return (
                <li key={faseBloqueKey(bloque)} className="te-evd-elim-fase">
                  <span className="te-evd-elim-horario__index">{index + 1}</span>
                  <span className="te-evd-elim-horario__name">{label}</span>
                  <span className="te-evd-elim-horario__move">
                    <button
                      type="button"
                      className="te-evd-elim-horario__btn"
                      disabled={index === 0}
                      aria-label={`Subir ${label}`}
                      onClick={() =>
                        onFaseBloquesChange(moveBloques(faseBloques, index, -1))
                      }
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      className="te-evd-elim-horario__btn"
                      disabled={index === faseBloques.length - 1}
                      aria-label={`Bajar ${label}`}
                      onClick={() =>
                        onFaseBloquesChange(moveBloques(faseBloques, index, 1))
                      }
                    >
                      ↓
                    </button>
                  </span>
                </li>
              );
            })}
          </ol>
        )}
      </section>
      )}

      <section className="te-evd-elim-block">
        <header className="te-evd-elim-block__head">
          <h3 className="te-evd-elim-block__title">Tiempo de juego</h3>
          <p className="te-evd-elim-horario__hint">
            Minutos de las rondas que marcaste. Si una categoría no tiene
            octavos, no hace falta ponerlos.
          </p>
        </header>
        <ul className="te-evd-elim-rondas">
          {ELIMINATORIA_RONDA_FIELDS.filter((field) =>
            rondasUsadas.includes(field.key)
          ).map((field) => (
            <li key={field.key} className="te-evd-elim-ronda">
              <span>
                <span className="te-evd-elim-ronda__name">{field.label}</span>
                <span className="te-evd-elim-ronda__hint">{field.hint}</span>
              </span>
              <label
                className="te-evd-elim-ronda__mins"
                htmlFor={`te-evd-elim-${field.key}-min`}
              >
                <input
                  id={`te-evd-elim-${field.key}-min`}
                  type="number"
                  min={ELIMINATORIA_RONDA_MINUTES_MIN}
                  max={ELIMINATORIA_RONDA_MINUTES_MAX}
                  step={5}
                  className="te-evd-elim-horario__input te-evd-elim-horario__input--mins"
                  value={duraciones[field.key]}
                  aria-label={`Minutos de ${field.label}`}
                  onChange={(event) =>
                    onDuracionesChange({
                      ...duraciones,
                      [field.key]: Number(event.target.value),
                    })
                  }
                />
                <span className="te-evd-elim-horario__unit">min</span>
              </label>
            </li>
          ))}
        </ul>
      </section>

      <section className="te-evd-elim-block">
        <header className="te-evd-elim-block__head">
          <h3 className="te-evd-elim-block__title">Canchas</h3>
          <p className="te-evd-elim-horario__hint">
            En cada ronda se juegan partidos en paralelo en estas canchas.
          </p>
        </header>
        {canchas.length === 0 ? (
          <p className="te-evd-elim-horario__empty">Sin canchas todavía.</p>
        ) : (
          <ul className="te-evd-elim-horario__courts">
            {canchas.map((cancha, index) => {
              const inputId = `te-evd-elim-court-${index}`;
              return (
                <li key={`court-${index}`} className="te-evd-elim-horario__court">
                  <label
                    className="te-evd-elim-horario__court-label"
                    htmlFor={inputId}
                  >
                    Cancha {index + 1}
                  </label>
                  <input
                    id={inputId}
                    type="text"
                    className="te-evd-elim-horario__input te-evd-elim-horario__input--court"
                    value={cancha}
                    onChange={(event) => {
                      const next = canchas.slice();
                      next[index] = event.target.value;
                      onCanchasChange(next);
                    }}
                  />
                  <button
                    type="button"
                    className="te-evd-elim-horario__court-remove"
                    aria-label={`Quitar cancha ${cancha || index + 1}`}
                    onClick={() =>
                      onCanchasChange(canchas.filter((_, i) => i !== index))
                    }
                  >
                    Quitar
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        <button
          type="button"
          className="te-evd-elim-horario__add"
          disabled={canchas.length >= ELIMINATORIA_CANCHAS_MAX}
          onClick={() => onCanchasChange([...canchas, nextCourtName(canchas)])}
        >
          Agregar cancha
        </button>
      </section>
      {footer ? (
        <div className="te-evd-elim-horario__footer">{footer}</div>
      ) : null}
    </div>
  );
};
