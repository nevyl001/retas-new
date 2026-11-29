import { applyBrandingSyncForOrganizador } from "./BrandingService";
import { shouldKeepDocumentMotherBrand } from "./documentMotherBrandPath";
import { readClubExperienceCache } from "./organizerResolver";
import {
  findOrganizerClubBinding,
  upsertRuntimeOrganizerClubBinding,
} from "../club-experience/organizerBindingResolver";
import type { ClubBrandingKey } from "../club-experience/types";
import { debugLog } from "../lib/debug/debugLog";

const PREMIUM_KEYS = new Set([
  "padel-court-series",
  "hack-padel",
  "valvidub-sports",
  "padelito-warehouse",
  "acapulco-padel-tour",
]);

function isMotherBrandOnlyPath(pathname: string): boolean {
  const path = pathname.replace(/\/+$/, "") || "/";
  return (
    path === "/auth/callback" ||
    path === "/auth/reset-password" ||
    path === "/admin-login" ||
    path === "/privacidad-terminos" ||
    shouldKeepDocumentMotherBrand(pathname)
  );
}

/**
 * Aplica de inmediato el branding premium cacheado (último club con upgrade).
 * Evita el flash Riviera→club mientras getSession() resuelve.
 * No aplica en rutas de marca madre ni si la caché no es un tenant premium.
 */
export function applyCachedClubExperienceIfSafe(): boolean {
  if (typeof window === "undefined") return false;
  if (isMotherBrandOnlyPath(window.location.pathname)) return false;

  const cached = readClubExperienceCache();
  if (!cached || !PREMIUM_KEYS.has(cached.brandingKey)) return false;

  // Tenants con upgrade resuelto por BD (p. ej. padelito-warehouse) no tienen
  // binding estático en ORGANIZADOR_CLUB_BINDINGS: sembrar el binding runtime
  // desde la caché evita pintar Riviera por defecto y borrar la caché antes de
  // que termine la consulta async.
  if (cached.organizadorId && !findOrganizerClubBinding(cached.organizadorId)) {
    upsertRuntimeOrganizerClubBinding({
      organizadorId: cached.organizadorId,
      brandingKey: cached.brandingKey as ClubBrandingKey,
      active: true,
      premiumBrandingEnabled: true,
    });
  }

  applyBrandingSyncForOrganizador(cached.organizadorId);
  debugLog("[branding] cache:applied", {
    brandingKey: cached.brandingKey,
    organizadorId: cached.organizadorId,
  });
  return true;
}
