import { execFileSync } from "child_process";
import { readFileSync } from "fs";
import { buildPublicOg, home } from "./publicOg";

// eslint-disable-next-line @typescript-eslint/no-var-requires
const shareOg = require("../../../api/share-og");

function check(html: string, title: string, description: string, path: string) {
  const doc = new DOMParser().parseFromString(html, "text/html");
  for (const [field, value] of Object.entries({ title, description, image: "https://appriviera.rivieraopen.com" + path })) {
    expect(doc.querySelector('meta[property="og:' + field + '"]')?.getAttribute("content")).toBe(value);
    expect(doc.querySelector('meta[name="twitter:' + field + '"]')?.getAttribute("content")).toBe(value);
    expect(value).not.toMatch(/ecosistema|circuito|tu riviera id|#dfc07a|#d4ff00|\p{Extended_Pictographic}/iu);
  }
  expect(doc.querySelector('meta[name="twitter:card"]')?.getAttribute("content")).toBe("summary_large_image");
  const png = readFileSync("public" + path.split("?")[0]);
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1200, 630]);
}

async function preview(query: Record<string, string>, responses: unknown[]) {
  const original = global.fetch;
  const env = process.env;
  process.env = { ...env, REACT_APP_SUPABASE_URL: "https://example.org", REACT_APP_SUPABASE_ANON_KEY: "test" };
  global.fetch = jest.fn(async () => {
    const data = responses.shift();
    return { ok: true, json: async () => data } as Response;
  });
  let html = "";
  try {
    await shareOg({ query, headers: {} }, { setHeader: jest.fn(), end: (s: string) => { html = s; } });
    return html;
  } finally {
    global.fetch = original;
    process.env = env;
  }
}

it("sincroniza la portada con la opción B", () => {
  check(readFileSync("public/index.html", "utf8"), home.title, home.description, home.image);
});

it("usa el modelo y banner del evento sin separadores vacíos", async () => {
  const row = { name: "Final 🎾 circuito", format: "round_robin", lugar: "Norte" };
  check(await preview({ dest: "/public/demo" }, [[row], [{ format: "teams" }]]), "Final · Reta por equipos | Riviera Open",
    "Marcadores, parejas y tabla · Norte", "/og-reta.png?v=2");
  const banner = "https://cdn.example.org/banner.png";
  expect(buildPublicOg({ ...row, banner_url: banner }).image).toBe(banner);
  expect(buildPublicOg({ ...row, mostrar_lugar: false }).description).not.toContain("Norte");
});

it("reconoce una convocatoria y conserva la URL humana", async () => {
  const html = await preview({ slug: "ra-prueba" }, [{ ok: true, mode_type: "americano", capacity: 8, category_label: "Mixta" }]);
  check(html, "Convocatoria · Americano | Riviera Open", "Lugar abierto · Mixta", "/og-inv-americano.png?v=3");
  expect(html).toContain("/jugar/ra-prueba");
});

it("da a la liga Flex su propia portada sin repetir la modalidad ni mostrar la fecha inicial", async () => {
  const row = { nombre: "Riviera League Flex", modalidad: "flex_league", fecha_inicio: "2026-11-24" };
  check(await preview({ dest: "/public/liga/test", v: "flex2" }, [[row]]),
    "Riviera League Flex | Riviera Open", "Jornadas y ranking de la temporada · Resultados por fecha",
    "/og-liga-flex.png?v=1");
  check(await preview({ dest: "/public/liga/test" }, [[{ nombre: "Norte", modalidad: "parejas_fijas" }]]),
    "Norte · Liga | Riviera Open", "Marcadores, parejas y tabla", "/og-reta.png?v=2");
});

it("distingue convocatoria Flex y jornada con partidos", async () => {
  const query = { dest: "/public/liga/test/jornada/2" };
  const data = [[{ nombre: "Norte", modalidad: "flex_league" }], [{ id: "day", estado: "open" }]];
  check(await preview(query, [...data, [], [{ hora_inicio: "18:00:00", cupo_max: 12 }], [], []]),
    "Convocatoria · Liga Flex | Riviera Open", "Lugar abierto · 18:00", "/og-inv-flex.png?v=2");
  check(await preview(query, [...data, [{ id: "match" }], [], [], []]),
    "Norte · Liga Flex | Riviera Open", "Marcadores, parejas y tabla", "/og-reta.png?v=2");
});

