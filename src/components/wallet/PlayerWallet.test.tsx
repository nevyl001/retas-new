import "@testing-library/jest-dom";
import React from "react";
import { render, screen, fireEvent, act, waitFor, within } from "@testing-library/react";
import PlayerWallet from "./PlayerWallet";
import { VisitQr } from "./VisitQr";
import { renewalNotice, Entitlement } from "./Membership";
import { request, IdentityMismatch } from "./client";
import { openPath } from "./session";

jest.mock("../../lib/supabaseClient", () => ({ supabase: {} }));
jest.mock("./client", () => ({
  ...jest.requireActual("./client"),
  request: jest.fn(),
}));
jest.mock("./session", () => ({
  ...jest.requireActual("./session"),
  openPath: jest.fn(),
}));
const api = request as jest.Mock;
// Cola propia: las consultas de promociones por sede responden aparte y no consumen
// las respuestas encoladas por cada prueba.
type Queued = { ok: true; v: unknown } | { ok: false; e: unknown };
const queued: Queued[] = [];
let fallbackResponse: unknown = { items: [] };
let routeImplementation = false;
const promoCatalog: { personal?: unknown[]; plan: string; clubs: unknown[] } = { plan: "ID", clubs: [] };
const isSteps = (b: { action?: string; operation?: string }) =>
  b?.action === "clubInbox" && b?.operation === "steps";
const routedMock = () => {
  queued.length = 0;
  fallbackResponse = { items: [] };
  routeImplementation = false;
  api.mockReset().mockImplementation((b) => {
    if (isSteps(b)) return Promise.resolve(promoCatalog);
    if (!routeImplementation && queued.length) {
      const next = queued.shift() as Queued;
      return next.ok ? Promise.resolve(next.v) : Promise.reject(next.e);
    }
    return Promise.resolve(fallbackResponse);
  });
  const q = {
    mockResolvedValue(v: unknown) {
      fallbackResponse = v;
      return q;
    },
    mockResolvedValueOnce(v: unknown) {
      queued.push({ ok: true, v });
      return q;
    },
    mockRejectedValueOnce(e: unknown) {
      queued.push({ ok: false, e });
      return q;
    },
    mockImplementation(fn: (b: { action: string; operation?: string }) => unknown) {
      routeImplementation = true;
      api.mockImplementation((b) => (isSteps(b) ? Promise.resolve(promoCatalog) : fn(b)));
      return q;
    },
  };
  return q;
};
// Encola respuestas sin reiniciar (equivale al antiguo api.mockResolvedValueOnce).
const enqueueMock = () => routedMockPeek();
function routedMockPeek() {
  const q = {
    mockResolvedValue(v: unknown) {
      fallbackResponse = v;
      return q;
    },
    mockResolvedValueOnce(v: unknown) {
      queued.push({ ok: true, v });
      return q;
    },
    mockRejectedValueOnce(e: unknown) {
      queued.push({ ok: false, e });
      return q;
    },
  };
  return q;
}

const rivieraId = "RIV-11223344";
const state: Entitlement = {
  selected: true,price:99,
  plan: "ID",
  quota: 10,
  remaining: 2,
  used: 8,
  today: "2030-02-01",
  asOf: "2030-02-01T12:00:00Z",
  reset: "2030-03-01",
  notifications: true,
  limits: { ID: 10, BLACK: 30 },
  payments: true,
  gift: false,
  hadGift: false,
  giftEnd: null,
  paidEnd: null,
  pending: null,
};
const view = {
  state,
  card: {
    name: "Jugador de prueba",
    rid: rivieraId,
    category: "Open",
    ranking: null,
    qr: "prueba",
    deadline: Date.now() + 90000,
    url: "/ranking/jugador/" + rivieraId,
  },
  available: { apple: false, google: true },
  passes: [],
};

beforeEach(() => {
  routedMock().mockResolvedValue({items:[]}).mockResolvedValueOnce({ active: false });
  HTMLDialogElement.prototype.scrollTo = jest.fn();
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute("open", "");
  };
});

test("solo revela la tarjeta tras validar el código y evita botones sin configuración", async () => {
  enqueueMock()
    .mockRejectedValueOnce(new Error("Se requiere un nuevo código de acceso."))
    .mockResolvedValueOnce({ ok: true, accepted: true })
    .mockResolvedValueOnce({ ok: true })
    .mockResolvedValueOnce(view);
  render(<PlayerWallet rivieraId={rivieraId} />);
  expect(api).toHaveBeenCalledWith({ action: "status", rivieraId });
  fireEvent.click(
    await screen.findByRole("button", { name: "Obtener mi Riviera Privileges" }),
  );
  fireEvent.change(
    await screen.findByLabelText("Correo electrónico registrado"),
    { target: { value: "perfil@example.org" } },
  );
  fireEvent.change(screen.getByLabelText("Teléfono registrado"), {
    target: { value: "5500000000" },
  });
  fireEvent.click(screen.getByText("Enviar código"));
  fireEvent.change(await screen.findByLabelText("Código de un solo uso"), {
    target: { value: "000001" },
  });
  fireEvent.click(screen.getByText("Verificar correo"));
  expect(
    screen.queryByText(/Acceso administrativo|Abrir mi credencial/),
  ).toBeNull();
  expect(await screen.findByText(view.card.name)).toBeInTheDocument();
  expect(screen.queryByText(/¡Bienvenido/)).toBeNull();
  expect(screen.queryByText(/Apple Wallet|Google Wallet/)).toBeNull();
  expect(screen.queryByText(/Ver perfil/)).toBeNull();
  expect(screen.getByText("✓ Verificada")).toBeInTheDocument();
  expect(screen.getByText(/Te quedan 2 check-ins/)).toBeInTheDocument();
  expect(screen.getByRole("navigation", { name: "Riviera Privileges" })).toBeInTheDocument();
  for (const tab of ["Mi tarjeta", "Mi actividad", "Promociones", "Privileges", "Mi cuenta"])
    expect(screen.getByRole("button", { name: tab })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Realizar check-in" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Mostrar mi QR" })).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Mi cuenta" }));
  expect(screen.getByRole("button", { name: /Cerrar sesión/ })).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /Usar otro Riviera ID/ })).toBeNull();
  expect(screen.queryByText("Descargar copia identificativa")).toBeNull();
  expect(screen.queryByText("Ver mi Riviera Privileges")).toBeNull();
  expect(screen.queryByText("Ver ficha pública")).toBeNull();
});

test("descarta una respuesta de otra identidad", async () => {
  enqueueMock().mockResolvedValueOnce(view);
  render(<PlayerWallet rivieraId="RIV-44444444" />);
  fireEvent.click(await screen.findByText("Obtener mi Riviera Privileges"));
  expect(await screen.findByText(/no corresponde/)).toBeInTheDocument();
  expect(screen.queryByText(view.card.name)).toBeNull();
});
test("BLACK avisa desde cinco días antes del último día incluido en México", () => {
  const paid = { ...state, plan: "BLACK" as const, paidEnd: "2030-02-07T06:00:00Z" };
  expect(renewalNotice({ ...paid, asOf: "2030-02-01T05:59:59Z" })).toBeNull();
  for (const asOf of ["2030-02-01T06:00:00Z", "2030-02-06T12:00:00Z", "2030-02-07T05:59:59Z"]) {
    expect(renewalNotice({ ...paid, asOf })).toMatch(/6 feb.*2030/);
  }
  expect(renewalNotice({ ...paid, asOf: paid.paidEnd })).toBeNull();
  expect(renewalNotice({ ...paid, plan: "ID" })).toBeNull();
  expect(renewalNotice({ ...paid, paidEnd: null })).toBeNull();
  expect(renewalNotice({ ...paid, paidEnd: "2030-02-06T22:00:00Z" })).toContain("16:00");
  expect(renewalNotice({ ...paid, gift: true })).toBeNull();
  expect(renewalNotice({ ...paid, gift: true, giftEnd: "2030-03-01T06:00:00Z" })).toBeNull();
  expect(renewalNotice({ ...paid, gift: true, giftEnd: "2030-02-03T06:00:00Z" })).toBeTruthy();
});

