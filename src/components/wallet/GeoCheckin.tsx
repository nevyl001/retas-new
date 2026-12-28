import React, { useState, useEffect, useRef } from "react";
import { CooldownError, LocationFailure, request, walletError } from "./client";
import { getRivieraMarketingSiteBase } from "../../lib/rivieraOfficialSite";
import "./geo.css";
type Fix = { lat: number; lng: number; at: number; accuracy: number };
type Choice = {
  id: string;
  name: string;
  address: string;
  proof: string;
  distance?: number;
  radius?: number;
};
type GeoOption = {
  lat: number;
  lng: number;
  label: string;
  approximate: boolean;
};
type Nearby = { clubs: Choice[]; remaining: number; visit: string; fix: Fix };
export type Venue = {
  name: string;
  address: string;
  max_accuracy?: number;
  time_zone?: string;
  min_minutes?: number | null;
  radius: number;
  lat: number | null;
  lng: number | null;
  gps: boolean;
  qr: boolean;
};

export function locationOnce(limit = 50): Promise<Fix> {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation)
      return reject(
        new LocationFailure(
          "Este navegador no permite consultar la ubicación.",
        ),
      );
    navigator.geolocation.getCurrentPosition(
      ({ coords, timestamp }) => {
        if (!Number.isFinite(coords.accuracy) || coords.accuracy <= 0)
          return reject(
            new LocationFailure(
              "El dispositivo no informó una precisión GPS válida.",
            ),
          );
        const precision = "Precisión GPS: " + coords.accuracy + " m.";
        if (coords.accuracy > limit)
          return reject(
            new LocationFailure(
              precision +
                " Se requieren " +
                limit +
                " m o menos. Inténtalo al aire libre.",
            ),
          );
        if (
          !Number.isFinite(timestamp) ||
          Date.now() - timestamp > 30000 ||
          timestamp > Date.now() + 3000
        )
          return reject(
            new LocationFailure(
              precision + " La lectura ha caducado o su hora no es válida.",
            ),
          );
        resolve({
          lat: coords.latitude,
          lng: coords.longitude,
          accuracy: coords.accuracy,
          at: Math.floor(timestamp),
        });
      },
      (e) =>
        reject(
          new LocationFailure(
            e.code === 1
              ? "Permiso de ubicación denegado. Revisa los ajustes del navegador."
              : e.code === 3
                ? "Tiempo de espera agotado (timeout). No se obtuvo ubicación en 12 segundos."
                : e.code === 2
                  ? "Ubicación no disponible (position_unavailable). Comprueba la señal GPS."
                  : "El dispositivo no pudo determinar tu ubicación.",
          ),
        ),
      { maximumAge: 0, timeout: 12000, enableHighAccuracy: true },
    );
  });
}
async function bestFix(): Promise<Fix> {
  let best: Fix | undefined;
  for (let i = 0; i < 3; i++) {
    try {
      const fix = await locationOnce(100);
      if (!best || fix.accuracy < best.accuracy) best = fix;
      if (best.accuracy <= 20) break;
    } catch (error) {
      if (
        best &&
        error instanceof LocationFailure &&
        /timeout/.test(error.message)
      )
        break;
      if (
        !(error instanceof LocationFailure) ||
        /denegado|navegador|timeout/.test(error.message)
      )
        throw error;
      if (i === 2 && !best) throw error;
    }
  }
  if (!best || Date.now() - best.at > 30000)
    throw new LocationFailure("Lectura caducada.");
  return best;
}
export function GeoCheckin({
  rid,
  remaining,
  refresh,
  onCheckedIn,
}: {
  rid: string;
  remaining: number;
  refresh: () => void;
  onCheckedIn?: (result: { name: string; pending?: boolean; at: string }) => void;
}) {
  const mounted = React.useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const [near, setNear] = useState<Nearby>(),
    [choice, choose] = useState(""),
    [msg, say] = useState(""),
    [cooldown, setCooldown] = useState<{
      message: string;
      unlockLabel: string | null;
      network: boolean;
    } | null>(null),
    [busy, wait] = useState(false),
    [done, setDone] = useState<{ name: string; pending?: boolean; remaining: number }>();
  const anchor = useRef<HTMLElement>(null);
  useEffect(() => {
    if (window.location.hash === "#check-in")
      anchor.current?.scrollIntoView?.({ block: "center" });
  }, []);
  useEffect(() => {
    if (!near) return;
    anchor.current?.scrollIntoView?.({ block: "center" });
    const timer = setTimeout(
      () => {
        setNear(undefined);
        say(
          "La ubicación caducó. Vuelve a comprobarla o muestra el QR temporal en recepción si el club lo admite.",
        );
      },
      Math.max(0, near.fix.at + 30000 - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [near]);
  async function submit() {
    if (busy) return;
    wait(true);
    setCooldown(null);
    say("Buscando tu ubicación");
    try {
      let selection = near;
      let selected = choice;
      if (!selection) {
        setDone(undefined);
        const fix = await bestFix();
        if (!mounted.current) return;
        const result = await request<Nearby>({
          action: "geo",
          operation: "nearby",
          rivieraId: rid,
          fix,
        });
        if (!mounted.current) return;
        if (!result.clubs.length)
          throw new LocationFailure("No se encontró una sede autorizada.");
        selection = { ...result, fix };
        selected = result.clubs[0].id;
        if (result.clubs.length > 1) {
          choose(selected);
          setNear(selection);
          return;
        }
      }
      const club = selection.clubs.find((c) => c.id === selected);
      if (!club) return;
      setNear(undefined);
      say("Club detectado · " + club.name);
      const result = await request<{ name: string; pending?: boolean; remaining: number }>({
        action: "geo",
        operation: "checkin",
        rivieraId: rid,
        visit: selection.visit,
        club: club.id,
        proof: club.proof,
        fix: selection.fix,
      });
      setDone(result);
      onCheckedIn?.({
        name: result.name,
        pending: result.pending,
        at: new Date().toISOString(),
      });
      window.dispatchEvent(new Event("riviera-visit"));
      refresh();
    } catch (e) {
      if (e instanceof CooldownError) {
        say("");
        setCooldown({
          message: e.message,
          unlockLabel: e.unlockLabel,
          network: e.network,
        });
      } else if (e instanceof LocationFailure) {
        say(e.message.includes("denegado") ? "Activa tu ubicación para continuar."
          : /fuera del perímetro|no se detectó|No hay sedes/i.test(e.message)
            ? "No estás dentro de un club Riviera."
            : "No pudimos confirmar tu ubicación. Usa el QR temporal.");
      } else say(walletError(e));
    } finally {
      wait(false);
    }
  }
  const networkClubsUrl = getRivieraMarketingSiteBase();
  return (
    <section id="check-in" ref={anchor} className="rm-box rn-geo">
      <div role="status">
        {done ? (
          <>
            <h3>{done.pending ? "Solicitud enviada" : "Check-in realizado"}</h3>
            {done.pending ? <p>{done.name} · El club tiene 30 minutos para validar tu visita.</p> : <p>{done.name} · {done.remaining} {done.remaining === 1 ? "visita disponible" : "visitas disponibles"}.</p>}
          </>
        ) : near ? (
          <>
            <p>Ubicación detectada.</p>
            {near.clubs.map((c) => (
              <label key={c.id}>
                {near.clubs.length > 1 && (
                  <input
                    type="radio"
                    name="venue"
                    checked={choice === c.id}
                    onChange={() => choose(c.id)}
                  />
                )}
                <span>
                  <b>{c.name}</b>
                  <small>{c.address}</small>

                </span>
              </label>
            ))}
            <small>Confirma el club antes de registrar la visita.</small>
          </>
        ) : remaining <= 0 ? (
          <p>No tienes visitas disponibles.</p>
        ) : cooldown ? (
          <div className="rn-cooldown">
            <div className="rn-cooldown__head">
              <strong>
                {cooldown.network
                  ? "Visita reciente en otro club"
                  : "Visita registrada en este club"}
              </strong>
              {cooldown.unlockLabel ? (
                <span className="rn-cooldown__time">
                  Habilitado {cooldown.unlockLabel}
                </span>
              ) : (
                <small>{cooldown.message}</small>
              )}
            </div>
            {!cooldown.network && (
              <div className="rn-cooldown__foot">
                <span>Puedes visitar otro club de la red.</span>
                <a
                  className="rn-cooldown__link"
                  href={networkClubsUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Ver otros clubes de la red ↗
                </a>
              </div>
            )}
          </div>
        ) : (
          msg && <p>{msg}</p>
        )}
      </div>

      {!done && (
        <button
          type="button"
          disabled={busy || remaining <= 0}
          onClick={submit}
        >
          {busy
            ? "Comprobando…"
            : near
              ? "Confirmar visita"
              : "Realizar check-in"}
        </button>
      )}
      {near ? (
        <button
          type="button"
          onClick={() => {
            setNear(undefined);
          }}
        >
          Cancelar
        </button>
      ) : done ? (
        <button type="button" onClick={() => setDone(undefined)}>
          Listo
        </button>
      ) : null}
    </section>
  );
}

const VenueMap = React.lazy(() => import("./VenueMap"));
export function VenueSettings({
  name,
  value,
  save,
  expanded = false,
}: {
  expanded?: boolean;
  name: string;
  value?: Venue;
  save: (v: Venue) => Promise<void>;
}) {
  const [lat, setLat] = useState(String(value?.lat ?? "")),
    [lng, setLng] = useState(String(value?.lng ?? "")),
    [gps, setGps] = useState(!!value?.gps),
    [msg, say] = useState(""),
    [busy, wait] = useState(false);
  const [link, setLink] = useState(""),
    [radius, setRadius] = useState(String(value?.radius ?? 100)),
    [address, setAddress] = useState(value?.address ?? ""),
    [clubName, setClubName] = useState(value?.name ?? name),
    [options, setOptions] = useState<GeoOption[]>([]);
  const [tolerance, setTolerance] = useState(String(value?.max_accuracy ?? 50));
  const [reviewPoint, requireReview] = useState(false);
  const [confirmed, confirmPoint] = useState(false);
  useEffect(() => {
    confirmPoint(false);
  }, [lat, lng, address, radius, clubName]);
  function select(a: number, b: number) {
    if (busy) return;
    setLat(a.toFixed(7));
    setLng(b.toFixed(7));
    say("Punto ajustado. Revisa antes de guardar.");
  }
  function apply(c: GeoOption) {
    requireReview(true);
    confirmPoint(false);
    setLat(c.lat.toFixed(7));
    setLng(c.lng.toFixed(7));
    setOptions([]);
    setLink("");
    say(
      (c.approximate ? "Ubicación aproximada: " : "Ubicación encontrada: ") +
        c.label +
        ". Ajusta el marcador al club y revisa el perímetro antes de guardar.",
    );
  }
  // 1) enlace de Google Maps (coordenadas) → 2) búsqueda por dirección/nombre.
  // Nunca se inventan coordenadas: si nada coincide, se informa el motivo.
  async function resolve() {
    wait(true);
    setOptions([]);
    let linkReason = "",
      hint = "";
    try {
      if (link.trim()) {
        try {
          const p = await request<{
            lat?: number;
            lng?: number;
            center?: boolean;
            query?: string;
          }>({ action: "network", operation: "mapPoint", link: link.trim() });
          if (typeof p.lat === "number" && typeof p.lng === "number") {
            select(p.lat, p.lng);
            requireReview(!!p.center);
            confirmPoint(false);
            setLink("");
            say(
              p.center
                ? "El enlace indica el centro del mapa. Ajusta el marcador al club."
                : "Ubicación obtenida del enlace. Revisa el marcador antes de guardar.",
            );
            return;
          }
          hint = p.query ?? "";
        } catch (e) {
          linkReason = walletError(e);
        }
      }
      const { results } = await request<{ results: GeoOption[] }>({
        action: "network",
        operation: "geocode",
        name: hint || clubName,
        address: address,
      });
      if (results.length === 1) apply(results[0]);
      else {
        setOptions(results);
        say("Elige la ubicación correcta de la lista.");
      }
    } catch (e) {
      say((linkReason ? linkReason + " " : "") + walletError(e));
    } finally {
      wait(false);
    }
  }
  const valid =
    !!lat &&
    !!lng &&
    Math.abs(Number(lat)) <= 90 &&
    Math.abs(Number(lng)) <= 180 &&
    (Number(lat) !== 0 || Number(lng) !== 0);
  useEffect(() => {
    if (!valid) setGps(false);
  }, [valid]);
  async function diagnose() {
    wait(true);
    try {
      const fix = await bestFix();
      const radians = (angle: number) => (angle * Math.PI) / 180;
      const arc =
        Math.sin(radians(Number(lat) - fix.lat) / 2) ** 2 +
        Math.cos(radians(fix.lat)) *
          Math.cos(radians(Number(lat))) *
          Math.sin(radians(Number(lng) - fix.lng) / 2) ** 2;
      const meters = 12742000 * Math.asin(Math.sqrt(Math.min(1, arc)));
      const ok =
        fix.accuracy <= Number(tolerance) &&
        meters + fix.accuracy <= Number(radius);
      say(
        clubName +
          " · Distancia: " +
          meters.toFixed(1) +
          " m · Radio: " +
          radius +
          " m · Precisión GPS: " +
          fix.accuracy.toFixed(1) +
          " m · Máximo: " +
          tolerance +
          " m · " +
          (ok ? "Dentro del margen" : "Fuera del margen") +
          ". Sin registrar visita.",
      );
    } catch (e) {
      say(walletError(e));
    } finally {
      wait(false);
    }
  }
  async function here() {
    wait(true);
    try {
      const fix = await locationOnce();
      setLat(String(fix.lat));
      setLng(String(fix.lng));
      say(
        "Precisión de " +
          Math.ceil(fix.accuracy) +
          " m. Revisa antes de guardar.",
      );
    } catch (e) {
      say(walletError(e));
    } finally {
      wait(false);
    }
  }
  return (
    <details className="rn-geo" open={expanded}>
      <summary>Ubicación y métodos · {name}</summary>
      <form
        onChange={() => say("")}
        onSubmit={async (e) => {
          e.preventDefault();
          if (busy) return;
          if (link.trim()) {
            say("Localiza el enlace o bórralo antes de guardar.");
            return;
          }
          if (options.length || (valid && reviewPoint && !confirmed)) {
            say("Confirma el marcador y su perímetro antes de guardar.");
            return;
          }
          const meters = Number(radius);
          if (!Number.isInteger(meters) || meters < 10 || meters > 1000) {
            say(
              "El perímetro debe ser un número entero entre 10 y 1000 metros.",
            );
            return;
          }
          if ((gps || lat || lng) && !valid) {
            say("Comprueba las dos coordenadas de la sede.");
            return;
          }
          const f = new FormData(e.currentTarget);
          wait(true);
          try {
            await save({
              name: String(f.get("name")),
              address: String(f.get("address")),
              radius: Number(f.get("radius")),
              max_accuracy: Number(f.get("max_accuracy")),
              min_minutes: value?.min_minutes ?? null,
              time_zone: String(f.get("zone")),
              lat: lat ? Number(lat) : null,
              lng: lng ? Number(lng) : null,
              gps,
              qr: f.has("qr"),
            });
            requireReview(false);
            say("Configuración guardada.");
          } catch (err) {
            say(walletError(err));
          } finally {
            wait(false);
          }
        }}
      >
        <label>
          Nombre del club
          <input
            required
            name="name"
            maxLength={100}
            value={clubName}
            onChange={(e) => setClubName(e.target.value)}
          />
        </label>
        <label>
          Dirección
          <input
            name="address"
            maxLength={240}
            value={address}
            onChange={(e) => setAddress(e.target.value)}
          />
        </label>
        <button type="button" disabled={busy} onClick={here}>
          Usar mi ubicación actual
        </button>
        <label className="rn-link">
          Enlace de Google Maps
          <input
            value={link}
            placeholder="https://maps.app.goo.gl/…"
            onChange={(e) => setLink(e.target.value)}
          />
        </label>
        <button
          type="button"
          disabled={
            busy ||
            (!link.trim() &&
              address.trim().length < 4 &&
              clubName.trim().length < 4)
          }
          onClick={resolve}
        >
          Localizar en el mapa
        </button>
        <small>
          Datos de búsqueda ©{" "}
          <a
            href="https://www.openstreetmap.org/copyright"
            target="_blank"
            rel="noreferrer"
          >
            OpenStreetMap
          </a>
        </small>
        {options.length > 1 && (
          <ul className="rn-options" aria-label="Ubicaciones encontradas">
            {options.map((o) => (
              <li key={o.lat + "," + o.lng}>
                <button type="button" onClick={() => apply(o)}>
                  <span>{o.label}</span>{" "}
                  <small>
                    {o.lat}, {o.lng}
                  </small>
                </button>
              </li>
            ))}
          </ul>
        )}
        <label>
          Latitud
          <input
            type="number"
            min="-90"
            max="90"
            step="any"
            value={lat}
            required={gps || !!lng}
            onChange={(e) => setLat(e.target.value)}
          />
        </label>
        <label>
          Longitud
          <input
            type="number"
            min="-180"
            max="180"
            step="any"
            value={lng}
            required={gps || !!lat}
            onChange={(e) => setLng(e.target.value)}
          />
        </label>
        <label>
          Radio en metros
          <input
            type="number"
            required
            name="radius"
            min="10"
            max="1000"
            value={radius}
            onChange={(e) => setRadius(e.target.value)}
          />
        </label>
        <label>
          Precisión máxima en metros
          <input
            type="number"
            name="max_accuracy"
            required
            min={1}
            max={Math.max(50, Math.min(100, Number(radius)))}
            value={tolerance}
            onChange={(e) => setTolerance(e.target.value)}
          />
          <small>
            50 m por defecto. En interiores, el margen completo debe quedar
            dentro del radio.
          </small>
        </label>
        <label>
          Zona horaria del club
          <select name="zone" defaultValue={value?.time_zone || "America/Mexico_City"}>
            {["Mexico_City","Cancun","Tijuana","Hermosillo","Mazatlan","Chihuahua","Ciudad_Juarez","Matamoros","Ojinaga","Bahia_Banderas","Monterrey","Merida"].map(city =>
              <option key={city} value={"America/"+city}>{city.replace(/_/g," ")}</option>)}
          </select>
        </label>
        {valid && (
          <button type="button" onClick={diagnose} disabled={busy}>
            Comprobar perímetro sin registrar visita
          </button>
        )}
        {expanded && (
          <React.Suspense fallback={<small>Cargando mapa…</small>}>
            <VenueMap
              select={select}
              lat={valid ? Number(lat) : null}
              lng={valid ? Number(lng) : null}
              radius={Number(radius)}
            />
          </React.Suspense>
        )}
        <label>
          <input
            type="checkbox"
            disabled={!valid}
            checked={gps && valid}
            onChange={(e) => setGps(e.target.checked)}
          />
          Geo Check-in (GPS)
        </label>
        <label>
          <input type="checkbox" name="qr" defaultChecked={value?.qr ?? true} />
          QR Check-in
        </label>
        {!valid && (
          <small>
            Ingresa ambas coordenadas para habilitar GPS. Usa la ubicación
            actual solo desde el club.
          </small>
        )}
        {reviewPoint && valid && (
          <label>
            <input
              type="checkbox"
              checked={confirmed}
              onChange={(e) => confirmPoint(e.target.checked)}
            />
            Confirmo que el marcador y el perímetro corresponden al club
          </label>
        )}
        <button type="submit" disabled={busy}>
          Guardar ubicación y métodos
        </button>
        <p role="status">{msg}</p>
      </form>
    </details>
  );
}
