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
  check(html, "Convocatoria · Americano | Riviera Open", "Lugar abierto · Mixta", "/og-inv-americano.png?v=2");
  expect(html).toContain("/jugar/ra-prueba");
});

it("distingue convocatoria Flex y jornada con partidos", async () => {
  const query = { dest: "/public/liga/test/jornada/2" };
  const data = [[{ nombre: "Norte", modalidad: "flex_league" }], [{ id: "day", estado: "open" }]];
  check(await preview(query, [...data, [], [{ hora_inicio: "18:00:00", cupo_max: 12 }], [], []]),
    "Convocatoria · Liga Flex | Riviera Open", "Lugar abierto · 18:00", "/og-inv-flex.png?v=2");
  check(await preview(query, [...data, [{ id: "match" }], [], [], []]),
    "Norte · Liga Flex | Riviera Open", "Marcadores, parejas y tabla", "/og-reta.png?v=2");
});

it("mantiene la paleta monocroma en las nueve imágenes oficiales", () => {
  // Jest 27 cannot resolve the platform exports of sharp. Decode in native Node.
  const report = execFileSync(process.execPath, ["-e", `(async () => {
  const sharp = require("sharp");
  const results = [];
  const files = ["home", "reta", "inv-reta", "inv-equipos", "inv-remontada", "inv-americano",
    "inv-parejas", "inv-flex", "inv-duelo"];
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