test("un solo aviso de renovación en tarjeta y actividad sin depender de campañas ni Clip", async () => {
  const paid = { ...view, state: { ...state, plan: "BLACK", notifications: false,
    payments: false, whatsappBlack: true, paidEnd: "2030-02-07T06:00:00Z" } };
  routedMock().mockImplementation(async ({ action }: { action: string }) => {
    if (action === "status") return { active: true, hasSession: true };
    if (action === "compact" || action === "view") return paid;
    return { items: [], messages: [] };
  });
  render(<PlayerWallet rivieraId={rivieraId} shortcut variant="editorial" />);
  for (const tab of ["Mi tarjeta", "Mi actividad", "Mi tarjeta"]) {
    fireEvent.click(await screen.findByRole("button", { name: tab }));
    const link = await screen.findByRole("link", { name: "Coordinar pago por WhatsApp" });
    expect(link).toHaveAttribute("href", expect.stringMatching(/^https:\/\/wa\.me\//));
    expect(screen.getAllByText(/Renueva BLACK a más tardar el 6 feb/)).toHaveLength(1);
  }
  expect(api).not.toHaveBeenCalledWith(expect.objectContaining({ action: "order" }));
});

test("la elección y la orden pendiente no simulan BLACK y mantienen cada pestaña limpia", async () => {
  enqueueMock().mockResolvedValueOnce({
    ...view,
    state: {
      ...state,
      validations: [
        { id: "v-1", at: "2030-02-01T10:00:00Z", name: "Riviera Open" },
      ],
    },
    card: {
      ...view.card,
      registration: { name: "Hack Pádel", position: 4 },
      matches: 21,
    },
  });
  render(<PlayerWallet rivieraId={rivieraId} />);
  fireEvent.click(await screen.findByText("Obtener mi Riviera Privileges"));
  expect(await screen.findByText("RIVIERA ESSENTIAL")).toBeInTheDocument();
  expect(screen.getByText("GRATIS")).toBeInTheDocument();
  expect(screen.getByLabelText("Credencial Riviera ESSENTIAL")).not.toHaveClass("rm-black");
  expect(screen.getByText("Check-ins: 8 / 10")).toBeInTheDocument();
  expect(screen.getByText("2 disponibles")).toBeInTheDocument();
  expect(screen.queryByText("Ranking nacional")).toBeNull();
  expect(screen.queryByAltText("Foto del titular")).toBeNull();
  expect(screen.queryByText(/Clip/i)).toBeNull();
  // Mi tarjeta NO muestra banner de bienvenida, avisos de visitas, Ver perfil ni Wallet en ESSENTIAL
  expect(screen.queryByText(/¡Bienvenido/)).toBeNull();
  expect(screen.queryByText(/Check-in validado/)).toBeNull();
  expect(screen.queryByText(/Avisos de visitas/)).toBeNull();
  expect(screen.queryByText(/Ver perfil/)).toBeNull();
  expect(screen.queryByText("Instalar mi Riviera Privileges")).toBeNull();
  expect(screen.queryByText(/RIVIERA BLACK · \$99/i)).toBeNull();
  expect(screen.queryByText("Solicitar BLACK por WhatsApp")).toBeNull();

  enqueueMock().mockResolvedValueOnce({ messages: [], push: false, enrollments: [{
    id: "event-1", type: "enrollment", title: "Has sido inscrito en Domingo · Americano",
    sent_at: "2030-02-01T10:00:00Z", name: "Club Sur", cta_url: "/jugar/domingo",
  }] });
  // Mi actividad contiene el contador, partidos disputados, Mis notificaciones (incluidos avisos) y Consultar mis visitas
  enqueueMock().mockResolvedValueOnce({
    ...view,
    state: {
      ...state,
      validations: [
        { id: "v-1", at: "2030-02-01T10:00:00Z", name: "Riviera Open" },
      ],
    },
    card: {
      ...view.card,
      registration: { name: "Hack Pádel", position: 4 },
      matches: 21,
    },
  });
  fireEvent.click(screen.getByRole("button", { name: "Mi actividad" }));
  expect(await screen.findByText("Partidos disputados")).toBeInTheDocument();
  expect(await screen.findByRole("switch", { name: "Alertas" })).toHaveAttribute("aria-checked", "true");
  const inboxHeading = screen.getByText("Mensajes de clubes");
  const matchesHeading = screen.getByText("Partidos disputados");
  expect(
    inboxHeading.compareDocumentPosition(matchesHeading) &
      Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  expect(screen.getByRole("region", { name: "Resumen de actividad" })).toHaveTextContent("Check-ins: 8 / 10");
  expect(screen.getByText("21")).toBeInTheDocument();
  fireEvent.click(screen.getByText("Mis notificaciones"));
  expect(await screen.findByText("Has sido inscrito en Domingo · Americano")).toBeVisible();
  expect(screen.getByRole("link", { name: "Ver convocatoria →" })).toHaveAttribute("href", "/jugar/domingo");
  enqueueMock().mockResolvedValueOnce({ok:true});
  fireEvent.click(screen.getByText("Marcar como leída"));
  await waitFor(() => expect(screen.queryByText("Marcar como leída")).toBeNull());
  enqueueMock().mockResolvedValueOnce({ok:true});
  fireEvent.click(screen.getByText("Descartar"));
  await waitFor(() => expect(screen.queryByText("Ver convocatoria →")).toBeNull());
  expect(screen.getByText(/Check-in validado · Riviera Open/)).toBeInTheDocument();
  expect(screen.getByText("Consultar mis visitas")).toBeInTheDocument();

  // Privileges prioriza solo diferenciales BLACK vs ESSENTIAL y separa Riviera Privileges en la web
  fireEvent.click(screen.getByRole("button", { name: "Privileges" }));
  expect(
    await screen.findByText(/RIVIERA BLACK · \$99 MXN \/ mes/),
  ).toBeInTheDocument();
  expect(screen.getByText("Pertenecer tiene sus privilegios.")).toBeInTheDocument();
  const blackList = screen.getByRole("list", { name: "Beneficios RIVIERA BLACK" });
  expect(within(blackList).getByText("30 check-ins/mes")).toBeInTheDocument();
  expect(screen.queryByText(/Abrir mi coaching/)).toBeNull();
  expect(within(blackList).getByText("Riviera Coaching")).toBeInTheDocument();
  expect(
    within(blackList).getByText(
      /Seguimiento técnico, retroalimentación de partidos y guía de evolución/,
    ),
  ).toBeInTheDocument();
  expect(
    within(blackList).getByText("10 % en retas desde el 5.º check-in"),
  ).toBeInTheDocument();
  expect(
    within(blackList).getByText("Estadísticas y evolución"),
  ).toBeInTheDocument();
  expect(
    within(blackList).getByText("Perks ampliados"),
  ).toBeInTheDocument();
  expect(within(blackList).queryByText(/Wallet/i)).toBeNull();
  const walletBlock = screen.getByRole("region", { name: "Riviera Privileges en la web" });
  expect(walletBlock).toHaveTextContent("Riviera Privileges en la web");
  expect(document.body).not.toHaveTextContent(/riviera\s+card\b/i);
  expect(walletBlock).toHaveTextContent("no están habilitados");
  expect(walletBlock).not.toHaveTextContent(/\bDisponible\b/);

  expect(screen.queryByText(/Estamos preparando nuevas experiencias/)).toBeNull();
  expect(screen.getByText("Comparar ESSENTIAL vs BLACK")).toBeInTheDocument();
  expect(screen.queryByText(/Clip/i)).toBeNull();
  const wa = new URL(
    screen
      .getByRole("link", { name: "Solicitar BLACK por WhatsApp" })
      .getAttribute("href")!,
  );
  expect(wa.origin + wa.pathname).toBe("https://wa.me/525514745677");
  expect(wa.searchParams.get("text")).toContain("RIVIERA BLACK");
  expect(wa.searchParams.get("text")).toContain(view.card.name);
  expect(wa.searchParams.get("text")).toContain(view.card.rid);
  expect(wa.searchParams.get("text")).toContain("Plan actual: ESSENTIAL");
  expect(wa.searchParams.get("text")).toContain("$99 MXN / mes");
  expect(wa.searchParams.get("text")).not.toMatch(/clip/i);
  expect(api).not.toHaveBeenCalledWith({ action: "order", rivieraId });

  // Mi cuenta: fila de estado + enlace sutil a Privileges + Actualizar estado + solo Cerrar sesión
  fireEvent.click(screen.getByRole("button", { name: "Mi cuenta" }));
  expect(screen.getByText("RIVIERA ESSENTIAL · 8 / 10")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Privileges →" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: /Actualizar estado/ })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: /Cerrar sesión/ })).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /Usar otro Riviera ID/ })).toBeNull();
  expect(screen.queryByRole("button", { name: /Cerrar acceso/ })).toBeNull();
  expect(screen.queryByText("Ver mi Riviera Privileges")).toBeNull();
  expect(screen.queryByText("Ver ficha pública")).toBeNull();
  expect(screen.queryByText("Ver mi perfil")).toBeNull();
  expect(screen.queryByText("Continuar en el celular")).toBeNull();
  expect(screen.queryByText("Descargar copia identificativa")).toBeNull();
  expect(screen.queryByText("Solicitar BLACK por WhatsApp")).toBeNull();
});
test("actualiza la fotografía y el QR web", async () => {
  const photo = "data:image/jpeg;base64,dGVzdA==";
  enqueueMock()
    .mockResolvedValueOnce({
      ...view,
      state:{...state,plan:"BLACK"},card: {
        ...view.card,
        photo,
        branch: "Femenil",
        ranking: "#7",
        level: "Avanzado",
      },
    }).mockResolvedValueOnce(view)
    .mockResolvedValueOnce(view);
  render(<PlayerWallet rivieraId={rivieraId} />);
  fireEvent.click(await screen.findByText("Obtener mi Riviera Privileges"));
  expect(await screen.findByAltText("Foto del titular")).toHaveAttribute(
    "src",
    photo,
  );
  expect(screen.getByText(/Femenil/)).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Mostrar mi QR" })).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Mi cuenta" }));
  fireEvent.click(screen.getByText("Actualizar estado"));
  expect(await screen.findByText("RIVIERA ESSENTIAL")).toBeInTheDocument();
  expect(screen.queryByText("Sin foto oficial")).toBeNull();
  expect(screen.queryByAltText("Foto del titular")).toBeNull();
});
test("el QR desaparece a los 90 s y no se renueva solo", async () => {
  jest.useFakeTimers();
  try {
    const deadline = Date.now() + 90000;
    routedMock().mockResolvedValueOnce({ qr: "RO2.prueba", deadline });
    render(<VisitQr rid={rivieraId} refresh={jest.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Mostrar mi QR" }));
    await screen.findByTitle("QR temporal de check-in");
    act(() => { jest.advanceTimersByTime(deadline - Date.now() - 1); });
    expect(screen.getByTitle("QR temporal de check-in")).toBeInTheDocument();
    act(() => { jest.advanceTimersByTime(1); });
    expect(screen.queryByTitle("QR temporal de check-in")).toBeNull();
    expect(screen.getByRole("alert")).toHaveTextContent("El QR venció.");
    expect(api).toHaveBeenCalledTimes(1);
  } finally {
    jest.useRealTimers();
  }
});

test("el QR de visita se pide bajo demanda y se borra al salir de la pantalla", async () => {
  enqueueMock().mockResolvedValueOnce({ ...view, card: { ...view.card, qr: undefined, deadline: undefined } });
  render(<PlayerWallet rivieraId={rivieraId} />);
  fireEvent.click(await screen.findByText("Obtener mi Riviera Privileges"));
  expect(await screen.findByText(view.card.name)).toBeInTheDocument();
  expect(screen.queryByTitle("QR temporal de check-in")).toBeNull();
  enqueueMock().mockResolvedValueOnce({ qr: "RO2.prueba", deadline: Date.now() + 90000 });
  fireEvent.click(screen.getByRole("button", { name: "Mostrar mi QR" }));
  expect(await screen.findByTitle("QR temporal de check-in")).toBeInTheDocument();
  expect(api).toHaveBeenCalledWith({ action: "refreshQr", rivieraId });
  act(() => { document.dispatchEvent(new Event("visibilitychange")); });
  expect(screen.queryByTitle("QR temporal de check-in")).toBeNull();
  expect(screen.getByRole("button", { name: "Mostrar mi QR" })).toBeEnabled();
});
test("no cambia el Riviera ID al solicitar y confirmar el OTP", async () => {
  enqueueMock()
    .mockRejectedValueOnce(new Error("Sesión"))
    .mockResolvedValueOnce({ ok: true, accepted: true })
    .mockResolvedValueOnce({ ok: true })
    .mockResolvedValueOnce(view);
  render(<PlayerWallet rivieraId={rivieraId} />);
  fireEvent.click(await screen.findByText("Obtener mi Riviera Privileges"));
  fireEvent.change(
    await screen.findByLabelText("Correo electrónico registrado"),
    { target: { value: "perfil@example.org" } },
  );
  fireEvent.change(screen.getByLabelText("Teléfono registrado"), {
    target: { value: "5500000000" },
  });
  fireEvent.click(screen.getByText("Enviar código"));
  const input = await screen.findByLabelText("Código de un solo uso");
  expect(screen.getByText(/Reenviar código/)).toBeDisabled();
  expect(screen.queryByText(view.card.name)).toBeNull();
  fireEvent.change(input, { target: { value: "000001" } });
  fireEvent.click(screen.getByText("Verificar correo"));
  expect(
    screen.queryByText(/Acceso administrativo|Abrir mi credencial/),
  ).toBeNull();
  expect(await screen.findByText(view.card.name)).toBeInTheDocument();
  expect(api.mock.calls.every(([body]) => body.rivieraId === rivieraId)).toBe(
    true,
  );
  expect(api.mock.calls[3][0]).toEqual({
    action: "confirmOtp",
    rivieraId,
    code: "000001",
  });
});

test("un pedido sin emisión no entrega QR, conserva la referencia y no activa BLACK", async () => {
  enqueueMock().mockResolvedValueOnce({
    ...view,
    state: { ...state, selected: false, pending: "SOL-ABC" },
  });
  render(<PlayerWallet rivieraId={rivieraId} />);
  fireEvent.click(await screen.findByText("Obtener mi Riviera Privileges"));
  expect(await screen.findByText("SOL-ABC")).toBeInTheDocument();
  expect(screen.queryByTitle("QR temporal de check-in")).toBeNull();
  expect(screen.queryByRole("button", { name: "Mostrar mi QR" })).toBeNull();
  expect(screen.queryByText(/Clip/i)).toBeNull();
  expect(
    screen.getByRole("button", { name: "Solicitar BLACK por WhatsApp" }),
  ).toBeDisabled();
  expect(screen.queryByAltText("Foto del titular")).toBeNull();
});
test("en piloto sin cobros no se muestran enlaces de pago", async () => {
  enqueueMock().mockResolvedValueOnce({
    ...view,
    state: { ...state, selected: false, payments: false },
  });
  render(<PlayerWallet rivieraId={rivieraId} />);
  fireEvent.click(await screen.findByText("Obtener mi Riviera Privileges"));
  expect(
    await screen.findByRole("button", { name: "Solicitar BLACK por WhatsApp" }),
  ).toBeDisabled();
  expect(screen.queryByText(/Clip/i)).toBeNull();
  expect(screen.getByText("Obtener mi Essential")).toBeEnabled();
});

test.each(["mismatch", "provider", "legacy"])(
  "no muestra el código sin aceptación explícita (%s)",
  async (scenario) => {
    enqueueMock().mockRejectedValueOnce(new Error("Sesión requerida"));
    if (scenario === "legacy") enqueueMock().mockResolvedValueOnce({ ok: true });
    else
      enqueueMock().mockRejectedValueOnce(
        scenario === "mismatch"
          ? new IdentityMismatch()
          : new Error("Envío temporalmente indisponible"),
      );
    render(<PlayerWallet rivieraId={rivieraId} />);
    fireEvent.click(await screen.findByText("Obtener mi Riviera Privileges"));
    fireEvent.change(
      await screen.findByLabelText("Correo electrónico registrado"),
      { target: { value: "perfil@example.org" } },
    );
    fireEvent.change(screen.getByLabelText("Teléfono registrado"), {
      target: { value: "5500000000" },
    });
    fireEvent.click(screen.getByText("Enviar código"));
    const mismatch = scenario === "mismatch";
    const expected = mismatch ? "No pudimos validar tus datos" : /temporalmente/;
    expect(await screen.findByText(expected)).toBeInTheDocument();
    const link = screen.queryByText("Contactar a Riviera Open");
    expect(link?.getAttribute("href")).toBe(
      mismatch ? "https://wa.me/525514745677" : undefined,
    );
    if (mismatch) fireEvent.click(screen.getByText("Intentar nuevamente"));
    expect(
      screen.getByLabelText("Correo electrónico registrado"),
    ).toBeInTheDocument();
    expect(screen.queryByText("Revisa tu correo")).toBeNull();
    expect(screen.queryByLabelText("Código de un solo uso")).toBeNull();
  },
);

test("no solicita emisión aunque el servidor anuncie un proveedor",async()=>{
 const original=Object.getOwnPropertyDescriptor(window,"isSecureContext")
 const transport=window.fetch
 try{
   Object.defineProperty(window,"isSecureContext",{configurable:true,value:true})
   window.fetch=jest.fn().mockResolvedValue({ok:false})
   enqueueMock().mockResolvedValueOnce({...view,state:{...state,plan:"BLACK"},native:{google:true,apple:false}})
   render(<PlayerWallet rivieraId={rivieraId}/>)
   fireEvent.click(await screen.findByText("Obtener mi Riviera Privileges"))
   expect(await screen.findByText("Realizar check-in")).toBeInTheDocument()
   expect(screen.queryByRole("button",{name:/Google Wallet|Apple Wallet/})).toBeNull()
   expect(window.fetch).not.toHaveBeenCalled()
 }finally{
   window.fetch=transport
   if(original)Object.defineProperty(window,"isSecureContext",original)
   else Reflect.deleteProperty(window,"isSecureContext")
 }
})

async function openCard(response:object){
 Object.defineProperty(window,"isSecureContext",{configurable:true,value:true})
 enqueueMock().mockResolvedValueOnce(response)
 render(<PlayerWallet rivieraId={rivieraId}/>)
 fireEvent.click(screen.getByText("Obtener mi Riviera Privileges"))
}
describe("Wallet nativa condicionada al plan",()=>{
 const original=Object.getOwnPropertyDescriptor(window,"isSecureContext")
 afterEach(()=>{
   if(original)Object.defineProperty(window,"isSecureContext",original)
   else Reflect.deleteProperty(window,"isSecureContext")
 })
 test("ESSENTIAL oculta Añadir a Google Wallet y deja solo Realizar check-in y Mostrar mi QR",async()=>{
   await openCard({...view,native:{google:true,apple:false}})
   expect(await screen.findByText("Realizar check-in")).toBeInTheDocument()
   expect(screen.getByRole("button",{name:"Mostrar mi QR"})).toBeInTheDocument()
   expect(screen.queryByRole("button",{name:/Google Wallet|Apple Wallet/})).toBeNull()
 })
 test("BLACK vencido no muestra Wallet aunque el servidor ofrezca Google",async()=>{
   await openCard({...view,state:{...state,plan:"BLACK",paidEnd:"2020-01-01T00:00:00Z"},native:{google:true,apple:false}})
   expect(await screen.findByText("Actualizar mi membresía")).toBeInTheDocument()
   expect(screen.queryByRole("button",{name:/Google Wallet|Apple Wallet/})).toBeNull()
 })
})
describe("Wallet tras confirmar datos y titularidad",()=>{
 const black={...state,plan:"BLACK"}
 const none={google:false,apple:false}
 const original=Object.getOwnPropertyDescriptor(window,"isSecureContext")
 afterEach(()=>{
   if(original)Object.defineProperty(window,"isSecureContext",original)
   else Reflect.deleteProperty(window,"isSecureContext")
 })
 test("sin confirmar: no hay CTA de Wallet, solo aviso, y el check-in sigue visible",async()=>{
   await openCard({...view,state:black,nativeWallet:{status:"pending_confirmation",providers:none},native:none})
   expect(await screen.findByText(/Confirma tus datos/)).toBeInTheDocument()
   expect(screen.queryByRole("button",{name:/Google Wallet|Apple Wallet/})).toBeNull()
   expect(screen.getByText("Realizar check-in")).toBeInTheDocument()
 })
 test.each(["ready", "not_configured"])("BLACK %s mantiene QR sin emitir pases",async status=>{
   await openCard({...view,state:black,nativeWallet:{status,providers:{google:true,apple:true}},native:{google:true,apple:true}})
   expect(await screen.findByRole("button",{name:"Mostrar mi QR"})).toBeInTheDocument()
   expect(screen.queryByRole("button",{name:/Google Wallet|Apple Wallet/})).toBeNull()
 })
})

describe("arranque inteligente y sesión", () => {
  test("avisa si la sesión activa pertenece a otro Riviera ID sin mostrar sus datos", async () => {
    routedMock().mockResolvedValueOnce({ active: true, hasSession: false })
      .mockResolvedValueOnce({ active: true, rivieraId: "RIV-99990000" });
    render(<PlayerWallet rivieraId={rivieraId} variant="editorial" />);
    expect(await screen.findByText("Tienes sesión activa como RIV-99990000.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Abrir mi Riviera Privileges" })).toHaveAttribute(
      "href",
      "/mi-riviera-card/RIV-99990000",
    );
    expect(api).not.toHaveBeenCalledWith({ action: "compact", rivieraId });
  });

  test("con error de red al verificar la sesión ofrece reintentar", async () => {
    routedMock().mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce({ active: true, hasSession: true });
    render(<PlayerWallet rivieraId={rivieraId} variant="editorial" />);
    fireEvent.click(await screen.findByRole("button", { name: "Reintentar" }));
    expect(await screen.findByText("Activa")).toBeInTheDocument();
    expect(api).toHaveBeenCalledTimes(2);
  });

  test("usa el texto de ingreso y avisa del navegador interno de WhatsApp", async () => {
    const ua = jest.spyOn(window.navigator, "userAgent", "get").mockReturnValue("Mozilla/5.0 (iPhone) WhatsApp/2.24");
    try {
      routedMock().mockResolvedValueOnce({ active: true, hasSession: false }).mockResolvedValue({ active: false });
      render(<PlayerWallet rivieraId={rivieraId} variant="editorial" />);
      fireEvent.click(await screen.findByRole("button", { name: /Ingresar a Mi Espacio/ }));
      expect(await screen.findByRole("heading", { name: "Ingresar a Mi Espacio" })).toBeInTheDocument();
      expect(screen.getByText("Usa tu correo y teléfono registrados para recibir un código de acceso.")).toBeInTheDocument();
      expect(screen.getByRole("note")).toHaveTextContent(/Safari o Chrome/);
    } finally {
      ua.mockRestore();
    }
  });

  test("guarda solo el Riviera ID tras abrir la tarjeta", async () => {
    window.localStorage.clear();
    routedMock().mockResolvedValueOnce({ active: true, hasSession: true }).mockResolvedValueOnce(view);
    render(<PlayerWallet rivieraId={rivieraId} variant="editorial" />);
    fireEvent.click(await screen.findByRole("button", { name: /Ingresar a Mi Espacio/ }));
    expect(await screen.findByText(view.card.name)).toBeInTheDocument();
    expect(Object.entries(window.localStorage)).toEqual([["riviera_last_id", rivieraId]]);
  });
});

describe("cierre y cambio de acceso de Riviera Card", () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    (openPath as jest.Mock).mockClear();
  });

  test("la ficha web incrustada mantiene el cierre habitual", async () => {
    window.localStorage.setItem("riviera_last_id", rivieraId);
    routedMock().mockResolvedValueOnce({ active: true, hasSession: true }).mockResolvedValueOnce(view);
    render(<PlayerWallet rivieraId={rivieraId} variant="editorial" />);
    expect(await screen.findByText("Activa")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Usar otro Riviera ID/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Ingresar a Mi Espacio/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Mi cuenta" }));
    expect(screen.queryByRole("button", { name: /Usar otro Riviera ID/ })).toBeNull();
    expect(screen.getByRole("button", { name: /Cerrar sesión/ })).toBeInTheDocument();
  });

  test("Cerrar sesión revoca la sesión, limpia persistencia local y regresa al estado limpio en modal", async () => {
    window.localStorage.setItem("riviera_last_id", rivieraId);
    routedMock().mockResolvedValueOnce({ active: true, hasSession: true }).mockResolvedValueOnce(view).mockResolvedValue({ ok: true });
    render(<PlayerWallet rivieraId={rivieraId} variant="editorial" />);
    fireEvent.click(await screen.findByRole("button", { name: /Ingresar a Mi Espacio/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Mi cuenta" }));
    fireEvent.click(screen.getByRole("button", { name: /Cerrar sesión/ }));
    await act(async () => undefined);
    expect(api).toHaveBeenCalledWith({ action: "logout", rivieraId }, expect.any(AbortSignal));
    expect(screen.getByText("Sesión cerrada.")).toBeInTheDocument();
    expect(window.localStorage.getItem("riviera_last_id")).toBeNull();
    expect(window.sessionStorage.getItem("riviera_switch_account")).toBe("1");
    expect(openPath).not.toHaveBeenCalled();
  });

  test("sin red oculta la credencial, advierte del riesgo y solo vuelve a inicio al confirmar el reintento", async () => {
    const logout = jest.fn().mockRejectedValueOnce(new TypeError("offline")).mockResolvedValueOnce({ ok: true });
    routedMock().mockImplementation(async ({ action }) => {
      if (action === "status") return { active: true, hasSession: true };
      if (action === "compact") return view;
      if (action === "logout") return logout();
      return { items: [] };
    });
    render(<PlayerWallet rivieraId={rivieraId} shortcut variant="editorial" />);
    fireEvent.click(await screen.findByRole("button", { name: "Mi cuenta" }));
    expect(window.localStorage.getItem("riviera_last_id")).toBe(rivieraId);
    fireEvent.click(screen.getByRole("button", { name: /Cerrar acceso/ }));
    const warning = await screen.findByRole("alert");
    expect(warning).toHaveTextContent(/sesión podría seguir activa en el servidor/);
    expect(warning).toHaveTextContent(/dispositivo compartido/);
    expect(screen.queryByRole("button", { name: "Mi cuenta" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Enviar código" })).toBeNull();
    expect(window.localStorage.getItem("riviera_last_id")).toBeNull();
    expect(window.sessionStorage.getItem("riviera_switch_account")).toBe("1");
    expect(openPath).not.toHaveBeenCalled();
    expect(logout).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Reintentar cierre de sesión" }));
    await waitFor(() => expect(openPath).toHaveBeenCalledWith("/", true));
    expect(logout).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  test("si el servidor no responde permite reintentar tras 15 segundos sin redirigir", async () => {
    jest.useFakeTimers();
    try {
      routedMock().mockResolvedValueOnce({ active: true, hasSession: true }).mockResolvedValueOnce(view);
      render(<PlayerWallet rivieraId={rivieraId} shortcut variant="editorial" />);
      fireEvent.click(await screen.findByRole("button", { name: "Mi cuenta" }));
      api.mockImplementationOnce((_, signal: AbortSignal) => new Promise((_resolve, reject) => {
        signal.addEventListener("abort", () => reject(new Error("timeout")));
      }));
      fireEvent.click(screen.getByRole("button", { name: /Cerrar acceso/ }));
      await act(async () => { jest.advanceTimersByTime(14_999); });
      expect(screen.getByText("Cerrando sesión…")).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: /Reintentar cierre/ })).toBeNull();
      await act(async () => { jest.advanceTimersByTime(1); });
      expect(screen.getByRole("alert")).toHaveTextContent("Cierre pendiente");
      expect(screen.getByRole("button", { name: /Reintentar cierre/ })).toBeEnabled();
      expect(openPath).not.toHaveBeenCalled();
    } finally {
      jest.useRealTimers();
    }
  });

  test("una respuesta sin confirmación mantiene el cierre pendiente al reabrir el diálogo", async () => {
    routedMock().mockResolvedValueOnce({ active: true, hasSession: true })
      .mockResolvedValueOnce(view).mockResolvedValue({ ok: false });
    render(<PlayerWallet rivieraId={rivieraId} variant="editorial" />);
    fireEvent.click(await screen.findByRole("button", { name: /Ingresar a Mi Espacio/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Mi cuenta" }));
    fireEvent.click(screen.getByRole("button", { name: /Cerrar sesión/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Cierre pendiente");
    expect(screen.queryByText("Sesión cerrada.")).toBeNull();
    fireEvent(screen.getByRole("dialog"), new Event("close"));
    fireEvent.click(await screen.findByRole("button", { name: /Revisar cierre pendiente/ }));
    expect(screen.getByRole("alert")).toHaveTextContent("Cierre pendiente");
    enqueueMock().mockResolvedValue({ ok: true });
    fireEvent.click(screen.getByRole("button", { name: "Reintentar cierre de sesión" }));
    expect(await screen.findByText("Sesión cerrada.")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(openPath).not.toHaveBeenCalled();
  });

  test("sin sesión cambia el ID desde el formulario sin compact, logout ni envío de código", async () => {
    window.localStorage.setItem("riviera_last_id", rivieraId);
    routedMock().mockResolvedValueOnce({ active: true, hasSession: false })
      .mockResolvedValueOnce({ active: false });
    render(<PlayerWallet rivieraId={rivieraId} shortcut variant="editorial" />);
    fireEvent.click(await screen.findByRole("button", { name: "Usar otro Riviera ID" }));
    expect(api.mock.calls.map(([body]) => body.action)).toEqual(["status", "session"]);
    expect(window.localStorage.getItem("riviera_last_id")).toBeNull();
    expect(window.sessionStorage.getItem("riviera_switch_account")).toBe("switch");
    expect(openPath).toHaveBeenCalledWith("/", true);
  });

  test("cambiar desde Mi cuenta revoca primero y conserva un ID distinto guardado por otra pestaña", async () => {
    routedMock().mockResolvedValueOnce({ active: true, hasSession: true }).mockResolvedValueOnce(view)
      .mockResolvedValue({ ok: true });
    render(<PlayerWallet rivieraId={rivieraId} shortcut variant="editorial" />);
    fireEvent.click(await screen.findByRole("button", { name: "Mi cuenta" }));
    window.localStorage.setItem("riviera_last_id", "RIV-00000088");
    expect(screen.getByRole("button", { name: "Cerrar acceso" })).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "Usar otro Riviera ID" }));
    expect(openPath).not.toHaveBeenCalled();
    await waitFor(() => expect(openPath).toHaveBeenCalledWith("/", true));
    expect(api).toHaveBeenCalledWith({ action: "logout", rivieraId }, expect.any(AbortSignal));
    expect(window.localStorage.getItem("riviera_last_id")).toBe("RIV-00000088");
    expect(window.sessionStorage.getItem("riviera_switch_account")).toBe("switch");
  });

  test("Cerrar sesión desde /mi-riviera-card (shortcut) revoca sesión, limpia persistencia y vuelve a /", async () => {
    window.localStorage.setItem("riviera_last_id", rivieraId);
    routedMock().mockImplementation(async ({ action, operation }: { action: string; operation?: string }) => {
      if (isSteps({ action, operation })) return promoCatalog;
      if (action === "status") return { active: true, hasSession: true };
      if (action === "compact") return view;
      return { ok: true };
    });
    render(<PlayerWallet rivieraId={rivieraId} shortcut variant="editorial" />);
    fireEvent.click(await screen.findByRole("button", { name: "Mi cuenta" }));
    fireEvent.click(screen.getByRole("button", { name: /Cerrar acceso/ }));
    await act(async () => undefined);
    expect(api).toHaveBeenCalledWith({ action: "logout", rivieraId }, expect.any(AbortSignal));
    expect(window.localStorage.getItem("riviera_last_id")).toBeNull();
    expect(window.sessionStorage.getItem("riviera_switch_account")).toBe("1");
    expect(openPath).toHaveBeenCalledWith("/", true);
  });
});

describe("variante editorial oscura y acceso sin 401 ruidoso", () => {
  test("variant='editorial' aplica diseño oscuro y abre OTP al instante sin pedir compact cuando hasSession es false", async () => {
    routedMock().mockResolvedValueOnce({ active: true, hasSession: false });
    render(<PlayerWallet rivieraId={rivieraId} variant="editorial" />);

    const region = screen.getByRole("region", { name: "Riviera ID Digital" });
    expect(region).toHaveClass("rid-wallet--editorial");
    expect(screen.getByText("RIVIERA PRIVILEGES")).toBeInTheDocument();

    const cta = await screen.findByRole("button", {
      name: /Ingresar a Mi Espacio/,
    });
    expect(screen.getByText("Activa")).toBeInTheDocument();

    fireEvent.click(cta);

    // Abre el formulario OTP de inmediato sin disparar action: "compact" (cero 401).
    expect(
      await screen.findByLabelText("Correo electrónico registrado"),
    ).toBeInTheDocument();
    expect(api).toHaveBeenCalledWith({ action: "status", rivieraId });
    expect(api).toHaveBeenCalledWith({ action: "session" });
    expect(api).not.toHaveBeenCalledWith({ action: "compact", rivieraId });
  });

  test("cuando hasSession es true carga la tarjeta directamente al abrir", async () => {
    routedMock().mockResolvedValueOnce({ active: true, hasSession: true })
      .mockResolvedValueOnce(view);
    render(<PlayerWallet rivieraId={rivieraId} variant="editorial" />);

    const cta = await screen.findByRole("button", {
      name: /Ingresar a Mi Espacio/,
    });
    fireEvent.click(cta);

    expect(await screen.findByText(view.card.name)).toBeInTheDocument();
    expect(api).toHaveBeenCalledWith({ action: "compact", rivieraId });
  });

  test("BLACK conserva 30 visitas y gestiona WhatsApp únicamente desde la pestaña Privileges (con cero Clip)", async () => {
    const blackView = {
      ...view,
      state: {
        ...state,
        plan: "BLACK" as const,
        quota: 30,
        used: 4,
        remaining: 26,
        paidEnd: "2030-06-01T00:00:00Z",
      },
    };
    routedMock().mockResolvedValueOnce({ active: true, hasSession: true })
      .mockResolvedValueOnce(blackView)
      .mockResolvedValueOnce({ messages: [] })
      .mockResolvedValueOnce({ items: [] });
    render(<PlayerWallet rivieraId={rivieraId} variant="editorial" />);

    fireEvent.click(
      await screen.findByRole("button", { name: /Ingresar a Mi Espacio/ }),
    );
    expect(await screen.findByText("Check-ins: 4 / 30")).toBeInTheDocument();
    expect(screen.getByText("26 disponibles")).toBeInTheDocument();
    expect(screen.getByText("Bloqueado hasta tu 5.º check-in")).toBeInTheDocument();
    expect(screen.getByText("4 / 5")).toBeInTheDocument();
    expect(screen.queryByText("Instalar mi Riviera Privileges")).toBeNull();
    expect(screen.queryByText("Gestionar BLACK por WhatsApp")).toBeNull();

    // La pestaña Privileges es donde vive el único CTA de WhatsApp
    fireEvent.click(screen.getByRole("button", { name: "Privileges" }));
    const waLink = await screen.findByRole("link", {
      name: "Gestionar BLACK por WhatsApp",
    });
    const wa = new URL(waLink.getAttribute("href")!);
    expect(wa.origin + wa.pathname).toBe("https://wa.me/525514745677");
    expect(wa.searchParams.get("text")).toContain(rivieraId);
    expect(wa.searchParams.get("text")).toContain(view.card.name);
    expect(wa.searchParams.get("text")).toContain("Plan actual: BLACK");
    expect(screen.queryByText(/Clip/i)).toBeNull();
  });

  test("en escritorio (>= 1024px) desde perfil público bloquea el modal operativo y muestra el aviso móvil editorial", async () => {
    const origMatchMedia = window.matchMedia;
    const origClipboard = navigator.clipboard;
    const writeText = jest.fn().mockResolvedValue(undefined);
    const closeSpy = jest.fn(function (this: HTMLDialogElement) {
      this.removeAttribute("open");
      this.dispatchEvent(new Event("close"));
    });
    HTMLDialogElement.prototype.close = closeSpy;
    window.matchMedia = jest.fn().mockImplementation((query: string) => ({
      matches: query === "(min-width: 1024px)",
      media: query,
      onchange: null,
      addEventListener: jest.fn(),
      removeEventListener: jest.fn(),
      addListener: jest.fn(),
      removeListener: jest.fn(),
      dispatchEvent: jest.fn(),
    }));
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });

    try {
      routedMock().mockResolvedValueOnce({ active: true, hasSession: true });
      render(<PlayerWallet rivieraId={rivieraId} variant="editorial" />);

      fireEvent.click(
        await screen.findByRole("button", { name: /Ingresar a Mi Espacio/ }),
      );

      expect(screen.getByText("RIVIERA PRIVILEGES · VERSIÓN MÓVIL")).toBeInTheDocument();
      expect(
        screen.getByRole("heading", { name: "Ábrela desde tu celular" }),
      ).toBeInTheDocument();
      expect(
        screen.getByText(/Tu credencial digital, QR y check-in están diseñados exclusivamente para móvil/),
      ).toBeInTheDocument();

      // Nunca renderiza las 4 pestañas ni acciones móviles operativas en escritorio
      expect(screen.queryByRole("navigation", { name: "Riviera Privileges" })).toBeNull();
      expect(screen.queryByText("Mostrar mi QR")).toBeNull();
      expect(screen.queryByText("Realizar check-in")).toBeNull();
      expect(screen.queryByText("Instalar mi Riviera Privileges")).toBeNull();
      expect(screen.queryByText(/Google Wallet/)).toBeNull();
      expect(api).not.toHaveBeenCalledWith({ action: "compact", rivieraId });

      // Copiar enlace para celular
      fireEvent.click(
        screen.getByRole("button", { name: "Copiar enlace para mi celular" }),
      );
      expect(writeText).toHaveBeenCalledWith(
        `https://appriviera.rivieraopen.com/mi-riviera-card/${rivieraId}`,
      );
      expect(await screen.findByRole("button", { name: "✓ Copiado" })).toBeInTheDocument();

      // CTA principal cierra el modal y mantiene al usuario en su perfil y ranking
      fireEvent.click(
        screen.getByRole("button", { name: "Ver mi ranking y perfil" }),
      );
      expect(closeSpy).toHaveBeenCalledTimes(1);
    } finally {
      window.matchMedia = origMatchMedia;
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: origClipboard,
      });
    }
  });

  test("ESSENTIAL muestra datos básicos disponibles sin relleno, sin duplicar bolitas en Mi actividad y sin eyebrow redundante", async () => {
    const essentialWithBasics = {
      ...view,
      card: {
        ...view.card,
        courtPosition: "Revés",
        rating: 3.45,
        age: 29,
        registration: { name: "Riviera Open", position: 12 },
        matches: 42,
      },
      state: {
        ...state,
        checkins: [
          { id: "c-1", at: "2030-02-01T10:00:00Z", name: "Padelito Warehouse", method: "gps" },
          { id: "c-2", at: "2030-02-02T11:00:00Z", name: "Hack Pádel", method: "camera" },
        ],
        arrivals: [
          {
            name: "Riviera Open",
            expires: new Date(Date.now() + 18 * 60 * 1000).toISOString(),
          },
        ],
        validations: [
          { id: "v-1", at: "2030-02-01T10:00:00Z", name: "Riviera Open" },
        ],
      },
    };
    const inboxResponse = {
      messages: [
        {
          id: "msg-home",
          name: "Riviera Open",
          body: "Invitación de prueba",
          promo_minimum: 1,
          sent_at: "2030-02-01T12:00:00Z",
          read_at: null,
          accepted_at: "2030-02-01T12:01:00Z",
        },
      ],
      push: false,
    };
    routedMock().mockImplementation(async ({ action, operation }: { action: string; operation?: string }) => {
      if (isSteps({ action, operation })) return promoCatalog;
      if (action === "status") return { active: true, hasSession: true };
      if (action === "compact" || action === "view") return essentialWithBasics;
      if (action === "clubInbox") {
        if (operation === "read") return { ok: true };
        if (operation === "steps") return { plan: "ID", clubs: [] };
        return inboxResponse;
      }
      return { items: [] };
    });
    render(<PlayerWallet rivieraId={rivieraId} variant="editorial" />);
    fireEvent.click(
      await screen.findByRole("button", { name: /Ingresar a Mi Espacio/ }),
    );

    const basics = await screen.findByLabelText("Datos básicos");
    expect(basics).toHaveTextContent("Posición");
    expect(basics).toHaveTextContent("Revés");
    expect(basics).toHaveTextContent("Rating");
    expect(basics).toHaveTextContent("3.45");
    expect(basics).toHaveTextContent("Edad");
    expect(basics).toHaveTextContent("29 años");
    expect(basics).toHaveTextContent("Ranking en el club");
    expect(basics).toHaveTextContent("#12");
    expect(basics).toHaveTextContent("Club de registro");
    expect(basics).toHaveTextContent("Riviera Open");
    expect(
      screen.getByLabelText("Credencial Riviera ESSENTIAL"),
    ).toHaveClass("rm-essential");

    // Insignia de club en check-in y detalle interactivo (Club · Fecha · Estado)
    expect(screen.queryByText("Sede sin identificar")).toBeNull();
    expect(screen.getAllByRole("button", { name: /^Check-in [0-9]+:/ })).toHaveLength(2);
    const padelitoStamp = screen.getByRole("button", {
      name: /Check-in 1: Padelito Warehouse/,
    });
    fireEvent.click(padelitoStamp);
    const stampDetail = screen.getByLabelText("Detalle del check-in");
    expect(stampDetail).toHaveTextContent("Padelito Warehouse");
    expect(stampDetail).toHaveTextContent(/Validado · GPS/);

    // Línea de tiempo compacta de validación con cuenta regresiva
    const timeline = screen.getByRole("status", {
      name: "Estado de validación en Riviera Open",
    });
    expect(timeline).toHaveTextContent("Check-in enviado");
    expect(timeline).toHaveTextContent("Ventana de validación (30 min)");
    expect(timeline).toHaveTextContent("Validado");
    expect(timeline).toHaveTextContent(/Quedan 1[78] min para validación/);

    // Acceso rápido desde Mi tarjeta abre directamente la bandeja/mensaje en Mi actividad
    const topStrip = await screen.findByRole("button", {
      name: /Mensajes de clubes · 1 sin leer/,
    });
    fireEvent.click(topStrip);

    const summary = await screen.findByRole("region", {
      name: "Resumen de actividad",
    });
    expect(summary).toHaveTextContent("Check-ins: 8 / 10");
    expect(summary).toHaveTextContent("Partidos disputados");
    expect(summary).toHaveTextContent("42");
    expect(within(summary).queryByRole("img")).toBeNull();
    expect(within(summary).queryByText(/disponibles/i)).toBeNull();
    expect(screen.queryByText(/ACTIVIDAD RECIENTE/i)).toBeNull();
    expect(screen.queryByLabelText("Evolución y estadísticas BLACK")).toBeNull();
    expect(screen.queryByText("Cerrar")).toBeNull();

    // Promociones desde la bandeja abre la pestaña Promociones por sede
    fireEvent.click(
      within(screen.getByRole("region", { name: "Mensajes de clubes" })).getByRole(
        "button",
        { name: "Promociones" },
      ),
    );
    expect(
      await screen.findByRole("region", { name: "Promociones" }),
    ).toBeInTheDocument();

    // Ventana vencida visible en la línea de tiempo
    const expiredView = {
      ...essentialWithBasics,
      state: {
        ...essentialWithBasics.state,
        arrivals: [
          {
            name: "Hack Pádel",
            expires: new Date(Date.now() - 60 * 1000).toISOString(),
          },
        ],
      },
    };
    api.mockReset().mockImplementation(async ({ action, operation }) => {
      if (action === "status") return { active: true, hasSession: true };
      if (action === "compact" || action === "view") return expiredView;
      if (action === "clubInbox") {
        if (operation === "steps") return { plan: "ID", clubs: [] };
        return { messages: [], push: false };
      }
      return { items: [] };
    });
    fireEvent.click(screen.getByRole("button", { name: "Mi cuenta" }));
    fireEvent.click(screen.getByRole("button", { name: /Actualizar estado/ }));
    fireEvent.click(screen.getByRole("button", { name: "Mi tarjeta" }));
    const expiredTimeline = await screen.findByRole("status", {
      name: "Estado de validación en Hack Pádel",
    });
    expect(expiredTimeline).toHaveTextContent("Ventana vencida");
  });

  test("BLACK presenta evolución, tendencia de rating, formatos, dúos y accesos directos de Privileges", async () => {
    const blackRichView = {
      ...view,
      state: {
        ...state,
        coaching: true,
        plan: "BLACK" as const,
        quota: 30,
        used: 6,
        remaining: 24,
        paidEnd: "2030-06-01T00:00:00Z",
        trend: [
          { fecha: "2030-01-10T12:00:00Z", rating_antes: 3.1, rating_despues: 3.22 },
          { fecha: "2030-01-24T12:00:00Z", rating_antes: 3.22, rating_despues: 3.45 },
        ],
      },
      card: {
        ...view.card,
        courtPosition: "Drive",
        rating: 3.45,
        age: 31,
        registration: { name: "Padelito Warehouse", position: 3 },
        matches: 48,
        streak: 4,
        stats: { matches: 48, wins: 34, losses: 14, rate: 71 },
        formats: { events: 18, retas: 22, leagues: 12, americans: 8, tournaments: 6, titles: 2 },
        duos: [
          { kind: "Compañeros", name: "Carlos R.", wins: 9, games: 12 },
          { kind: "Rivalidades", name: "Diego M.", wins: 4, games: 7 },
        ],
      },
    };
    routedMock().mockImplementation(async ({ action, operation }: { action: string; operation?: string }) => {
      if (isSteps({ action, operation })) return promoCatalog;
      if (action === "status") return { active: true, hasSession: true };
      if (action === "coaching") return { records: [{
        club: "Club de prueba", next: null,
        history: [{ starts: "2030-02-01T10:00:00Z", progress: "Mejor control de volea" }],
      }] };
      if (action === "compact" || action === "view") return blackRichView;
      if (action === "clubInbox")
        return operation === "steps"
          ? { plan: "BLACK", clubs: [] }
          : { messages: [], push: false };
      return { items: [] };
    });
    render(<PlayerWallet rivieraId={rivieraId} variant="editorial" />);
    fireEvent.click(
      await screen.findByRole("button", { name: /Ingresar a Mi Espacio/ }),
    );

    const evoShortcut = await screen.findByRole("button", {
      name: "Evolución y stats →",
    });
    expect(
      screen.getByRole("button", { name: "Riviera Coaching →" }),
    ).toBeInTheDocument();

    fireEvent.click(evoShortcut);

    const proPanel = await screen.findByRole("region", {
      name: "Evolución y estadísticas BLACK",
    });
    expect(proPanel).toHaveTextContent("71%");
    expect(proPanel).toHaveTextContent("+4");
    expect(proPanel).toHaveTextContent("Tendencia de rating");
    expect(proPanel).toHaveTextContent("+0.35");
    expect(proPanel).toHaveTextContent("Retas");
    expect(proPanel).toHaveTextContent("22");
    expect(proPanel).toHaveTextContent("Compañeros y rivalidades");
    expect(proPanel).toHaveTextContent("10 % en retas · Activo");

    fireEvent.click(
      screen.getByRole("button", { name: "Riviera Coaching →" }),
    );
    expect(
      await screen.findByText("Mejor control de volea"),
    ).toBeInTheDocument();
  });

  test("en escritorio (>= 1024px) entrando directo a /mi-riviera-card/<RIV> enlaza directo al perfil público", () => {
    const origMatchMedia = window.matchMedia;
    window.matchMedia = jest.fn().mockImplementation((query: string) => ({
      matches: query === "(min-width: 1024px)",
      media: query,
      onchange: null,
      addEventListener: jest.fn(),
      removeEventListener: jest.fn(),
      addListener: jest.fn(),
      removeListener: jest.fn(),
      dispatchEvent: jest.fn(),
    }));
    try {
      enqueueMock();
      render(<PlayerWallet rivieraId={rivieraId} shortcut variant="editorial" />);
      expect(
        screen.getByRole("heading", { name: "Ábrela desde tu celular" }),
      ).toBeInTheDocument();
      expect(
        screen.getByRole("link", { name: "Ver mi ranking y perfil" }),
      ).toHaveAttribute("href", `/ranking/jugador/${rivieraId}`);
      expect(screen.queryByText("Mostrar mi QR")).toBeNull();
      expect(screen.queryByText("Realizar check-in")).toBeNull();
      expect(api).not.toHaveBeenCalled();
    } finally {
      window.matchMedia = origMatchMedia;
    }
  });
});

test("Promociones agrupa escalones por sede y la card resume el mejor estado de la sede activa", async () => {
  promoCatalog.plan = "ID";
  promoCatalog.personal = [{ id: "offer", name: "Club Norte", perk: {
    label: "Hora de cortesía", eligibility: "BLACK", unlocked: false, until: "2099-12-31",
  }}];
  promoCatalog.clubs = [
    {
      club: "c1", whatsapp: "525551234567",
      name: "Padelito Warehouse",
      visits: 4,
      last_visit: "2026-12-24T18:00:00Z",
      steps: [
        { id: "s3", min_checkins: 3, reward_label: "Bebida gratis", eligibility: "ALL", redeem_whatsapp_url: "https://wa.me/525559876543?ref=caja" },
        { id: "s5", min_checkins: 5, reward_label: "50 % de descuento en reta", eligibility: "ALL" },
        { id: "s10", min_checkins: 10, reward_label: "Reta gratis", eligibility: "BLACK" },
      ],
      claims: [
        { id: "q3", step: "s3", min_checkins: 3, reward_label: "Bebida gratis", eligibility: "ALL", unlocked_at: "2026-12-20T18:00:00Z", redeemed_at: null },
      ],
    },
  ];
  try {
    enqueueMock()
      .mockResolvedValueOnce(view)
      .mockResolvedValue({ messages: [], push: false, clubs: [] });
    render(<PlayerWallet rivieraId={rivieraId} />);
    fireEvent.click(await screen.findByText("Obtener mi Riviera Privileges"));
    const venue = await screen.findByRole("region", { name: "Check-ins en Padelito Warehouse" });
    expect(within(venue).getByText("1 lista para canjear")).toBeInTheDocument();
    expect(venue).toHaveClass("rp-ready");
    expect(within(venue).getByText("Desbloqueado")).toBeVisible();
    expect(within(venue).queryByText(/50 % de descuento en reta/)).toBeNull();
    fireEvent.click(within(venue).getByText("Ver promos →"));
    const promos = await screen.findByRole("region", { name: "Promociones" });
    fireEvent.click(await within(promos).findByText("Padelito Warehouse"));
    expect(within(promos).getByText("4/5")).toBeInTheDocument();
    expect(within(promos).getAllByText("Solo BLACK").length).toBeGreaterThan(0);
    expect(within(promos).getByText("Desbloqueado")).toBeInTheDocument();
    expect(within(promos).getByText("3/3 check-ins")).toBeVisible();
    expect(promos).not.toHaveTextContent(/riviera\s+card\b/i);
    const link = within(promos).getByRole("link", { name: "Canjear por WhatsApp" });
    const url = new URL(link.getAttribute("href")!);
    expect(url.origin + url.pathname).toBe("https://wa.me/525559876543");
    expect(url.searchParams.get("ref")).toBe("caja");
    expect(url.searchParams.getAll("text")).toHaveLength(1);
    expect(url.searchParams.get("text")).toBe("Quiero canjear esta promoción de Padelito Warehouse: Bebida gratis (Riviera ID: " + rivieraId + ").");
    expect(within(promos).getByText("Hora de cortesía")).toBeVisible();
    expect(within(promos).getAllByText("Bloqueada")).toHaveLength(2);
    fireEvent.click(within(promos).getAllByRole("button", { name: "Quiero acceder a esta promoción" })[0]);
    expect(await screen.findByText("Pertenecer tiene sus privilegios.")).toBeVisible();
  } finally {
    delete promoCatalog.personal;
    promoCatalog.plan = "ID";
    promoCatalog.clubs = [];
  }
});

test("El canje reinicia solo la bebida y conserva las visitas y el avance del otro escalón", async () => {
  promoCatalog.clubs = [{
    club: "c1", name: "Club Norte", visits: 4, last_visit: "2026-12-24T18:00:00Z",
    steps: [
      { id: "s2", min_checkins: 2, reward_label: "Bebida", eligibility: "ALL", cycle_index: 2, checkins: 0, status: "locked" },
      { id: "s5", min_checkins: 5, reward_label: "Cancha", eligibility: "ALL", cycle_index: 1, checkins: 4, status: "locked" },
    ],
    claims: [{ id: "q2", step: "s2", min_checkins: 2, reward_label: "Bebida", redeemed_at: "2026-12-24T19:00:00Z" }],
  }];
  try {
    enqueueMock().mockResolvedValueOnce(view).mockResolvedValue({ messages: [], push: false });
    render(<PlayerWallet rivieraId={rivieraId} />);
    fireEvent.click(await screen.findByText("Obtener mi Riviera Privileges"));
    const card = await screen.findByRole("region", { name: "Check-ins en Club Norte" });
    expect(within(card).queryByText(/Nuevo ciclo/)).toBeNull();
    expect(within(card).getByText("Siguiente: Cancha en 1 check-in")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Promociones" }));
    const panel = await screen.findByRole("region", { name: "Promociones" });
    fireEvent.click(await within(panel).findByText("Club Norte"));
    expect(await within(panel).findByText(/Beneficio adquirido · 24/)).toBeVisible();
    expect(within(panel).getByText("4 check-ins")).toBeVisible();
    expect(within(panel).getByText("Nuevo ciclo iniciado · 0/2 check-ins")).toBeVisible();
    expect(within(panel).queryByText("Desbloqueado")).toBeNull();
  } finally {
    promoCatalog.clubs = [];
  }
});

test("Promociones vuelve a pedir los escalones al abrir la pestaña y Mi tarjeta no duplica el mensaje", async () => {
  promoCatalog.plan = "ID";
  promoCatalog.clubs = [{
    club: "c-padelito",
    name: "Padelito Warehouse",
    visits: 1,
    last_visit: "2026-12-23T18:00:00Z",
    steps: [],
    claims: [],
  }];
  try {
    routedMock().mockImplementation(async ({ action, operation }: { action: string; operation?: string }) => {
      if (isSteps({ action, operation })) return promoCatalog;
      if (action === "status") return { active: true, hasSession: true };
      if (action === "compact" || action === "view") return view;
      if (action === "clubInbox")
        return {
          messages: [{
            id: "m-home",
            name: "Padelito Warehouse",
            body: "Hola Nevyl tiene un descuento por ser cliente frecuente usalo!",
            sent_at: "2026-12-25T18:00:00Z",
            read_at: null,
          }],
          push: false,
        };
      return { items: [] };
    });
    render(<PlayerWallet rivieraId={rivieraId} />);
    fireEvent.click(await screen.findByText("Obtener mi Riviera Privileges"));
    expect(await screen.findByRole("button", { name: /Mensajes de clubes · 1 sin leer/ })).toBeVisible();
    expect(screen.queryByRole("region", { name: "Invitaciones de clubes" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Me interesa" })).toBeNull();
    expect(screen.queryByText("Hola Nevyl tiene un descuento por ser cliente frecuente usalo!")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Promociones" }));
    const promos = await screen.findByRole("region", { name: "Promociones" });
    expect(await within(promos).findByText(/Aún no hay promociones activas/)).toBeVisible();
    expect(within(promos).queryByText("Bebida Gratis")).toBeNull();

    promoCatalog.clubs = [{
      club: "c-padelito",
      name: "Padelito Warehouse",
      visits: 1,
      last_visit: "2026-12-23T18:00:00Z",
      steps: [
        { id: "s2", min_checkins: 2, reward_label: "Bebida Gratis", eligibility: "ALL", checkins: 1, status: "locked" },
        { id: "s5", min_checkins: 5, reward_label: "50% Descuento 1 hora cancha", eligibility: "ALL", checkins: 1, status: "locked" },
      ],
      claims: [],
    }];
    fireEvent.click(screen.getByRole("button", { name: "Mi tarjeta" }));
    fireEvent.click(screen.getByRole("button", { name: "Promociones" }));
    const refreshed = await screen.findByRole("region", { name: "Promociones" });
    fireEvent.click(await within(refreshed).findByText("Padelito Warehouse"));
    expect(await within(refreshed).findByText("Bebida Gratis")).toBeVisible();
    expect(within(refreshed).getByText("1/2")).toBeVisible();
    expect(within(refreshed).getByText("1/5")).toBeVisible();
  } finally {
    promoCatalog.clubs = [];
  }
});

test("Sede activa y Promociones descartan el canje huérfano cuando se quita la regla", async () => {
  const venue = { club: "a", name: "Club Norte", visits: 2, last_visit: "2026-12-24T18:00:00Z",
    claims: [{ id: "q", step: "p", reward_label: "Agua", eligibility: "ALL", redeemed_at: null }] };
  promoCatalog.clubs = [{ ...venue, steps: [{ id: "p", reward_label: "Agua", eligibility: "ALL", min_checkins: 2 }] }];
  try {
    enqueueMock().mockResolvedValueOnce(view).mockResolvedValue({ messages: [], push: false, clubs: [] });
    render(<PlayerWallet rivieraId={rivieraId} />);
    fireEvent.click(await screen.findByText("Obtener mi Riviera Privileges"));
    expect(await screen.findByText("1 lista para canjear")).toBeVisible();
    promoCatalog.clubs = [{ ...venue, steps: [] }];
    await act(async () => { window.dispatchEvent(new Event("focus")); });
    expect(screen.queryByRole("region", { name: "Check-ins en Club Norte" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Promociones" }));
    expect(await screen.findByText(/Aún no hay promociones activas/)).toBeVisible();
    expect(screen.queryByText("Agua")).toBeNull();
  } finally {
    promoCatalog.clubs = [];
  }
});
