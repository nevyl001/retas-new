/** Construye un ISO UTC aproximado desde fecha civil + minutos en TZ del club. */
export function civilDateAndMinutesToUtcIso(
  civilDate: string,
  minuteOfDay: number,
  timeZone: string
): string {
  const h = Math.floor(minuteOfDay / 60);
  const m = minuteOfDay % 60;
  const local = `${civilDate}T${String(h).padStart(2, "0")}:${String(m).padStart(
    2,
    "0"
  )}:00`;
  // Iterative offset like API helper.
  let guess = Date.parse(local + "Z");
  for (let i = 0; i < 3; i++) {
    const asLocal = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    }).formatToParts(new Date(guess));
    const parts = Object.fromEntries(asLocal.map((p) => [p.type, p.value]));
    const got = `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}`;
    const wantMs = Date.parse(local.replace("T", " ") + "Z");
    const gotMs = Date.parse(got.replace("T", " ") + "Z");
    if (!Number.isFinite(wantMs) || !Number.isFinite(gotMs)) break;
    guess += wantMs - gotMs;
  }
  return new Date(guess).toISOString();
}
