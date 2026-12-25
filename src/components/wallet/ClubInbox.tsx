import React, { useState, useEffect } from "react";
import { request } from "./client";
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
type Preferences = {
  club: string;
  name: string;
  invitations: boolean;
  email: boolean;
  phone: boolean;
};
type Inbox = {
  clubs: Preferences[];
  messages: {
    name: string;
    body: string;
    promo_minimum?: number;
    id: string;
    read_at: string | null;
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
      {open && <Composer />}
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
                  <span>{item.opened ? "Leída" : "Enviada"}</span>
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
}: {
  rid: string;
  plan?: "ID" | "BLACK";
  defaultOpen?: boolean;
}) {
  const [open, toggle] = useState(
    () => defaultOpen || /^#mensajes(?:\/|$)/.test(window.location.hash),
  );
  const [summaryMeta, setSummaryMeta] = useState<{
    unread: number;
    total: number;
  } | null>(null);
  useEffect(() => {
    if (defaultOpen) toggle(true);
  }, [defaultOpen]);
  return (
    <details
      className="rm-box ci-player"
      open={open}
      onToggle={(e) => toggle(e.currentTarget.open)}
    >
      <summary className="ci-player__head">
        <span className="ci-player__title-group">
          <span className="ci-player__eyebrow">Bandeja privada</span>
          <span className="ci-player__title">Mensajes de clubes</span>
        </span>
        <span className="ci-player__head-right">
          {summaryMeta ? (
            summaryMeta.unread > 0 ? (
              <span
                className="ci-unread-pill"
                aria-label={`${summaryMeta.unread} mensajes sin leer`}
              >
                <span className="ci-unread-pill__dot" aria-hidden="true" />
                {summaryMeta.unread} sin leer
              </span>
            ) : (
              <span className="ci-count-pill">
                {summaryMeta.total > 0 ? `${summaryMeta.total} · Al día` : "Sin mensajes"}
              </span>
            )
          ) : (
            <span className="ci-count-pill">{open ? "Abierta" : "Abrir"}</span>
          )}
          <span className="ci-chevron" aria-hidden="true" />
        </span>
      </summary>
      {open && (
        <InboxContent
          rid={rid}
          plan={plan}
          onSummaryChange={setSummaryMeta}
        />
      )}
    </details>
  );
}

