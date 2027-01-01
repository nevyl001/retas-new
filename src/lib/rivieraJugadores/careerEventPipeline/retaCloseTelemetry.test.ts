import {
  RETA_CLOSE_STORAGE_KEY as key,
  saveRetaCloseTelemetry,
  summarizeRetaClose,
} from "./retaCloseTelemetry";

const summary = {
  durationMs: 1124,
  totalRequests: 3,
  usedCatalogFallback: false,
  stageRequestCounts: { ratingMs: 2, validateParticipantsMs: 1 },
  rpcCounts: { aplicar_rating_partido: 1 },
};

function read() {
  return JSON.parse(window.localStorage.getItem(key) ?? "[]");
}

afterEach(() => {
  jest.restoreAllMocks();
  window.localStorage.removeItem(key);
});

it("conserva solo los cinco últimos cierres al reiniciar el módulo", () => {
  for (let i = 1; i <= 5; i++) saveRetaCloseTelemetry({ ...summary, durationMs: i });
  jest.isolateModules(() => {
    const fresh =
      jest.requireActual<typeof import("./retaCloseTelemetry")>("./retaCloseTelemetry");
    fresh.saveRetaCloseTelemetry(summary);
  });
  expect(read()).toEqual(
    [1124, 5, 4, 3, 2].map((durationMs) => ({ ...summary, durationMs }))
  );
});

it("solo serializa métricas permitidas incluso con nombres dinámicos o datos previos ajenos", () => {
  const privateText = "no-guardar@example.invalid";
  const unsafe = {
    ...summary,
    tournamentId: privateText,
    error: privateText,
    requests: [privateText],
    stageRequestCounts: { ratingMs: 2, [privateText]: 1 },
    rpcCounts: {
      aplicar_rating_partido: 1,
      [privateText]: 1,
    },
  };
  const corrupt = {
    ...unsafe,
    rpcCounts: { ...unsafe.rpcCounts, nested: { name: privateText } },
  };
  window.localStorage.setItem(key, JSON.stringify([corrupt, null, { name: privateText }]));
  saveRetaCloseTelemetry(unsafe);
  const safe = {
    ...summary,
    stageRequestCounts: { ratingMs: 2, other: 1 },
    rpcCounts: { aplicar_rating_partido: 1, other: 1 },
  };
  expect(read()).toEqual([safe, safe]);
  expect(window.localStorage.getItem(key)).not.toContain(privateText);
});

it("usa durationMs del pipeline y descarta identificadores y detalles de red", () => {
  const result = summarizeRetaClose(
    {
      tournamentId: "event",
      players: 12,
      totalMs: 4010.2,
      stages: {},
      stageRequestCounts: { resolveIdentitiesMs: 1 },
      rpcCounts: { riviera_jugadores_privados_listar: 1 },
      requestCounts: {},
      requests: [
        { name: "private", kind: "rpc", startedAtMs: 1, durationMs: 111, ok: true },
      ],
    },
    4000,
    true
  );
  expect(result).toEqual({
    durationMs: 4000,
    totalRequests: 1,
    stageRequestCounts: { resolveIdentitiesMs: 1 },
    rpcCounts: { riviera_jugadores_privados_listar: 1 },
    usedCatalogFallback: true,
  });
});

it("recupera el almacenamiento corrupto y rechaza conteos incoherentes", () => {
  window.localStorage.setItem(key, "{");
  saveRetaCloseTelemetry(summary);
  saveRetaCloseTelemetry({ ...summary, durationMs: NaN });
  saveRetaCloseTelemetry({ ...summary, totalRequests: 4 });
  expect(read()).toEqual([summary]);
});

it("no propaga restricciones de privacidad ni cuota agotada", () => {
  jest.spyOn(window, "localStorage", "get").mockImplementationOnce(() => {
    throw new DOMException("SecurityError");
  });
  expect(() => saveRetaCloseTelemetry(summary)).not.toThrow();
  jest.spyOn(Storage.prototype, "setItem").mockImplementationOnce(() => {
    throw new DOMException("QuotaExceededError");
  });
  expect(() => saveRetaCloseTelemetry(summary)).not.toThrow();
  expect(read()).toEqual([]);
});
