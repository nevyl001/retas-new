import { rememberOrganizerDisplayName } from "../organizer/organizerDisplayName";
import { getClubRankingPosicionForJugador } from "./clubRankingPosicion";
import {
  collectPlayerRankingAccounts,
  fetchPositionsForPlayerClubs,
} from "./playerClubRankings";
import type { RivieraJugadorWithStats } from "./types";

jest.mock("./clubRankingPosicion", () => ({
  getClubRankingPosicionForJugador: jest.fn(),
}));

const mockGetPos = getClubRankingPosicionForJugador as jest.Mock;

function makeJugador(
  overrides: Partial<RivieraJugadorWithStats> = {}
): RivieraJugadorWithStats {
  return {
    id: "j-yusuke",
    nombre: "Yusuke",
    slug: "yusuke",
    foto_url: null,
    email: null,
    telefono: null,
    whatsapp: null,
    nivel: "intermedio",
    categoria: "6ta_fuerza",
    edad: null,
    mano_dominante: null,
    en_cancha: null,
    pais_codigo: null,
    instagram_url: null,
    facebook_url: null,
    tiktok_url: null,
    visible_publico: true,
    suma_ranking: true,
    genero: "M",
    fecha_nacimiento: null,
    club: null,
    organizador_id: "org-ro",
    estado: "activo",
    legacy_player_id: null,
    legacy_liga_jugador_id: null,
    created_at: "",
    updated_at: "",
    rating: 2.97,
    rating_partidos: 20,
    rating_fiabilidad: 1,
    stats: {
      jugador_id: "j-yusuke",
      total_partidos: 14,
      victorias: 29,
      derrotas: 34,
      empates: 0,
      participaciones_solo: 0,
      pct_victorias: 46,
      total_retas: 4,
      total_torneos_express: 2,
      total_ligas: 2,
      total_americanos: 6,
      sets_favor_total: 0,
      sets_contra_total: 0,
      racha_actual: "",
      ultima_actividad: null,
      puntos_totales: 765,
      updated_at: "",
    },
    ...overrides,
  };
}

