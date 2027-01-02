import React from "react";
import "@testing-library/jest-dom";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { RivieraCamExperience } from "./RivieraCamExperience";
import { AdminRivieraCamPanel } from "../admin/AdminRivieraCamPanel";

const mockLoadCatalog = jest.fn();
const mockLoadCoverageDetail = jest.fn();
const mockAdminListCamClubs = jest.fn();
const mockAdminListCourtRows = jest.fn();
const mockAdminSetClubLogo = jest.fn();
const mockAdminListConnectors = jest.fn();
const mockUploadLogo = jest.fn();

jest.mock("../../lib/rivieracam/catalog", () => ({
  loadRivieraCamCatalog: (...args: unknown[]) => mockLoadCatalog(...args),
  loadCoverageDetail: (...args: unknown[]) => mockLoadCoverageDetail(...args),
  requestPlaybackAt: jest.fn(),
  resolvePlayableVideoUrl: jest.fn(),
}));

jest.mock("../../lib/rivieracam/adminCamerasApi", () => ({
  adminListCamClubs: (...args: unknown[]) => mockAdminListCamClubs(...args),
  adminListCourtRows: (...args: unknown[]) => mockAdminListCourtRows(...args),
  adminSetClubLogo: (...args: unknown[]) => mockAdminSetClubLogo(...args),
  adminListConnectors: (...args: unknown[]) => mockAdminListConnectors(...args),
  adminIssueConnector: jest.fn(),
  adminRevokeConnector: jest.fn(),
  adminEnqueueTestClip: jest.fn(),
  buildClubConnectorSourceRef: jest.fn(
    (input: { connectorId: string; alias: string; channel: number }) =>
      `connector:${input.connectorId}|alias:${input.alias}|ch:${input.channel}`
  ),
  parseClubConnectorSourceRef: jest.requireActual(
    "../../lib/rivieracam/adminCamerasApi"
  ).parseClubConnectorSourceRef,
  adminUpsertCourt: jest.fn(),
  adminLinkCamera: jest.fn(),
  adminUpdateCameraSource: jest.fn(),
  adminGetPreview: jest.fn(),
  adminSetSignalState: jest.fn(),
  adminConfirmAndPublish: jest.fn(),
  adminDeactivateAssignment: jest.fn(),
  adminReassignCamera: jest.fn(),
}));

jest.mock("../../lib/rivieracam/uploadClubLogo", () => ({
  validateRivieraCamLogoFile: jest.fn(),
  uploadRivieraCamClubLogo: (...args: unknown[]) => mockUploadLogo(...args),
  removeRivieraCamClubLogoFiles: jest.fn().mockResolvedValue(undefined),
}));

jest.mock("../../lib/rivieracam/clubVisuals", () => ({
  resolveOfficialClubLogoUrl: (clubId: string) =>
    clubId === "club-hack"
      ? "/official-hackpadel.png"
      : "/official-padelito.png",
}));

