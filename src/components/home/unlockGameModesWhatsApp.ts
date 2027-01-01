/** WhatsApp de contacto para solicitar el desbloqueo de modos de juego y upgrades.
 * Único punto de verdad: sin pasarelas externas nuevas.
 */
const UNLOCK_WHATSAPP_NUMBER = "525514745677";
const UNLOCK_WHATSAPP_MESSAGE = "Me gustaría desbloquear todos los modos de juego";

export const UNLOCK_GAME_MODES_WHATSAPP_URL = `https://wa.me/${UNLOCK_WHATSAPP_NUMBER}?text=${encodeURIComponent(
  UNLOCK_WHATSAPP_MESSAGE
)}`;

export interface AccountUpgradeWhatsAppInput {
  clubName?: string | null;
  email?: string | null;
  planTier?: string | null;
  moduleTitle?: string | null;
}

export function buildAccountUpgradeWhatsAppUrl(
  input: AccountUpgradeWhatsAppInput
): string {
  const club = input.clubName?.trim() || "Riviera Open";
  const email = input.email?.trim() || "";
  const plan = input.planTier?.trim() || "";
  const moduleTitle = input.moduleTitle?.trim() || "";

  const headline = moduleTitle
    ? `Hola Riviera Open, quiero activar el módulo ${moduleTitle} en nuestra cuenta.`
    : "Hola Riviera Open, quiero conocer los upgrades disponibles para nuestra cuenta.";

  const metaParts = [
    `Club: ${club}`,
    email ? `Correo: ${email}` : null,
    plan ? `Plan actual: ${plan}` : null,
    moduleTitle ? `Módulo: ${moduleTitle}` : null,
  ].filter(Boolean);

  const text = `${headline} ${metaParts.join(" · ")}.`;
  return `https://wa.me/${UNLOCK_WHATSAPP_NUMBER}?text=${encodeURIComponent(text)}`;
}
