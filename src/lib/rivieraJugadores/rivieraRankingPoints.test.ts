import { FLEX_POSITION_POINTS } from "../liga/flex/constants";
import {
  calcularPuntosEvento,
  flexLeagueClubRankingPoints,
  PUNTOS_AMERICANO,
  PUNTOS_DUELO_2V2,
  PUNTOS_EXPRESS,
  PUNTOS_FLEX_LEAGUE,
  PUNTOS_LIGA,
  PUNTOS_RETA,
  PUNTOS_RETA_EQUIPOS,
} from "./rivieraRankingPoints";

describe("calcularPuntosEvento", () => {
  it("liga: inscripción + jornada ganada + podio", () => {
    expect(
      calcularPuntosEvento({
        formato: "liga",
        esNuevoEnLiga: true,
        jornadas_ganadas: 1,
        posicion_final: 1,
      })
    ).toBe(PUNTOS_LIGA.BASE_INSCRIPCION + PUNTOS_LIGA.GANAR_JORNADA + PUNTOS_LIGA.PRIMER_LUGAR);
  });

  it("liga: cada jornada ganada suma +50 (acumulable entre jornadas)", () => {
    const unaJornada = calcularPuntosEvento({
      formato: "liga",
      jornadas_ganadas: 1,
    });
    expect(unaJornada).toBe(PUNTOS_LIGA.GANAR_JORNADA);
    expect(unaJornada + unaJornada + unaJornada).toBe(3 * PUNTOS_LIGA.GANAR_JORNADA);
  });

  it("liga: ejemplo 5 jornadas ganadas + campeón", () => {
    expect(
      PUNTOS_LIGA.BASE_INSCRIPCION +
        5 * PUNTOS_LIGA.GANAR_JORNADA +
        PUNTOS_LIGA.PRIMER_LUGAR
    ).toBe(850);
  });

  it("reta: podio 1.º / 2.º / 3.º y participación", () => {
    expect(
      calcularPuntosEvento({ formato: "reta", posicion_final: 1 })
    ).toBe(PUNTOS_RETA.PRIMER_LUGAR);
    expect(
      calcularPuntosEvento({ formato: "reta", posicion_final: 2 })
    ).toBe(PUNTOS_RETA.SEGUNDO_LUGAR);
    expect(
      calcularPuntosEvento({ formato: "reta", posicion_final: 3 })
    ).toBe(PUNTOS_RETA.TERCER_LUGAR);
  });

  it("reta equipos: participación si no está en podio", () => {
    expect(
      calcularPuntosEvento({ formato: "reta_equipos", posicion_final: 4 })
    ).toBe(PUNTOS_RETA_EQUIPOS.PARTICIPACION);
  });

  it("americano: base + victorias + podio", () => {
    expect(
      calcularPuntosEvento({
        formato: "americano",
        victorias_americano: 4,
        posicion_final: 2,
      })
    ).toBe(
      PUNTOS_AMERICANO.PARTICIPACION +
        4 * PUNTOS_AMERICANO.POR_VICTORIA +
        PUNTOS_AMERICANO.SEGUNDO_LUGAR
    );
  });

  it("express: campeón con hitos eliminatorios", () => {
    expect(
      calcularPuntosEvento({
        formato: "express",
        posicion_final: 1,
        paso_fase_grupos: true,
        paso_semifinal: true,
        llego_final: true,
      })
    ).toBe(
      PUNTOS_EXPRESS.PARTICIPACION +
        PUNTOS_EXPRESS.PASAR_FASE_GRUPOS +
        PUNTOS_EXPRESS.PASAR_SEMIFINAL +
        PUNTOS_EXPRESS.LLEGAR_FINAL +
        PUNTOS_EXPRESS.PRIMER_LUGAR
    );
  });

  it("express: clasificado pierde en cuartos", () => {
    expect(
      calcularPuntosEvento({ formato: "express", paso_fase_grupos: true })
    ).toBe(PUNTOS_EXPRESS.PARTICIPACION + PUNTOS_EXPRESS.PASAR_FASE_GRUPOS);
  });

  it("express: 3.º con grupos y semifinal", () => {
    expect(
      calcularPuntosEvento({
        formato: "express",
        posicion_final: 3,
        paso_fase_grupos: true,
        paso_semifinal: true,
      })
    ).toBe(
      PUNTOS_EXPRESS.PARTICIPACION +
        PUNTOS_EXPRESS.PASAR_FASE_GRUPOS +
        PUNTOS_EXPRESS.PASAR_SEMIFINAL +
        PUNTOS_EXPRESS.TERCER_LUGAR
    );
  });

  it("express: finalista", () => {
    expect(
      calcularPuntosEvento({
        formato: "express",
        posicion_final: 2,
        paso_fase_grupos: true,
        paso_semifinal: true,
        llego_final: true,
      })
    ).toBe(
      PUNTOS_EXPRESS.PARTICIPACION +
        PUNTOS_EXPRESS.PASAR_FASE_GRUPOS +
        PUNTOS_EXPRESS.PASAR_SEMIFINAL +
        PUNTOS_EXPRESS.LLEGAR_FINAL +
        PUNTOS_EXPRESS.SEGUNDO_LUGAR
    );
  });

  it("duelo 2v2: ganador 50 pts, perdedor 20 pts", () => {
    expect(
      calcularPuntosEvento({ formato: "duelo_2v2", ganador_duelo: true })
    ).toBe(PUNTOS_DUELO_2V2.GANADOR);
    expect(
      calcularPuntosEvento({ formato: "duelo_2v2", ganador_duelo: false })
    ).toBe(PUNTOS_DUELO_2V2.PERDEDOR);
  });

  it("nunca devuelve negativos", () => {
    expect(
      calcularPuntosEvento({ formato: "reta", posicion_final: 5 })
    ).toBe(PUNTOS_RETA.PARTICIPACION);
  });

  it("flex_league: Ranking del Club 1°/2°/3°/4°+ sin alterar pts de jornada", () => {
    expect(flexLeagueClubRankingPoints(1)).toBe(PUNTOS_FLEX_LEAGUE.PRIMER_LUGAR);
    expect(flexLeagueClubRankingPoints(2)).toBe(PUNTOS_FLEX_LEAGUE.SEGUNDO_LUGAR);
    expect(flexLeagueClubRankingPoints(3)).toBe(PUNTOS_FLEX_LEAGUE.TERCER_LUGAR);
    expect(flexLeagueClubRankingPoints(4)).toBe(PUNTOS_FLEX_LEAGUE.PARTICIPACION);
    expect(flexLeagueClubRankingPoints(6)).toBe(25);
    expect(flexLeagueClubRankingPoints(16)).toBe(25);
    expect(flexLeagueClubRankingPoints(0)).toBe(0);

    expect(
      calcularPuntosEvento({ formato: "flex_league", posicion_final: 1 })
    ).toBe(100);
    expect(
      calcularPuntosEvento({ formato: "flex_league", posicion_final: 2 })
    ).toBe(75);
    expect(
      calcularPuntosEvento({ formato: "flex_league", posicion_final: 3 })
    ).toBe(50);
    expect(
      calcularPuntosEvento({ formato: "flex_league", posicion_final: 8 })
    ).toBe(25);

    // pts de jornada internos de Flex League permanecen intactos
    expect(FLEX_POSITION_POINTS[0]).toBe(100);
    expect(FLEX_POSITION_POINTS[5]).toBe(60);
    expect(FLEX_POSITION_POINTS[15]).toBe(10);
  });
});
