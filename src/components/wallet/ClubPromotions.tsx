import { pendingClaims, visiblePromotions } from "../../lib/visiblePromotions";
import { supabase } from "../../lib/supabaseClient";
import { normalizeRedeemUrl, redeemHref } from "../../lib/redeemWhatsapp";
import React, { useEffect, useState } from "react";
import { request } from "./client";
import "./playerPromotions.css";
import { ClubEmblem } from "./clubIdentity";

export type PromoStep = {
  redeem_whatsapp_url?: string | null;
  id: string;
  min_checkins: number;
  reward_label: string;
  eligibility: "ALL" | "BLACK";
  checkins?: number;
  cycle_index?: number;
  status?: "locked" | "unlocked";
  starts_at?: string | null;
  ends_at?: string | null;
};
export type PromoClaim = {
  redeem_whatsapp_url?: string | null;
  id: string;
  step: string | null;
  min_checkins: number;
  reward_label: string;
  eligibility: "ALL" | "BLACK";
  checkins?: number;
  cycle_index?: number;
  unlocked_at: string;
  redeemed_at: string | null;
};
export type PromoClub = {
  whatsapp?: string | null;
  club: string;
  name: string;
  visits: number;
  last_visit: string;
  steps: PromoStep[];
  claims: PromoClaim[];
};
type PersonalOffer = {
  id: string;
  name: string;
  whatsapp?: string | null;
  perk: { label: string; eligibility: "ALL" | "BLACK"; until: string; unlocked: boolean };
};
export type PromoCatalog = { revoked?: string[]; personal?: PersonalOffer[]; plan: "ID" | "BLACK"; clubs: PromoClub[] };

const shortDate = new Intl.DateTimeFormat("es-MX", {
  day: "numeric",
  month: "short",
  timeZone: "America/Mexico_City",
});

export const PROMO_REFRESH_EVENT = "riviera-promo-refresh";
const PROMO_FALLBACK_MS = 60_000;

export function notifyPromoRefresh() {
  window.dispatchEvent(new Event(PROMO_REFRESH_EVENT));
}

function stepStartsLater(step: PromoStep, now = Date.now()) {
  if (!step.starts_at) return false;
  const starts = Date.parse(step.starts_at);
  return Number.isFinite(starts) && starts > now;
}

// La vigencia personal incluye el día completo en el centro de México.
function personalEnd(offer: PersonalOffer) {
  return Date.parse(offer.perk.until + "T23:59:59.999-06:00") + 1;
}

function visibleCatalog(catalog: PromoCatalog): PromoCatalog {
  const now = Date.now();
  const revoked = new Set(catalog.revoked);
  const personal = (catalog.personal || []).filter(offer =>
    !revoked.has(offer.id) && personalEnd(offer) > now,
  );
  return { ...catalog, personal, clubs: visiblePromotions(catalog.clubs, now) };
}

async function closeRevokedAlerts(ids: string[]) {
  if (!ids.length || !navigator.serviceWorker?.getRegistrations) return;
  const tags = new Set(ids.map(id => "riviera-clubs-" + id));
  const registrations = await navigator.serviceWorker.getRegistrations();
  for (const registration of registrations) {
    if (!registration.getNotifications) continue;
    const alerts = await registration.getNotifications();
    for (const alert of alerts) if (tags.has(alert.tag)) alert.close();
  }
}

