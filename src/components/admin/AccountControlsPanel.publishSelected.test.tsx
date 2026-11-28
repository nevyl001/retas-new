import React from "react";
import "@testing-library/jest-dom";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { AccountControlsPanel } from "./AccountControlsPanel";
import * as accountControls from "../../lib/admin/accountControls";
import type { AdminJugadorRow } from "../../lib/admin/accountControls";
import type { PublicacionOficialEstado } from "../../lib/admin/publicacionOficial";

jest.mock("../../lib/admin/accountControls", () => {
  const actual = jest.requireActual("../../lib/admin/accountControls");
  return {
    ...actual,
    fetchOrganizadorAccountSettings: jest.fn(),
    listJugadoresForAdmin: jest.fn(),
    updateJugadorAdminControlsForOrganizer: jest.fn(),
    bulkUpdateJugadoresAdminControlsForOrganizer: jest.fn(),
  };
});

const mockedControls = accountControls as jest.Mocked<typeof accountControls>;

function makePublicacion(
  patch: Partial<PublicacionOficialEstado> = {}
): PublicacionOficialEstado {
  return {
    rivieraId: "RIV-00000100",
    esCedido: false,
    publicadoGlobal: false,
    publicacionPropia: false,
    origenOrganizadorId: null,
    origenNombre: null,
    conflicto: false,
    puedePublicar: true,
    puedeRetirar: false,
    motivoBloqueo: null,
    ...patch,
  };
}

function makeJugador(
  id: string,
  nombre: string,
  rivieraId: string,
  pubPatch: Partial<PublicacionOficialEstado> = {},
  estado = "activo"
): AdminJugadorRow {
  const publicacion = makePublicacion({ rivieraId, ...pubPatch });
  return {
    id,
    nombre,
    slug: id,
    categoria: "3ra_fuerza",
    estado,
    visible_publico: publicacion.publicadoGlobal,
    suma_ranking: true,
    puntos_totales: 120,
    created_at: "2026-01-01T00:00:00Z",
    publicacion,
  };
}

function makeEightPlayers(): AdminJugadorRow[] {
  return [
    makeJugador("j1", "Carlos Mendez", "RIV-00000101"),
    makeJugador("j2", "Diego Morales", "RIV-00000102"),
    makeJugador("j3", "Elena Castro", "RIV-00000103"),
    makeJugador("j4", "Fernando Ruiz", "RIV-00000104"),
    makeJugador("j5", "Gabriela Soto", "RIV-00000105"),
    makeJugador("j6", "Hector Navarro", "RIV-00000106"),
    makeJugador("j7", "No Seleccionado Uno", "RIV-00000107"),
    makeJugador("j8", "Alex Cedido", "RIV-00000108", {
      esCedido: true,
      publicadoGlobal: true,
      publicacionPropia: false,
      origenOrganizadorId: "club-origen",
      origenNombre: "Hack Pádel",
      puedePublicar: false,
      puedeRetirar: false,
      motivoBloqueo: "Ya publicado en sitio oficial.",
    }),
  ];
}

