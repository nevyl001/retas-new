import React, { useEffect, useState } from "react";
import { request } from "./client";
import { ClubEmblem } from "./clubIdentity";

export type PromoStep = {
  id: string;
  min_checkins: number;
  reward_label: string;
  eligibility: "ALL" | "BLACK";
  ends_at?: string | null;
};
export type PromoClaim = {
  id: string;
  step: string | null;
  min_checkins: number;
  reward_label: string;
  eligibility: "ALL" | "BLACK";
  unlocked_at: string;
  redeemed_at: string | null;
};
export type PromoClub = {
  club: string;
  name: string;
  visits: number;
  last_visit: string;
  steps: PromoStep[];
  claims: PromoClaim[];
};
export type PromoCatalog = { plan: "ID" | "BLACK"; clubs: PromoClub[] };

const shortDate = new Intl.DateTimeFormat("es-MX", {
  day: "numeric",
  month: "short",
  timeZone: "America/Mexico_City",
});

export function useClubPromotions(rid: string, refreshKey: unknown = 0) {
  const [catalog, setCatalog] = useState<PromoCatalog>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    setFailed(false);
    request<PromoCatalog>({ action: "clubInbox", rivieraId: rid, operation: "steps" })
      .then((v) => {
        if (!live) return;
        if (!Array.isArray(v?.clubs)) throw new Error();
        setCatalog(v);
      })
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [rid, refreshKey]);
  return { catalog, failed };
}

export const checkins = (n: number) => n + (n === 1 ? " check-in" : " check-ins");

/** Beneficio desbloqueado pendiente de canje, o el próximo objetivo del club. */
export function promoHeadline(club: PromoClub, plan: string) {
  const pending = club.claims.find((c) => !c.redeemed_at);
  if (pending)
    return { kind: "ready" as const, text: "Desbloqueado · " + pending.reward_label };
  const claimed = new Set(club.claims.map((c) => c.step));
  const next = club.steps.find(
    (s) => !claimed.has(s.id) && (s.eligibility === "ALL" || plan === "BLACK"),
  );
  if (next) {
    const missing = Math.max(0, next.min_checkins - club.visits);
    return {
      kind: "next" as const,
      text:
        (missing ? "Te faltan " + checkins(missing) : "En curso") +
        " para " +
        next.reward_label,
    };
  }
  const black = club.steps.find((s) => !claimed.has(s.id) && s.eligibility === "BLACK");
  if (black) return { kind: "black" as const, text: "Solo BLACK · " + black.reward_label };
  return { kind: "done" as const, text: "Todos los beneficios de esta sede desbloqueados" };
}

function stepState(club: PromoClub, step: PromoStep, plan: string) {
  const claim = club.claims.find((c) => c.step === step.id);
  if (claim?.redeemed_at) return { tone: "done", label: "Canjeada" };
  if (claim) return { tone: "ready", label: "Desbloqueada" };
  if (step.eligibility === "BLACK" && plan !== "BLACK")
    return { tone: "black", label: "Solo BLACK" };
  const missing = step.min_checkins - club.visits;
  if (missing <= 0) return { tone: "ready", label: "Desbloqueada" };
  return { tone: "wait", label: "Te faltan " + missing };
}

