import { useInvitationAlerts } from "./InvitationAlerts";
import { ClubPromoSteps } from "./ClubPromotions";
import React, { useState, useEffect } from "react";
import { request } from "./client";
import { ClubEmblem } from "./clubIdentity";
import {
  ClubPerk,
  ClubPerkInput,
  INBOX_BODY_MAX_LENGTH,
  PERK_ELIGIBILITY_LABELS,
  PERK_MAX_LABEL_LENGTH,
  PERK_TYPE_LABELS,
  PerkEligibility,
  PerkType,
  defaultPerkUntilDate,
  estimateInboxPerkOverhead,
  formatIsoDateShort,
  localMexicoToday,
  parsePerkTextFallback,
  sanitizePerkLabel,
} from "./clubPerks";
import "./clubInbox.css";

type Player = {
  rid: string;
  name: string;
  visits: number;
  blocked?: "minimum" | "paused" | "inactive" | "setup" | null;
  eligible?: boolean;
};
type Audience = {
  minimum: number | null;
  players: Player[];
  more?: boolean;
  promo_title?: string;
  promo_active?: boolean;
  eligibility?: string;
  promo_version?: string;
};
type Contact = {
  locked?: boolean;
  email?: string;
  phone?: string;
  drafted?: boolean;
};
type Inbox = {
  clubs?: {
    club: string;
    name: string;
    invitations: boolean;
    email: boolean;
    phone: boolean;
  }[];
  messages: {
    name: string;
    body: string;
    promo_minimum?: number;
    id: string;
    read_at: string | null;
    accepted_at?: string;
    sent_at: string;
    perk?: ClubPerk | null;
  }[];
  push: boolean;
  publicKey: string | null;
};

const clubCall = <T,>(command: string, args = {}) =>
  request<T>({ action: "network", operation: "inbox", command, ...args });
export function ClubInvitations() {
  const [open, toggle] = useState(false);
  return (
    <details
      className="ci-panel"
      onToggle={(e) => toggle(e.currentTarget.open)}
    >
      <summary>Invitaciones a jugadores</summary>
      {open && (
        <>
          <Composer />
          <ClubPromoSteps />
        </>
      )}
    </details>
  );
}

