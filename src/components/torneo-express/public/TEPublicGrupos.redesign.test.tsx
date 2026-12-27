import React from "react";
import "@testing-library/jest-dom";
import { act, fireEvent, render, screen } from "@testing-library/react";
import type { TorneoExpressBundle } from "../../../lib/torneoExpress/types";
import * as syncOgMetaModule from "../../../lib/torneoExpress/syncPublicOgMeta";
import {
  buildTEPublicGruposProps,
  TEPublicGrupos,
  type TEPublicGruposGrupo,
} from "./TEPublicGrupos";

jest.mock("../../../club-experience", () => ({
  useClubExperience: () => ({ brand: "riviera", isClubBranded: false }),
}));

jest.mock("../../../club-experience/useOrganizerDisplayName", () => ({
  useOrganizerDisplayName: () => "Riviera Open",
}));

jest.mock("../../../lib/rivieraJugadores/publicPlayerAvatars", () => ({
  resolvePlayerPublicProfiles: jest.fn().mockResolvedValue({}),
}));

function makeGrupos(count: number): TEPublicGruposGrupo[] {
  return Array.from({ length: count }, (_, idx) => {
    const letter = String.fromCharCode(65 + idx);
    const localSide = {
      player1: { id: `p1-${idx}`, nombre: "Jugador Uno" },
      player2: { id: `p2-${idx}`, nombre: "Jugador Dos" },
    };
    const visitSide = {
      player1: { id: `p3-${idx}`, nombre: "Jugador Tres" },
      player2: { id: `p4-${idx}`, nombre: "Jugador Cuatro" },
    };
    const rawMatch = {
      id: `m-${idx}`,
      grupo_id: `g-${idx}`,
      pareja_local_id: `pair-a-${idx}`,
      pareja_visitante_id: `pair-b-${idx}`,
      puntos_local: null,
      puntos_visitante: null,
      sets_resultado: null,
      ganador_id: null,
      estado: "pendiente" as const,
      cancha: `Cancha ${idx + 1}`,
      programado_en: "2026-12-17T16:00:00Z",
      created_at: "2026-12-17T10:00:00Z",
    };

    return {
      id: `g-${idx}`,
      nombre: `Grupo ${letter}`,
      partidos: [
        {
          id: rawMatch.id,
          fechaDia: "Jueves",
          fechaNumero: "17 dic",
          hora: "4:00 p.m.",
          cancha: `Cancha ${idx + 1}`,
          pareja1: "Jugador Uno / Jugador Dos",
          pareja2: "Jugador Tres / Jugador Cuatro",
          local: localSide,
          visitante: visitSide,
          score1: null,
          score2: null,
          estado: "pendiente",
          partidoExpress: rawMatch,
        },
      ],
      partidosExpress: [rawMatch],
      standingRows: [
        {
          parejaId: `pair-a-${idx}`,
          parejaLabel: "Jugador Uno / Jugador Dos",
          grupoId: `g-${idx}`,
          grupoNombre: `Grupo ${letter}`,
          grupoOrden: idx + 1,
          posicion: 1,
          tie: { status: "resolved" },
          pj: 0,
          pg: 0,
          pp: 0,
          ptsFav: 0,
          ptsCon: 0,
          dif: 0,
          puntos: 0,
        },
      ],
      pairsById: {
        [`pair-a-${idx}`]: localSide,
        [`pair-b-${idx}`]: visitSide,
      },
      clasifican: 2,
      mejorSegundo: false,
    };
  });
}