export function ClubPromotions({
  rid,
  plan,
  onOpenMessages,
}: {
  rid: string;
  plan: "ID" | "BLACK";
  onOpenMessages: () => void;
}) {
  const { catalog, failed } = useClubPromotions(rid);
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
  return (
    <section className="rc29-promos" aria-label="Promociones">
      <div className="rc29-promos__head">
        <span className="rm-cap">Riviera Network</span>
        <h3>Promociones</h3>
        <p>Beneficios de cada sede según tus check-ins. Se canjean en el club.</p>
      </div>
      {catalog.clubs.length === 0 && (
        <div className="rm-box rc29-promos__empty">
          <p>Aún no hay promociones activas en las sedes que has visitado.</p>
        </div>
      )}
      {catalog.clubs.map((club) => {
        const headline = promoHeadline(club, plan);
        return (
          <article key={club.club} className="rm-box rc29-promo-club">
            <div className="rc29-promo-club__head">
              <div className="rc29-promo-club__id">
                <ClubEmblem name={club.name} size="sm" />
                <div className="rc29-promo-club__title">
                  <strong>{club.name}</strong>
                  <small>Último check-in {shortDate.format(new Date(club.last_visit))}</small>
                </div>
              </div>
              <div className="rc29-promo-club__count" aria-label={checkins(club.visits)}>
                <b>{club.visits}</b>
                <small>{club.visits === 1 ? "check-in" : "check-ins"}</small>
              </div>
            </div>
            <p className={"rc29-promo-club__headline rc29-promo-club__headline--" + headline.kind}>
              {headline.kind === "ready" && (
                <span className="rc29-promo-club__check" aria-hidden="true">✓</span>
              )}
              <span>{headline.text}</span>
            </p>
            <ol className="rc29-promo-steps">
              {club.steps.map((step) => {
                const state = stepState(club, step, plan);
                return (
                  <li key={step.id} className={"rc29-promo-step rc29-promo-step--" + state.tone}>
                    <div className="rc29-promo-step__info">
                      <span className="rc29-promo-step__label">
                        {step.reward_label}
                        {step.eligibility === "BLACK" && <em> · BLACK</em>}
                      </span>
                      <span className="rc29-promo-step__meta">
                        <span className="rc29-promo-step__min">{checkins(step.min_checkins)}</span>
                        {step.ends_at && (
                          <small> · Hasta {shortDate.format(new Date(step.ends_at))}</small>
                        )}
                      </span>
                    </div>
                    <span className="rc29-promo-step__state">{state.label}</span>
                  </li>
                );
              })}
              {club.claims
                .filter((c) => !c.step || !club.steps.some((s) => s.id === c.step))
                .map((c) => (
                  <li key={c.id} className="rc29-promo-step rc29-promo-step--ready">
                    <div className="rc29-promo-step__info">
                      <span className="rc29-promo-step__label">{c.reward_label}</span>
                      <span className="rc29-promo-step__meta">
                        <span className="rc29-promo-step__min">{checkins(c.min_checkins)}</span>
                      </span>
                    </div>
                    <span className="rc29-promo-step__state">
                      {c.redeemed_at ? "Canjeada" : "Desbloqueada"}
                    </span>
                  </li>
                ))}
            </ol>
            <button
              type="button"
              className={
                "rc29-promo-club__cta" +
                (headline.kind === "ready" ? " rc29-promo-club__cta--ready" : "")
              }
              onClick={onOpenMessages}
            >
              {headline.kind === "ready"
                ? "Canjear en sede · ver mensajes →"
                : "Ver mensajes del club →"}
            </button>
          </article>
        );
      })}
    </section>
  );
}

type StepDraft = {
  id?: string;
  min_checkins: string;
  reward_label: string;
  eligibility: "ALL" | "BLACK";
  status: "active" | "paused";
  starts_at: string;
  ends_at: string;
};
type ClubClaim = PromoClaim & { rid: string; name: string | null };
const dayInput = (iso?: string | null) =>
  iso
    ? new Intl.DateTimeFormat("en-CA", { timeZone: "America/Mexico_City" }).format(new Date(iso))
    : "";

const inboxCall = <T,>(command: string, args = {}) =>
  request<T>({ action: "network", operation: "inbox", command, ...args });

