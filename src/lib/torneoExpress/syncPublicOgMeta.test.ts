import { buildTorneoExpressOgMeta } from "./syncPublicOgMeta";

it.each([
  ["round-robin", "Round Robin", "round-robin"],
  ["americano dinámico", "Americano", "americano"],
  ["2vs2", "Duelo 2 vs 2", "duelo"],
])("sincroniza título e imagen de %s", (modalidad, label, asset) => {
  const meta = buildTorneoExpressOgMeta({ torneoNombre: "Final", modalidad });
  expect(meta.title).toBe("Final · " + label + " | Riviera Open");
  expect(meta.image).toBe(window.location.origin + "/og-" + asset + ".png?v=3");
  expect(meta.twitterCard).toBe("summary_large_image");
});