type Delivery = {
  id: string;
  rid: string;
  name: string | null;
  body: string;
  sent_at: string;
  opened: boolean;
  accepted_at?: string;
  promo_minimum: number | null;
};
type HistoryPage = { items: Delivery[]; more: boolean };
const dateFormat = new Intl.DateTimeFormat("es-MX", {
  timeZone: "America/Mexico_City",
  dateStyle: "medium",
  timeStyle: "short",
});
function InvitationHistory() {
  const [term, edit] = useState("");
  const [filter, apply] = useState("");
  const [pages, navigate] = useState<string[]>([]);
  const [page, setPage] = useState<HistoryPage>();
  const [failed, fail] = useState(false);
  const [attempt, retry] = useState(0);
  useEffect(() => {
    let live = true;
    fail(false);
    setPage(undefined);
    clubCall<HistoryPage>("history", {
      search: filter,
      before: pages[pages.length - 1] ?? null,
    })
      .then((data) => {
        if (!Array.isArray(data?.items)) throw Error();
        if (live) setPage(data);
      })
      .catch(() => {
        if (live) fail(true);
      });
    return () => {
      live = false;
    };
  }, [filter, pages, attempt]);
  function search(value: string) {
    edit(value);
    apply(value);
    navigate([]);
  }
  return (
    <section className="ci-log" aria-label="Historial de invitaciones">
      <form
        className="ci-line"
        onSubmit={(e) => {
          e.preventDefault();
          search(term.trim().toUpperCase());
        }}
      >
        <label>
          Filtrar por Riviera ID
          <input
            value={term}
            placeholder="RIV-00000000"
            pattern="[Rr][Ii][Vv]-[0-9]{8}"
            onChange={(e) => edit(e.target.value)}
          />
        </label>
        <button>Buscar</button>
      </form>
      {filter && (
        <button type="button" onClick={() => search("")}>
          Ver todos
        </button>
      )}
      {failed ? (
        <p role="alert">
          No se pudo cargar el historial.{" "}
          <button onClick={() => retry((n) => n + 1)}>Reintentar</button>
        </p>
      ) : !page ? (
        <p role="status">Consultando envíos…</p>
      ) : !page.items.length ? (
        <p>
          {filter
            ? "Sin envíos para este Riviera ID."
            : "Aquí aparecerán las invitaciones enviadas desde esta sede."}
        </p>
      ) : (
        <>
          <small>Más recientes primero · Hora del centro de México</small>
          <ol>
            {page.items.map((item) => (
              <li key={item.id}>
                <div className="ci-person">
                  <strong>{item.name || "Jugador"}</strong>
                  <span>{item.rid}</span>
                </div>
                <div>
                  {item.promo_minimum && (
                    <strong>
                      Promoción · Desde {item.promo_minimum}{" "}
                      {item.promo_minimum === 1 ? "check-in" : "check-ins"}
                    </strong>
                  )}
                  <p>{item.body}</p>
                </div>
                <div className="ci-time">
                  <time dateTime={item.sent_at}>
                    {dateFormat.format(new Date(item.sent_at))}
                  </time>
                  <span>{item.accepted_at ? "Le interesa" : item.opened ? "Leída" : "Enviada"}</span>
                </div>
              </li>
            ))}
          </ol>
          {(pages.length > 0 || page.more) && (
            <div className="ci-selection">
              <button
                disabled={!pages.length}
                onClick={() => navigate(pages.slice(0, -1))}
              >
                Anterior
              </button>
              <span>Página {pages.length + 1}</span>
              <button
                disabled={!page.more}
                onClick={() =>
                  navigate([...pages, page.items[page.items.length - 1].id])
                }
              >
                Siguiente
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );
}

function Composer() {
  const [history, viewHistory] = useState(false);
  const resultRef = React.useRef<HTMLDivElement>(null);
  const firstPage = React.useRef<Audience | undefined>(undefined);

  const [audience, set] = useState<Audience>();
  const [minimum, edit] = useState("");
  const [title, setTitle] = useState("");
  const [active, setActive] = useState(false);
  const [eligibility, setEligibility] = useState("ALL");
  function hydrate(a: Audience) {
    set(a);
    edit(String(a.minimum || ""));
    setTitle(a.promo_title || "");
    setActive(!!a.promo_active);
    setEligibility(a.eligibility || "ALL");
  }
  const changed =
    Number(minimum) !== (audience?.minimum ?? 0) ||
    title.trim() !== (audience?.promo_title || "") ||
    active !== !!audience?.promo_active ||
    eligibility !== (audience?.eligibility || "ALL");
  const [search, filter] = useState("");
  const [offset, setOffset] = useState(0);
  const [applied, setApplied] = useState("");
  const [selected, select] = useState<Player[]>([]);
  const player = selected.length === 1 ? selected[0] : undefined;
  const [report, reportResults] = useState<string[]>([]);
  const [review, confirm] = useState(false);
  function choose(next: Player[]) {
    select(next);
    show(undefined);
    confirm(false);
    say("");
    reportResults([]);
  }
  const [body, write] = useState("");
  const [withPerk, setWithPerk] = useState(false);
  const [perkType, setPerkType] = useState<PerkType>("courtesy");
  const [perkLabel, setPerkLabel] = useState("");
  const [perkUntil, setPerkUntil] = useState(() => defaultPerkUntilDate(30));
  const [perkEligibility, setPerkEligibility] = useState<PerkEligibility>("BLACK");
  const [contact, show] = useState<Contact>();
  const [busy, wait] = useState(false);
  const [status, say] = useState("");
  const promo = body.includes("{promocion}");
  const blocked =
    promo &&
    (!audience?.promo_active ||
      !audience.promo_version ||
      selected.some((p) => p.eligible === false));
  function template(text: string, p: Player) {
    return text.trim().replace(/\{nombre\}/g, () => p.name);
  }
  function personalize(text: string, p: Player) {
    return template(text, p).replace(
      /\{promocion\}/g,
      () => audience?.promo_title || "",
    );
  }
  const cleanPerkLabel = sanitizePerkLabel(perkLabel);
  const perkDraft: ClubPerkInput | null = withPerk
    ? {
        type: perkType,
        label: cleanPerkLabel,
        eligibility: perkEligibility,
        until: perkUntil,
      }
    : null;
  const perkValid =
    !withPerk ||
    (cleanPerkLabel.length >= 2 &&
      cleanPerkLabel.length <= PERK_MAX_LABEL_LENGTH &&
      /^\d{4}-\d{2}-\d{2}$/.test(perkUntil));
  const maxBodyLength = perkDraft
    ? Math.max(40, INBOX_BODY_MAX_LENGTH - estimateInboxPerkOverhead(perkDraft))
    : INBOX_BODY_MAX_LENGTH;
  async function run(task: () => Promise<void>) {
    if (busy) return;
    wait(true);
    say("");
    try {
      await task();
    } catch {
      show(undefined);
      say("No se pudo completar la consulta. Vuelve a intentarlo.");
    } finally {
      wait(false);
    }
  }
  useEffect(() => {
    let active = true;
    clubCall<Audience>("audience")
      .then((a) => {
        if (active) {
          firstPage.current = a;
          hydrate(a);
        }
      })
      .catch(() => {
        if (active)
          say(
            "No se pudo cargar la configuración. Cierra y vuelve a abrir esta sección.",
          );
      });
    return () => {
      active = false;
    };
  }, []);
  async function query(
    save: boolean,
    start = 0,
    term = search.trim().toUpperCase(),
  ) {
    if (save) choose([]);
    confirm(false);
    show(undefined);
    if (save)
      await clubCall("rule", {
        minimum: Number(minimum),
        promo_title: title.trim(),
        promo_active: active,
        eligibility,
      });
    const data = await clubCall<Audience>("audience", {
      search: save ? "" : term,
      offset: start,
    });
    setOffset(start);
    setApplied(save ? "" : term);
    filter(save ? "" : term);
    if (
      save ||
      data.minimum !== audience?.minimum ||
      data.promo_version !== audience?.promo_version
    ) {
      choose([]);
      write("");
    } else {
      select((old) =>
        old.flatMap((p) => {
          const current = data.players.find((q) => q.rid === p.rid);
          if (current?.blocked || (term === p.rid && !current)) return [];
          return [current || p];
        }),
      );
    }
    if (!start && (save || !term)) firstPage.current = data;
    hydrate(data);
    if (save) say("Regla guardada para este club.");
  }
  const switcher = (
    <div
      className="ci-switch"
      role="group"
      aria-label="Invitaciones de esta sede"
    >
      <button
        type="button"
        aria-pressed={!history}
        disabled={busy}
        onClick={() => viewHistory(false)}
      >
        Nueva invitación
      </button>
      <button
        type="button"
        aria-pressed={history}
        disabled={busy}
        onClick={() => viewHistory(true)}
      >
        Historial de envíos
      </button>
    </div>
  );
  if (history)
    return (
      <div className="ci-content">
        {switcher}
        <InvitationHistory />
      </div>
    );
  return (
    <div className="ci-content">
      {switcher}
      <div role="status" ref={resultRef} tabIndex={-1} className="ci-result">
        {busy ? "Procesando…" : status}
        {!busy && report.length > 0 && (
          <details open={report.length <= 3}>
            <summary>Resultado por jugador · {report.length}</summary>
            <ul>
              {report.map((row) => (
                <li key={row}>{row}</li>
              ))}
            </ul>
          </details>
        )}
      </div>
      {audience ? (
        <fieldset disabled={busy}>
          <h3>Promociones del club</h3>
          <form
            className="ci-rule"
            onSubmit={(e) => {
              e.preventDefault();
              void run(() => query(true));
            }}
          >
            <label>
              Mínimo de check-ins en el club
              <input
                type="number"
                required
                min={1}
                max={999}
                value={minimum}
                onChange={(e) => edit(e.target.value)}
              />
            </label>
            <label>
              Promoción o beneficio
              <input
                required={active}
                maxLength={120}
                pattern={"[^\\{\\}]*"}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="10 % en cancha + bebida de cortesía"
              />
            </label>
            <label>
              Estado
              <select
                value={active ? "active" : "paused"}
                onChange={(e) => setActive(e.target.value === "active")}
              >
                <option value="paused">Pausada</option>
                <option value="active">Activa</option>
              </select>
            </label>
            <label>
              Promoción para
              <select
                value={eligibility}
                onChange={(e) => setEligibility(e.target.value)}
              >
                <option value="ALL">Todos los planes</option>
                <option value="BLACK">Solo BLACK</option>
              </select>
            </label>
            <button disabled={!changed || (active && !title.trim())}>
              Guardar regla
            </button>
          </form>
          {title.trim() && Number(minimum) >= 1 && (
            <p className="ci-benefit">
              {changed ? "Vista previa" : active ? "Activa" : "Pausada"} ·{" "}
              {eligibility === "BLACK" ? "Solo BLACK" : "Todos los planes"} · A
              partir de {minimum}{" "}
              {Number(minimum) === 1 ? "check-in" : "check-ins"} en este club,
              tienes {title.trim()}.
            </p>
          )}
          <small>
            El mínimo se aplica a las invitaciones de esta sede. Pausar el
            beneficio permite seguir enviando mensajes normales.
          </small>
          <small>
            BLACK conserva el 10 % en retas oficiales a partir del 5.º check-in
            y Riviera Coaching.
          </small>
          <section aria-label="Visitantes de la sede">
            <fieldset disabled={changed}>
              <h3>Jugadores con check-in</h3>
              <small>
                Una invitación por jugador cada 7 días en esta sede. Hasta 20
                seleccionados por envío.
              </small>
              {(!audience.minimum || changed) && (
                <p>Guarda la regla para seleccionar jugadores.</p>
              )}
              <form
                className="ci-line"
                onSubmit={(e) => {
                  e.preventDefault();
                  void run(() => query(false));
                }}
              >
                <label>
                  Riviera ID
                  <input
                    value={search}
                    pattern="[Rr][Ii][Vv]-[0-9]{8}"
                    placeholder="RIV-00000000"
                    onChange={(e) => filter(e.target.value)}
                  />
                </label>
                <button disabled={changed}>Buscar</button>
              </form>
              <div className="ci-selection">
                {applied && (
                  <button
                    type="button"
                    disabled={changed}
                    onClick={() => void run(() => query(false, 0, ""))}
                  >
                    Ver todos
                  </button>
                )}
                {offset > 0 && (
                  <button
                    type="button"
                    disabled={changed}
                    onClick={() =>
                      void run(() => query(false, offset - 20, ""))
                    }
                  >
                    Anterior
                  </button>
                )}
                {audience.players.length > 0 && (
                  <small>
                    {applied
                      ? "Resultado por Riviera ID"
                      : `Más recientes · ${offset + 1}–${offset + audience.players.length}`}
                  </small>
                )}
                {audience.more && (
                  <button
                    type="button"
                    disabled={changed}
                    onClick={() =>
                      void run(() => query(false, offset + 20, ""))
                    }
                  >
                    Siguiente
                  </button>
                )}
              </div>
              <div className="ci-players">
                {audience.players.map((p) => {
                  const reason =
                    p.blocked === "paused"
                      ? "Invitaciones desactivadas"
                      : p.blocked === "inactive"
                        ? "Tarjeta inactiva"
                        : !audience.minimum
                          ? "Sin regla"
                          : p.visits < audience.minimum
                            ? `Faltan ${audience.minimum - p.visits} para el mínimo`
                            : "";
                  const checked = selected.some((x) => x.rid === p.rid);
                  return (
                    <label key={p.rid}>
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={
                          changed ||
                          !!reason ||
                          (!checked && selected.length >= 20)
                        }
                        onChange={() =>
                          choose(
                            checked
                              ? selected.filter((x) => x.rid !== p.rid)
                              : [...selected, p],
                          )
                        }
                      />
                      <span>
                        <strong>{p.name}</strong>
                        <small>
                          {p.rid} · {p.visits}{" "}
                          {p.visits === 1 ? "visita" : "visitas"}
                          {reason
                            ? " · " + reason
                            : p.eligible === false
                              ? " · Sin promoción BLACK"
                              : ""}
                        </small>
                      </span>
                    </label>
                  );
                })}
              </div>
              {!audience.players.length && (
                <p>
                  {applied
                    ? "Sin check-ins válidos para este Riviera ID en esta sede."
                    : "Aún no hay jugadores con check-ins válidos en esta sede."}
                </p>
              )}
              {!changed && selected.length > 0 && (
                <>
                  <div className="ci-selection">
                    <strong>{selected.length} de 20 seleccionados</strong>
                    {selected.map((p) => (
                      <button
                        type="button"
                        key={p.rid}
                        aria-label={"Quitar " + p.rid}
                        onClick={() =>
                          choose(selected.filter((x) => x.rid !== p.rid))
                        }
                      >
                        {p.name} · {p.rid} ×
                      </button>
                    ))}
                    <button type="button" onClick={() => choose([])}>
                      Limpiar selección
                    </button>
                  </div>
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (
                        blocked ||
                        !selected.length ||
                        !perkValid ||
                        selected.some(
                          (p) =>
                            template(body, p).length > maxBodyLength ||
                            !personalize(body, p) ||
                            personalize(body, p).length > maxBodyLength,
                        )
                      )
                        return;
                      if (!review) {
                        confirm(true);
                        return;
                      }
                      void run(async () => {
                        const pending: Player[] = [];
                        let delivered = 0;
                        const rows: string[] = [];
                        const queue = selected.slice();
                        show(undefined);
                        reportResults([]);
                        async function deliver() {
                          while (queue.length) {
                            const p = queue.shift();
                            if (!p) return;
                            let outcome = "";
                            try {
                              const result = await clubCall<{
                                ok?: boolean;
                                unavailable?: boolean;
                                limited?: boolean;
                                push?: string;
                              }>("send", {
                                rid: p.rid,
                                body: template(body, p),
                                ...(promo
                                  ? {
                                      promo_version: audience?.promo_version,
                                      minimum: audience?.minimum,
                                    }
                                  : {}),
                                ...(perkDraft ? { perk: perkDraft } : {}),
                              });
                              if (result.unavailable)
                                outcome =
                                  "Promoción modificada o no disponible · Sin envío";
                              else if (result.limited)
                                outcome = "Límite semanal · Sin envío";
                              else if (result.ok) {
                                delivered++;
                                outcome =
                                  "En Riviera Card" +
                                  (result.push === "accepted"
                                    ? " · Alerta aceptada por el servicio"
                                    : result.push === "failed"
                                      ? " · Falló la alerta móvil"
                                      : " · Sin alerta móvil");
                              } else throw Error();
                            } catch {
                              pending.push(p);
                              outcome =
                                "Sin confirmar · Revisa antes de reintentar";
                            }
                            rows.push(p.rid + " · " + outcome);
                          }
                        }
                        await Promise.all(
                          Array.from(
                            { length: Math.min(3, selected.length) },
                            deliver,
                          ),
                        );
                        confirm(false);
                        reportResults(rows);
                        select(pending);
                        if (!pending.length) {
                          write("");
                          setWithPerk(false);
                          setPerkLabel("");
                          setPerkType("courtesy");
                          setPerkEligibility("BLACK");
                          setPerkUntil(defaultPerkUntilDate(30));
                          filter("");
                          setOffset(0);
                          setApplied("");
                          if (
                            firstPage.current &&
                            firstPage.current.promo_version ===
                              audience?.promo_version &&
                            firstPage.current.minimum === audience?.minimum
                          )
                            set(firstPage.current);
                          else if (applied || offset) {
                            try {
                              await query(false, 0, "");
                            } catch {
                              set(undefined);
                              say(
                                "Consulta el historial para verificar los envíos. Vuelve a abrir esta sección para cargar jugadores.",
                              );
                              return;
                            }
                          }
                        }
                        say(
                          (delivered === 1
                            ? "1 invitación enviada"
                            : delivered + " invitaciones enviadas") +
                            " · " +
                            (pending.length
                              ? "Revisa el historial antes de reintentar los envíos sin confirmar."
                              : delivered === selected.length
                                ? "Guardado en el historial."
                                : "Consulta los envíos omitidos."),
                        );
                        resultRef.current?.focus();
                      });
                    }}
                  >
                    <label className="ci-perk-toggle">
                      <input
                        type="checkbox"
                        checked={withPerk}
                        onChange={(e) => {
                          setWithPerk(e.target.checked);
                          confirm(false);
                          reportResults([]);
                          say("");
                        }}
                      />
                      <span>Adjuntar perk de sede o comunidad</span>
                    </label>
                    {withPerk && (
                      <div className="ci-perk-builder">
                        <label>
                          Tipo de perk
                          <select
                            value={perkType}
                            onChange={(e) => {
                              setPerkType(e.target.value as PerkType);
                              confirm(false);
                            }}
                          >
                            {(Object.keys(PERK_TYPE_LABELS) as PerkType[]).map(
                              (key) => (
                                <option key={key} value={key}>
                                  {PERK_TYPE_LABELS[key]}
                                </option>
                              ),
                            )}
                          </select>
                        </label>
                        <label>
                          Etiqueta corta del perk
                          <input
                            required
                            maxLength={PERK_MAX_LABEL_LENGTH}
                            placeholder="Ej. Bote de bolas o prioridad en lista"
                            value={perkLabel}
                            onChange={(e) => {
                              setPerkLabel(e.target.value);
                              confirm(false);
                            }}
                          />
                        </label>
                        <label>
                          Vigencia del perk
                          <input
                            type="date"
                            required
                            min={localMexicoToday()}
                            value={perkUntil}
                            onChange={(e) => {
                              setPerkUntil(e.target.value);
                              confirm(false);
                            }}
                          />
                        </label>
                        <label>
                          Elegibilidad del perk
                          <select
                            value={perkEligibility}
                            onChange={(e) => {
                              setPerkEligibility(
                                e.target.value as PerkEligibility,
                              );
                              confirm(false);
                            }}
                          >
                            {(
                              Object.keys(
                                PERK_ELIGIBILITY_LABELS,
                              ) as PerkEligibility[]
                            ).map((tier) => (
                              <option key={tier} value={tier}>
                                {PERK_ELIGIBILITY_LABELS[tier]}
                              </option>
                            ))}
                          </select>
                        </label>
                      </div>
                    )}
                    <label>
                      Invitación para{" "}
                      {player ? player.name : selected.length + " jugadores"}
                      <textarea
                        rows={3}
                        maxLength={maxBodyLength}
                        required
                        placeholder="Hola {nombre}, este viernes disfruta un 10 % de descuento y una bebida."
                        value={body}
                        onChange={(e) => {
                          write(e.target.value);
                          confirm(false);
                          reportResults([]);
                          say("");
                        }}
                      />
                    </label>
                    {audience.promo_active && (
                      <button
                        type="button"
                        disabled={promo || body.length > 348}
                        onClick={() => {
                          write(
                            body.trim()
                              ? body.trim() + " {promocion}"
                              : "Hola {nombre}, disfruta de {promocion}.",
                          );
                          confirm(false);
                          say("");
                          reportResults([]);
                        }}
                      >
                        Insertar promoción
                      </button>
                    )}
                    {blocked && (
                      <p role="alert">
                        {audience.promo_active
                          ? "Retira a los jugadores sin promoción BLACK o elimina {promocion}."
                          : "Activa el beneficio o elimina {promocion}."}
                      </p>
                    )}
                    <small>
                      Usa {"{nombre}"} y {"{promocion}"} para personalizar cada
                      mensaje. Hasta {maxBodyLength} caracteres por invitación.
                    </small>
                    {selected.some(
                      (p) => personalize(body, p).length > maxBodyLength,
                    ) && (
                      <p role="alert">
                        Acorta el mensaje para que quepan todos los nombres.
                      </p>
                    )}
                    {review && (
                      <div className="ci-preview">
                        <strong>
                          Vista previa · Cada jugador recibe solo su invitación
                        </strong>
                        {perkDraft && (
                          <div className="ci-perk-preview">
                            <span>{PERK_TYPE_LABELS[perkDraft.type]}</span>
                            <span>
                              {perkDraft.eligibility === "ALL"
                                ? "Todos"
                                : "Solo BLACK"}
                            </span>
                            <strong>{perkDraft.label}</strong>
                            <small>
                              Vigente hasta {formatIsoDateShort(perkDraft.until)}
                            </small>
                          </div>
                        )}
                        {selected.map((p) => (
                          <p key={p.rid}>
                            <strong>{p.rid}</strong>
                            <br />
                            {personalize(body, p)}
                          </p>
                        ))}
                      </div>
                    )}
                    <button
                      className="rn-main"
                      disabled={
                        blocked ||
                        !perkValid ||
                        selected.some(
                          (p) =>
                            template(body, p).length > maxBodyLength ||
                            !personalize(body, p) ||
                            personalize(body, p).length > maxBodyLength,
                        )
                      }
                    >
                      {review
                        ? "Enviar a Riviera Card · " + selected.length
                        : "Revisar invitación"}
                    </button>
                  </form>
                </>
              )}
              {player && (
                <>
                  <button
                    type="button"
                    onClick={() =>
                      void run(async () =>
                        show(
                          await clubCall<Contact>("contact", {
                            rid: player.rid,
                          }),
                        ),
                      )
                    }
                  >
                    Consultar contacto autorizado
                  </button>
                  {contact && (
                    <div>
                      {contact.locked ? (
                        <p>
                          Requiere una invitación leída y vigente en Riviera
                          Card.
                        </p>
                      ) : (
                        <>
                          <p>Correo · {contact.email || "No disponible"}</p>
                          <p>Teléfono · {contact.phone || "No disponible"}</p>
                          {contact.email && !contact.drafted && (
                            <button
                              type="button"
                              onClick={() =>
                                void run(async () => {
                                  const draft = await clubCall<{
                                    email: string;
                                    body: string;
                                  }>("email", { rid: player.rid });
                                  show(undefined);
                                  if (!draft.email) throw Error();
                                  const subject = encodeURIComponent(
                                    "Tu invitación en Riviera Open",
                                  );
                                  window.location.href =
                                    "mailto:" +
                                    encodeURIComponent(draft.email).replace(
                                      "%40",
                                      "@",
                                    ) +
                                    "?subject=" +
                                    subject +
                                    "&body=" +
                                    encodeURIComponent(draft.body);
                                  say(
                                    "Borrador preparado. Revisa y confirma el envío en tu aplicación de correo.",
                                  );
                                })
                              }
                            >
                              Preparar copia en mi correo
                            </button>
                          )}
                          {contact.drafted && (
                            <small>
                              Ya se preparó una copia de esta invitación.
                            </small>
                          )}
                        </>
                      )}
                    </div>
                  )}
                </>
              )}
            </fieldset>
          </section>
        </fieldset>
      ) : (
        !status && <p>Consultando jugadores…</p>
      )}
    </div>
  );
}

export function PlayerInbox({
  rid,
  plan = "ID",
  defaultOpen = false,
  focusMessageId,
  focusNonce = 0,
  onPromotions,
}: {
  rid: string;
  plan?: "ID" | "BLACK";
  defaultOpen?: boolean;
  focusMessageId?: string;
  focusNonce?: number;
  onPromotions?: () => void;
}) {
  const [data, set] = useState<Inbox>();
  const hashTarget = window.location.hash.match(/^#mensajes\/(.+)$/)?.[1];
  const target = focusMessageId || hashTarget;
  const focusedKey = React.useRef("");
  const [all, showAll] = useState(defaultOpen || !!target);
  const [prefs, showPrefs] = useState(false);
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>(() =>
    target ? { [target]: true } : {},
  );
  const autoReadRef = React.useRef<Set<string>>(new Set());
  const alerts = useInvitationAlerts(rid, data?.publicKey, data?.push);
  const unread = data?.messages.filter((m) => !m.read_at).length || 0;
  useEffect(() => {
    if (defaultOpen || target) showAll(true);
  }, [defaultOpen, target, focusNonce]);
  const [busy, wait] = useState(false);
  const [status, say] = useState("");
  const call = <T,>(operation: string, args = {}) =>
    request<T>({ action: "clubInbox", rivieraId: rid, operation, ...args });
  useEffect(() => {
    let live = true;
    const load = () =>
      request<Inbox>({
        action: "clubInbox",
        rivieraId: rid,
        operation: "inbox",
      })
        .then((v) => {
          if (!Array.isArray(v?.messages)) throw new Error();
          if (live) set(v);
        })
        .catch(() => {
          if (live) say("No se pudieron cargar tus mensajes.");
        });
    void load();
    return () => {
      live = false;
    };
  }, [rid]);
  async function change(operation: string, args = {}) {
    if (busy) return;
    wait(true);
    say("");
    try {
      await call(operation, args);
      set(await call<Inbox>("inbox"));
    } catch {
      say("No se pudo confirmar el cambio. Vuelve a abrir Mi actividad.");
    } finally {
      wait(false);
    }
  }
  useEffect(() => {
    if (!data || !target) return;
    const key = `${target}:${focusNonce}`;
    if (focusedKey.current === key) return;
    focusedKey.current = key;
    const found = data.messages.find((m) => m.id === target);
    if (found) {
      setExpandedIds((prev) => ({ ...prev, [target]: true }));
      if (!found.read_at && !autoReadRef.current.has(target)) {
        autoReadRef.current.add(target);
        void request({
          action: "clubInbox",
          rivieraId: rid,
          operation: "read",
          id: target,
        })
          .then(() =>
            request<Inbox>({
              action: "clubInbox",
              rivieraId: rid,
              operation: "inbox",
            }),
          )
          .then((next) => {
            if (Array.isArray(next?.messages)) set(next);
          })
          .catch(() => {});
      }
      const item = document.getElementById("invitation-" + target);
      if (item instanceof HTMLElement) {
        item.scrollIntoView?.({ block: "nearest" });
      }
    } else if (hashTarget) {
      say("Esta invitación ya no está disponible.");
    }
  }, [data, target, hashTarget, focusNonce, all, rid]);
  function openMessage(m: Inbox["messages"][number]) {
    alerts.promptOnce();
    setExpandedIds((prev) => ({ ...prev, [m.id]: true }));
    if (!m.read_at) {
      void change("read", { id: m.id });
    }
  }
  function jumpToMessage(nextId: string) {
    showAll(true);
    setExpandedIds((prev) => ({ ...prev, [nextId]: true }));
    const found = data?.messages.find((m) => m.id === nextId);
    if (found && !found.read_at) {
      void change("read", { id: nextId });
    }
    window.requestAnimationFrame(() => {
      const item = document.getElementById("invitation-" + nextId);
      if (item instanceof HTMLElement) {
        item.scrollIntoView?.({ block: "nearest" });
      }
    });
  }
  const visibleMessages = data ? data.messages.slice(0, all ? undefined : 1) : [];
  const isSingleUnified =
    !!data && data.messages.length === 1 && visibleMessages.length === 1;
  return (
    <section className="rm-box ci-player" aria-label="Mensajes de clubes">
      <div className="ci-heading">
        <div>
          <strong>Mensajes de clubes</strong>
          {data && (
            <small
              className={"ci-count" + (unread > 0 ? " ci-count--unread" : "")}
            >
              {unread} sin leer
            </small>
          )}
        </div>
          {data && alerts.toggle}
      </div>
      {data ? (
        <fieldset disabled={busy}>
          {data.messages.length === 0 ? (
            <p className="ci-empty">Aún no tienes invitaciones.</p>
          ) : (
            <div className="ci-msg-list" onClickCapture={alerts.promptOnce}>
              {visibleMessages.map((m, idx) => {
                const parsed = m.perk
                  ? { text: m.body, perk: m.perk }
                  : parsePerkTextFallback(m.body, plan);
                const perk = parsed.perk;
                const lockedBlack =
                  perk && perk.eligibility === "BLACK" && plan !== "BLACK";
                const prevMsg = idx > 0 ? data.messages[idx - 1] : null;
                const nextMsg =
                  idx + 1 < data.messages.length ? data.messages[idx + 1] : null;
                const isOpen = !!expandedIds[m.id];
                const hasPromo = Boolean(m.promo_minimum || perk);
                return (
                  <article
                    key={m.id}
                    id={"invitation-" + m.id}
                    className={
                      "ci-msg-card" +
                      (!m.read_at ? " ci-msg-card--unread" : "") +
                      (isOpen ? " ci-msg-card--open" : "")
                    }
                  >
                    <header className="ci-msg-card__head">
                      <div className="ci-msg-card__meta">
                        {!m.read_at && (
                          <span
                            className="ci-unread-dot"
                            aria-label="Sin leer"
                          />
                        )}
                        <ClubEmblem name={m.name} size="xs" />
                        <strong className="ci-msg-card__club">{m.name}</strong>
                        <span className="ci-msg-card__sep" aria-hidden="true">
                          ·
                        </span>
                        <time dateTime={m.sent_at}>
                          {messageDate.format(new Date(m.sent_at))}
                        </time>
                      </div>
                      {(m.promo_minimum || perk || m.accepted_at) && (
                        <div className="ci-msg-card__tags">
                          {m.promo_minimum && (
                            <span className="ci-promo-badge">
                              Desde {m.promo_minimum}{" "}
                              {m.promo_minimum === 1 ? "check-in" : "check-ins"}
                            </span>
                          )}
                          {perk && (
                            <>
                              <span className="ci-perk-badge">
                                {perk.typeLabel}
                              </span>
                              <span
                                className={
                                  "ci-perk-badge" +
                                  (perk.eligibility === "ALL"
                                    ? " ci-perk-badge--all"
                                    : " ci-perk-badge--black")
                                }
                              >
                                {perk.eligibility === "ALL"
                                  ? "Todos"
                                  : "Solo BLACK"}
                              </span>
                            </>
                          )}
                          {m.accepted_at && (
                            <span className="ci-accepted-tag">
                              Me interesa ✓
                            </span>
                          )}
                        </div>
                      )}
                    </header>

                    <div className="ci-msg-card__body">
                      {perk && (
                        <div
                          className={
                            "ci-perk-inline" +
                            (perk.expired ? " ci-perk-inline--expired" : "")
                          }
                        >
                          <strong>{perk.label}</strong>
                          <small>
                            {perk.expired
                              ? "Vencido el " + formatIsoDateShort(perk.until)
                              : "Vigente hasta " +
                                formatIsoDateShort(perk.until)}
                            {lockedBlack
                              ? " · Exclusivo RIVIERA BLACK"
                              : ""}
                          </small>
                        </div>
                      )}
                      {isOpen ? (
                        <p className="ci-msg-card__text">{parsed.text}</p>
                      ) : (
                        <p className="ci-msg-card__preview">{parsed.text}</p>
                      )}
                    </div>

                    <footer className="ci-msg-card__actions">
                      <div className="ci-msg-card__actions-main">
                        {!isOpen && (
                          <button
                            type="button"
                            className="ci-action-btn ci-action-btn--primary"
                            onClick={() => openMessage(m)}
                          >
                            Abrir
                          </button>
                        )}
                        {isSingleUnified && onPromotions && hasPromo && (
                          <button
                            type="button"
                            className="ci-action-btn"
                            onClick={onPromotions}
                          >
                            Promociones
                          </button>
                        )}
                        {isSingleUnified && (
                          <button
                            type="button"
                            className="ci-action-btn"
                            aria-expanded={prefs}
                            onClick={() => {
                              alerts.promptOnce();
                              showPrefs(!prefs);
                            }}
                          >
                            Preferencias
                          </button>
                        )}
                        {!isSingleUnified && data.messages.length > 1 && isOpen && (
                          <div className="ci-msg-nav">
                            {prevMsg && (
                              <button
                                type="button"
                                className="ci-msg-nav__btn"
                                onClick={() => jumpToMessage(prevMsg.id)}
                              >
                                ← Anterior
                              </button>
                            )}
                            {nextMsg && (
                              <button
                                type="button"
                                className="ci-msg-nav__btn"
                                onClick={() => jumpToMessage(nextMsg.id)}
                              >
                                Siguiente →
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                      <button
                        type="button"
                        className="ci-action-btn ci-action-btn--ghost"
                        onClick={() => void change("hide", { id: m.id })}
                      >
                        Descartar
                      </button>
                    </footer>
                  </article>
                );
              })}
            </div>
          )}
          {!isSingleUnified && (
            <div className="ci-tools">
              <div className="ci-tools__group">
                <button
                  type="button"
                  className="ci-tool-pill"
                  aria-expanded={prefs}
                  onClick={() => {
                    alerts.promptOnce();
                    showPrefs(!prefs);
                  }}
                >
                  Preferencias
                </button>
                {onPromotions && (
                  <button
                    type="button"
                    className="ci-tool-pill"
                    onClick={onPromotions}
                  >
                    Promociones
                  </button>
                )}
              </div>
              {data.messages.length > 1 && (
                <button
                  type="button"
                  className="ci-tool-pill ci-tool-pill--accent"
                  aria-expanded={all}
                  onClick={() => {
                    alerts.promptOnce();
                    showAll(!all);
                  }}
                >
                  {all ? "Ver menos" : "Ver todas (" + data.messages.length + ")"}
                </button>
              )}
            </div>
          )}
          {prefs && alerts.preferences}
        </fieldset>
      ) : (
        !status && <p className="ci-empty">Consultando mensajes…</p>
      )}
      {(status || alerts.error) && (
        <small role="status">{status || alerts.error}</small>
      )}
    </section>
  );
}

const messageDate = new Intl.DateTimeFormat("es-MX", {
  day: "numeric",
  month: "short",
  timeZone: "America/Mexico_City",
});

export function HomeInvitations({
  rid,
  plan,
  onInbox,
}: {
  rid: string;
  plan: "BLACK" | "ID";
  onInbox: (messageId?: string, expandAll?: boolean) => void;
}) {
  const [allMessages, setAllMessages] = useState<Inbox["messages"]>([]);
  const [activeIdx, setActiveIdx] = useState(0);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  useEffect(() => {
    let current = true;
    async function refresh() {
      if (document.hidden || busy) return;
      try {
        const data = await request<Inbox>({
          action: "clubInbox",
          rivieraId: rid,
          operation: "inbox",
        });
        if (current && Array.isArray(data?.messages)) {
          setAllMessages(data.messages);
        }
      } catch {
        if (current) setAllMessages([]);
      }
    }
    void refresh();
    document.addEventListener("visibilitychange", refresh);
    return () => {
      current = false;
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [rid, busy]);

  const pending = allMessages.filter((m) => !m.accepted_at);
  const safeIdx = pending.length ? Math.min(activeIdx, pending.length - 1) : 0;
  const message = pending[safeIdx];
  const unread = allMessages.filter((m) => !m.read_at);
  const primaryTarget = unread[0] || allMessages[0];

  if (!allMessages.length && !notice) return null;

  async function respond(operation: "accept" | "hide") {
    if (!message) return;
    setBusy(true);
    try {
      const result = await request<{ accepted_at?: string }>({
        action: "clubInbox",
        rivieraId: rid,
        operation,
        id: message.id,
      });
      if (operation === "accept" && !result?.accepted_at) throw new Error();
      setAllMessages((items) =>
        operation === "hide"
          ? items.filter((m) => m.id !== message.id)
          : items.map((m) =>
              m.id === message.id
                ? { ...m, accepted_at: result?.accepted_at || "now" }
                : m,
            ),
      );
      setNotice(
        operation === "accept"
          ? "Interés registrado en " +
              message.name +
              ". Sin reserva automática."
          : "",
      );
    } catch {
      setNotice("No pudimos confirmar tu respuesta. Revisa tus mensajes.");
    } finally {
      setBusy(false);
    }
  }

  const perk = message?.perk;
  return (
    <div className="ci-home-wrap">
      {primaryTarget && (
        <button
          type="button"
          className={
            "ci-home-strip" +
            (unread.length > 0 ? " ci-home-strip--unread" : "")
          }
          onClick={() => onInbox(primaryTarget.id, allMessages.length > 1)}
        >
          <span className="ci-home-strip__lead">
            <ClubEmblem name={primaryTarget.name} size="sm" />
            <span className="ci-home-strip__copy">
              <span className="ci-home-strip__top">
                {unread.length > 0 && (
                  <span className="ci-home-strip__dot" aria-hidden="true" />
                )}
                <span className="ci-home-strip__label">
                  Mensajes de clubes ·{" "}
                  {unread.length > 0
                    ? `${unread.length} sin leer`
                    : allMessages.length === 1
                      ? "1 mensaje"
                      : `${allMessages.length} mensajes`}
                </span>
              </span>
              <small className="ci-home-strip__sub">
                {primaryTarget.name}
                {primaryTarget.sent_at
                  ? ` · ${messageDate.format(new Date(primaryTarget.sent_at))}`
                  : ""}
                {primaryTarget.promo_minimum
                  ? ` · Desde ${primaryTarget.promo_minimum} ${primaryTarget.promo_minimum === 1 ? "check-in" : "check-ins"}`
                  : ""}
              </small>
            </span>
          </span>
          <span className="ci-home-strip__cta">Abrir</span>
        </button>
      )}
      {(message || notice) && (
        <section className="ci-home" aria-label="Invitaciones de clubes">
          <header>
            <strong>
              {message ? message.name : "Invitaciones"}
              {pending.length > 1 && ` · ${safeIdx + 1}/${pending.length}`}
            </strong>
            <div className="ci-home__nav">
              {pending.length > 1 && (
                <>
                  <button
                    type="button"
                    aria-label="Invitación anterior"
                    onClick={() =>
                      setActiveIdx(
                        (i) => (i - 1 + pending.length) % pending.length,
                      )
                    }
                  >
                    ‹
                  </button>
                  <button
                    type="button"
                    aria-label="Siguiente invitación"
                    onClick={() =>
                      setActiveIdx((i) => (i + 1) % pending.length)
                    }
                  >
                    ›
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={() =>
                  onInbox(message?.id || primaryTarget?.id, allMessages.length > 1)
                }
              >
                {allMessages.length > 1
                  ? `Ver todas (${allMessages.length})`
                  : "Ver mensajes →"}
              </button>
            </div>
          </header>
          {notice && <small role="status">{notice}</small>}
          {message && (
            <>
              {perk && (
                <small>
                  {perk.label} · Hasta el {formatIsoDateShort(perk.until)}
                </small>
              )}
              <p>{message.body}</p>
              <footer>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => respond("hide")}
                >
                  Descartar
                </button>
                <button
                  type="button"
                  className="rc29-primary-btn"
                  disabled={busy || (!!perk && !perk.unlocked)}
                  onClick={() => respond("accept")}
                >
                  {perk?.expired
                    ? "Vencida"
                    : perk?.eligibility === "BLACK" && plan !== "BLACK"
                      ? "Solo BLACK"
                      : "Me interesa"}
                </button>
              </footer>
            </>
          )}
        </section>
      )}
    </div>
  );
}
