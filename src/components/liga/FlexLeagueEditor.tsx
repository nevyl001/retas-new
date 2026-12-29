import React, { useState } from "react";
import type { LigaDetalle } from "../../lib/liga/types";
import { updateFlexLeagueDetails, updateFlexSeasonConfig } from "../../services/ligaFlexService";
import { Button } from "../ui";
import { Modal } from "../ui/Modal";

type Details = Pick<LigaDetalle, "nombre" | "fecha_inicio">;

type Props = {
  liga: Details & Pick<LigaDetalle, "id" | "fecha_fin">;
  categoria: string | null | undefined;
  onDetailsSaved: (details: Details) => void;
  onCategorySaved: (category: string | null) => void;
  onClose: (saved: boolean) => void;
};

export function FlexLeagueEditor({ liga, categoria, onDetailsSaved, onCategorySaved, onClose }: Props) {
  const [nombre, setNombre] = useState(liga.nombre);
  const [fecha, setFecha] = useState(liga.fecha_inicio ?? "");
  const [categoryDraft, setCategoryDraft] = useState<string>();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const category = categoryDraft ?? categoria ?? "";
  const nextCategory = category.trim() || null;
  const categoryChanged = categoria !== undefined && nextCategory !== categoria;
  const details: Partial<Details> = {};
  if (nombre.trim() !== liga.nombre) details.nombre = nombre.trim();
  if ((fecha || null) !== liga.fecha_inicio) details.fecha_inicio = fecha || null;
  const detailsChanged = Object.keys(details).length > 0;

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (saving || (!detailsChanged && !categoryChanged)) return;
    if (!nombre.trim()) {
      setError("Escribe el nombre de la liga.");
      return;
    }
    setSaving(true);
    setError("");
    let detailsSaved = false;
    try {
      // Son dos tablas. Reflejar cada confirmación evita repetir la primera
      // escritura cuando solo falta reintentar la categoría.
      if (detailsChanged) {
        const saved = await updateFlexLeagueDetails(liga.id, details);
        onDetailsSaved(saved);
        detailsSaved = true;
      }
      if (categoryChanged) {
        await updateFlexSeasonConfig(liga.id, { categoria: nextCategory });
        onCategorySaved(nextCategory);
      }
      onClose(true);
    } catch {
      setError(detailsSaved
        ? "La ficha se guardó. Falta guardar la categoría. Vuelve a intentarlo."
        : "No se pudieron guardar los cambios. Revisa tu conexión y tus permisos.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      open
      title="Editar liga"
      size="sm"
      className="liga-flex-editor"
      hideClose={saving}
      onClose={() => { if (!saving) onClose(false); }}
      footer={
        <>
          <Button type="button" variant="ghost" disabled={saving} onClick={() => onClose(false)}>
            Cancelar
          </Button>
          <Button type="submit" form="flex-edit-league" loading={saving}
            disabled={saving || (!detailsChanged && !categoryChanged)}>
            Guardar cambios
          </Button>
        </>
      }
    >
      <form id="flex-edit-league" onSubmit={save}>
        <div className="liga-field">
          <label htmlFor="flex-edit-name">Nombre de la liga</label>
          <input id="flex-edit-name" value={nombre} required disabled={saving}
            onChange={(e) => setNombre(e.target.value)} />
        </div>
        <div className="liga-field">
          <label htmlFor="flex-edit-category">Categoría</label>
          <input id="flex-edit-category" value={category} disabled={saving || categoria === undefined}
            placeholder={categoria === undefined ? "Categoría no disponible" : "Categoría abierta"}
            onChange={(e) => setCategoryDraft(e.target.value)} />
        </div>
        <div className="liga-field">
          <label htmlFor="flex-edit-date">Fecha de inicio</label>
          <input id="flex-edit-date" type="date" value={fecha} max={liga.fecha_fin || undefined}
            disabled={saving} onChange={(e) => setFecha(e.target.value)} />
        </div>
        <p className="liga-hint">Las jornadas, los jugadores y los resultados se conservan.</p>
        {error && <p className="liga-error" role="alert">{error}</p>}
      </form>
    </Modal>
  );
}
