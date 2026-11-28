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

function makeSyntheticPlayers(): AdminJugadorRow[] {
  return [
    makeJugador("j1", "Carlos Mendez", "RIV-00000101"),
    makeJugador("j2", "Diego Morales", "RIV-00000102"),
    makeJugador("j3", "Elena Castro", "RIV-00000103"),
    makeJugador("j4", "Fernando Ruiz", "RIV-00000104"),
    makeJugador("j5", "Gabriela Soto", "RIV-00000105"),
    makeJugador("j6", "Hector Navarro", "RIV-00000106"),
    makeJugador("j7", "No Seleccionado Uno", "RIV-00000107"),
    makeJugador("j8", "Propio Publicado", "RIV-00000108", {
      esCedido: false,
      publicadoGlobal: true,
      publicacionPropia: true,
      origenOrganizadorId: "org-1",
      origenNombre: "Club Demo",
      puedePublicar: false,
      puedeRetirar: true,
    }),
    makeJugador("j9", "Alex Cedido", "RIV-00000109", {
      esCedido: true,
      publicadoGlobal: true,
      publicacionPropia: false,
      origenOrganizadorId: "club-origen",
      origenNombre: "Riviera Open",
      puedePublicar: false,
      puedeRetirar: false,
      motivoBloqueo: "Ya publicado en sitio oficial.",
    }),
  ];
}

function enterPublishMode() {
  fireEvent.click(
    screen.getByRole("button", { name: "Seleccionar para publicar" })
  );
}

