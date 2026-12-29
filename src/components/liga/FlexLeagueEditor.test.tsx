import React, { useState } from "react";
import "@testing-library/jest-dom";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { supabase } from "../../lib/supabaseClient";
import { FlexLeagueEditor } from "./FlexLeagueEditor";

jest.mock("../../lib/supabaseClient", () => ({
  supabase: { auth: { getUser: jest.fn() }, from: jest.fn() },
}));

const initial = { id: "liga-1", nombre: "Liga Norte", fecha_inicio: "2026-11-01", fecha_fin: null };
const onClose = jest.fn();
const query = {
  update: jest.fn(),
  eq: jest.fn(),
  select: jest.fn(),
  single: jest.fn(),
};

function Editor() {
  const [liga, setLiga] = useState(initial);
  return <FlexLeagueEditor
    liga={liga}
    categoria="Quinta"
    onDetailsSaved={(saved) => setLiga({ ...initial, ...saved, fecha_inicio: saved.fecha_inicio ?? "" })}
    onCategorySaved={jest.fn()}
    onClose={onClose}
  />;
}

beforeEach(() => {
  jest.clearAllMocks();
  query.update.mockReturnThis();
  query.eq.mockReturnThis();
  query.select.mockReturnThis();
  (supabase.auth.getUser as jest.Mock).mockResolvedValue({ data: { user: { id: "owner" } } });
  (supabase.from as jest.Mock).mockReturnValue(query);
});

it("edita únicamente los campos cambiados y permite reintentar solo la categoría", async () => {
  query.single.mockResolvedValueOnce({ data: { ...initial, nombre: "Liga Sur" } })
    .mockResolvedValueOnce({ error: { message: "zero rows" } })
    .mockResolvedValueOnce({ data: { liga_id: initial.id } });
  render(<Editor />);
  const save = screen.getByRole("button", { name: "Guardar cambios" });
  expect(save).toBeDisabled();
  fireEvent.change(screen.getByLabelText("Nombre de la liga"), { target: { value: " Liga Sur " } });
  fireEvent.change(screen.getByLabelText("Categoría"), { target: { value: " Sexta " } });
  fireEvent.click(save);
  expect(await screen.findByRole("alert")).toHaveTextContent("Falta guardar la categoría");
  expect(onClose).not.toHaveBeenCalled();
  expect(query.update).toHaveBeenNthCalledWith(1, { nombre: "Liga Sur" });
  expect(query.eq).toHaveBeenCalledWith("id", initial.id);
  expect(query.eq).toHaveBeenCalledWith("organizador_id", "owner");
  expect(query.eq).toHaveBeenCalledWith("modalidad", "flex_league");
  expect(query.eq).toHaveBeenCalledWith("liga_id", initial.id);
  fireEvent.click(save);
  await waitFor(() => expect(onClose).toHaveBeenCalledWith(true));
  expect(query.update).toHaveBeenNthCalledWith(3, { categoria: "Sexta", updated_at: expect.any(String) });
  expect((supabase.from as jest.Mock).mock.calls).toEqual([["ligas"], ["liga_flex_config"], ["liga_flex_config"]]);
});

it("no escribe al cancelar ni al enviar un nombre en blanco", () => {
  render(<Editor />);
  fireEvent.change(screen.getByLabelText("Nombre de la liga"), { target: { value: "  " } });
  fireEvent.click(screen.getByRole("button", { name: "Guardar cambios" }));
  expect(screen.getByRole("alert")).toHaveTextContent("Escribe el nombre");
  fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));
  expect(onClose).toHaveBeenCalledWith(false);
  expect(supabase.from).not.toHaveBeenCalled();
});

it("cambiar la fecha de inicio no modifica la programación de ninguna jornada", async () => {
  query.single.mockResolvedValueOnce({ data: { ...initial, fecha_inicio: "2026-12-02" } });
  render(<Editor />);
  fireEvent.change(screen.getByLabelText("Fecha de inicio"), { target: { value: "2026-12-02" } });
  fireEvent.click(screen.getByRole("button", { name: "Guardar cambios" }));
  await waitFor(() => expect(onClose).toHaveBeenCalledWith(true));
  expect(supabase.from).toHaveBeenCalledTimes(1);
  expect(supabase.from).toHaveBeenCalledWith("ligas");
  expect(query.update).toHaveBeenCalledWith({ fecha_inicio: "2026-12-02" });
});

it("impide cambiar la fecha sin una sesión activa", async () => {
  (supabase.auth.getUser as jest.Mock).mockResolvedValueOnce({ data: { user: null } });
  render(<Editor />);
  fireEvent.change(screen.getByLabelText("Fecha de inicio"), { target: { value: "2026-12-02" } });
  fireEvent.click(screen.getByRole("button", { name: "Guardar cambios" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("permisos");
  expect(supabase.from).not.toHaveBeenCalled();
  expect(onClose).not.toHaveBeenCalled();
});