describe("AccountControlsPanel — Publicación masiva de jugadores seleccionados", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockedControls.fetchOrganizadorAccountSettings.mockResolvedValue({
      modes: {
        round_robin: true,
        americano_dinamico: true,
        reta_equipos: true,
        torneo_express: true,
        liga_individual: true,
        liga_parejas: true,
        flex_league: true,
        duelo_2v2: true,
      },
      permiteAjustePuntosManuales: true,
      visibleRankingOficial: true,
      premiumBrandingEnabled: false,
      brandingKey: null,
    } as never);
  });

  it("1) selecciona 6, confirma y publica únicamente esos 6 sin cambiar al jugador no seleccionado", async () => {
    const initial = makeEightPlayers();
    const publishedIds = new Set<string>();

    mockedControls.listJugadoresForAdmin.mockImplementation(async () =>
      initial.map((j) =>
        publishedIds.has(j.id)
          ? {
              ...j,
              visible_publico: true,
              publicacion: {
                ...j.publicacion,
                publicadoGlobal: true,
                publicacionPropia: true,
                puedePublicar: false,
                puedeRetirar: true,
              },
            }
          : j
      )
    );

    mockedControls.updateJugadorAdminControlsForOrganizer.mockImplementation(
      async (_orgId, jugadorId) => {
        publishedIds.add(jugadorId);
        return {
          ok: true,
          code: "publicado",
          publicado: true,
          perfilPublicadoId: jugadorId,
          origenNombre: null,
          organizadorPublicadoId: "org-1",
        };
      }
    );

    render(
      <AccountControlsPanel
        organizadorId="org-1"
        accountLabel="Club Demo"
        layout="page"
        sectionFilter="jugadores"
      />
    );

    await waitFor(() => {
      expect(screen.getByText("Carlos Mendez")).toBeInTheDocument();
    });

    // El botón no se muestra mientras no haya ningún jugador seleccionado
    expect(
      screen.queryByRole("button", { name: /Publicar seleccionados en el sitio/i })
    ).not.toBeInTheDocument();

    // Seleccionar 6 jugadores (j1..j6) dejando j7 sin seleccionar
    for (const name of [
      "Carlos Mendez",
      "Diego Morales",
      "Elena Castro",
      "Fernando Ruiz",
      "Gabriela Soto",
      "Hector Navarro",
    ]) {
      fireEvent.click(screen.getByLabelText(`Seleccionar ${name}`));
    }

    const publishBtn = screen.getByRole("button", {
      name: "Publicar seleccionados en el sitio (6)",
    });
    expect(publishBtn).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Otorgar acceso (6)" })
    ).toBeInTheDocument();

    fireEvent.click(publishBtn);

    const dialog = screen.getByRole("dialog", {
      name: /Publicar en el sitio oficial/i,
    });
    expect(within(dialog).getByText("Carlos Mendez")).toBeInTheDocument();
    expect(within(dialog).getByText("RIV-00000101")).toBeInTheDocument();
    expect(within(dialog).getByText("Hector Navarro")).toBeInTheDocument();
    expect(within(dialog).getByText("RIV-00000106")).toBeInTheDocument();
    expect(
      within(dialog).queryByText("No Seleccionado Uno")
    ).not.toBeInTheDocument();

    fireEvent.click(
      within(dialog).getByRole("button", {
        name: "Publicar en el sitio oficial (6)",
      })
    );

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });

    // Solo se llamó a la API para los 6 IDs seleccionados (nunca para j7 ni j8)
    expect(
      mockedControls.updateJugadorAdminControlsForOrganizer
    ).toHaveBeenCalledTimes(6);
    const calledIds =
      mockedControls.updateJugadorAdminControlsForOrganizer.mock.calls.map(
        (c) => c[1]
      );
    expect(calledIds).toEqual(["j1", "j2", "j3", "j4", "j5", "j6"]);
    expect(calledIds).not.toContain("j7");
    expect(
      mockedControls.bulkUpdateJugadoresAdminControlsForOrganizer
    ).not.toHaveBeenCalled();

    // Resumen muestra 6 publicados · 0 omitidos · 0 fallidos
    expect(screen.getByText(/6 publicados · 0 omitidos · 0 fallidos/i)).toBeInTheDocument();
  });

  it("2) mantiene jugadores seleccionados fuera del filtro visible en la confirmación", async () => {
    const initial = makeEightPlayers();
    mockedControls.listJugadoresForAdmin.mockResolvedValue(initial);

    render(
      <AccountControlsPanel
        organizadorId="org-1"
        accountLabel="Club Demo"
        layout="page"
        sectionFilter="jugadores"
      />
    );

    await waitFor(() => {
      expect(screen.getByText("Carlos Mendez")).toBeInTheDocument();
    });

    // Seleccionar Carlos Mendez y Hector Navarro
    fireEvent.click(screen.getByLabelText("Seleccionar Carlos Mendez"));
    fireEvent.click(screen.getByLabelText("Seleccionar Hector Navarro"));

    // Cambiar el filtro de búsqueda para ocultar a Carlos Mendez
    fireEvent.change(screen.getByLabelText("Buscar jugador"), {
      target: { value: "Hector" },
    });

    expect(screen.queryByText("Carlos Mendez")).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", {
        name: "Publicar seleccionados en el sitio (2)",
      })
    ).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", {
        name: "Publicar seleccionados en el sitio (2)",
      })
    );

    const dialog = screen.getByRole("dialog", {
      name: /Publicar en el sitio oficial/i,
    });
    expect(within(dialog).getByText("Carlos Mendez")).toBeInTheDocument();
    expect(within(dialog).getByText("RIV-00000101")).toBeInTheDocument();
    expect(within(dialog).getByText("Fuera del filtro")).toBeInTheDocument();
    expect(within(dialog).getByText("Hector Navarro")).toBeInTheDocument();
  });

  it("3) omite un cedido ya publicado sin duplicarlo ni enviarlo a publicar", async () => {
    const initial = makeEightPlayers();
    const publishedIds = new Set<string>();

    mockedControls.listJugadoresForAdmin.mockImplementation(async () =>
      initial.map((j) =>
        publishedIds.has(j.id)
          ? {
              ...j,
              visible_publico: true,
              publicacion: {
                ...j.publicacion,
                publicadoGlobal: true,
                publicacionPropia: true,
                puedePublicar: false,
                puedeRetirar: true,
              },
            }
          : j
      )
    );

    mockedControls.updateJugadorAdminControlsForOrganizer.mockImplementation(
      async (_orgId, jugadorId) => {
        publishedIds.add(jugadorId);
        return {
          ok: true,
          code: "publicado",
          publicado: true,
          perfilPublicadoId: jugadorId,
          origenNombre: null,
          organizadorPublicadoId: "org-1",
        };
      }
    );

    render(
      <AccountControlsPanel
        organizadorId="org-1"
        accountLabel="Club Demo"
        layout="page"
        sectionFilter="jugadores"
      />
    );

    await waitFor(() => {
      expect(screen.getByText("Alex Cedido")).toBeInTheDocument();
    });

    // Seleccionar Carlos Mendez (elegible) y Alex Cedido (cedido ya publicado en Hack Pádel)
    fireEvent.click(screen.getByLabelText("Seleccionar Carlos Mendez"));
    fireEvent.click(screen.getByLabelText("Seleccionar Alex Cedido"));

    fireEvent.click(
      screen.getByRole("button", {
        name: "Publicar seleccionados en el sitio (2)",
      })
    );

    const dialog = screen.getByRole("dialog", {
      name: /Publicar en el sitio oficial/i,
    });
    expect(within(dialog).getByText("Ya publicado")).toBeInTheDocument();
    expect(
      within(dialog).getByText(/Ya publicado en sitio oficial \(Hack Pádel\)/i)
    ).toBeInTheDocument();

    // El botón de confirmación solo cuenta al 1 elegible
    fireEvent.click(
      within(dialog).getByRole("button", {
        name: "Publicar en el sitio oficial (1)",
      })
    );

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });

    // Solo llamó a publicar a j1, nunca a j8 (cedido ya publicado)
    expect(
      mockedControls.updateJugadorAdminControlsForOrganizer
    ).toHaveBeenCalledTimes(1);
    expect(
      mockedControls.updateJugadorAdminControlsForOrganizer
    ).toHaveBeenCalledWith("org-1", "j1", { visible_publico: true });

    expect(
      screen.getByText(/1 publicado · 1 omitido · 0 fallidos/i)
    ).toBeInTheDocument();
  });

  it("4) ante un fallo en un seleccionado, refleja los éxitos y deja seleccionado solo al fallido reintentable", async () => {
    const initial = makeEightPlayers();
    const publishedIds = new Set<string>();

    mockedControls.listJugadoresForAdmin.mockImplementation(async () =>
      initial.map((j) =>
        publishedIds.has(j.id)
          ? {
              ...j,
              visible_publico: true,
              publicacion: {
                ...j.publicacion,
                publicadoGlobal: true,
                publicacionPropia: true,
                puedePublicar: false,
                puedeRetirar: true,
              },
            }
          : j
      )
    );

    mockedControls.updateJugadorAdminControlsForOrganizer.mockImplementation(
      async (_orgId, jugadorId) => {
        if (jugadorId === "j2") {
          throw new Error("Tiempo de espera agotado");
        }
        publishedIds.add(jugadorId);
        return {
          ok: true,
          code: "publicado",
          publicado: true,
          perfilPublicadoId: jugadorId,
          origenNombre: null,
          organizadorPublicadoId: "org-1",
        };
      }
    );

    render(
      <AccountControlsPanel
        organizadorId="org-1"
        accountLabel="Club Demo"
        layout="page"
        sectionFilter="jugadores"
      />
    );

    await waitFor(() => {
      expect(screen.getByText("Carlos Mendez")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByLabelText("Seleccionar Carlos Mendez"));
    fireEvent.click(screen.getByLabelText("Seleccionar Diego Morales"));

    fireEvent.click(
      screen.getByRole("button", {
        name: "Publicar seleccionados en el sitio (2)",
      })
    );

    fireEvent.click(
      screen.getByRole("button", {
        name: "Publicar en el sitio oficial (2)",
      })
    );

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });

    // Muestra 1 publicado · 0 omitidos · 1 fallido + motivo de Diego Morales
    expect(
      screen.getByText(/1 publicado · 0 omitidos · 1 fallido/i)
    ).toBeInTheDocument();
    expect(screen.getByText(/Tiempo de espera agotado/i)).toBeInTheDocument();

    // Solo Diego Morales queda seleccionado para reintentar
    expect(screen.getByLabelText("Seleccionar Carlos Mendez")).not.toBeChecked();
    expect(screen.getByLabelText("Seleccionar Diego Morales")).toBeChecked();
    expect(
      screen.getByRole("button", {
        name: "Publicar seleccionados en el sitio (1)",
      })
    ).toBeInTheDocument();
  });

  it("5) cancelar la confirmación no envía ninguna actualización al servidor", async () => {
    const initial = makeEightPlayers();
    mockedControls.listJugadoresForAdmin.mockResolvedValue(initial);

    render(
      <AccountControlsPanel
        organizadorId="org-1"
        accountLabel="Club Demo"
        layout="page"
        sectionFilter="jugadores"
      />
    );

    await waitFor(() => {
      expect(screen.getByText("Carlos Mendez")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByLabelText("Seleccionar Carlos Mendez"));
    fireEvent.click(
      screen.getByRole("button", {
        name: "Publicar seleccionados en el sitio (1)",
      })
    );

    const dialog = screen.getByRole("dialog", {
      name: /Publicar en el sitio oficial/i,
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancelar" }));

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(
      mockedControls.updateJugadorAdminControlsForOrganizer
    ).not.toHaveBeenCalled();
    expect(
      mockedControls.bulkUpdateJugadoresAdminControlsForOrganizer
    ).not.toHaveBeenCalled();
  });
});