describe("playerClubRankings", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    rememberOrganizerDisplayName("org-padelito", "Padelito Warehouse");
    rememberOrganizerDisplayName("org-ro", "Riviera Open");
    rememberOrganizerDisplayName("org-hack", "Hack Pádel");
  });

  it("jugador con 1 solo club devuelve únicamente esa cuenta", () => {
    const j = makeJugador({
      organizador_id: "org-hack",
      pointsBreakdown: {
        currentClubPoints: 150,
        careerTotalAllClubs: 150,
        officialGlobalPoints: 150,
        pointsByClub: [
          { organizador_id: "org-hack", club_name: "Hack Pádel", points: 150 },
        ],
      },
      stats: {
        ...makeJugador().stats!,
        puntos_totales: 150,
      },
    });

    const accounts = collectPlayerRankingAccounts(j, {
      viewingOrgId: "org-hack",
      registrationOrgId: "org-hack",
    });

    expect(accounts).toHaveLength(1);
    expect(accounts[0]).toMatchObject({
      organizadorId: "org-hack",
      clubName: "Hack Pádel",
      points: 150,
      rankingUrl: "/ranking/o/org-hack/varonil",
      isContextClub: true,
    });
  });

  it("jugador multiclub coloca siempre primero el club de registro y luego el resto con rutas por cuenta", () => {
    const j = makeJugador({
      pointsBreakdown: {
        currentClubPoints: 375,
        careerTotalAllClubs: 765,
        officialGlobalPoints: 765,
        pointsByClub: [
          { organizador_id: "org-padelito", club_name: "Padelito Warehouse", points: 375 },
          { organizador_id: "org-ro", club_name: "Riviera Open", points: 240 },
          { organizador_id: "org-hack", club_name: "Hack Pádel", points: 150 },
        ],
      },
    });

    const accounts = collectPlayerRankingAccounts(j, {
      viewingOrgId: "org-padelito",
      registrationOrgId: "org-ro",
    });

    expect(
      accounts.map((a) => [a.clubName, a.points, a.rankingUrl, a.isRegistrationClub])
    ).toEqual([
      ["Riviera Open", 240, "/ranking/o/org-ro/varonil", true],
      ["Padelito Warehouse", 375, "/ranking/o/org-padelito/varonil", false],
      ["Hack Pádel", 150, "/ranking/o/org-hack/varonil", false],
    ]);
  });

  it("el club de registro aparece primero aunque tenga menos puntos o puntaje negativo (ej. RIV-00000011)", () => {
    const j = makeJugador({
      pointsBreakdown: {
        currentClubPoints: 885,
        careerTotalAllClubs: 1030,
        officialGlobalPoints: 1600,
        pointsByClub: [
          { organizador_id: "org-padelito", club_name: "Padelito Warehouse", points: 885 },
          { organizador_id: "org-hack", club_name: "Hack Pádel", points: 715 },
          { organizador_id: "org-ro", club_name: "Riviera Open", points: -570 },
        ],
      },
    });

    const accounts = collectPlayerRankingAccounts(j, {
      viewingOrgId: "org-padelito",
      registrationOrgId: "org-ro",
    });

    expect(accounts.map((a) => [a.clubName, a.points, a.isRegistrationClub])).toEqual([
      ["Riviera Open", -570, true],
      ["Padelito Warehouse", 885, false],
      ["Hack Pádel", 715, false],
    ]);
  });

  it("fetchPositionsForPlayerClubs consulta posición independiente para cada club", async () => {
    mockGetPos.mockImplementation(async (orgId: string) => {
      if (orgId === "org-padelito") return { jugador_id: "j-yusuke", posicion: 7, puntos: 375 };
      if (orgId === "org-ro") return { jugador_id: "j-yusuke", posicion: 12, puntos: 240 };
      if (orgId === "org-hack") return { jugador_id: "j-yusuke", posicion: 4, puntos: 150 };
      return null;
    });

    const j = makeJugador({
      pointsBreakdown: {
        currentClubPoints: 375,
        careerTotalAllClubs: 765,
        officialGlobalPoints: 765,
        pointsByClub: [
          { organizador_id: "org-padelito", club_name: "Padelito Warehouse", points: 375 },
          { organizador_id: "org-ro", club_name: "Riviera Open", points: 240 },
          { organizador_id: "org-hack", club_name: "Hack Pádel", points: 150 },
        ],
      },
    });
    const accounts = collectPlayerRankingAccounts(j, {
      viewingOrgId: "org-padelito",
      registrationOrgId: "org-ro",
    });

    const positions = await fetchPositionsForPlayerClubs(accounts, j);
    expect(positions).toEqual({
      "org-padelito": { posicion: 7, puntos: 375 },
      "org-ro": { posicion: 12, puntos: 240 },
      "org-hack": { posicion: 4, puntos: 150 },
    });
  });

  it("excluye Club Test (cuenta de prueba) del directorio de rankings del jugador", () => {
    const CLUB_TEST_ID = "cd45cea7-a8ac-4596-b0ee-24959b4cbb5d";
    rememberOrganizerDisplayName(CLUB_TEST_ID, "Club Test");
    const j = makeJugador({
      pointsBreakdown: {
        currentClubPoints: 375,
        careerTotalAllClubs: 375,
        officialGlobalPoints: 375,
        pointsByClub: [
          { organizador_id: "org-padelito", club_name: "Padelito Warehouse", points: 375 },
          { organizador_id: CLUB_TEST_ID, club_name: "Club Test", points: 100 },
          { organizador_id: "org-other-test", club_name: "Club Test", points: 50 },
        ],
      },
    });

    const accounts = collectPlayerRankingAccounts(j, {
      viewingOrgId: "org-padelito",
      registrationOrgId: "org-ro",
    });

    expect(accounts.map((a) => a.organizadorId)).toEqual([
      "org-ro",
      "org-padelito",
    ]);
  });

  it("usa linkedProfiles o canonicalJugadorId cuando el id visible pertenece a otro club", async () => {
    mockGetPos.mockImplementation(async (orgId: string, jugadorId: string) => {
      if (orgId === "org-hack" && jugadorId === "j-hack") {
        return { jugador_id: "j-hack", posicion: 6, puntos: 715 };
      }
      if (orgId === "org-padelito" && jugadorId === "j-ro-canon") {
        return { jugador_id: "j-padelito", posicion: 1, puntos: 885 };
      }
      if (orgId === "org-ro" && jugadorId === "j-ro-canon") {
        return { jugador_id: "j-ro-canon", posicion: 12, puntos: 0 };
      }
      return null;
    });

    const j = makeJugador({
      id: "j-hack",
      organizador_id: "org-hack",
      pointsBreakdown: {
        currentClubPoints: 715,
        careerTotalAllClubs: 1600,
        officialGlobalPoints: 1600,
        pointsByClub: [
          { organizador_id: "org-hack", club_name: "Hack Pádel", points: 715 },
          { organizador_id: "org-padelito", club_name: "Padelito Warehouse", points: 885 },
        ],
      },
    });
    const accounts = collectPlayerRankingAccounts(j, {
      viewingOrgId: "org-hack",
      registrationOrgId: "org-ro",
    });

    const positions = await fetchPositionsForPlayerClubs(accounts, j, {
      linkedProfiles: [
        { organizadorId: "org-hack", jugadorId: "j-hack" },
        { organizadorId: "org-ro", jugadorId: "j-ro-canon" },
      ],
      canonicalJugadorId: "j-ro-canon",
    });

    expect(positions).toEqual({
      "org-hack": { posicion: 6, puntos: 715 },
      "org-padelito": { posicion: 1, puntos: 885 },
      "org-ro": { posicion: 12, puntos: 0 },
    });
  });
});

it("distingue cinco rankings de tres emisores sin truncar negativos ni perder el cero con actividad", async () => {
  const local = [-570, 885, 715, 150, 0].map((points,i)=>({
    organizador_id:"org-"+i, club_name:"Sede "+i,points
  }));
  const j=makeJugador({pointsBreakdown:{
    currentClubPoints:-570,careerTotalAllClubs:1180,officialGlobalPoints:1750,
    pointsByClub:local.slice(0,4),officialPointsByClub:local.slice(1,4)
  }});
  const accounts=collectPlayerRankingAccounts(j,{viewingOrgId:"org-0",
    historial:local.map(x=>({metadata:{organizador_id:x.organizador_id}})) as never});
  expect(accounts).toHaveLength(5);
  expect(accounts[0].points).toBe(-570);
  expect(accounts.find(x=>x.organizadorId==="org-4")?.points).toBe(0);
  mockGetPos.mockImplementation(async (org:string)=>({
    posicion:[136,1,6,11,20][Number(org.slice(-1))],
    puntos:local[Number(org.slice(-1))].points,jugador_id:j.id
  }));
  const rows=await fetchPositionsForPlayerClubs(accounts,j);
  expect(rows["org-0"]).toEqual({posicion:136,puntos:-570});
  expect(rows["org-1"]).toEqual({posicion:1,puntos:885});
  expect(rows["org-4"]).toEqual({posicion:20,puntos:0});
});