export function useClubPromotions(rid: string, refreshKey: unknown = 0) {
  const [catalog, setCatalog] = useState<PromoCatalog>();
  const [failed, setFailed] = useState(false);
  const clubIds = catalog?.clubs.map(c => c.club).sort().join(",") || "";
  useEffect(() => {
    if (!clubIds || !supabase.channel) return;
    // Cada canal confirma por separado, pero la consulta ya incluye todas las sedes.
    let revalidate: number | undefined;
    const channels = clubIds.split(",").map(id =>
      supabase.channel("club-promos-" + id)
        .on("broadcast", { event: "refresh" }, notifyPromoRefresh)
        .subscribe(status => {
          if (status !== "SUBSCRIBED") return;
          window.clearTimeout(revalidate);
          revalidate = window.setTimeout(notifyPromoRefresh, 150);
        }),
    );
    return () => {
      window.clearTimeout(revalidate);
      channels.forEach(channel => void supabase.removeChannel(channel));
    };
  }, [clubIds]);

  useEffect(() => {
    if (!catalog) return;
    const ends = catalog.clubs.flatMap(c => c.steps.map(s => Date.parse(s.ends_at || ""))).filter(Number.isFinite);
    ends.push(...(catalog.personal || []).map(personalEnd));
    if (!ends.length) return;
    const delay = Math.max(0, Math.min(...ends) - Date.now());
    const timer = window.setTimeout(() => {
      setCatalog(prev => prev && visibleCatalog(prev));
    }, Math.min(delay, 2147483647));
    return () => window.clearTimeout(timer);
  }, [catalog]);
  useEffect(() => {
    let live = true;
    setCatalog(undefined);
    setFailed(false);
    let version = 0;
    const refresh = () => {
      if (document.hidden) return;
      const current = ++version;
      void request<PromoCatalog>({ action: "clubInbox", rivieraId: rid, operation: "steps" })
        .then((v) => {
          if (!live || current !== version) return;
          if (!Array.isArray(v?.clubs)) throw new Error();
          setFailed(false);
          // Delivery in the card does not depend on browser notification permissions.
          void closeRevokedAlerts(v.revoked || []).catch(() => undefined);
          setCatalog(visibleCatalog(v));
        })
        .catch(() => {
          if (!live || current !== version) return;
          setCatalog(undefined);
          setFailed(true);
        });
    };
    refresh();
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("focus", refresh);
    window.addEventListener("pageshow", refresh);
    window.addEventListener(PROMO_REFRESH_EVENT, refresh);
    const timer = window.setInterval(refresh, PROMO_FALLBACK_MS);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("focus", refresh);
      window.removeEventListener("pageshow", refresh);
      window.removeEventListener(PROMO_REFRESH_EVENT, refresh);
      live = false;
    };
  }, [rid, refreshKey]);
  return { catalog, failed };
}

export const checkins = (n: number) => n + (n === 1 ? " check-in" : " check-ins");

const filters = ["Todos", "Listas", "Por desbloquear", "BLACK"] as const;
type Filter = typeof filters[number];

function matches(filter: Filter, tone: string, eligibility: string) {
  if (filter === "BLACK") return eligibility === "BLACK";
  if (filter === "Listas") return tone === "ready";
  return filter === "Todos" || tone !== "ready";
}

function summary(club: PromoClub, plan: string) {
  const ready = club.steps.filter(s => stepState(club, s, plan).tone === "ready").length;
  if (ready) {
    const badge = ready === 1 ? "1 lista" : ready + " listas";
    return { badge, text: badge + " para canjear", ready: true };
  }
  const missing = (s: PromoStep) => Math.max(0, s.min_checkins - (s.checkins ?? club.visits));
  const next = club.steps.filter(s => !stepStartsLater(s) && stepState(club, s, plan).tone === "wait")
    .sort((a, b) => missing(a) - missing(b))[0];
  if (next && missing(next)) {
    const remaining = checkins(missing(next));
    const benefit = next.reward_label.match(/^\d+\s*%/)?.[0] || next.reward_label;
    return { badge: "A " + remaining, text: "Siguiente: " + benefit + " en " + remaining };
  }
  if (club.steps.length && club.steps.every(s => stepState(club, s, plan).tone === "black")) {
    return { badge: "Solo BLACK", text: "Promociones exclusivas BLACK" };
  }
  if (club.steps.length && club.steps.every(s => stepStartsLater(s))) {
    return { badge: "Próximamente", text: "Promociones próximas" };
  }
  return { badge: "Ver promos", text: checkins(club.visits) };
}

function stepState(club: PromoClub, step: PromoStep, plan: string) {
  if (step.eligibility === "BLACK" && plan !== "BLACK")
    return { tone: "black", label: "Bloqueada" };
  const claim = club.claims.find((c) => c.step === step.id);
  if (!stepStartsLater(step) && (step.status === "unlocked" || (claim && !claim.redeemed_at)))
    return { tone: "ready", label: "Desbloqueado" };
  const count = step.checkins ?? club.visits;
  return { tone: "wait", label: count + "/" + step.min_checkins };
}

function CycleReceipt({ club, step }: { club: PromoClub; step: PromoStep }) {
  const receipt = club.claims.find(c => c.step === step.id && c.redeemed_at);
  if (!receipt?.redeemed_at) return null;
  return (
    <small className="rc29-cycle">
      <strong>Beneficio adquirido · {shortDate.format(new Date(receipt.redeemed_at))}</strong>
      {receipt.reward_label !== step.reward_label && <span>{receipt.reward_label}</span>}
      <span>Nuevo ciclo iniciado · {step.checkins ?? 0}/{step.min_checkins} check-ins</span>
    </small>
  );
}