/** Recepción: una sola tabla de escalones de promoción. */
export function ClubPromoSteps({
  onSaved,
}: {
  onSaved?: (steps: StepDraft[]) => void | Promise<void>;
}) {
  const [steps, setSteps] = useState<StepDraft[]>();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const load = async () => {
    const data = await inboxCall<{ steps: (PromoStep & { status: "active" | "paused"; starts_at?: string | null })[] }>("steps");
    const next = data.steps.map((s) => ({
      id: s.id,
      min_checkins: String(s.min_checkins),
      reward_label: s.reward_label,
      eligibility: s.eligibility,
      status: s.status,
      starts_at: dayInput(s.starts_at),
      ends_at: dayInput(s.ends_at),
    }));
    setSteps(next);
    return next;
  };
  useEffect(() => {
    load().catch(() => setStatus("No se pudieron cargar los escalones."));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const edit = (index: number, patch: Partial<StepDraft>) =>
    setSteps((prev) => prev?.map((s, i) => (i === index ? { ...s, ...patch } : s)));
  async function run(task: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setStatus("");
    try {
      await task();
    } catch {
      setStatus("No se pudo guardar. Revisa los escalones e inténtalo de nuevo.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="ci-steps" aria-label="Escalones de promoción">
      {steps && (
        <fieldset disabled={busy}>
          <div className="ci-step ci-step--head" aria-hidden="true">
            <span>Check-ins</span>
            <span>Beneficio</span>
            <span>Plan</span>
            <span>Estado</span>
            <span>Vigencia</span>
            <span>Acción</span>
          </div>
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
                  onChange={(e) => edit(i, { status: e.target.value as StepDraft["status"] })}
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
              <button type="button" onClick={() => setSteps(steps.filter((_, j) => j !== i))}>
                Quitar
              </button>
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
                Agregar escalón
              </button>
            )}
            <button
              type="button"
              onClick={() =>
                void run(async () => {
                  await inboxCall("saveSteps", {
                    steps: steps.map((s) => ({
                      ...(s.id ? { id: s.id } : {}),
                      min_checkins: Number(s.min_checkins),
                      reward_label: s.reward_label.trim(),
                      eligibility: s.eligibility,
                      status: s.status,
                      starts_at: s.starts_at || null,
                      ends_at: s.ends_at || null,
                    })),
                  });
                  const saved = await load();
                  await onSaved?.(saved);
                  setStatus("Escalones guardados.");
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
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const load = async () => {
    setClaims((await inboxCall<{ claims: ClubClaim[] }>("claims")).claims);
  };
  useEffect(() => {
    load().catch(() => setStatus("No se pudieron cargar los canjes."));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <section className="ci-card ci-claims-card" aria-label="Canjes pendientes">
      <h3>Canjes pendientes</h3>
      {claims.length === 0 && !status && <p>Sin canjes pendientes en esta sede.</p>}
      {claims.length > 0 && (
        <ul className="ci-claims" aria-label="Beneficios desbloqueados">
          {claims.map((c) => (
            <li key={c.id}>
              <span>
                <b>{c.rid}</b>
                <small>
                  {c.reward_label} · {checkins(c.min_checkins)}
                </small>
              </span>
              {c.redeemed_at ? (
                <small>Canjeada {shortDate.format(new Date(c.redeemed_at))}</small>
              ) : (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    if (busy) return;
                    setBusy(true);
                    setStatus("");
                    void inboxCall("redeem", { claim: c.id })
                      .then(() => load())
                      .catch(() => setStatus("No se pudo marcar el canje."))
                      .finally(() => setBusy(false));
                  }}
                >
                  Marcar canje
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {status && <small role="status">{status}</small>}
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
  const goal = Math.max(club.visits, ...club.steps.map((s) => s.min_checkins), 1);
  const headline = promoHeadline(club, plan);
  return (
    <section className="rm-box rc29-venue-card" aria-label={"Check-ins en " + club.name}>
      <div className="rc29-venue-card__head">
        <div className="rc29-venue-card__id">
          <ClubEmblem name={club.name} size="sm" />
          <div>
            <span className="rm-cap">Sede activa</span>
            <strong>{club.name}</strong>
          </div>
        </div>
        <span className="rc29-venue-card__count">
          {club.visits} <small>/ {goal}</small>
        </span>
      </div>
      <div className="rc29-venue-track" aria-hidden="true">
        <span
          className="rc29-venue-track__fill"
          style={{ width: Math.min(100, (club.visits / goal) * 100) + "%" }}
        />
        {club.steps.map((step) => (
          <span
            key={step.id}
            title={checkins(step.min_checkins) + " · " + step.reward_label}
            className={
              "rc29-venue-track__mark" +
              (club.visits >= step.min_checkins ? " is-reached" : "") +
              (step.eligibility === "BLACK" ? " is-black" : "")
            }
            style={{ left: Math.min(100, (step.min_checkins / goal) * 100) + "%" }}
          >
            <b>{step.min_checkins}</b>
          </span>
        ))}
      </div>
      <ul className="rc29-venue-card__legend">
        {club.steps.map((step) => (
          <li key={step.id}>
            <b>{step.min_checkins}</b> {step.reward_label}
            {step.eligibility === "BLACK" ? " · BLACK" : ""}
          </li>
        ))}
      </ul>
      <button
        type="button"
        className={"rc29-venue-card__next rc29-venue-card__next--" + headline.kind}
        onClick={onOpenPromotions}
      >
        <span>{headline.text}</span>
        <span aria-hidden="true">→</span>
      </button>
    </section>
  );
}
