import React from "react";
import "@testing-library/jest-dom";
import { act, fireEvent, render, screen } from "@testing-library/react";
import type { TorneoExpressBundle } from "../../../lib/torneoExpress/types";
import {
  buildTEPublicInicioProps,
  TEPublicInicio,
  type TEPublicInicioGrupoItem,
} from "./TEPublicInicio";

const mockResolvePlayerPublicProfiles = jest.fn();
const mockNavigateAppTo = jest.fn();

jest.mock("../../../club-experience", () => ({
  useClubExperience: () => ({ brand: "riviera", isClubBranded: false }),
}));

jest.mock("../../../lib/rivieraJugadores/publicPlayerAvatars", () => ({
  resolvePlayerPublicProfiles: (...args: unknown[]) =>
    mockResolvePlayerPublicProfiles(...args),
}));

jest.mock("../../../lib/appRouting", () => ({
  navigateAppTo: (...args: unknown[]) => mockNavigateAppTo(...args),
}));

function makeGruposSample(): TEPublicInicioGrupoItem[] {
  return [
    {
      id: "g-a",
      nombre: "Grupo A",
      parejas: [
        {
          parejaId: "pair-1",
          display: "Daniel Núñez / Lalo B",
          indexInGroup: 1,
          side: {
            player1: {
              id: "p-daniel",
              nombre: "Daniel Núñez",
              fotoUrl: "https://cdn.example.com/daniel.jpg",
              rating: 2.85,
            },
            player2: {
              id: "p-lalo",
              nombre: "Lalo B",
              fotoUrl: null,
              rating: 3.48,
            },
          },
        },
        {
          parejaId: "pair-2",
          display: "José Pérez / Mario A",
          indexInGroup: 2,
          side: {
            player1: {
              id: "p-jose",
              nombre: "José Pérez",
              fotoUrl: null,
              rating: 3.15,
            },
            player2: {
              id: "p-mario",
              nombre: "Mario A",
              fotoUrl: null,
              rating: null,
            },
          },
        },
      ],
    },
    {
      id: "g-b",
      nombre: "Grupo B",
      parejas: [
        {
          parejaId: "pair-3",
          display: "Nevyl / Eduardo L",
          indexInGroup: 1,
          side: {
            player1: {
              id: "p-nevyl",
              nombre: "Nevyl",
              fotoUrl: null,
              rating: 3.37,
            },
            player2: {
              id: "p-eduardo",
              nombre: "Eduardo L",
              fotoUrl: null,
              rating: 3.13,
            },
          },
        },
      ],
    },
  ];
}