export function ClubPromotions({
  rid,
  plan,
  onPrivileges,
}: {
  rid: string;
  plan: "ID" | "BLACK";
  onPrivileges: () => void;
}) {
  const { catalog, failed } = useClubPromotions(rid);
  const [filter, setFilter] = useState<Filter>("Todos");
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  function action(club: Pick<PromoClub, "name" | "whatsapp">, label: string, tone: string, own?: string | null) {
    if (tone === "black") return (
      <button type="button" className="rp-action" onClick={onPrivileges}>
        Quiero acceder a esta promoción
      </button>
    );
    if (tone !== "ready") return null;
    const text = "Quiero canjear esta promoción de " + club.name + ": " + label + " (Riviera ID: " + rid + ").";
    const href = redeemHref(own, club.whatsapp, text);
    if (!href) return <span className="rp-note">Canjea tu promo en caja</span>;
    return (
      <a className="rp-action"
        href={href}
        target="_blank" rel="noopener noreferrer">Canjear por WhatsApp <span aria-hidden="true">→</span></a>
    );
  }
  if (failed)
    return (
      <section className="rm-box rc29-promos" aria-label="Promociones">
        <p role="status">No se pudieron cargar tus promociones. Vuelve a abrir la tarjeta.</p>
      </section>
    );
  if (!catalog)
    return (
      <section className="rm-box rc29-promos" aria-label="Promociones">
        <p role="status">Consultando promociones…</p>
      </section>
    );
  const effectivePlan = catalog.plan === "BLACK" ? plan : "ID";
  const clubs = catalog.clubs.map(club => ({
    ...club,
    steps: club.steps.filter(step => matches(filter, stepState(club, step, effectivePlan).tone, step.eligibility)),
  })).filter(club => club.steps.length);
  const personal = (catalog.personal || []).map(offer => ({
    ...offer,
    locked: offer.perk.eligibility === "BLACK" && (effectivePlan !== "BLACK" || !offer.perk.unlocked),
  })).filter(offer => matches(filter, offer.locked ? "black" : "ready", offer.perk.eligibility));

  return (
    <section className="rp-panel" aria-label="Promociones">
      <div className="rp-heading">
        <h3>Promociones</h3>
        <span aria-live="polite">{clubs.length} {clubs.length === 1 ? "club" : "clubes"}</span>
      </div>
      <div className="rp-filters" role="group" aria-label="Filtrar promociones">
        {filters.map(f => (
          <button type="button" key={f} aria-pressed={filter === f} onClick={() => {
            if (filter !== f) { setFilter(f); setExpanded({}); }
          }}>{f}</button>
        ))}
      </div>
      {personal.map(({ id, name, perk, locked, whatsapp }) => (
        <article className={locked ? "rp-offer" : "rp-offer rp-ready"} key={id}>
          <small>{name} · Invitación personal</small>
          <strong>{perk.label}</strong>
          <small>{perk.eligibility === "BLACK" && "Solo BLACK · "}
            Hasta {shortDate.format(new Date(perk.until + "T12:00:00Z"))}
          </small>
          <span className={locked ? "rp-note" : "rp-unlocked"}>{locked ? "Bloqueada" : "Desbloqueado"}</span>
          {action({ name, whatsapp }, perk.label, locked ? "black" : "ready")}
        </article>
      ))}
      {!personal.length && !clubs.length && (
        <p role="status">{filter === "Todos" ? "Aún no hay promociones activas en las sedes que has visitado." :
          "No hay promociones con este filtro."}</p>
      )}
      {clubs.map(club => {
        const open = expanded[club.club] ?? (filter === "Listas");
        const { badge, ready } = summary(club, effectivePlan);
        const first = club.steps[0];
        const sharedEnd = club.steps.every(s => s.ends_at === first.ends_at) && first.ends_at;
        const sharedStart = stepStartsLater(first) && club.steps.every(s => s.starts_at === first.starts_at) && first.starts_at;
        const sharedBlack = club.steps.every(s => s.eligibility === "BLACK");
        return (
          <article key={club.club} className="rp-club">
            <button type="button" className="rp-toggle" aria-expanded={open}
              onClick={() => setExpanded(prev => ({ ...prev, [club.club]: !open }))}>
              <ClubEmblem name={club.name} size="sm" />
              <span className="rp-name"><strong>{club.name}</strong><small>{checkins(club.visits)}</small></span>
              <span className={ready ? "rp-badge rp-ready" : "rp-badge"}>{badge}</span>
              <span aria-hidden="true" className="rp-chevron" />
            </button>
            {open && <>
              {(sharedStart || sharedEnd || sharedBlack) && <div className="rp-meta">
                {sharedBlack && <span>Solo BLACK</span>}
                {sharedStart && <span>Desde {shortDate.format(new Date(sharedStart))}</span>}
                {sharedEnd && <span>Vigente hasta {shortDate.format(new Date(sharedEnd))}</span>}
              </div>}
              <ol>
                {club.steps.map(step => {
                  const state = stepState(club, step, effectivePlan);
                  const unlocked = state.tone === "ready";
                  const progress = Math.min(100, (step.checkins ?? club.visits) / step.min_checkins * 100);
                  return (
                    <li key={step.id} className={unlocked ? "rp-ready" : undefined}>
                      <div className="rp-title">
                        <strong>{step.reward_label}</strong>
                        <small>{unlocked ? `${step.min_checkins}/` : ""}{checkins(step.min_checkins)}</small>
                      </div>
                      <div className="rp-meta">
                        {!sharedBlack && step.eligibility === "BLACK" && <span>Solo BLACK</span>}
                        {!sharedStart && stepStartsLater(step) && step.starts_at && <span>Desde {shortDate.format(new Date(step.starts_at))}</span>}
                        {!sharedEnd && step.ends_at && <span>Vigente hasta {shortDate.format(new Date(step.ends_at))}</span>}
                        {state.tone === "wait" && <span className="rp-track" aria-hidden="true"><i style={{ width: progress + "%" }} /></span>}
                        <span className={unlocked ? "rp-unlocked" : undefined}>{state.label}</span>
                      </div>
                      <CycleReceipt club={club} step={step} />
                      {action(club, step.reward_label, state.tone, step.redeem_whatsapp_url)}
                    </li>
                  );
                })}
              </ol>
            </>}
          </article>
        );
      })}
    </section>
  );
}

