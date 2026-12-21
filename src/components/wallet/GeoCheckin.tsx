import React, { useState, useEffect } from "react";
import { request, walletError } from "./client";
import "./geo.css";
type Fix = { lat: number; lng: number; at: number; accuracy: number };
type Choice = { id: string; name: string; address: string; proof: string };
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
  radius: number;
  lat: number | null;
  lng: number | null;
  gps: boolean;
  qr: boolean;
};

export function locationOnce(): Promise<Fix> {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation)
      return reject(
        new Error("Este navegador no permite consultar la ubicación."),
      );
    navigator.geolocation.getCurrentPosition(
      ({ coords, timestamp }) => {
        if (
          coords.accuracy > 50 ||
          coords.accuracy <= 0 ||
          Date.now() - timestamp > 30000
        )
          return reject(
            new Error(
              "La ubicación es antigua o imprecisa. Inténtalo al aire libre.",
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
          new Error(
            e.code === 1
              ? "Permiso de ubicación denegado. Revisa los ajustes del navegador."
              : "No pudimos localizarte. Activa el GPS y vuelve a intentarlo.",
          ),
        ),
      { maximumAge: 0, timeout: 12000, enableHighAccuracy: true },
    );
  });
}
export function GeoCheckin({
  rid,
  remaining,
  refresh,
}: {
  rid: string;
  remaining: number;
  refresh: () => void;
}) {
  const [near, setNear] = useState<Nearby>(),
    [choice, choose] = useState(""),
    [msg, say] = useState(""),
    [busy, wait] = useState(false),
    [done, setDone] = useState<{ name: string; remaining: number }>();
  useEffect(() => {
    if (!near) return;
    const timer = setTimeout(
      () => {
        setNear(undefined);
        say("La ubicación caducó. Vuelve a comprobarla.");
      },
      Math.max(0, near.fix.at + 30000 - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [near]);
  async function submit() {
    if (busy) return;
    wait(true);
    say("");
    try {
      if (!near) {
        setDone(undefined);
        await request({ action: "view", rivieraId: rid });
        const fix = await locationOnce();
        const result = await request<Nearby>({
          action: "geo",
          operation: "nearby",
          rivieraId: rid,
          fix,
        });
        choose(result.clubs[0].id);
        setNear({ ...result, fix });
      } else {
        const club = near.clubs.find((c) => c.id === choice);
        if (!club) return;
        setNear(undefined);
        const result = await request<{ name: string; remaining: number }>({
          action: "geo",
          operation: "checkin",
          rivieraId: rid,
          visit: near.visit,
          club: club.id,
          proof: club.proof,
          fix: near.fix,
        });
        setDone(result);
        window.dispatchEvent(new Event("riviera-visit"));
        refresh();
      }
    } catch (e) {
      say(
        walletError(e) +
          (near ? " Consulta tu historial antes de repetir." : ""),
      );
    } finally {
      wait(false);
    }
  }
  return (
    <section className="rm-box rn-geo">
      <strong>RIVIERA NETWORK</strong>
      <div role="status">
        {done ? (
          <>
            <h3>¡Bienvenido a {done.name}!</h3>
            <p>Tu visita ha sido registrada correctamente.</p>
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
        ) : (
          <p>
            {msg ||
              "Usaremos tu ubicación una sola vez para encontrar tu club. No guardamos tus coordenadas."}
          </p>
        )}
      </div>
      <b>
        {near?.remaining ?? done?.remaining ?? remaining} visitas disponibles
      </b>
      {!done && (
        <button
          type="button"
          disabled={busy || remaining <= 0}
          onClick={submit}
        >
          {busy ? "Comprobando…" : "Realizar mi check-in"}
        </button>
      )}
      {near ? (
        <button type="button" onClick={() => setNear(undefined)}>
          Cancelar
        </button>
      ) : done ? (
        <button type="button" onClick={() => setDone(undefined)}>
          Listo
        </button>
      ) : (
        <small>
          También puedes mostrar tu QR en recepción si el club tiene escáner.
        </small>
      )}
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
