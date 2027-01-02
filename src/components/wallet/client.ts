import { supabase } from "../../lib/supabaseClient";

export class LocationFailure extends Error {}
export class IdentityMismatch extends Error {}
export class AccessRestricted extends Error {}
export class SessionRequired extends Error {}
export class CooldownError extends Error {
  unlockLabel: string | null;
  network: boolean;
  constructor(message: string, unlockLabel: string | null, network: boolean) {
    super(message);
    this.unlockLabel = unlockLabel;
    this.network = network;
  }
}
export type Provider = "apple" | "google";
export type Pass = {
  provider: Provider;
  issued_at: string | null;
  synced_at: string | null;
  installed: boolean | null;
  last_error: string | null;
  next_sync: string | null;
};
export const providerNames = { apple: "Apple Wallet", google: "Google Wallet" };

export function providerStatus(p: Pass) {
  if (!p.issued_at)
    return p.last_error ? "Error de emisión" : "Preparando emisión";
  if (p.provider === "apple" && p.installed) return "Dispositivo registrado";
  if (p.provider === "google" && p.installed) return "Guardada en Google";
  return "Emitida · instalación sin confirmar";
}

type Retry = { nextAt?: string; serverAt?: string; zone?: string; scope?: string };
export function formatUnlockWindow(payload: Retry | null): {
  unlockLabel: string | null;
  network: boolean;
} {
  const next = Date.parse(payload?.nextAt || "");
  const server = Date.parse(payload?.serverAt || "");
  const network = payload?.scope === "network";
  if (!Number.isFinite(next) || !Number.isFinite(server)) {
    return { unlockLabel: null, network };
  }
  const timeZone = payload?.zone || "America/Mexico_City";
  const date = new Intl.DateTimeFormat("es-MX", {
    timeZone,
    day: "numeric",
    month: "long",
    year: "numeric",
  });
  const day =
    date.format(next) === date.format(server)
      ? "hoy"
      : date.format(next) === date.format(server + 86400000)
        ? "mañana"
        : "el " + date.format(next);
  if (!network && new Intl.DateTimeFormat("es-MX", {
    timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).format(next) === "00:01") {
    return { unlockLabel: day + " a las 00:01 · Hora del centro de México", network };
  }
  const time = new Intl.DateTimeFormat("es-MX", {
    timeZone,
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).format(next);
  return { unlockLabel: `${day} a las ${time}`, network };
}

export function nextVisit(payload: Retry | null, reception = false) {
  const { unlockLabel, network } = formatUnlockWindow(payload);
  if (!unlockLabel)
    return reception
      ? "Ya hay una visita dentro del intervalo permitido."
      : "Ya registraste una visita en este club. Espera el intervalo indicado por recepción.";
  const when = `Disponible nuevamente ${unlockLabel}.`;
  if (network)
    return (reception ? "El jugador acaba de registrar una visita en otro club. " : "Acabas de registrar una visita en otro club. ") + when;
  return reception
    ? "El jugador ya registró una visita en este club. " + when + " Puede visitar otro club de la red."
    : "Ya registraste una visita en este club. " + when + " Puedes visitar otro club de la red.";
}

export async function request<T>(body: Record<string, unknown>, signal?: AbortSignal): Promise<T> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (body.admin || body.action === "network") {
    const { data } = await supabase.auth.getSession();
    if (!data.session) throw new Error("Inicia sesión como administrador.");
    headers.Authorization = "Bearer " + data.session.access_token;
  }
  const response = await fetch("/api/wallet", {
    signal,
    method: "POST",
    headers,
    credentials: "same-origin",
    cache: "no-store",
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    if (body.admin && body.action === "memberships" && body.operation === "confirmManual") {
      const payload = await response.json().catch(() => null);
      const errors: Record<string, string> = {
        manual_disabled: "El registro manual no está disponible en este piloto.",
        manual_missing: "Falta habilitar el registro manual en la base de datos. Contacta al administrador.",
        duplicate_reference: "Este pago ya tiene un registro. Consulta el historial antes de continuar.",
        stale: "Cambió el precio, la solicitud o la vigencia. Actualiza la ficha y vuelve a verificar el pago.",
        inactive: "El jugador necesita una tarjeta activa para registrar el pago.",
        date: "Elige un vencimiento válido que extienda el periodo pagado.",
        reference: "Usa una referencia válida o deja la referencia vacía y escribe una nota de comprobación.",
        unverified: "Verifica el importe del pago antes de confirmar.",
      };
      if (response.status === 401) throw new Error("La sesión de administrador venció. Vuelve a ingresar.");
      if (Object.prototype.hasOwnProperty.call(errors, payload?.error)) throw new Error(errors[payload.error]);
      if (response.status === 403) throw new Error("Sin permiso para registrar BLACK. Verifica el acceso maestro y la habilitación del jugador.");
      throw new Error("No se pudo confirmar el pago. Revisa el historial antes de reintentar.");
    }
    if (body.action === "sendOtp") {
      if (response.status === 422) throw new IdentityMismatch();
      if (response.status === 429)
        throw new Error(
          "Espera al menos un minuto antes de reintentar. Si agotaste tus intentos, vuelve más tarde.",
        );
      throw new Error(
        "El envío de códigos no está disponible temporalmente. Vuelve a intentarlo en un minuto.",
      );
    }
    if(body.action==="network" && ["scan","confirm","approve"].includes(String(body.operation))){
      const payload=await response.json().catch(()=>null);
      const code=payload?.error;
      if(code==="duplicate")throw new Error(nextVisit(payload,true));
      const reasons:Record<string,string>={
        expired:"La solicitud venció. Pide al jugador que vuelva a solicitar el check-in.",
        invalid_qr:"Código no válido. Pide al jugador que actualice Riviera Privileges.",
        photo_required:"Se necesita una foto oficial. El jugador puede utilizar GPS.",
        inactive:"Credencial o sesión inactiva. Vuelve a abrir Riviera Privileges.",
        conflict:"Código utilizado. Revisa el historial.",
        quota:"No hay visitas disponibles.",
        review_required:"La confirmación venció. Vuelve a escanear.",
      };
      if(Object.prototype.hasOwnProperty.call(reasons,code))throw new Error(reasons[code]);
    }
    if (body.action === "geo") {
      const payload = await response.json().catch(() => null);
      const code = payload?.error;
      if (code === "duplicate") {
        const info = formatUnlockWindow(payload);
        throw new CooldownError(nextVisit(payload), info.unlockLabel, info.network);
      }
      if (code === "outside" && payload.nearest === null)
        throw new LocationFailure("No hay sedes autorizadas con GPS activo.");
      if (code === "outside" && payload.nearest) {
        const { name, distance, radius, reason } = payload.nearest;
        const why = reason === "distance"
          ? "Estás fuera del perímetro."
          : "La distancia más el margen de precisión supera el radio.";
        throw new LocationFailure(
          `Sede autorizada más cercana: ${name}. Distancia: ${distance} m · Radio: ${radius} m. ${why}`,
        );
      }
      const errors: Record<string, string> = {
        outside:
          "No se detectó un club autorizado dentro del perímetro. Acércate a la recepción.",
        quota: "No tienes visitas disponibles.",
        location:
          "La ubicación es imprecisa o ha caducado. Vuelve a localizarte.",
        inactive: "Vuelve a abrir tu credencial para continuar.",
        disabled: "La red está desactivada.",
      };
      if (code === "outside" || code === "location") throw new LocationFailure(errors[code]);
      if (errors[code]) throw new Error(errors[code]);
    }
    if (
      body.action === "network" &&
      (body.operation === "mapPoint" || body.operation === "geocode")
    ) {
      const code = await response
        .json()
        .then((x) => x.error)
        .catch(() => null);
      const errors: Record<string, string> = {
        map_link_invalid:
          "El enlace no es válido. Pégalo completo desde Google Maps.",
        map_link_unsupported:
          "Solo se admiten enlaces de Google Maps (maps.app.goo.gl o google.com/maps).",
        map_link_unresolved:
          "No pudimos abrir el enlace corto. Copia el enlace completo desde el navegador.",
        map_link_no_coordinates:
          "Ese enlace de Google Maps no incluye coordenadas.",
        geocode_busy:
          "Hay otra búsqueda en curso. Espera unos segundos antes de reintentar.",
        geocode_invalid:
          "Escribe el nombre o la dirección del club (mínimo 4 caracteres).",
        geocode_no_results:
          "No encontramos esa dirección. Revisa calle, número y ciudad, o toca el mapa para colocar el punto.",
        geocode_unavailable:
          "El servicio de búsqueda de direcciones no responde. Inténtalo en un minuto o coloca el punto en el mapa.",
        disabled:
          "Riviera Network está desactivada; actívala para configurar sedes.",
      };
      if (code && errors[code]) throw new Error(errors[code]);
      if (response.status === 429)
        throw new Error("Demasiadas búsquedas. Espera un minuto.");
    }
    const messages: Record<number, string> = {
      400: "Revisa los datos ingresados.",
      401: "Se requiere un nuevo código de acceso.",
      403: "Acceso denegado. Verifica el código y la vigencia de la credencial.",
      404: "No se encontró una identidad activa.",
      409: "Hay una actualización en curso. Inténtalo en un momento.",
      429: "Demasiados intentos. Espera un minuto.",
    };
    if (response.status === 403 && body.action === "confirmOtp")
      throw new Error(
        "El código no es válido o ha vencido. Revisa tus datos e inténtalo de nuevo.",
      );
    if (response.status === 403 && body.action === "status")
      throw new AccessRestricted(messages[403]);
    if (response.status === 401) throw new SessionRequired(messages[401]);
    throw new Error(
      messages[response.status] ||
        "Riviera ID Digital no está disponible en este momento.",
    );
  }
  if (
    response.headers
      .get("content-type")
      ?.includes("application/vnd.apple.pkpass")
  ) {
    return (await response.blob()) as T;
  }
  return response.json();
}

export function walletError(error: unknown) {
  return error instanceof Error &&
    !(error instanceof TypeError || error instanceof SyntaxError)
    ? error.message
    : "No se pudo conectar. Inténtalo de nuevo.";
}
