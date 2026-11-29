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
    officialPlayerKey: null,
    esCedido: false,
    publicadoGlobal: false,
    publicacionPropia: false,
    perfilPublicadoId: null,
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
    categoria: "5ta_fuerza",
    estado,
    visible_publico: publicacion.publicadoGlobal,
    suma_ranking: true,
    puntos_totales: 120,
    created_at: "2026-01-01T00:00:00Z",
    publicacion,
  };
}

function makeCaptureScenarioPlayers(): AdminJugadorRow[] {
  return [
    makeJugador("j-alan", "Alan Ortega", "RIV-00000582", {
      officialPlayerKey: "key-alan",
      publicadoGlobal: false,
      publicacionPropia: false,
      puedePublicar: true,
      puedeRetirar: false,
    }),
    makeJugador("j-alberto", "Alberto Diaz", "RIV-00000632", {
      officialPlayerKey: "key-alberto",
      publicadoGlobal: true,
      publicacionPropia: true,
      perfilPublicadoId: "j-alberto",
      origenOrganizadorId: null,
      origenNombre: null,
      puedePublicar: false,
      puedeRetirar: true,
    }),
    makeJugador("j-aldo", "Aldo Quintero", "RIV-00000350", {
      officialPlayerKey: "key-aldo",
      esCedido: true,
      publicadoGlobal: true,
      publicacionPropia: false,
      perfilPublicadoId: "origin-aldo",
      origenOrganizadorId: "org-riviera-open",
      origenNombre: "Riviera Open",
      puedePublicar: false,
      puedeRetirar: false,
      motivoBloqueo: "Ya publicado en sitio oficial.",
    }),
    makeJugador("j-alejandro-m", "Alejandro M", "RIV-00000305", {
      officialPlayerKey: "key-alejandro-m",
      publicadoGlobal: true,
      publicacionPropia: true,
      perfilPublicadoId: "j-alejandro-m",
      origenOrganizadorId: null,
      origenNombre: null,
      puedePublicar: false,
      puedeRetirar: true,
    }),
    makeJugador("j-alejandro-mooire", "Alejandro Mooire", "RIV-00000353", {
      officialPlayerKey: "key-alejandro-mooire",
      esCedido: true,
      publicadoGlobal: true,
      publicacionPropia: false,
      perfilPublicadoId: "origin-mooire",
      origenOrganizadorId: "org-riviera-open",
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

describe("AccountControlsPanel — Publicar y Quitar del sitio oficial", () => {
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

  it("1) caso de aceptación de la captura: 3 publicados seleccionados (uno cedido) + 1 publicado sin seleccionar; cancelar conserva todo, confirmar retira solo los 3 y permite volver a publicar", async () => {
    const base = makeCaptureScenarioPlayers();
    const publishedTargetIds = new Set<string>([
      "j-alberto",
      "origin-aldo",
      "j-alejandro-m",
      "origin-mooire",
    ]);

    mockedControls.listJugadoresForAdmin.mockImplementation(async () =>
      base.map((j) => {
        const targetId = j.publicacion.esCedido
          ? j.publicacion.perfilPublicadoId ?? j.id
          : j.id;
        const isPub = publishedTargetIds.has(targetId);
        return {
          ...j,
          visible_publico: isPub,
          publicacion: {
            ...j.publicacion,
            publicadoGlobal: isPub,
            publicacionPropia: !j.publicacion.esCedido && isPub,
            perfilPublicadoId: isPub ? targetId : null,
            puedePublicar: !isPub,
            puedeRetirar: !j.publicacion.esCedido && isPub,
            motivoBloqueo:
              j.publicacion.esCedido && isPub
                ? "Ya publicado en sitio oficial."
                : null,
          },
        };
      })
    );

    mockedControls.updateJugadorAdminControlsForOrganizer.mockImplementation(
      async (orgId, jugadorId, patch) => {
        if (patch.visible_publico === false) {
          publishedTargetIds.delete(jugadorId);
          return {
            ok: true,
            code: "retirado",
            publicado: false,
            perfilPublicadoId: null,
            origenNombre: null,
            organizadorPublicadoId: orgId,
          };
        }
        publishedTargetIds.add(jugadorId);
        return {
          ok: true,
          code: "publicado",
          publicado: true,
          perfilPublicadoId: jugadorId,
          origenNombre: null,
          organizadorPublicadoId: orgId,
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
      expect(screen.getByText("Aldo Quintero")).toBeInTheDocument();
    });

    enterPublishMode();

    // Ningún jugador seleccionado -> ocultar acciones masivas de publicación
    expect(
      screen.queryByRole("button", { name: /Quitar del sitio oficial/i })
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Publicar en sitio oficial/i })
    ).not.toBeInTheDocument();

    // Indicador derecho de Aldo (cedido) está bloqueado, pero checkbox izquierdo está habilitado
    expect(screen.getByLabelText("Sitio oficial de Aldo Quintero")).toBeDisabled();
    expect(screen.getByLabelText("Seleccionar Aldo Quintero")).toBeEnabled();

    // Seleccionar Alberto Diaz, Aldo Quintero y Alejandro M (dejar Alejandro Mooire sin seleccionar)
    fireEvent.click(screen.getByLabelText("Seleccionar Alberto Diaz"));
    fireEvent.click(screen.getByLabelText("Seleccionar Aldo Quintero"));
    fireEvent.click(screen.getByLabelText("Seleccionar Alejandro M"));

    const unpublishBtn = screen.getByRole("button", {
      name: "Quitar del sitio oficial (3)",
    });
    expect(unpublishBtn).toBeEnabled();
    expect(
      screen.queryByRole("button", { name: /Publicar en sitio oficial/i })
    ).not.toBeInTheDocument();

    // Abrir diálogo y cancelar: conserva las 4 publicaciones
    fireEvent.click(unpublishBtn);
    const cancelDialog = screen.getByRole("dialog", {
      name: /Quitar del sitio oficial/i,
    });
    expect(
      within(cancelDialog).getByText(
        /Estos jugadores dejarán de aparecer en el directorio del sitio oficial\. Conservarán su cuenta, acceso, puntos, ranking e historial\./i
      )
    ).toBeInTheDocument();
    expect(within(cancelDialog).getByText("Alberto Diaz")).toBeInTheDocument();
    expect(within(cancelDialog).getByText("Aldo Quintero")).toBeInTheDocument();
    expect(within(cancelDialog).getByText("Alejandro M")).toBeInTheDocument();
    expect(
      within(cancelDialog).queryByText("Alejandro Mooire")
    ).not.toBeInTheDocument();

    fireEvent.click(within(cancelDialog).getByRole("button", { name: "Cancelar" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(
      mockedControls.updateJugadorAdminControlsForOrganizer
    ).not.toHaveBeenCalled();

    // Reabrir y confirmar: retira únicamente los 3 seleccionados (Aldo por identidad en Riviera Open)
    fireEvent.click(unpublishBtn);
    const confirmDialog = screen.getByRole("dialog", {
      name: /Quitar del sitio oficial/i,
    });
    fireEvent.click(
      within(confirmDialog).getByRole("button", {
        name: "Quitar del sitio oficial",
      })
    );

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });

    expect(
      mockedControls.updateJugadorAdminControlsForOrganizer
    ).toHaveBeenCalledTimes(3);
    expect(
      mockedControls.updateJugadorAdminControlsForOrganizer
    ).toHaveBeenNthCalledWith(1, "org-1", "j-alberto", {
      visible_publico: false,
    });
    expect(
      mockedControls.updateJugadorAdminControlsForOrganizer
    ).toHaveBeenNthCalledWith(2, "org-riviera-open", "origin-aldo", {
      visible_publico: false,
    });
    expect(
      mockedControls.updateJugadorAdminControlsForOrganizer
    ).toHaveBeenNthCalledWith(3, "org-1", "j-alejandro-m", {
      visible_publico: false,
    });

    // Alejandro Mooire sigue publicado; los 3 retirados ya no lo están
    expect(publishedTargetIds.has("origin-mooire")).toBe(true);
    expect(publishedTargetIds.size).toBe(1);
    expect(
      screen.getByText(/3 retirados · 0 ya fuera · 0 fallidos/i)
    ).toBeInTheDocument();

    // Volver a publicar a Alberto Diaz después de haberlo retirado
    fireEvent.click(screen.getByLabelText("Seleccionar Alberto Diaz"));
    const republishBtn = screen.getByRole("button", {
      name: "Publicar en sitio oficial (1)",
    });
    expect(republishBtn).toBeEnabled();
    fireEvent.click(republishBtn);

    const republishDialog = screen.getByRole("dialog", {
      name: /Publicar en el sitio oficial/i,
    });
    fireEvent.click(
      within(republishDialog).getByRole("button", {
        name: "Publicar en el sitio oficial (1)",
      })
    );

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    expect(publishedTargetIds.has("j-alberto")).toBe(true);
  });

  it("2) selección mixta muestra ambos botones con su contador y mantiene independiente el modo otorgar acceso", async () => {
    mockedControls.listJugadoresForAdmin.mockResolvedValue(
      makeCaptureScenarioPlayers()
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
      expect(screen.getByText("Alan Ortega")).toBeInTheDocument();
    });

    // Seleccionar 1 jugador en modo otorgar acceso
    fireEvent.click(screen.getByLabelText("Seleccionar Alejandro Mooire"));
    expect(
      screen.getByRole("button", { name: "Otorgar acceso (1)" })
    ).toBeEnabled();

    // Pasar a modo publicación: selección independiente (vacía)
    enterPublishMode();
    expect(
      screen.queryByRole("button", { name: /Publicar en sitio oficial/i })
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Quitar del sitio oficial/i })
    ).not.toBeInTheDocument();

    // Marcar 1 pendiente (Alan Ortega) y 2 publicados (Alberto Diaz, Aldo Quintero)
    fireEvent.click(screen.getByLabelText("Seleccionar Alan Ortega"));
    fireEvent.click(screen.getByLabelText("Seleccionar Alberto Diaz"));
    fireEvent.click(screen.getByLabelText("Seleccionar Aldo Quintero"));

    expect(
      screen.getByRole("button", { name: "Publicar en sitio oficial (1)" })
    ).toBeEnabled();
    expect(
      screen.getByRole("button", { name: "Quitar del sitio oficial (2)" })
    ).toBeEnabled();

    // Volver al modo otorgar acceso: su selección de 1 jugador sigue intacta
    fireEvent.click(
      screen.getByRole("button", { name: "Seleccionar para otorgar acceso" })
    );
    expect(
      screen.getByRole("button", { name: "Otorgar acceso (1)" })
    ).toBeEnabled();
  });

  it("3) deduplica filas de la misma identidad oficial para contarlas y procesarlas una sola vez", async () => {
    const duplicatedIdentityRows: AdminJugadorRow[] = [
      makeJugador("row-1", "Aldo Quintero", "RIV-00000350", {
        officialPlayerKey: "key-aldo-same",
        esCedido: true,
        publicadoGlobal: true,
        perfilPublicadoId: "origin-aldo",
        origenOrganizadorId: "org-riviera-open",
        origenNombre: "Riviera Open",
        puedePublicar: false,
        puedeRetirar: false,
      }),
      makeJugador("row-2", "Aldo Quintero (Clon)", "RIV-00000350", {
        officialPlayerKey: "key-aldo-same",
        esCedido: true,
        publicadoGlobal: true,
        perfilPublicadoId: "origin-aldo",
        origenOrganizadorId: "org-riviera-open",
        origenNombre: "Riviera Open",
        puedePublicar: false,
        puedeRetirar: false,
      }),
    ];

    mockedControls.listJugadoresForAdmin.mockResolvedValue(
      duplicatedIdentityRows
    );
    mockedControls.updateJugadorAdminControlsForOrganizer.mockResolvedValue({
      ok: true,
      code: "retirado",
      publicado: false,
      perfilPublicadoId: null,
      origenNombre: null,
      organizadorPublicadoId: "org-riviera-open",
    });

    render(
      <AccountControlsPanel
        organizadorId="org-1"
        accountLabel="Club Demo"
        layout="page"
        sectionFilter="jugadores"
      />
    );

    await waitFor(() => {
      expect(screen.getByText("Aldo Quintero (Clon)")).toBeInTheDocument();
    });

    enterPublishMode();
    fireEvent.click(screen.getByLabelText("Seleccionar Aldo Quintero"));
    fireEvent.click(screen.getByLabelText("Seleccionar Aldo Quintero (Clon)"));

    // Se cuenta una sola identidad
    const btn = screen.getByRole("button", {
      name: "Quitar del sitio oficial (1)",
    });
    fireEvent.click(btn);

    const dialog = screen.getByRole("dialog", {
      name: /Quitar del sitio oficial/i,
    });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Quitar del sitio oficial" })
    );

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    expect(
      mockedControls.updateJugadorAdminControlsForOrganizer
    ).toHaveBeenCalledTimes(1);
  });

  it("4) si otro admin ya retiró al jugador (sin_cambio), reconoce que ya quedó fuera; si falla uno del lote, conserva su selección para reintentar", async () => {
    const base = makeCaptureScenarioPlayers();
    const publishedTargetIds = new Set<string>([
      "j-alberto",
      "origin-aldo",
      "j-alejandro-m",
      "origin-mooire",
    ]);

    mockedControls.listJugadoresForAdmin.mockImplementation(async () =>
      base.map((j) => {
        const targetId = j.publicacion.esCedido
          ? j.publicacion.perfilPublicadoId ?? j.id
          : j.id;
        const isPub = publishedTargetIds.has(targetId);
        return {
          ...j,
          visible_publico: isPub,
          publicacion: {
            ...j.publicacion,
            publicadoGlobal: isPub,
            publicacionPropia: !j.publicacion.esCedido && isPub,
            perfilPublicadoId: isPub ? targetId : null,
            puedePublicar: !isPub,
            puedeRetirar: !j.publicacion.esCedido && isPub,
          },
        };
      })
    );

    mockedControls.updateJugadorAdminControlsForOrganizer.mockImplementation(
      async (_orgId, jugadorId) => {
        if (jugadorId === "j-alberto") {
          publishedTargetIds.delete("j-alberto");
          return {
            ok: true,
            code: "sin_cambio",
            publicado: false,
            perfilPublicadoId: null,
            origenNombre: null,
            organizadorPublicadoId: null,
          };
        }
        if (jugadorId === "origin-aldo") {
          throw new Error("Error temporal de red al retirar identidad");
        }
        publishedTargetIds.delete(jugadorId);
        return {
          ok: true,
          code: "retirado",
          publicado: false,
          perfilPublicadoId: null,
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
      expect(screen.getByText("Aldo Quintero")).toBeInTheDocument();
    });

    enterPublishMode();
    fireEvent.click(screen.getByLabelText("Seleccionar Alberto Diaz"));
    fireEvent.click(screen.getByLabelText("Seleccionar Aldo Quintero"));
    fireEvent.click(screen.getByLabelText("Seleccionar Alejandro M"));

    fireEvent.click(
      screen.getByRole("button", { name: "Quitar del sitio oficial (3)" })
    );
    const dialog = screen.getByRole("dialog", {
      name: /Quitar del sitio oficial/i,
    });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Quitar del sitio oficial" })
    );

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });

    expect(
      screen.getByText(/1 retirado · 1 ya fuera · 1 fallido/i)
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Ya estaba fuera del sitio oficial/i)
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Error temporal de red al retirar identidad/i)
    ).toBeInTheDocument();

    // Solo queda seleccionado Aldo Quintero para reintentar
    expect(
      screen.getByRole("button", { name: "Quitar del sitio oficial (1)" })
    ).toBeEnabled();
    expect(screen.getByLabelText("Seleccionar Aldo Quintero")).toBeChecked();
    expect(screen.getByLabelText("Seleccionar Alberto Diaz")).not.toBeChecked();
    expect(screen.getByLabelText("Seleccionar Alejandro M")).not.toBeChecked();
  });
});