type StepDraft = {
  redeem_whatsapp_url?: string | null;
  id?: string;
  min_checkins: string;
  reward_label: string;
  eligibility: "ALL" | "BLACK";
  status: "active" | "paused";
  starts_at: string;
  ends_at: string;
};
const invalidLink = (step: StepDraft) =>
  Boolean(step.redeem_whatsapp_url?.trim() && !normalizeRedeemUrl(step.redeem_whatsapp_url));

type ClubClaim = PromoClaim & { rid: string };
const dayInput = (iso?: string | null) =>
  iso
    ? new Intl.DateTimeFormat("en-CA", { timeZone: "America/Mexico_City" }).format(new Date(iso))
    : "";

const inboxCall = <T,>(command: string, args = {}) =>
  request<T>({ action: "network", operation: "inbox", command, ...args });

/** Recepción: una sola tabla de promociones. */
export function ClubPromoSteps({
  onSaved,
}: {
  onSaved?: (steps: StepDraft[]) => void | Promise<void>;
}) {
  const [validateLinks, setValidateLinks] = useState(false);
  const [whatsapp, setWhatsapp] = useState("");
  // 0220 saves both channels together. Retain the independent invitation setting.
  const invitationChannel = React.useRef("");
  const savedSteps = React.useRef<StepDraft[]>([]);
  const [steps, setSteps] = useState<StepDraft[]>();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const load = async () => {
    const data = await inboxCall<{ whatsapp?: string; redemption_whatsapp?: string; steps: (Omit<PromoStep, "status"> & { status: "active" | "paused"; starts_at?: string | null })[] }>("steps");
    const next = data.steps.map((s) => ({
      id: s.id,
      redeem_whatsapp_url: s.redeem_whatsapp_url || "",
      min_checkins: String(s.min_checkins),
      reward_label: s.reward_label,
      eligibility: s.eligibility,
      status: s.status,
      starts_at: dayInput(s.starts_at),
      ends_at: dayInput(s.ends_at),
    }));
    setWhatsapp(data.whatsapp || "");
    invitationChannel.current = data.redemption_whatsapp || "";
    savedSteps.current = next;
    setSteps(next);
    return next;
  };
  useEffect(() => {
    load().catch(() => setStatus("No se pudieron cargar las promociones."));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const edit = (index: number, patch: Partial<StepDraft>) =>
    setSteps((prev) => prev?.map((s, i) => (i === index ? { ...s, ...patch } : s)));
  function retire(index: number, action: "remove" | "pause") {
    const step = steps?.[index];
    if (!step) return;
    const apply = (rows: StepDraft[]) => action === "remove"
      ? rows.filter((row, i) => step.id ? row.id !== step.id : i !== index)
      : rows.map((row, i) => (step.id ? row.id === step.id : i === index)
          ? { ...row, status: "paused" as const } : row);
    if (!step.id) {
      setSteps(prev => prev && apply(prev));
      return;
    }
    void run(async () => {
      await inboxCall("saveSteps", { change: { id: step.id, action } });
      savedSteps.current = apply(savedSteps.current);
      setSteps(prev => prev && apply(prev));
      notifyPromoRefresh();
      await syncInvitations(savedSteps.current, action === "remove" ? "Promoción eliminada." : "Promoción pausada.");
    });
  }
  async function syncInvitations(saved: StepDraft[], message: string) {
    try {
      await onSaved?.(saved);
      setStatus(message);
    } catch {
      setStatus(message + " No se pudo actualizar el redactor de invitaciones.");
    }
  }
  async function run(task: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setStatus("");
    try {
      await task();
    } catch {
      setStatus("No se pudo guardar. Revisa los números de WhatsApp y las promociones.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="ci-steps" aria-label="Promociones por check-ins">
      {steps && (
        <fieldset disabled={busy}>
          <div className="ci-channels">
            <label>WhatsApp del club
              <input maxLength={512} value={whatsapp} onChange={e => setWhatsapp(e.target.value)} placeholder="+52 55 1234 5678" />
            </label>
          </div>
          <small>Cada promoción puede tener su propio enlace. Si lo dejas vacío, se usará el WhatsApp del club.</small>
          {steps.length > 0 && <div className="ci-step ci-step--head" aria-hidden="true">
            <span>Check-ins</span>
            <span>Beneficio</span>
            <span>Plan</span>
            <span>Estado</span>
            <span>Vigencia</span>
            <span>Acción</span>
          </div>}
          {steps.map((step, i) => (
            <div className="ci-step" key={step.id || "nuevo-" + i}>
              <label>
                <span className="ci-step__label">Check-ins</span>
                <input
                  type="number"
                  min={1}
                  max={999}
                  aria-label="Check-ins"
                  value={step.min_checkins}
                  onChange={(e) => edit(i, { min_checkins: e.target.value })}
                />
              </label>
              <label>
                <span className="ci-step__label">Beneficio</span>
                <input
                  maxLength={120}
                  aria-label="Beneficio"
                  value={step.reward_label}
                  placeholder="Bebida gratis"
                  onChange={(e) => edit(i, { reward_label: e.target.value })}
                />
              </label>
              <label>
                <span className="ci-step__label">Plan</span>
                <select
                  aria-label="Plan"
                  value={step.eligibility}
                  onChange={(e) => edit(i, { eligibility: e.target.value as StepDraft["eligibility"] })}
                >
                  <option value="ALL">Todos</option>
                  <option value="BLACK">Solo BLACK</option>
                </select>
              </label>
              <label>
                <span className="ci-step__label">Estado</span>
                <select
                  aria-label="Estado"
                  value={step.status}
                  onChange={(e) => e.target.value === "paused" ? retire(i, "pause") : edit(i, { status: "active" })}
                >
                  <option value="active">Activa</option>
                  <option value="paused">Pausada</option>
                </select>
              </label>
              <div className="ci-step__dates">
                <span className="ci-step__label">Vigencia</span>
                <label>
                  <span className="ci-vh">Desde</span>
                  <input
                    type="date"
                    aria-label="Desde"
                    value={step.starts_at}
                    onChange={(e) => edit(i, { starts_at: e.target.value })}
                  />
                </label>
                <label>
                  <span className="ci-vh">Hasta</span>
                  <input
                    type="date"
                    aria-label="Hasta"
                    value={step.ends_at}
                    onChange={(e) => edit(i, { ends_at: e.target.value })}
                  />
                </label>
              </div>
              <button type="button" onClick={() => retire(i, "remove")}>
                Quitar
              </button>
              <label className="ci-step__link">
                Link WhatsApp de esta promo
                <input
                  aria-label="Link WhatsApp de esta promo"
                  aria-invalid={validateLinks && invalidLink(step)}
                  value={step.redeem_whatsapp_url || ""}
                  onChange={e => edit(i, { redeem_whatsapp_url: e.target.value })}
                  placeholder="https://wa.me/..."
                  autoCapitalize="none"
                  spellCheck={false}
                />
                {validateLinks && invalidLink(step) && (
                  <small role="alert">Usa un enlace HTTPS de WhatsApp o un número internacional.</small>
                )}
              </label>
            </div>
          ))}
          <div className="ci-steps__actions">
            {steps.length < 8 && (
              <button
                type="button"
                onClick={() =>
                  setSteps([
                    ...steps,
                    { min_checkins: "", reward_label: "", eligibility: "ALL", status: "active", starts_at: "", ends_at: "" },
                  ])
                }
              >
                Agregar promoción
              </button>
            )}
            <button
              type="button"
              onClick={() =>
                void run(async () => {
                  setValidateLinks(true);
                  if (steps.some(invalidLink)) return;
                  const rules = (items: StepDraft[]) =>
                    JSON.stringify(items, (key, value) => key === "redeem_whatsapp_url" ? undefined : value);
                  const rulesChanged = rules(steps) !== rules(savedSteps.current);
                  await inboxCall("saveSteps", {
                    whatsapp, redemption_whatsapp: invitationChannel.current,
                    steps: steps.map((s) => ({
                      ...(s.id ? { id: s.id } : {}),
                      redeem_whatsapp_url: normalizeRedeemUrl(s.redeem_whatsapp_url),
                      min_checkins: Number(s.min_checkins),
                      reward_label: s.reward_label.trim(),
                      eligibility: s.eligibility,
                      status: s.status,
                      starts_at: s.starts_at || null,
                      ends_at: s.ends_at || null,
                    })),
                  });
                  notifyPromoRefresh();
                  const saved = await load();
                  if (rulesChanged) await syncInvitations(saved, "Promociones guardadas.");
                  else setStatus("Promociones guardadas.");
                })
              }
            >
              Guardar
            </button>
          </div>
        </fieldset>
      )}
      {status && <small role="status">{status}</small>}
    </div>
  );
}

/** Canjes desbloqueados, al pie del panel de invitaciones. */
export function ClubPromoClaims() {
  const [claims, setClaims] = useState<ClubClaim[]>([]);
  const [recent, setRecent] = useState<ClubClaim[]>([]);
  const [confirm, setConfirm] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const pending = React.useRef<{ version: number; expiry?: number }>({ version: 0 }).current;
  const load = async () => {
    const current = ++pending.version;
    const [data, catalog] = await Promise.all([
      inboxCall<{ claims: ClubClaim[]; recent?: ClubClaim[] }>("claims"),
      inboxCall<{ steps: { id: string; status: string; starts_at?: string | null; ends_at?: string | null }[] }>("steps"),
    ]);
    if (current !== pending.version) return;
    window.clearTimeout(pending.expiry);
    const prune = () => {
      setClaims(list => pendingClaims(list, catalog.steps));
      const now = Date.now();
      const next = Math.min(...catalog.steps.map(step => Date.parse(step.ends_at || "")).filter(end => end > now));
      if (Number.isFinite(next)) pending.expiry = window.setTimeout(prune, Math.min(next - now, 2147483647));
    };
    setClaims(pendingClaims(data.claims, catalog.steps));
    prune();
    setRecent(data.recent ?? data.claims.filter(c => c.redeemed_at));
  };
  useEffect(() => {
    const refresh = () => { if (!document.hidden) load().catch(() => setStatus("No se pudieron cargar los canjes.")); };
    refresh();
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("focus", refresh);
    window.addEventListener("pageshow", refresh);
    window.addEventListener(PROMO_REFRESH_EVENT, refresh);
    const timer = window.setInterval(refresh, PROMO_FALLBACK_MS);
    let alive = true;
    let channel: ReturnType<typeof supabase.channel> | undefined;
    if (typeof supabase.auth?.getSession === "function" && typeof supabase.channel === "function") {
      void supabase.auth.getSession()
        .then(({ data }) => {
          const id = data.session?.user.id;
          if (!alive || !id) return;
          channel = supabase.channel("club-promos-" + id);
          channel.on("broadcast", { event: "refresh" }, refresh).subscribe();
        })
        .catch(() => undefined);
    }
    return () => {
      alive = false;
      ++pending.version;
      window.clearTimeout(pending.expiry);
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("focus", refresh);
      window.removeEventListener("pageshow", refresh);
      window.removeEventListener(PROMO_REFRESH_EVENT, refresh);
      if (channel) void supabase.removeChannel(channel);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const redeem = async (claim: ClubClaim) => {
    if (busy) return;
    setBusy(true);
    setStatus("");
    try {
      const receipt = await inboxCall<{ redeemed_at: string }>("redeem", { claim: claim.id });
      if (!receipt.redeemed_at) throw new Error();
      ++pending.version;
      setClaims(list => list.filter(c => c.id !== claim.id));
      setRecent(list => [{ ...claim, redeemed_at: receipt.redeemed_at }, ...list].slice(0, 10));
      setStatus("Canjeado · " + claim.rid + " · " + claim.reward_label);
    } catch {
      setStatus("No se pudo confirmar. Actualiza los canjes antes de reintentar.");
    } finally {
      setConfirm(undefined);
      setBusy(false);
    }
  };
  return (
    <section className="ci-card ci-claims-card" aria-label="Canjes pendientes">
      <div className="ci-cycle-actions">
        <h3>Canjes pendientes</h3>
        <button type="button" disabled={busy} onClick={async () => {
          setBusy(true);
          setConfirm(undefined);
          setStatus("");
          try { await load(); }
          catch { setStatus("No se pudieron actualizar los canjes."); }
          finally { setBusy(false); }
        }}>Actualizar canjes</button>
      </div>
      {claims.length === 0 && !status && <p>Sin canjes pendientes en esta sede.</p>}
      {claims.length > 0 && (
        <ul className="ci-claims" aria-label="Beneficios desbloqueados">
          {claims.map(c => (
            <li key={c.id}>
              <span>
                <b>{c.rid} · {c.reward_label}</b>
                <small>Ciclo {c.cycle_index ?? 1} · {c.checkins ?? c.min_checkins}/{c.min_checkins} check-ins</small>
              </span>
              {confirm === c.id ? (
                <div className="ci-cycle-actions">
                  <small>¿Entregaste el beneficio?</small>
                  <button type="button" disabled={busy} onClick={() => setConfirm(undefined)}>Cancelar</button>
                  <button type="button" disabled={busy} onClick={() => void redeem(c)}>
                    {busy ? "Registrando…" : "Confirmar canje"}
                  </button>
                </div>
              ) : (
                <button type="button" disabled={busy} onClick={() => setConfirm(c.id)}>Marcar canje</button>
              )}
            </li>
          ))}
        </ul>
      )}
      {status && <small role="status">{status}</small>}
      <details className="ci-recent">
        <summary>Canjes realizados · {recent.length === 10 ? "Últimos 10" : recent.length}</summary>
        {recent.length === 0 && <p>Sin canjes registrados.</p>}
        <ul className="ci-claims">
          {recent.map(c => (
            <li key={c.id}>
              <span><b>{c.rid} · {c.reward_label}</b><small>Ciclo {c.cycle_index ?? 1} · {checkins(c.min_checkins)}</small></span>
              <small>Canjeado · {c.redeemed_at && shortDate.format(new Date(c.redeemed_at))}</small>
            </li>
          ))}
        </ul>
      </details>
    </section>
  );
}

/** Card premium de check-ins de la sede activa dentro de «Mi tarjeta». */
export function ClubCheckinCard({
  rid,
  plan,
  refreshKey,
  onOpenPromotions,
}: {
  rid: string;
  plan: "ID" | "BLACK";
  refreshKey: unknown;
  onOpenPromotions: () => void;
}) {
  const { catalog } = useClubPromotions(rid, refreshKey);
  const club = catalog?.clubs[0];
  if (!club) return null;

  const { text, ready } = summary(club, catalog?.plan === "BLACK" ? plan : "ID");
  return (
    <section className={ready ? "rp-strip rp-ready" : "rp-strip"} aria-label={"Check-ins en " + club.name}>
      <button type="button" onClick={onOpenPromotions}>
        <span className="rp-name"><small>Sede activa · {club.name}</small><strong>{text}</strong></span>
        <span className="rp-strip-link">
          {ready && <span className="rp-unlocked">Desbloqueado</span>}
          <span>Ver promos →</span>
        </span>
      </button>
    </section>
  );
}