function InboxContent({
  rid,
  plan,
  onSummaryChange,
}: {
  rid: string;
  plan: "ID" | "BLACK";
  onSummaryChange?: (meta: { unread: number; total: number }) => void;
}) {
  const [data, set] = useState<Inbox>();
  const target = window.location.hash.split("/")[1];
  const focused = React.useRef(false);
  const prefsRef = React.useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    if (!data || !onSummaryChange) return;
    const unread = data.messages.filter((m) => !m.read_at).length;
    onSummaryChange({ unread, total: data.messages.length });
  }, [data, onSummaryChange]);
  useEffect(() => {
    if (!data || !target || focused.current) return;
    focused.current = true;
    const item = document.getElementById("invitation-" + target);
    if (item instanceof HTMLDetailsElement) {
      item.open = true;
      item.scrollIntoView?.({ block: "center" });
    } else say("Esta invitación ya no está disponible.");
  }, [data, target]);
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
          if (!Array.isArray(v?.messages) || !Array.isArray(v?.clubs))
            throw new Error();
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
  const available =
    typeof window !== "undefined" &&
    "PushManager" in window &&
    "Notification" in window &&
    "serviceWorker" in navigator &&
    window.location.pathname.startsWith("/mi-riviera-card/");
  async function change(operation: string, args = {}) {
    if (busy) return;
    wait(true);
    say("");
    try {
      if (operation === "push" && !data?.push) {
        if (!data?.publicKey || !available) return;
        if ((await Notification.requestPermission()) !== "granted") {
          say("Permiso de notificaciones desactivado en este dispositivo.");
          return;
        }
        const reg =
          await navigator.serviceWorker.getRegistration("/mi-riviera-card/");
        if (!reg?.active) {
          say("Vuelve a abrir tu tarjeta e inténtalo de nuevo.");
          return;
        }
        const subscription = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: data.publicKey,
        });
        args = { subscription: subscription.toJSON() };
      }
      await call(operation, args);
      set(await call<Inbox>("inbox"));
      if (operation === "preferences" || operation === "push")
        say("Preferencias guardadas.");
    } catch {
      say("No se pudo confirmar el cambio. Vuelve a abrir Mi actividad.");
    } finally {
      wait(false);
    }
  }
  function openMessageById(id: string) {
    const item = document.getElementById("invitation-" + id);
    if (item instanceof HTMLDetailsElement) {
      item.open = true;
      item.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
    }
  }
  function openPreferences() {
    if (prefsRef.current) {
      prefsRef.current.open = true;
      prefsRef.current.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
    }
  }
  const latest = data?.messages[0];
  return (
    <div className="ci-player__body">
      {data ? (
        <fieldset disabled={busy}>
          {latest && (
            <button
              type="button"
              className="ci-latest-jump"
              onClick={() => openMessageById(latest.id)}
            >
              <span className="ci-latest-jump__meta">
                <span className="ci-latest-jump__kicker">
                  {!latest.read_at ? "Último mensaje sin leer" : "Último mensaje recibido"}
                </span>
                <strong className="ci-latest-jump__club">
                  {latest.name}
                  {" · "}
                  {new Date(latest.sent_at).toLocaleDateString("es-MX")}
                </strong>
              </span>
              <span className="ci-latest-jump__cta">Abrir →</span>
            </button>
          )}
          {data.messages.length === 0 ? (
            <p className="ci-empty">
              Aquí recibirás invitaciones y promociones de los clubes que visites.
            </p>
          ) : (
            <div className="ci-msg-list">
              {data.messages.map((m) => {
                const parsed = m.perk
                  ? { text: m.body, perk: m.perk }
                  : parsePerkTextFallback(m.body, plan);
                const perk = parsed.perk;
                const lockedBlack =
                  perk && perk.eligibility === "BLACK" && plan !== "BLACK";
                return (
                  <details
                    key={m.id}
                    id={"invitation-" + m.id}
                    className={
                      "ci-msg-card" + (!m.read_at ? " ci-msg-card--unread" : "")
                    }
                    onToggle={(e) => {
                      if (e.currentTarget.open && !m.read_at)
                        void change("read", { id: m.id });
                    }}
                  >
                    <summary className="ci-msg-card__head">
                      <span className="ci-msg-card__club-row">
                        <span className="ci-msg-card__identity">
                          {!m.read_at && (
                            <span
                              className="ci-msg-card__unread-dot"
                              aria-label="Nuevo"
                            />
                          )}
                          <strong className="ci-msg-card__club">{m.name}</strong>
                        </span>
                        <span className="ci-msg-card__date-wrap">
                          <time className="ci-msg-card__date">
                            {new Date(m.sent_at).toLocaleDateString("es-MX")}
                          </time>
                          <span className="ci-chevron" aria-hidden="true" />
                        </span>
                      </span>
                      {(m.promo_minimum || perk) && (
                        <span className="ci-msg-card__chips">
                          {m.promo_minimum && (
                            <span className="ci-threshold-chip">
                              Desde {m.promo_minimum}{" "}
                              {m.promo_minimum === 1 ? "check-in" : "check-ins"}
                            </span>
                          )}
                          {perk && (
                            <span className="ci-threshold-chip ci-threshold-chip--perk">
                              {perk.label}
                            </span>
                          )}
                        </span>
                      )}
                    </summary>
                    <div className="ci-msg-card__body">
                      {m.promo_minimum && (
                        <strong className="ci-benefit">
                          Promoción del club · Desde {m.promo_minimum}{" "}
                          {m.promo_minimum === 1 ? "check-in" : "check-ins"}
                        </strong>
                      )}
                      {perk && (
                        <div
                          className={
                            "ci-perk-card" +
                            (perk.expired ? " ci-perk-card--expired" : "") +
                            (lockedBlack ? " ci-perk-card--locked" : "")
                          }
                        >
                          <div className="ci-perk-card__badges">
                            <span className="ci-perk-badge">{perk.typeLabel}</span>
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
                          </div>
                          <strong>{perk.label}</strong>
                          <small>
                            {perk.expired
                              ? "Vencido el " + formatIsoDateShort(perk.until)
                              : "Vigente hasta " + formatIsoDateShort(perk.until)}
                            {lockedBlack
                              ? " · Exclusivo RIVIERA BLACK (consulta Privileges)"
                              : ""}
                          </small>
                        </div>
                      )}
                      <p className="ci-msg-card__text">{parsed.text}</p>
                      <div className="ci-msg-card__actions">
                        <button
                          type="button"
                          className="ci-action-btn"
                          onClick={() => void change("hide", { id: m.id })}
                        >
                          Descartar
                        </button>
                        <button
                          type="button"
                          className="ci-action-btn ci-action-btn--ghost"
                          onClick={openPreferences}
                        >
                          Preferencias
                        </button>
                      </div>
                    </div>
                  </details>
                );
              })}
            </div>
          )}
          <details ref={prefsRef} className="ci-prefs-panel">
            <summary className="ci-prefs-panel__head">
              <span>Preferencias de invitaciones</span>
              <span className="ci-chevron" aria-hidden="true" />
            </summary>
            <div className="ci-prefs-panel__body">
              <p className="ci-prefs-note">
                La primera interacción ocurre en Riviera Card. El correo abre un
                borrador hasta activar el envío automatizado.
              </p>
              <small className="ci-prefs-limits">
                Máximo 1 por club y 3 totales cada 7 días · 10 últimos visibles
                durante 30 días.
              </small>
              {!data.clubs.length && (
                <p className="ci-empty">
                  Los clubes aparecen después de tu primera visita validada.
                </p>
              )}
              <div className="ci-club-pref-list">
                {data.clubs.map((c) => (
                  <article key={c.club} className="ci-choice ci-club-pref">
                    <div className="ci-club-pref__head">
                      <strong>{c.name}</strong>
                      <div
                        className="ci-status-badges"
                        aria-label={`Estado de canales para ${c.name}`}
                      >
                        {!c.invitations ? (
                          <span className="ci-status-badge ci-status-badge--paused">
                            Pausado
                          </span>
                        ) : !c.email && !c.phone ? (
                          <span className="ci-status-badge">
                            Solo en Riviera Card
                          </span>
                        ) : (
                          <>
                            {c.email && (
                              <span className="ci-status-badge ci-status-badge--granted">
                                Correo autorizado
                              </span>
                            )}
                            {c.phone && (
                              <span className="ci-status-badge ci-status-badge--granted">
                                Teléfono autorizado
                              </span>
                            )}
                          </>
                        )}
                      </div>
                    </div>

                    <label className="ci-switch-row">
                      <span className="ci-switch-row__copy">
                        <span className="ci-switch-row__title">
                          Recibir invitaciones en Riviera Card
                        </span>
                        <small className="ci-switch-row__sub">
                          {c.invitations
                            ? "Activo · Toca para revocar"
                            : "Desactivado · Toca para conceder"}
                        </small>
                      </span>
                      <span className="ci-switch-control">
                        <span className="ci-switch-state" aria-hidden="true">
                          {c.invitations ? "Revocar" : "Conceder"}
                        </span>
                        <input
                          type="checkbox"
                          role="switch"
                          className="ci-switch-input"
                          checked={c.invitations}
                          onChange={() =>
                            void change("preferences", {
                              ...c,
                              invitations: !c.invitations,
                            })
                          }
                        />
                      </span>
                    </label>

                    {c.invitations && (
                      <>
                        <label className="ci-switch-row">
                          <span className="ci-switch-row__copy">
                            <span className="ci-switch-row__title">
                              Canal de correo
                            </span>
                            <small className="ci-switch-row__sub">
                              {c.email
                                ? "Correo autorizado · borrador al leer"
                                : "No compartido · borrador al leer"}
                            </small>
                          </span>
                          <span className="ci-switch-control">
                            <span
                              className="ci-switch-state"
                              aria-hidden="true"
                            >
                              {c.email ? "Revocar" : "Conceder"}
                            </span>
                            <input
                              type="checkbox"
                              role="switch"
                              className="ci-switch-input"
                              aria-label={
                                c.email
                                  ? `Revocar correo para ${c.name}`
                                  : `Conceder correo para ${c.name}`
                              }
                              checked={c.email}
                              onChange={() =>
                                void change("preferences", {
                                  ...c,
                                  email: !c.email,
                                })
                              }
                            />
                          </span>
                        </label>

                        <label className="ci-switch-row">
                          <span className="ci-switch-row__copy">
                            <span className="ci-switch-row__title">
                              Canal de teléfono
                            </span>
                            <small className="ci-switch-row__sub">
                              {c.phone
                                ? "Teléfono autorizado tras leer invitación"
                                : "No compartido"}
                            </small>
                          </span>
                          <span className="ci-switch-control">
                            <span
                              className="ci-switch-state"
                              aria-hidden="true"
                            >
                              {c.phone ? "Revocar" : "Conceder"}
                            </span>
                            <input
                              type="checkbox"
                              role="switch"
                              className="ci-switch-input"
                              aria-label={
                                c.phone
                                  ? `Revocar teléfono para ${c.name}`
                                  : `Conceder teléfono para ${c.name}`
                              }
                              checked={c.phone}
                              onChange={() =>
                                void change("preferences", {
                                  ...c,
                                  phone: !c.phone,
                                })
                              }
                            />
                          </span>
                        </label>
                      </>
                    )}
                  </article>
                ))}
              </div>
              <div className="ci-push-block">
                {data.publicKey && (available || data.push) ? (
                  <button
                    type="button"
                    className="ci-action-btn ci-action-btn--full"
                    onClick={() => void change("push")}
                  >
                    {data.push
                      ? "Desactivar alertas móviles"
                      : "Activar alertas en este celular"}
                  </button>
                ) : data.publicKey &&
                  window.location.pathname.startsWith("/mi-riviera-card/") ? (
                  <small className="ci-prefs-limits">
                    Abre la tarjeta instalada en tu celular para activar alertas
                    en un navegador compatible.
                  </small>
                ) : data.publicKey ? (
                  <a
                    className="ci-push-link"
                    href={"/mi-riviera-card/" + rid + "#mensajes"}
                  >
                    Abrir Riviera Card para configurar alertas
                  </a>
                ) : (
                  <small className="ci-prefs-limits">
                    Alertas móviles aún no disponibles.
                  </small>
                )}
              </div>
            </div>
          </details>
        </fieldset>
      ) : (
        !status && <p className="ci-empty">Consultando mensajes…</p>
      )}
      <div className="ci-status-line" role="status">
        {status}
      </div>
    </div>
  );
}
