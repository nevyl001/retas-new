import React, { useEffect, useMemo, useState } from "react";
import type { TorneoExpress } from "../../lib/torneoExpress/types";
import {
  DEFAULT_ELIMINATORIA_DURACIONES,
  faseFromRondasActivas,
  formatEliminatoriaSlotTime,
  normalizeEliminatoriaCanchas,
  normalizeEliminatoriaDuraciones,
  parseEliminatoriaInicio,
  rondasFromFase,
  serializeEliminatoriaDuraciones,
  type EliminatoriaDuraciones,
  type EliminatoriaRondaKey,
} from "../../lib/torneoExpress/eliminatoriaCategoriaOrden";
import { projectEliminatoriaMatchSlots } from "../../lib/torneoExpress/eliminatoriaPreviewBracket";
import { labelRondaEliminatoria } from "../../lib/torneoExpress/bracketRounds";
import { readThirdPlaceMatchEnabled } from "../../lib/torneoExpress/bracketPersistence";
import {
  formatZonedDateTimeLocal,
  zonedDateTimeIso,
} from "../../lib/torneoExpress/eventoTemporal";
import {
  formatSupabaseError,
  saveTorneoEliminatoriaPlan,
} from "../../services/torneoExpressService";
import { Button, Modal } from "../ui";
import { EventoEliminatoriaHorarioForm } from "./EventoEliminatoriaHorarioForm";

const TORNEO_TIMEZONE = "America/Mexico_City";

type Props = {
  open: boolean;
  torneo: TorneoExpress;
  onClose: () => void;
  onSaved: (torneo: TorneoExpress) => void;
};

export const TeEliminatoriaPlanModal: React.FC<Props> = ({
  open,
  torneo,
  onClose,
  onSaved,
}) => {
  const [inicioLocal, setInicioLocal] = useState("");
  const [canchas, setCanchas] = useState<string[]>([]);
  const [duraciones, setDuraciones] = useState<EliminatoriaDuraciones>(
    DEFAULT_ELIMINATORIA_DURACIONES
  );
  const [rondas, setRondas] = useState<EliminatoriaRondaKey[]>([]);
  const [thirdPlaceMatchEnabled, setThirdPlaceMatchEnabled] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setInicioLocal(
      formatZonedDateTimeLocal(torneo.eliminatoria_inicio, TORNEO_TIMEZONE)
    );
    setCanchas(normalizeEliminatoriaCanchas(torneo.eliminatoria_canchas));
    setDuraciones(normalizeEliminatoriaDuraciones(torneo.eliminatoria_duraciones));
    setRondas(rondasFromFase(torneo.fase_eliminacion));
    setThirdPlaceMatchEnabled(readThirdPlaceMatchEnabled(torneo.bracket_slots));
    setError(null);
  }, [open, torneo]);

  const fase = faseFromRondasActivas(rondas);

  const tentativo = useMemo(() => {
    const startAt = parseEliminatoriaInicio(
      zonedDateTimeIso(inicioLocal, TORNEO_TIMEZONE)
    );
    const projection = projectEliminatoriaMatchSlots({
      fase,
      startAt,
      courts: canchas,
      duraciones,
    });
    const byRonda = new Map<number, number | null>();
    for (const slot of projection.slots) {
      if (!byRonda.has(slot.ronda)) byRonda.set(slot.ronda, slot.startMs);
    }
    return Array.from(byRonda.entries()).map(([ronda, startMs]) => ({
      ronda,
      label: labelRondaEliminatoria(fase, ronda, projection.totalRondas),
      startsAt: startMs == null ? null : new Date(startMs),
    }));
  }, [canchas, duraciones, fase, inicioLocal]);

  const handleSave = async () => {
    setSaving(true);
    setError(null);
    try {
      const inicioIso = zonedDateTimeIso(inicioLocal, TORNEO_TIMEZONE);
      if (inicioLocal.trim() && !inicioIso) {
        throw new Error("Fecha u hora de inicio inválida");
      }
      const saved = await saveTorneoEliminatoriaPlan(torneo.id, {
        inicio: inicioIso,
        canchas: normalizeEliminatoriaCanchas(canchas),
        duraciones: serializeEliminatoriaDuraciones(duraciones, rondas),
        fase,
        thirdPlaceMatchEnabled,
      });
      onSaved(saved);
    } catch (e) {
      setError(formatSupabaseError(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Programar eliminatoria"
      size="lg"
      footer={
        <>
          <Button type="button" variant="ghost" size="sm" onClick={onClose}>
            Cancelar
          </Button>
          <Button
            type="button"
            variant="primary"
            size="sm"
            loading={saving}
            disabled={saving}
            onClick={() => void handleSave()}
          >
            Guardar eliminatoria
          </Button>
        </>
      }
    >
      <EventoEliminatoriaHorarioForm
        singleCategory
        inicioLocal={inicioLocal}
        onInicioLocalChange={setInicioLocal}
        timezone={TORNEO_TIMEZONE}
        categorias={[torneo]}
        ordenIds={[torneo.id]}
        onOrdenIdsChange={() => undefined}
        canchas={canchas}
        onCanchasChange={setCanchas}
        duraciones={duraciones}
        onDuracionesChange={setDuraciones}
        categoriaRondas={{ [torneo.id]: rondas }}
        onCategoriaRondasChange={(_, next) => setRondas(next)}
        faseBloques={[]}
        onFaseBloquesChange={() => undefined}
      />
      <section className="te-evd-elim-block">
        <header className="te-evd-elim-block__head">
          <h3 className="te-evd-elim-block__title">Tercer lugar</h3>
          <p className="te-evd-elim-horario__hint">
            {thirdPlaceMatchEnabled
              ? "Los perdedores de semifinales jugarán el partido por el tercer lugar."
              : "Solo se jugará la Final (sin partido por tercer lugar)."}
          </p>
        </header>
        <div className="te-evd-elim-cat__rounds">
          <label
            className={`te-evd-elim-round-check${
              thirdPlaceMatchEnabled ? " te-evd-elim-round-check--on" : ""
            }`}
          >
            <input
              type="checkbox"
              checked={thirdPlaceMatchEnabled}
              onChange={(e) => setThirdPlaceMatchEnabled(e.target.checked)}
            />
            <span>Partido por 3er lugar</span>
          </label>
        </div>
      </section>
      <section className="te-evd-elim-block">
        <header className="te-evd-elim-block__head">
          <h3 className="te-evd-elim-block__title">Horario tentativo</h3>
          <p className="te-evd-elim-horario__hint">
            Los jugadores lo ven en la vista pública de la eliminatoria.
          </p>
        </header>
        <ol className="te-evd-elim-horario__list">
          {tentativo.map((item) => (
            <li key={item.ronda} className="te-evd-elim-fase">
              <span className="te-evd-elim-horario__name">{item.label}</span>
              <span className="te-evd-elim-horario__path">
                {formatEliminatoriaSlotTime(item.startsAt, TORNEO_TIMEZONE)}
              </span>
            </li>
          ))}
        </ol>
      </section>
      {error ? <p className="te-error">{error}</p> : null}
    </Modal>
  );
};