describe("RivieraCamExperience & AdminRivieraCamPanel — visual & functional parity", () => {
  const createObjectURL = jest.fn(() => "blob:preview-new-logo");
  const revokeObjectURL = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
    window.history.replaceState({}, "", "/rivieracam");
    createObjectURL.mockReturnValue("blob:preview-new-logo");
    Object.defineProperty(window, "matchMedia", {
      writable: true,
      value: jest.fn().mockImplementation((query: string) => ({
        matches: query.includes("prefers-reduced-motion"),
        media: query,
        addEventListener: jest.fn(),
        removeEventListener: jest.fn(),
      })),
    });
    Object.defineProperty(URL, "createObjectURL", {
      writable: true,
      value: createObjectURL,
    });
    Object.defineProperty(URL, "revokeObjectURL", {
      writable: true,
      value: revokeObjectURL,
    });
    mockLoadCoverageDetail.mockResolvedValue({
      segments: [],
      status: "pending",
    });
    mockAdminListConnectors.mockResolvedValue([]);
  });

  it("muestra escena decorativa aria-hidden, ambos clubes con logos completos y abre la «Cancha 1» correcta al cambiar de club", async () => {
    mockLoadCatalog.mockResolvedValue({
      status: "ok",
      clubs: [
        {
          id: "club-hack",
          name: "Hackpadel",
          timeZone: "America/Mexico_City",
          logoUrl: "/hackpadel-horizontal.png",
          photoUrl: null,
          courtCount: 1,
          cameraCount: 0,
          courts: [
            { id: "court-hack-1", name: "Cancha 1", photoUrl: null, cameras: [] },
          ],
        },
        {
          id: "club-padelito",
          name: "Padelito Warehouse",
          timeZone: "America/Mexico_City",
          logoUrl: "/padelito-square.png",
          photoUrl: null,
          courtCount: 1,
          cameraCount: 0,
          courts: [
            {
              id: "court-padelito-1",
              name: "Cancha 1",
              photoUrl: null,
              cameras: [],
            },
          ],
        },
      ],
    });

    render(
      <RivieraCamExperience playerName="Nevyl" onLogout={jest.fn()} />
    );

    expect(await screen.findByText("Hackpadel")).toBeInTheDocument();
    expect(await screen.findByText("Padelito Warehouse")).toBeInTheDocument();

    // Escena arquitectónica decorativa
    const scene = screen.getByText("", { selector: ".rcam-scene" });
    expect(scene).toHaveAttribute("aria-hidden", "true");

    // Ambos logos dentro del marco compartido .rcam-logo-frame
    const logoImgs = screen.getAllByRole("button", { name: /Hackpadel|Padelito Warehouse/i })
      .map((club) => within(club).getByAltText(""));
    expect(logoImgs).toHaveLength(2);
    logoImgs.forEach((logo) => expect(logo).toHaveClass("rcam-logo-frame__img"));
    expect(logoImgs[0]).toHaveAttribute("src", "/hackpadel-horizontal.png");
    expect(logoImgs[1]).toHaveAttribute("src", "/padelito-square.png");

    // Entrar a Hackpadel y seleccionar su Cancha 1 (sin cámara, sigue seleccionable)
    fireEvent.click(screen.getByRole("button", { name: /Hackpadel/i }));
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Cancha 1/i })).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole("button", { name: /Cancha 1/i }));
    await waitFor(() => {
      expect(
        screen.getByText(/grabaciones de esta cancha estarán disponibles/i)
      ).toBeInTheDocument();
    });
    expect(mockLoadCoverageDetail).not.toHaveBeenCalled();

    // Volver a canchas → ← Clubes → entrar a Padelito Warehouse → abrir su Cancha 1
    fireEvent.click(screen.getByRole("button", { name: "← Volver a canchas" }));
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "← Clubes" })).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole("button", { name: "← Clubes" }));
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Padelito Warehouse/i })).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole("button", { name: /Padelito Warehouse/i }));
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Cancha 1/i })).toBeInTheDocument();
    });
    expect(screen.getByRole("button", { name: "Regresar a clubes" })).toBeInTheDocument();
    expect(screen.getByText(/Próximamente/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Cancha 1/i }));
    await waitFor(() => {
      expect(
        screen.getByText(/grabaciones de esta cancha estarán disponibles/i)
      ).toBeInTheDocument();
    });
    expect(screen.getByRole("button", { name: "Regresar a canchas" })).toBeInTheDocument();
  });

  it("muestra copy editorial Home, Riviera ID Pass con foto, comunidad activa y diferencia sedes En línea vs Próximamente", async () => {
    mockLoadCatalog.mockResolvedValue({
      status: "ok",
      clubs: [
        {
          id: "club-hack",
          name: "Hackpadel",
          timeZone: "America/Mexico_City",
          logoUrl: "/hackpadel-horizontal.png",
          photoUrl: null,
          courtCount: 1,
          cameraCount: 0,
          courts: [
            { id: "court-hack-1", name: "Cancha 1", photoUrl: null, cameras: [] },
          ],
        },
        {
          id: "club-padelito",
          name: "Padelito Warehouse",
          timeZone: "America/Mexico_City",
          logoUrl: "/padelito-square.png",
          photoUrl: null,
          courtCount: 1,
          cameraCount: 1,
          courts: [
            {
              id: "court-padelito-1",
              name: "Cancha 1",
              photoUrl: null,
              cameras: [
                {
                  id: "cam-1",
                  assignmentId: "asg-1",
                  name: "Fondo derecho",
                  angleLabel: "Fondo derecho",
                  isPrimary: true,
                  offersLive: true,
                  offersDvr: true,
                },
              ],
            },
          ],
        },
      ],
    });

    render(
      <RivieraCamExperience
        playerName="Nevyl López"
        playerPass={{
          jugadorId: "jug-1",
          rivieraId: "RIV-00000011",
          fullName: "Nevyl López",
          handle: "Nevyl",
          photoUrl: "https://giswxhmjgjepoobdoljb.supabase.co/storage/v1/nevyl.jpg",
          category: "5ta_fuerza",
          clubName: "Padelito Warehouse",
          rating: 3.58,
          clipsCount: 5,
          matchesCount: 18,
        }}
        communityPlayers={[
          {
            id: "c1",
            name: "Carlos",
            photoUrl: "https://giswxhmjgjepoobdoljb.supabase.co/storage/v1/c1.jpg",
          },
          {
            id: "c2",
            name: "Omar",
            photoUrl: "https://giswxhmjgjepoobdoljb.supabase.co/storage/v1/c2.jpg",
          },
        ]}
        onLogout={jest.fn()}
      />
    );

    await waitFor(() => {
      expect(
        screen.getByRole("heading", { name: "Revive tus mejores jugadas." })
      ).toBeInTheDocument();
    });

    expect(
      screen.getByText(/SISTEMA EXCLUSIVO · JUGADORES RIVIERA OPEN/i)
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Exclusivo para jugadores activos en Riviera Open/i)
    ).toBeInTheDocument();

    const passAside = screen.getByRole("complementary", {
      name: /Riviera ID Pass/i,
    });
    expect(within(passAside).getByAltText("Nevyl López")).toHaveAttribute(
      "src",
      "https://giswxhmjgjepoobdoljb.supabase.co/storage/v1/nevyl.jpg"
    );
    expect(within(passAside).getAllByText(/RIVIERA ID VERIFICADO/i).length).toBeGreaterThan(0);
    expect(within(passAside).getByText(/5ta Fuerza · Padelito Warehouse/i)).toBeInTheDocument();
    expect(within(passAside).getByText(/18 partidos · 5 clips/i)).toBeInTheDocument();
    expect(within(passAside).queryByText(/@/)).not.toBeInTheDocument();

    const hackCard = screen.getByRole("button", { name: /Hackpadel/i });
    const padelitoCard = screen.getByRole("button", { name: /Padelito Warehouse/i });
    expect(within(hackCard).getByText(/Próximamente · 1 cancha/i)).toBeInTheDocument();
    expect(within(hackCard).queryByText(/^Entrar$/i)).not.toBeInTheDocument();
    expect(within(padelitoCard).getByText(/En línea · 1 cancha HD/i)).toBeInTheDocument();
    expect(within(padelitoCard).getByText(/^Entrar$/i)).toBeInTheDocument();

    // Header profesional sin arroba ni repetición de nombre
    expect(screen.getByText("Riviera Open")).toBeInTheDocument();
    expect(screen.getByText("Replay Studio")).toBeInTheDocument();
    expect(screen.getByRole("status", { name: "Sistema en línea" })).toBeInTheDocument();

    const accountBtn = screen.getByRole("button", { name: /^Nevyl$/i });
    fireEvent.click(accountBtn);
    const menu = screen.getByRole("menu");
    expect(within(menu).getByText("Nevyl López")).toBeInTheDocument();
    expect(within(menu).getByText("RIV-00000011")).toBeInTheDocument();
    expect(within(menu).getByText(/5ta Fuerza · Padelito Warehouse/i)).toBeInTheDocument();
    expect(within(menu).queryByText(/@/)).not.toBeInTheDocument();
    expect(
      within(menu).getByRole("menuitem", { name: /Cerrar sesión/i })
    ).toBeInTheDocument();
  });

  it("ofrece una sola acción para agregar la primera cancha y permite cancelar", async () => {
    mockAdminListCamClubs.mockResolvedValue([{ id: "a", name: "Club A", courtCount: 0 }]);
    mockAdminListCourtRows.mockResolvedValue([]);
    render(<AdminRivieraCamPanel />);

    expect(await screen.findByRole("heading", { name: "Sin canchas" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Agregar cancha" }));
    const dialog = screen.getByRole("dialog", { name: "Agregar cancha" });
    expect(within(dialog).getByRole("button", { name: "Guardar" })).toBeDisabled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancelar" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("resume las señales y fuentes del club sin exponer referencias ni inventar canales", async () => {
    mockAdminListCamClubs.mockResolvedValue([{ id: "a", name: "Club A", courtCount: 2 }]);
    mockAdminListConnectors.mockResolvedValue([
      { id: "local", clubId: "a", name: "Puente central" },
      { id: "otro", clubId: "b", name: "Puente ajeno" },
    ]);
    const camera = {
      name: "Fondo", sourceKind: "club_connector", offersLive: true,
      published: true, signalState: "ok", recordingState: "available",
    };
    mockAdminListCourtRows.mockResolvedValue([
      {
        id: "uno", clubId: "a", name: "Central",
        cameras: [
          { ...camera, assignmentId: "1", sourceRef: "connector:local|alias:privado|ch:0" },
          { ...camera, assignmentId: "2", name: "Lateral", signalState: "no_signal",
            sourceRef: "connector:local|alias:privado" },
          { ...camera, assignmentId: "3", name: "Auxiliar", offersLive: false,
            sourceRef: "connector:otro|alias:privado|ch:2" },
        ],
      },
      { id: "dos", clubId: "a", name: "Norte", cameras: [] },
    ]);
    render(<AdminRivieraCamPanel />);

    const court = within(await screen.findByRole("article", { name: "Central" }));
    expect(await court.findByText("Puente central · Canal 0")).toBeVisible();
    expect(court.getByText("Puente central · Canal sin definir")).toBeVisible();
    expect(court.getByText("Conector sin identificar")).toBeVisible();
    expect(court.queryByText(/privado|Puente ajeno/)).toBeNull();
    expect(court.getByText("En vivo")).toBeVisible();
    expect(court.getByText("Sin señal")).toBeVisible();
    expect(court.getByText("Se recibió video")).toBeVisible();
    expect(court.getAllByRole("button", { name: "Probar señal" })).toHaveLength(3);
    expect(court.getByRole("button", { name: "Vincular cámara" })).toBeVisible();
    expect(screen.getByText("Sin cámara vinculada")).toBeVisible();
    fireEvent.click(court.getAllByRole("button", { name: "Editar" })[0]);
    const editor = within(screen.getByRole("dialog", { name: "Editar asignación" }));
    expect(editor.getByLabelText("Fuente")).toHaveDisplayValue("Conector del club");
    fireEvent.click(editor.getByRole("button", { name: "Cancelar" }));
    expect(mockAdminListCourtRows).toHaveBeenCalledTimes(1);
    expect(mockAdminListConnectors).toHaveBeenCalledTimes(1);
  });

  it("AdminRivieraCamPanel muestra plural correcto (1 cancha / 2 canchas), vista previa en vivo y conserva logo anterior al cancelar", async () => {
    mockAdminListCamClubs.mockResolvedValue([
      {
        id: "club-padelito",
        name: "Padelito Warehouse",
        courtCount: 1,
        logoUrl: "/saved-padelito.png",
      },
      {
        id: "club-hack",
        name: "Hackpadel",
        courtCount: 2,
        logoUrl: null,
      },
    ]);
    mockAdminListCourtRows.mockResolvedValue([
      { id: "c1", clubId: "club-padelito", name: "Cancha 1", cameras: [] },
    ]);

    render(<AdminRivieraCamPanel />);

    expect(await screen.findByRole("option", { name: "Padelito Warehouse · 1 cancha" })).toBeInTheDocument();
    expect(await screen.findByRole("option", { name: "Hackpadel · 2 canchas" })).toBeInTheDocument();

    // Vista previa de tarjeta pública usa .rcam-logo-frame con el logo guardado
    const previewLogo = () => within(
      screen.getByLabelText(/Vista previa de tarjeta pública de/i)
    ).getByAltText("");
    const previewImg = previewLogo();
    expect(previewImg).toHaveClass("rcam-logo-frame__img");
    expect(previewImg).toHaveAttribute("src", "/saved-padelito.png");
    expect(screen.getByRole("button", { name: "Cambiar logo" })).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Usar logo oficial" })
    ).toBeInTheDocument();

    // Elegir archivo actualiza vista previa y muestra Guardar / Cancelar
    const picker = jest.spyOn(HTMLInputElement.prototype, "click");
    let fileInput: unknown;
    try {
      fireEvent.click(screen.getByRole("button", { name: "Cambiar logo" }));
      expect(picker).toHaveBeenCalledTimes(1);
      fileInput = picker.mock.instances[0];
      expect(fileInput).toHaveAttribute("type", "file");
    } finally {
      picker.mockRestore();
    }
    if (!(fileInput instanceof HTMLInputElement)) throw new Error("Falta el selector de logo");
    const fakeFile = new File(["png"], "nuevo.png", { type: "image/png" });
    fireEvent.change(fileInput, { target: { files: [fakeFile] } });

    expect(previewLogo()).toHaveAttribute("src", "blob:preview-new-logo");
    expect(screen.getByRole("button", { name: "Guardar" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Cancelar" })).toBeInTheDocument();

    // Cancelar conserva el logo anterior sin guardar
    fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));
    expect(previewLogo()).toHaveAttribute("src", "/saved-padelito.png");
    expect(mockAdminSetClubLogo).not.toHaveBeenCalled();
  });
});