describe("TEPublicGrupos — Torneo Express redesign", () => {
  it("prioriza el nombre del torneo en h1, evita repetir Riviera Open y no muestra Clasifican X", () => {
    render(
      <TEPublicGrupos
        torneoNombre="Daamn The Last Shot"
        categoria="Suma 9"
        fecha="Jueves 17 dic"
        lugar=""
        isStandalone
        onCopyLink={jest.fn()}
        grupos={makeGrupos(5)}
      />
    );

    const heading = screen.getByRole("heading", { level: 1 });
    expect(heading.textContent).toBe("Daamn The Last Shot");
    expect(screen.getByText("Suma 9")).toBeTruthy();
    expect(screen.queryByText(/RIVIERA OPEN/i)).toBeNull();
    expect(screen.queryByText(/Clasifican/i)).toBeNull();
    expect(screen.queryByText(/Clasifica 1°/i)).toBeNull();
    expect(screen.getByText(/Fase de grupos · 5 grupos · 5 parejas/)).toBeTruthy();
    expect(document.title).toBe("Daamn The Last Shot · Torneo Express | Riviera Open");

    // No renderiza placeholder cuando no hay bannerUrl
    expect(screen.queryByRole("button", { name: /Ampliar flyer/i })).toBeNull();

    // Grid de 5 grupos marca paridad impar para centrar Grupo E
    const grid = screen.getByTestId("te-grupos-grid");
    expect(grid.getAttribute("data-groups")).toBe("5");
    expect(grid.getAttribute("data-groups-parity")).toBe("odd");
  });

  it("conserva la jerarquía de categoría protagonista dentro de un Evento multi-categoría", () => {
    render(
      <TEPublicGrupos
        torneoNombre="Copa Verano"
        categoria="Suma 9"
        fecha="Sábado 19 dic"
        lugar=""
        isStandalone={false}
        eventoHref="/torneo-express/evento/ev-1"
        grupos={makeGrupos(2)}
      />
    );

    const heading = screen.getByRole("heading", { level: 1 });
    expect(heading.textContent).toBe("Suma 9");
    expect(screen.getByText("Copa Verano")).toBeTruthy();
  });

  it("NO renderiza el banner/flyer ni su lightbox ni el botón ← Ver flyer en TEPublicGrupos aunque tenga bannerUrl, conservando og:image", () => {
    const ogSpy = jest.spyOn(syncOgMetaModule, "useTorneoExpressOgMeta");
    try {
      render(
        <TEPublicGrupos
          torneoId="te-1"
          torneoNombre="Daamn The Last Shot"
          categoria="Suma 9"
          fecha="Jueves 17 dic"
          lugar=""
          isStandalone
          bannerUrl="https://cdn.example.com/flyer.jpg"
          bannerFit="cover"
          bannerPositionY={20}
          grupos={makeGrupos(4)}
        />
      );

      expect(screen.queryByAltText("Daamn The Last Shot")).toBeNull();
      expect(
        screen.queryByRole("button", {
          name: /Ampliar flyer de Daamn The Last Shot/i,
        })
      ).toBeNull();
      expect(
        screen.queryByRole("dialog", { name: /Flyer de Daamn The Last Shot/i })
      ).toBeNull();
      expect(
        screen.queryByRole("link", { name: /Ver flyer/i })
      ).toBeNull();

      expect(ogSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          bannerUrl: "https://cdn.example.com/flyer.jpg",
        })
      );
      expect(
        syncOgMetaModule.buildTorneoExpressOgMeta({
          torneoNombre: "Daamn The Last Shot",
          categoria: "Suma 9",
          gruposCount: 4,
          parejasCount: 4,
          bannerUrl: "https://cdn.example.com/flyer.jpg",
        }).image
      ).toBe("https://cdn.example.com/flyer.jpg");
    } finally {
      ogSpy.mockRestore();
    }
  });

  it("tampoco renderiza el banner/flyer ni el botón Ver flyer en la vista de grupo individual (/grupo/:grupoId)", () => {
    render(
      <TEPublicGrupos
        torneoId="te-1"
        torneoNombre="Daamn The Last Shot"
        categoria="Suma 9"
        fecha="Jueves 17 dic"
        lugar=""
        singleGrupo
        isStandalone
        bannerUrl="https://cdn.example.com/flyer.jpg"
        grupos={makeGrupos(1)}
      />
    );

    expect(screen.queryByAltText("Daamn The Last Shot")).toBeNull();
    expect(
      screen.queryByRole("button", { name: /Ampliar flyer/i })
    ).toBeNull();
    expect(
      screen.queryByRole("link", { name: /Ver flyer/i })
    ).toBeNull();
  });

  it("propaga banner y modo standalone en buildTEPublicGruposProps", () => {
    const bundle: TorneoExpressBundle = {
      torneo: {
        id: "te-1",
        nombre: "Daamn The Last Shot",
        categoria: "Suma 9",
        organizador_id: "org-1",
        estado: "en_curso",
        source_tournament_id: null,
        created_at: "2026-12-17T10:00:00Z",
        evento_id: null,
        banner_url: "https://cdn.example.com/banner.webp",
        banner_fit: "contain",
        banner_position_y: 35,
      },
      grupos: [],
      parejasPorGrupo: {},
      partidosPorGrupo: {},
      eliminatoriaPartidos: [],
      clasificacion_modo: "dif_puntos",
      partido_formato: "flexible",
    };

    const props = buildTEPublicGruposProps(bundle, {});
    expect(props.isStandalone).toBe(true);
    expect(props.bannerUrl).toBe("https://cdn.example.com/banner.webp");
    expect(props.bannerFit).toBe("contain");
    expect(props.bannerPositionY).toBe(35);
  });

  it("soporta query params heredados (?vista=grupos&grupo=B) abriendo el grupo solicitado", () => {
    const prevUrl = window.location.pathname + window.location.search;
    window.history.replaceState(
      {},
      "",
      "/torneo-express/te-1/grupos?vista=grupos&grupo=B"
    );
    try {
      render(
        <TEPublicGrupos
          torneoNombre="Daamn The Last Shot"
          categoria="Suma 9"
          fecha="Jueves 17 dic"
          lugar=""
          isStandalone
          grupos={makeGrupos(3)}
        />
      );

      expect(
        screen.getByRole("button", { name: "Grupo B" })
      ).toHaveAttribute("aria-pressed", "true");
      expect(
        screen.getByRole("heading", { name: "Grupo B" })
      ).toBeInTheDocument();
      expect(
        screen.queryByRole("heading", { name: "Grupo A" })
      ).not.toBeInTheDocument();
    } finally {
      window.history.replaceState({}, "", prevUrl);
    }
  });

  it("filtra/resalta ?grupo=&pareja= sin renderizar banner ni botón Ver flyer cuando hay torneoId", () => {
    jest.useFakeTimers();
    const prevUrl = window.location.pathname + window.location.search;
    window.history.replaceState(
      {},
      "",
      "/torneo-express/te-1/grupos?grupo=g-1&pareja=pair-a-1"
    );
    try {
      render(
        <TEPublicGrupos
          torneoId="te-1"
          torneoNombre="Daamn The Last Shot"
          categoria="Suma 9"
          fecha="Jueves 17 dic"
          lugar=""
          isStandalone
          bannerUrl="https://cdn.example.com/banner.webp"
          grupos={makeGrupos(3)}
        />
      );

      expect(
        screen.queryByRole("link", { name: /Ver flyer/i })
      ).not.toBeInTheDocument();

      expect(screen.queryByAltText("Daamn The Last Shot")).not.toBeInTheDocument();
      expect(
        screen.queryByRole("button", { name: /Ampliar flyer de Daamn The Last Shot/i })
      ).not.toBeInTheDocument();

      expect(
        screen.getByRole("button", { name: "Grupo B" })
      ).toHaveAttribute("aria-pressed", "true");
      expect(
        screen.getByRole("heading", { name: "Grupo B" })
      ).toBeInTheDocument();

      act(() => {
        jest.advanceTimersByTime(2500);
      });
    } finally {
      window.history.replaceState({}, "", prevUrl);
      jest.useRealTimers();
    }
  });

  it("renderiza segmented control simétrico Grupos | Eliminatoria, tabs underline y Criterios de clasificación", () => {
    const scrollIntoViewMock = jest.fn();
    const prevScrollIntoView = window.HTMLElement.prototype.scrollIntoView;
    window.HTMLElement.prototype.scrollIntoView = scrollIntoViewMock;
    try {
      render(
        <TEPublicGrupos
          torneoNombre="Daamn The Last Shot"
          categoria="Suma 9"
          fecha="Jueves 17 dic"
          lugar=""
          isStandalone
          faseFinalHref="/torneo-express/te-1/eliminatoria"
          grupos={makeGrupos(5)}
        />
      );

      const phaseNav = screen.getByRole("navigation", {
        name: "Fase del torneo",
      });
      expect(phaseNav).toHaveClass("te-phase-segment");

      const gruposTab = screen.getByText("Grupos");
      expect(gruposTab).toHaveClass(
        "te-phase-segment__item",
        "te-phase-segment__item--active"
      );
      expect(gruposTab).toHaveAttribute("aria-current", "page");

      const elimTab = screen.getByRole("link", { name: "Eliminatoria" });
      expect(elimTab).toHaveClass("te-phase-segment__item");
      expect(elimTab).toHaveAttribute(
        "href",
        "/torneo-express/te-1/eliminatoria"
      );

      const todosBtn = screen.getByRole("button", { name: "Todos" });
      expect(todosBtn).toHaveClass(
        "te-grupos-index__btn",
        "te-grupos-index__btn--active"
      );
      expect(todosBtn).toHaveAttribute("aria-pressed", "true");

      const grupoCBtn = screen.getByRole("button", { name: "Grupo C" });
      fireEvent.click(grupoCBtn);
      expect(grupoCBtn).toHaveClass(
        "te-grupos-index__btn",
        "te-grupos-index__btn--active"
      );
      expect(grupoCBtn).toHaveAttribute("aria-pressed", "true");
      expect(scrollIntoViewMock).toHaveBeenCalledWith({
        behavior: "smooth",
        inline: "center",
        block: "nearest",
      });

      const criteriaTrigger = screen.getByText("Criterios de clasificación");
      fireEvent.click(criteriaTrigger);
      expect(screen.getByText(/FAV → DIF → PG → H2H/i)).toBeVisible();
    } finally {
      window.HTMLElement.prototype.scrollIntoView = prevScrollIntoView;
    }
  });
});