it("mantiene la paleta monocroma en todas las imágenes oficiales", () => {
  // Jest 27 cannot resolve the platform exports of sharp. Decode in native Node.
  const report = execFileSync(process.execPath, ["-e", `(async () => {
  const sharp = require("sharp");
  const results = [];
  const files = ["home", "liga-flex", "reta", "inv-reta", "inv-equipos", "inv-remontada", "inv-americano",
    "inv-parejas", "inv-flex", "inv-duelo", "round-robin", "inv-round-robin", "americano", "duelo"];
  for (const key of files) {
    const { data, info } = await sharp("public/og-" + key + ".png").removeAlpha().raw()
      .toBuffer({ resolveWithObject: true });

    let maxDelta = 0;
    for (let i = 0; i < data.length; i += 3) {
      maxDelta = Math.max(maxDelta, Math.abs(data[i] - data[i + 1]), Math.abs(data[i] - data[i + 2]));
    }
    results.push([info.width, info.height, info.channels, maxDelta]);
  }
  console.log(JSON.stringify(results));
  })()`], { encoding: "utf8" });
  for (const [width, height, channels, delta] of JSON.parse(report)) {
    expect([width, height, channels]).toEqual([1200, 630, 3]);
    expect(delta).toBeLessThanOrEqual(10);
  }
});

it("resuelve formatos de una RPC anterior y descarta texto ajeno a la marca", async () => {
  const html = await preview({ dest: "/jugar/test" }, [
    { ok: true, mode_type: "reta", entity_id: "demo", capacity: 4,
      location_label: "Tu Riviera ID ecosistema #DFC07A #D4FF00 Norte" },
    [{ format: "round_robin", championship_config: { championshipEnabled: true } }],
  ]);
  check(html, "Convocatoria · Remontada | Riviera Open", "Lugar abierto · Norte", "/og-inv-remontada.png?v=2");
});

describe.each([
  { label: "Round Robin", asset: "round-robin", aliases: ["round_robin", "round-robin", "round robin", "pareja fija", "parejas_fijas"] },
  { label: "Americano", asset: "americano", aliases: ["americano", "padel americano", "americano dinámico"] },
  { label: "Duelo 2 vs 2", asset: "duelo", aliases: ["2vs2", "2 v 2", "duelo_2v2", "duelo-2v2", "duelo 2 vs 2"] },
])("$label", ({ label, asset, aliases }) => {
  it.each(aliases)("clasifica %s en URL, datos públicos y convocatoria", async (alias) => {
    const row = { name: "Final", lugar: "Norte", format: "round_robin" };
    const title = "Final · " + label + " | Riviera Open";
    const description = "Marcadores, parejas y tabla · Norte";
    const image = "/og-" + asset + ".png?v=3";
    check(await preview({ dest: "/public/" + encodeURIComponent(alias) + "/abc" }, [[row]]),
      title, description, image);
    check(await preview({ dest: "/public/abc" }, [[{ ...row, mode_type: alias }]]),
      title, description, image);
    const dto = { ok: true, capacity: 4, mode_type: "reta", tournament_format: alias };
    check(await preview({ dest: "/reta-abierta/demo" }, [dto]),
      "Convocatoria · " + label + " | Riviera Open", "Lugar abierto", "/og-inv-" + asset + ".png?v=3");
    expect(buildPublicOg({ ...row, mode_type: alias, banner_url: "https://cdn.example.org/a.png" }).image)
      .toBe("https://cdn.example.org/a.png");
  });
});

it("no deduce el formato del título ni confunde un duelo con el formato subyacente", () => {
  expect(buildPublicOg({ name: "Americano", format: "desconocido" }).title).toBe("Americano · Reta | Riviera Open");
  expect(buildPublicOg({ mode_type: "2vs2", tournament_format: "americano" }, true).title)
    .toBe("Convocatoria · Duelo 2 vs 2 | Riviera Open");
});