describe("AccountControlsPanel — Modo Seleccionar para publicar y publicación masiva", () => {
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

  it("1) selecciona 6 elegibles en modo publicar, confirma y publica únicamente esos 6 sin afectar no seleccionados", async () => {
    const initial = makeSyntheticPlayers();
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

    enterPublishMode();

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
    expect(publishBtn).toBeEnabled();
    fireEvent.click(publishBtn);

    const dialog = screen.getByRole("dialog", {
      name: /Publicar en el sitio oficial/i,
    });
    expect(within(dialog).getByText("Carlos Mendez")).toBeInTheDocument();
    expect(within(dialog).getByText("RIV-00000101")).toBeInTheDocument();
    expect(within(dialog).getByText("Hector Navarro")).toBeInTheDocument();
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

    const calledIds =
      mockedControls.updateJugadorAdminControlsForOrganizer.mock.calls.map(
        (c) => c[1]
      );
    expect(calledIds).toEqual(["j1", "j2", "j3", "j4", "j5", "j6"]);
    expect(calledIds).not.toContain("j7");
    expect(calledIds).not.toContain("j8");
    expect(calledIds).not.toContain("j9");
    expect(
      mockedControls.bulkUpdateJugadoresAdminControlsForOrganizer
    ).not.toHaveBeenCalled();

    expect(
      screen.getByText(/6 publicados · 0 omitidos · 0 fallidos/i)
    ).toBeInTheDocument();
  });

  it("2) bloquea en modo publicar a un jugador propio ya publicado y a un cedido publicado por otro club, Seleccionar visibles los omite, el lote envía solo elegibles y ambos siguen disponibles para otorgar acceso", async () => {
    const initial = makeSyntheticPlayers();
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
      expect(screen.getByText("Propio Publicado")).toBeInTheDocument();
    });

    // Primero verificar que en modo acceso (por defecto) ambos publicados SÍ se pueden seleccionar para otorgar acceso
    const ownAccessCheck = screen.getByLabelText("Seleccionar Propio Publicado");
    const cededAccessCheck = screen.getByLabelText("Seleccionar Alex Cedido");
    expect(ownAccessCheck).toBeEnabled();
    expect(cededAccessCheck).toBeEnabled();
    fireEvent.click(ownAccessCheck);
    fireEvent.click(cededAccessCheck);
    expect(
      screen.getByRole("button", { name: "Otorgar acceso (2)" })
    ).toBeEnabled();

    // Cambiar a modo «Seleccionar para publicar»
    enterPublishMode();

    // Ambos publicados quedan con la casilla izquierda deshabilitada y muestran «Ya publicado» + club de origen junto al nombre
    const ownPublishCheck = screen.getByLabelText("Seleccionar Propio Publicado");
    const cededPublishCheck = screen.getByLabelText("Seleccionar Alex Cedido");
    expect(ownPublishCheck).toBeDisabled();
    expect(ownPublishCheck).not.toBeChecked();
    expect(cededPublishCheck).toBeDisabled();
    expect(cededPublishCheck).not.toBeChecked();

    expect(screen.getByText("Ya publicado · Club Demo")).toBeInTheDocument();
    expect(screen.getByText("Ya publicado · Riviera Open")).toBeInTheDocument();

    // Seleccionar visibles debe contar únicamente los 7 elegibles (omite j8 y j9)
    const selectVisibleToggle = screen.getByLabelText(/Seleccionar visibles \(0\/7\)/i);
    fireEvent.click(selectVisibleToggle);

    expect(
      screen.getByLabelText(/Seleccionar visibles \(7\/7\)/i)
    ).toBeChecked();
    expect(ownPublishCheck).not.toBeChecked();
    expect(cededPublishCheck).not.toBeChecked();

    const publishBtn = screen.getByRole("button", {
      name: "Publicar seleccionados en el sitio (7)",
    });
    expect(publishBtn).toBeEnabled();
    fireEvent.click(publishBtn);

    const dialog = screen.getByRole("dialog", {
      name: /Publicar en el sitio oficial/i,
    });
    expect(
      within(dialog).queryByText("Propio Publicado")
    ).not.toBeInTheDocument();
    expect(within(dialog).queryByText("Alex Cedido")).not.toBeInTheDocument();

    fireEvent.click(
      within(dialog).getByRole("button", {
        name: "Publicar en el sitio oficial (7)",
      })
    );

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });

    const calledIds =
      mockedControls.updateJugadorAdminControlsForOrganizer.mock.calls.map(
        (c) => c[1]
      );
    expect(calledIds).toEqual(["j1", "j2", "j3", "j4", "j5", "j6", "j7"]);
    expect(calledIds).not.toContain("j8");
    expect(calledIds).not.toContain("j9");

    // Volver al modo de acceso: la selección de acceso de los 2 publicados sigue intacta e independiente
    fireEvent.click(
      screen.getByRole("button", { name: "Seleccionar para otorgar acceso" })
    );
    expect(
      screen.getByRole("button", { name: "Otorgar acceso (2)" })
    ).toBeEnabled();
  });

  it("3) mantiene jugadores seleccionados fuera del filtro visible en la confirmación", async () => {
    mockedControls.listJugadoresForAdmin.mockResolvedValue(
      makeSyntheticPlayers()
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

    enterPublishMode();

    fireEvent.click(screen.getByLabelText("Seleccionar Carlos Mendez"));
    fireEvent.click(screen.getByLabelText("Seleccionar Hector Navarro"));

    fireEvent.change(screen.getByLabelText("Buscar jugador"), {
      target: { value: "Hector" },
    });

    expect(screen.queryByText("Carlos Mendez")).not.toBeInTheDocument();
    const publishBtn = screen.getByRole("button", {
      name: "Publicar seleccionados en el sitio (2)",
    });
    fireEvent.click(publishBtn);

    const dialog = screen.getByRole("dialog", {
      name: /Publicar en el sitio oficial/i,
    });
    expect(within(dialog).getByText("Carlos Mendez")).toBeInTheDocument();
    expect(within(dialog).getByText("Fuera del filtro")).toBeInTheDocument();
    expect(within(dialog).getByText("Hector Navarro")).toBeInTheDocument();
  });

  it("4) si un jugador se publica mediante la casilla derecha mientras está seleccionado, se retira automáticamente de la selección al actualizar el directorio", async () => {
    const initial = makeSyntheticPlayers();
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
                origenOrganizadorId: "org-1",
                origenNombre: "Club Demo",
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
          origenNombre: "Club Demo",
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

    enterPublishMode();

    fireEvent.click(screen.getByLabelText("Seleccionar Carlos Mendez"));
    fireEvent.click(screen.getByLabelText("Seleccionar Diego Morales"));
    expect(
      screen.getByRole("button", {
        name: "Publicar seleccionados en el sitio (2)",
      })
    ).toBeInTheDocument();

    // Publicar a Carlos Mendez desde la casilla derecha «Sitio oficial»
    fireEvent.click(
      screen.getByLabelText("Publicar a Carlos Mendez en el sitio oficial")
    );

    await waitFor(() => {
      expect(
        screen.getByRole("button", {
          name: "Publicar seleccionados en el sitio (1)",
        })
      ).toBeInTheDocument();
    });
    expect(screen.getByLabelText("Seleccionar Carlos Mendez")).toBeDisabled();
    expect(screen.getByLabelText("Seleccionar Carlos Mendez")).not.toBeChecked();
    expect(screen.getByLabelText("Seleccionar Diego Morales")).toBeChecked();
  });

  it("5) si el estado cambia después de abrir la confirmación y la RPC devuelve ya_publicado, respeta la validación y muestra «Ya publicado»", async () => {
    const initial = makeSyntheticPlayers();
    let carlosAlreadyPublished = false;

    mockedControls.listJugadoresForAdmin.mockImplementation(async () =>
      initial.map((j) =>
        j.id === "j1" && carlosAlreadyPublished
          ? {
              ...j,
              visible_publico: true,
              publicacion: {
                ...j.publicacion,
                publicadoGlobal: true,
                publicacionPropia: false,
                origenOrganizadorId: "otro-club",
                origenNombre: "Hack Pádel",
                puedePublicar: false,
                puedeRetirar: false,
              },
            }
          : j
      )
    );

    mockedControls.updateJugadorAdminControlsForOrganizer.mockImplementation(
      async (_orgId, jugadorId) => {
        if (jugadorId === "j1") {
          carlosAlreadyPublished = true;
          return {
            ok: true,
            code: "ya_publicado",
            publicado: true,
            perfilPublicadoId: "j1",
            origenNombre: "Hack Pádel",
            organizadorPublicadoId: "otro-club",
          };
        }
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

    enterPublishMode();
    fireEvent.click(screen.getByLabelText("Seleccionar Carlos Mendez"));
    fireEvent.click(screen.getByLabelText("Seleccionar Diego Morales"));

    fireEvent.click(
      screen.getByRole("button", {
        name: "Publicar seleccionados en el sitio (2)",
      })
    );

    const dialog = screen.getByRole("dialog", {
      name: /Publicar en el sitio oficial/i,
    });
    fireEvent.click(
      within(dialog).getByRole("button", {
        name: "Publicar en el sitio oficial (2)",
      })
    );

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });

    const statusBanner = screen.getByRole("status");
    expect(
      within(statusBanner).getByText(/1 publicado · 1 omitido · 0 fallidos/i)
    ).toBeInTheDocument();
    expect(
      within(statusBanner).getByText(/Ya publicado · Hack Pádel/i)
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Seleccionar Carlos Mendez")).toBeDisabled();
  });

  it("6) simula fallo en un jugador: refleja éxitos, muestra motivo y mantiene seleccionado solo al fallido reintentable", async () => {
    const initial = makeSyntheticPlayers();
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
          throw new Error("Tiempo de espera agotado al conectar con Supabase");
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
      expect(screen.getByText("Diego Morales")).toBeInTheDocument();
    });

    enterPublishMode();
    fireEvent.click(screen.getByLabelText("Seleccionar Carlos Mendez"));
    fireEvent.click(screen.getByLabelText("Seleccionar Diego Morales"));

    fireEvent.click(
      screen.getByRole("button", {
        name: "Publicar seleccionados en el sitio (2)",
      })
    );
    const dialog = screen.getByRole("dialog", {
      name: /Publicar en el sitio oficial/i,
    });
    fireEvent.click(
      within(dialog).getByRole("button", {
        name: "Publicar en el sitio oficial (2)",
      })
    );

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });

    expect(
      screen.getByText(/1 publicado · 0 omitidos · 1 fallido/i)
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Tiempo de espera agotado al conectar con Supabase/i)
    ).toBeInTheDocument();

    expect(
      screen.getByRole("button", {
        name: "Publicar seleccionados en el sitio (1)",
      })
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Seleccionar Diego Morales")).toBeChecked();
    expect(screen.getByLabelText("Seleccionar Carlos Mendez")).not.toBeChecked();
  });

  it("7) cancelar la confirmación no envía ninguna actualización", async () => {
    mockedControls.listJugadoresForAdmin.mockResolvedValue(
      makeSyntheticPlayers()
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

    enterPublishMode();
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