describe("TEPublicInicio — vista previa oficial de Vista para jugadores", () => {
  beforeEach(() => {
    mockResolvePlayerPublicProfiles.mockReset();
    mockResolvePlayerPublicProfiles.mockResolvedValue({});
    mockNavigateAppTo.mockReset();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it("muestra únicamente flyer, cabecera, buscador, grupos y parejas con un solo botón por grupo (sin partidos, tabla ni botones repetidos)", () => {
    render(
      <TEPublicInicio
        torneoId="te-1"
        torneoNombre="Daamn The Last Shot"
        categoria="Suma 9"
        fecha="Jueves 17 dic"
        bannerUrl="https://cdn.example.com/flyer.jpg"
        grupos={makeGruposSample()}
        onCopyLink={jest.fn()}
      />
    );

    const h1 = screen.getByRole("heading", { level: 1 });
    expect(h1).toHaveTextContent("Daamn The Last Shot");
    expect(screen.getByText("Suma 9")).toBeInTheDocument();
    expect(
      screen.getByText("2 grupos · 3 parejas · Jueves 17 dic")
    ).toBeInTheDocument();

    // Cero elementos operativos de partidos o tabla de clasificación
    expect(screen.queryByText(/^VS$/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/CLASIFICACIÓN/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/CANCHA 1/i)).not.toBeInTheDocument();

    // Sin botones en el hero ni botón repetido en cada tarjeta de pareja
    expect(
      screen.queryByRole("button", { name: /Copiar enlace/i })
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: /Ver juegos y tablas/i })
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: /Ir a mi grupo/i })
    ).not.toBeInTheDocument();

    // Sin suma de ratings en el pie de las tarjetas de pareja
    expect(screen.queryByText(/Suma 6\.33/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Suma 6\.50/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Suma 3\.15/i)).not.toBeInTheDocument();

    // Un solo enlace por grupo en el encabezado de cada grupo
    const groupLinks = screen.getAllByRole("link", {
      name: /Ver juegos y tabla/i,
    });
    expect(groupLinks).toHaveLength(2);
    expect(groupLinks[0]).toHaveAttribute(
      "href",
      "/torneo-express/te-1/grupos?grupo=g-a"
    );
    expect(groupLinks[1]).toHaveAttribute(
      "href",
      "/torneo-express/te-1/grupos?grupo=g-b"
    );

    fireEvent.click(groupLinks[1]!);
    expect(mockNavigateAppTo).toHaveBeenCalledWith(
      "/torneo-express/te-1/grupos?grupo=g-b"
    );
  });

  it("abre y cierra el lightbox del flyer con botón táctil Cerrar flyer y omite placeholder si no hay banner", () => {
    const { rerender } = render(
      <TEPublicInicio
        torneoId="te-1"
        torneoNombre="Daamn The Last Shot"
        categoria="Suma 9"
        fecha="Jueves 17 dic"
        bannerUrl="https://cdn.example.com/flyer.jpg"
        grupos={makeGruposSample()}
      />
    );

    const bannerTrigger = screen.getByRole("button", {
      name: /Ampliar flyer de Daamn The Last Shot/i,
    });
    expect(bannerTrigger).toHaveClass("te-banner-stage--public");

    fireEvent.click(bannerTrigger);
    expect(
      screen.getByRole("dialog", { name: /Flyer de Daamn The Last Shot/i })
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Cerrar flyer/i }));
    expect(
      screen.queryByRole("dialog", { name: /Flyer de Daamn The Last Shot/i })
    ).not.toBeInTheDocument();

    rerender(
      <TEPublicInicio
        torneoId="te-1"
        torneoNombre="Daamn The Last Shot"
        categoria="Suma 9"
        fecha="Jueves 17 dic"
        bannerUrl={null}
        grupos={makeGruposSample()}
      />
    );
    expect(
      screen.queryByRole("button", { name: /Ampliar flyer/i })
    ).not.toBeInTheDocument();
  });

  it("filtra sin acentos ni mayúsculas y también por pills de grupo", () => {
    render(
      <TEPublicInicio
        torneoId="te-1"
        torneoNombre="Daamn The Last Shot"
        categoria="Suma 9"
        fecha="Jueves 17 dic"
        grupos={makeGruposSample()}
      />
    );

    const search = screen.getByRole("searchbox", {
      name: /Busca tu nombre o tu pareja/i,
    });
    fireEvent.change(search, { target: { value: "nunez" } });

    expect(screen.getByText("Daniel Núñez")).toBeInTheDocument();
    expect(screen.queryByText("José Pérez")).not.toBeInTheDocument();
    expect(screen.queryByText("Nevyl")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Limpiar búsqueda" }));
    expect(screen.getByText("José Pérez")).toBeInTheDocument();

    fireEvent.change(search, { target: { value: "jose" } });
    expect(screen.getByText("José Pérez")).toBeInTheDocument();
    expect(screen.queryByText("Daniel Núñez")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Limpiar búsqueda" }));
    fireEvent.click(screen.getByRole("button", { name: "Grupo B" }));
    expect(screen.getByRole("heading", { name: "Grupo B" })).toBeInTheDocument();
    expect(
      screen.queryByRole("heading", { name: "Grupo A" })
    ).not.toBeInTheDocument();
  });

  it("renderiza Tarjeta Oficial del Club cuando falta foto o falla tras reintentos", () => {
    jest.useFakeTimers();

    render(
      <TEPublicInicio
        torneoId="te-1"
        torneoNombre="Daamn The Last Shot"
        categoria="Suma 9"
        fecha="Jueves 17 dic"
        grupos={makeGruposSample()}
      />
    );

    // 5 jugadores sin foto inicial (todos excepto Daniel Núñez) muestran club-mark
    expect(screen.getAllByTestId("inicio-portrait-club-mark")).toHaveLength(5);
    const brokenPhoto = screen.getByTestId("inicio-portrait-photo");

    // Agota DEFAULT_MAX_IMAGE_RETRIES = 2 en useRetryableImage
    fireEvent.error(brokenPhoto);
    act(() => {
      jest.advanceTimersByTime(650);
    });
    fireEvent.error(screen.getByTestId("inicio-portrait-photo"));
    act(() => {
      jest.advanceTimersByTime(650);
    });
    fireEvent.error(screen.getByTestId("inicio-portrait-photo"));

    expect(
      screen.queryByTestId("inicio-portrait-photo")
    ).not.toBeInTheDocument();
    expect(screen.getAllByTestId("inicio-portrait-club-mark")).toHaveLength(6);
  });

  it("soporta fallback cuando grupos está vacío y existen parejas sin asignar", () => {
    const bundle: TorneoExpressBundle = {
      torneo: {
        id: "te-empty",
        nombre: "Torneo Express Prueba",
        categoria: "4ta Fuerza",
        organizador_id: "org-1",
        estado: "pendiente",
        source_tournament_id: "st-1",
        created_at: "2026-12-17T10:00:00Z",
        evento_id: null,
        banner_url: null,
        banner_fit: null,
        banner_position_y: null,
      },
      grupos: [],
      parejasPorGrupo: {},
      partidosPorGrupo: {},
      eliminatoriaPartidos: [],
      clasificacion_modo: "dif_puntos",
      partido_formato: "flexible",
    };

    const built = buildTEPublicInicioProps(bundle);
    render(
      <TEPublicInicio
        {...built}
        unassignedParejas={[
          {
            parejaId: "unassigned-1",
            display: "Ana / Sofía",
            indexInGroup: 1,
            side: {
              player1: { id: "u-1", nombre: "Ana" },
              player2: { id: "u-2", nombre: "Sofía" },
            },
          },
        ]}
      />
    );

    expect(screen.getByText("Parejas inscritas")).toBeInTheDocument();
    expect(screen.getAllByText("Grupo por asignar").length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText("Ana")).toBeInTheDocument();
    expect(screen.getByText("Sofía")).toBeInTheDocument();
  });
});
