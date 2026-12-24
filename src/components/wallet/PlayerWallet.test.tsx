import "@testing-library/jest-dom";
import React from "react";
import { render, screen, fireEvent, act } from "@testing-library/react";
import PlayerWallet from "./PlayerWallet";
import { notices, Entitlement } from "./Membership";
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
  api.mockReset().mockResolvedValue({items:[]}).mockResolvedValueOnce({ active: false });
  HTMLDialogElement.prototype.scrollTo = jest.fn();
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute("open", "");
  };
});

test("solo revela la tarjeta tras validar el código y evita botones sin configuración", async () => {
  api
    .mockRejectedValueOnce(new Error("Se requiere un nuevo código de acceso."))
    .mockResolvedValueOnce({ ok: true, accepted: true })
    .mockResolvedValueOnce({ ok: true })
    .mockResolvedValueOnce(view);
  render(<PlayerWallet rivieraId={rivieraId} />);
  expect(api).toHaveBeenCalledWith({ action: "status", rivieraId });
  fireEvent.click(
    await screen.findByRole("button", { name: "Obtener mi Riviera Card" }),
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
  expect(screen.queryByText(/Apple Wallet|Google Wallet/)).toBeNull();
  expect(screen.getByText(/Te quedan 2 check-ins/)).toBeInTheDocument();
  expect(screen.getByRole("navigation", { name: "Mi Espacio" })).toBeInTheDocument();
  for (const tab of ["Mi Card", "Ranking", "Actividad", "Black"])
    expect(screen.getByRole("button", { name: tab })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: /Cerrar acceso/ })).toBeInTheDocument();
  expect(screen.queryByText("Descargar copia identificativa")).toBeNull();
});

test("descarta una respuesta de otra identidad", async () => {
  api.mockResolvedValueOnce(view);
  render(<PlayerWallet rivieraId="RIV-44444444" />);
  fireEvent.click(await screen.findByText("Obtener mi Riviera Card"));
  expect(await screen.findByText(/no corresponde/)).toBeInTheDocument();
  expect(screen.queryByText(view.card.name)).toBeNull();
});
test("avisos según fecha en México y cortesía indefinida", () => {
  for (const day of ["06", "02", "01"]) {
    expect(
      notices({ ...state, paidEnd: "2030-02-" + day + "T22:00:00Z" }).join(),
    ).toContain("Tu membresía BLACK está próxima a vencer.");
  }
  expect(
    notices({ ...state, paidEnd: "2030-02-07T22:00:00Z" }).join(),
  ).not.toContain("próxima a vencer");
  expect(
    notices({ ...state, gift: true, paidEnd: "2030-02-06T22:00:00Z" }).join(),
  ).not.toContain("próxima a vencer");
});
test("la elección y la orden pendiente no simulan BLACK", async () => {
  api.mockResolvedValueOnce({...view,card:{...view.card,registration:{name:"Hack Pádel",position:4},matches:21}})
  render(<PlayerWallet rivieraId={rivieraId} />);
  fireEvent.click(await screen.findByText("Obtener mi Riviera Card"));
  expect(await screen.findByText("RIVIERA ESSENTIAL")).toBeInTheDocument()
  expect(screen.getByLabelText("Credencial Riviera ESSENTIAL")).not.toHaveClass("rm-black");
  expect(screen.getByText("Check-ins: 8 / 10")).toBeInTheDocument();
  expect(screen.getByText("2 de 10 disponibles")).toBeInTheDocument();
  expect(screen.getByText("#4")).toBeInTheDocument()
  expect(screen.queryByText("Ranking nacional")).toBeNull()
  expect(screen.queryByAltText("Foto del titular")).toBeNull()
  expect(screen.queryByText(/Clip/i)).toBeNull();
  // Mi tarjeta NO duplica Instalar mi Riviera Card ni la tarjeta de RIVIERA BLACK
  expect(screen.queryByText("Instalar mi Riviera Card")).toBeNull();
  expect(screen.queryByText(/RIVIERA BLACK · \$99/i)).toBeNull();
  expect(screen.queryByText("Activar BLACK por WhatsApp")).toBeNull();

  // Black es el ÚNICO lugar de RIVIERA BLACK · $99 MXN / mes, beneficios ampliados y WhatsApp
  fireEvent.click(screen.getByRole("button", { name: "Black" }));
  expect(
    await screen.findByText(/Estamos preparando nuevas experiencias/),
  ).toBeInTheDocument();
  expect(screen.queryByText(/Clip/i)).toBeNull();
  expect(screen.getByText(/RIVIERA BLACK · \$99 MXN \/ mes/)).toBeInTheDocument();
  expect(screen.getAllByText("Descuentos en retas y torneos").length).toBeGreaterThan(0);
  expect(screen.getAllByText("Beneficios con patrocinadores").length).toBeGreaterThan(0);
  expect(screen.getAllByText("Acceso prioritario a eventos").length).toBeGreaterThan(0);
  expect(screen.getByText("Apple Wallet y Google Wallet")).toBeInTheDocument();
  expect(
    screen.getByText(/cuando los emisores oficiales estén activos/i),
  ).toBeInTheDocument();
  const wa = new URL(
    screen
      .getByRole("link", { name: "Activar BLACK por WhatsApp" })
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

  // Ranking muestra el club de registro sin duplicar BLACK ni ranking nacional en ESSENTIAL
  api.mockResolvedValueOnce({
    ...view,
    card: {
      ...view.card,
      registration: { name: "Hack Pádel", position: 4 },
      matches: 21,
    },
  });
  fireEvent.click(screen.getByRole("button", { name: "Ranking" }));
  expect(
    await screen.findByRole("link", { name: /Ver mi ficha pública y ranking/ }),
  ).toHaveAttribute("href", view.card.url);
  expect(screen.getByText("Hack Pádel")).toBeInTheDocument();
  expect(screen.getByText("#4")).toBeInTheDocument();
  expect(screen.queryByText("Ranking nacional")).toBeNull();
  expect(screen.queryByText("Descargar copia identificativa")).toBeNull();
  expect(screen.queryByText(/Clip/i)).toBeNull();
  expect(screen.queryByText(/RIVIERA BLACK · \$99 MXN \/ mes/)).toBeNull();
  expect(screen.queryByText("Activar BLACK por WhatsApp")).toBeNull();
});
test("actualiza la fotografía y el QR web", async () => {
  const photo = "data:image/jpeg;base64,dGVzdA==";
  api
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
  fireEvent.click(await screen.findByText("Obtener mi Riviera Card"));
  expect(await screen.findByAltText("Foto del titular")).toHaveAttribute(
    "src",
    photo,
  );
  expect(screen.getByText(/#7/)).toBeInTheDocument();
  expect(screen.getByText(/Femenil/)).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Mostrar mi QR" })).toBeInTheDocument();
  fireEvent.click(screen.getByText("Actualizar estado"));
  expect(await screen.findByText("RIVIERA ESSENTIAL")).toBeInTheDocument();expect(screen.queryByText("Sin foto oficial")).toBeNull();
  expect(screen.queryByAltText("Foto del titular")).toBeNull();
});
test("el QR de visita se pide bajo demanda y se borra al salir de la pantalla", async () => {
  api.mockResolvedValueOnce({ ...view, card: { ...view.card, qr: undefined, deadline: undefined } });
  render(<PlayerWallet rivieraId={rivieraId} />);
  fireEvent.click(await screen.findByText("Obtener mi Riviera Card"));
  expect(await screen.findByText(view.card.name)).toBeInTheDocument();
  expect(screen.queryByTitle("QR temporal de check-in")).toBeNull();
  api.mockResolvedValueOnce({ qr: "RO2.prueba", deadline: Date.now() + 90000 });
  fireEvent.click(screen.getByRole("button", { name: "Mostrar mi QR" }));
  expect(await screen.findByTitle("QR temporal de check-in")).toBeInTheDocument();
  expect(api).toHaveBeenCalledWith({ action: "refreshQr", rivieraId });
  act(() => { document.dispatchEvent(new Event("visibilitychange")); });
  expect(screen.queryByTitle("QR temporal de check-in")).toBeNull();
  expect(screen.getByRole("button", { name: "Mostrar mi QR" })).toBeEnabled();
});
test("no cambia el Riviera ID al solicitar y confirmar el OTP", async () => {
  api
    .mockRejectedValueOnce(new Error("Sesión"))
    .mockResolvedValueOnce({ ok: true, accepted: true })
    .mockResolvedValueOnce({ ok: true })
    .mockResolvedValueOnce(view);
  render(<PlayerWallet rivieraId={rivieraId} />);
  fireEvent.click(await screen.findByText("Obtener mi Riviera Card"));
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
  api.mockResolvedValueOnce({
    ...view,
    state: { ...state, selected: false, pending: "SOL-ABC" },
  });
  render(<PlayerWallet rivieraId={rivieraId} />);
  fireEvent.click(await screen.findByText("Obtener mi Riviera Card"));
  expect(await screen.findByText("SOL-ABC")).toBeInTheDocument();
  expect(screen.queryByTitle("QR temporal de check-in")).toBeNull();
  expect(screen.queryByRole("button", { name: "Mostrar mi QR" })).toBeNull();
  expect(screen.queryByText(/Clip/i)).toBeNull();
  expect(
    screen.getByRole("button", { name: "Activar BLACK por WhatsApp" }),
  ).toBeDisabled();
  expect(screen.queryByAltText("Foto del titular")).toBeNull();
});
test("en piloto sin cobros no se muestran enlaces de pago", async () => {
  api.mockResolvedValueOnce({
    ...view,
    state: { ...state, selected: false, payments: false },
  });
  render(<PlayerWallet rivieraId={rivieraId} />);
  fireEvent.click(await screen.findByText("Obtener mi Riviera Card"));
  expect(
    await screen.findByRole("button", { name: "Activar BLACK por WhatsApp" }),
  ).toBeDisabled();
  expect(screen.queryByText(/Clip/i)).toBeNull();
  expect(screen.getByText("Obtener mi Essential")).toBeEnabled();
});

test.each(["mismatch", "provider", "legacy"])(
  "no muestra el código sin aceptación explícita (%s)",
  async (scenario) => {
    api.mockRejectedValueOnce(new Error("Sesión requerida"));
    if (scenario === "legacy") api.mockResolvedValueOnce({ ok: true });
    else
      api.mockRejectedValueOnce(
        scenario === "mismatch"
          ? new IdentityMismatch()
          : new Error("Envío temporalmente indisponible"),
      );
    render(<PlayerWallet rivieraId={rivieraId} />);
    fireEvent.click(await screen.findByText("Obtener mi Riviera Card"));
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

test("solo ofrece proveedores habilitados y nunca confirma una instalación por un clic",async()=>{
 const original=Object.getOwnPropertyDescriptor(window,"isSecureContext")
 const transport=window.fetch
 try{
   Object.defineProperty(window,"isSecureContext",{configurable:true,value:true})
   window.fetch=jest.fn().mockResolvedValue({ok:false})
   api.mockResolvedValueOnce({...view,state:{...state,plan:"BLACK"},native:{google:true,apple:false}})
   render(<PlayerWallet rivieraId={rivieraId}/>)
   fireEvent.click(await screen.findByText("Obtener mi Riviera Card"))
   const btn=await screen.findByRole("button",{name:"Añadir a Google Wallet"})
   expect(screen.queryByText("Descargar copia identificativa")).toBeNull()
   expect(screen.queryByRole("button",{name:/Apple Wallet/})).toBeNull()
   fireEvent.click(btn)
   expect(await screen.findByRole("alert")).toHaveTextContent(/No se pudo preparar/)
   expect(screen.queryByText(/instalada|guardada/i)).toBeNull()
   expect(window.fetch).toHaveBeenCalledWith("/api/wallet",expect.objectContaining({credentials:"same-origin",cache:"no-store",body:JSON.stringify({action:"issue",provider:"google",rivieraId})}))
 }finally{
   window.fetch=transport
   if(original)Object.defineProperty(window,"isSecureContext",original)
   else Reflect.deleteProperty(window,"isSecureContext")
 }
})

async function openCard(response:object){
 Object.defineProperty(window,"isSecureContext",{configurable:true,value:true})
 api.mockResolvedValueOnce(response)
 render(<PlayerWallet rivieraId={rivieraId}/>)
 fireEvent.click(screen.getByText("Obtener mi Riviera Card"))
}
describe("Wallet nativa en ambos planes",()=>{
 const original=Object.getOwnPropertyDescriptor(window,"isSecureContext")
 afterEach(()=>{
   if(original)Object.defineProperty(window,"isSecureContext",original)
   else Reflect.deleteProperty(window,"isSecureContext")
 })
 test("ESSENTIAL con emisor activo ofrece Google Wallet",async()=>{
   await openCard({...view,native:{google:true,apple:false}})
   expect(await screen.findByRole("button",{name:"Añadir a Google Wallet"})).toBeEnabled()
   expect(screen.getByText("Realizar check-in")).toBeInTheDocument()
   expect(screen.getByRole("button",{name:"Mostrar mi QR"})).toBeInTheDocument()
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
 test("confirmado y elegible: habilita solo el emisor configurado",async()=>{
   await openCard({...view,state:black,nativeWallet:{status:"ready",providers:{google:true,apple:false}},native:{google:true,apple:false}})
   expect(await screen.findByRole("button",{name:"Añadir a Google Wallet"})).toBeEnabled()
   expect(screen.queryByRole("button",{name:/Apple Wallet/})).toBeNull()
   expect(screen.queryByText(/Confirma tus datos|no está disponible/)).toBeNull()
 })
 test("sin configuración: estado informativo, sin botones muertos",async()=>{
   await openCard({...view,state:black,nativeWallet:{status:"not_configured",providers:none},native:none})
   expect(await screen.findByText(/Wallet no está disponible por ahora/)).toBeInTheDocument()
   expect(screen.queryByRole("button",{name:/Google Wallet|Apple Wallet/})).toBeNull()
   expect(screen.getByRole("button",{name:"Mostrar mi QR"})).toBeInTheDocument()
 })
 test("503 not_configured al emitir: mensaje claro, sin datos técnicos",async()=>{
   const transport=window.fetch
   try{
     window.fetch=jest.fn().mockResolvedValue({ok:false,status:503})
     await openCard({...view,state:black,nativeWallet:{status:"ready",providers:{google:true,apple:false}},native:{google:true,apple:false}})
     fireEvent.click(await screen.findByRole("button",{name:"Añadir a Google Wallet"}))
     const alert=await screen.findByRole("alert")
     expect(alert).toHaveTextContent(/no está disponible por ahora/)
     expect(alert.textContent).not.toMatch(/GOOGLE_|APPLE_|WALLET_|503/)
   }finally{
     window.fetch=transport
   }
 })
})

describe("arranque inteligente y sesión", () => {
  test("avisa si la sesión activa pertenece a otro Riviera ID sin mostrar sus datos", async () => {
    api
      .mockReset()
      .mockResolvedValueOnce({ active: true, hasSession: false })
      .mockResolvedValueOnce({ active: true, rivieraId: "RIV-99990000" });
    render(<PlayerWallet rivieraId={rivieraId} variant="editorial" />);
    expect(await screen.findByText("Tienes sesión activa como RIV-99990000.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Abrir mi Riviera Card" })).toHaveAttribute(
      "href",
      "/mi-riviera-card/RIV-99990000",
    );
    expect(api).not.toHaveBeenCalledWith({ action: "compact", rivieraId });
  });

  test("con error de red al verificar la sesión ofrece reintentar", async () => {
    api
      .mockReset()
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce({ active: true, hasSession: true });
    render(<PlayerWallet rivieraId={rivieraId} variant="editorial" />);
    fireEvent.click(await screen.findByRole("button", { name: "Reintentar" }));
    expect(await screen.findByText("Activa")).toBeInTheDocument();
    expect(api).toHaveBeenCalledTimes(2);
  });

  test("usa el texto de ingreso y avisa del navegador interno de WhatsApp", async () => {
    const ua = jest.spyOn(window.navigator, "userAgent", "get").mockReturnValue("Mozilla/5.0 (iPhone) WhatsApp/2.24");
    try {
      api.mockReset().mockResolvedValueOnce({ active: true, hasSession: false }).mockResolvedValue({ active: false });
      render(<PlayerWallet rivieraId={rivieraId} variant="editorial" />);
      fireEvent.click(await screen.findByRole("button", { name: /Acceder a mi Riviera Card/ }));
      expect(await screen.findByRole("heading", { name: "Ingresar a mi Riviera Card" })).toBeInTheDocument();
      expect(screen.getByText("Usa tu correo y teléfono registrados para recibir un código de acceso.")).toBeInTheDocument();
      expect(screen.getByRole("note")).toHaveTextContent(/Safari o Chrome/);
    } finally {
      ua.mockRestore();
    }
  });

  test("guarda solo el Riviera ID tras abrir la tarjeta", async () => {
    window.localStorage.clear();
    api.mockReset().mockResolvedValueOnce({ active: true, hasSession: true }).mockResolvedValueOnce(view);
    render(<PlayerWallet rivieraId={rivieraId} variant="editorial" />);
    fireEvent.click(await screen.findByRole("button", { name: /Acceder a mi Riviera Card/ }));
    expect(await screen.findByText(view.card.name)).toBeInTheDocument();
    expect(Object.entries(window.localStorage)).toEqual([["riviera_last_id", rivieraId]]);
  });
});

describe("cambiar cuenta y cerrar acceso", () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    (openPath as jest.Mock).mockClear();
  });

  test("Usar otro Riviera ID revoca la sesión, limpia el ID y vuelve a la portada", async () => {
    window.localStorage.setItem("riviera_last_id", rivieraId);
    api.mockReset().mockResolvedValueOnce({ active: true, hasSession: true }).mockResolvedValue({ ok: true });
    render(<PlayerWallet rivieraId={rivieraId} variant="editorial" />);
    fireEvent.click(await screen.findByRole("button", { name: "Usar otro Riviera ID" }));
    await act(async () => undefined);
    expect(api).toHaveBeenCalledWith({ action: "logout", rivieraId });
    expect(window.localStorage.getItem("riviera_last_id")).toBeNull();
    expect(window.sessionStorage.getItem("riviera_switch_account")).toBe("1");
    expect(openPath).toHaveBeenCalledWith("/");
  });

  test("no ofrece cambiar cuenta en la ficha de otro jugador", async () => {
    window.localStorage.setItem("riviera_last_id", "RIV-00000001");
    api.mockReset().mockResolvedValueOnce({ active: true, hasSession: false }).mockResolvedValue({ active: false });
    render(<PlayerWallet rivieraId={rivieraId} variant="editorial" />);
    expect(await screen.findByText("Activa")).toBeInTheDocument();
    await act(async () => undefined);
    expect(screen.queryByRole("button", { name: "Usar otro Riviera ID" })).toBeNull();
  });

  test("Cerrar acceso revoca la sesión y olvida solo el ID de esta tarjeta", async () => {
    window.localStorage.setItem("riviera_last_id", rivieraId);
    api.mockReset().mockResolvedValueOnce({ active: true, hasSession: true }).mockResolvedValueOnce(view).mockResolvedValue({ ok: true });
    render(<PlayerWallet rivieraId={rivieraId} variant="editorial" />);
    fireEvent.click(await screen.findByRole("button", { name: /Acceder a mi Riviera Card/ }));
    fireEvent.click(await screen.findByRole("button", { name: /Cerrar acceso/ }));
    await act(async () => undefined);
    expect(api).toHaveBeenCalledWith({ action: "logout", rivieraId });
    expect(window.localStorage.getItem("riviera_last_id")).toBeNull();
    expect(openPath).not.toHaveBeenCalled();
  });

  test("Mi Card ofrece Usar otro Riviera ID", async () => {
    api.mockReset().mockResolvedValueOnce({ active: true, hasSession: true }).mockResolvedValueOnce(view).mockResolvedValue({ ok: true });
    render(<PlayerWallet rivieraId={rivieraId} variant="editorial" />);
    fireEvent.click(await screen.findByRole("button", { name: /Acceder a mi Riviera Card/ }));
    fireEvent.click(await screen.findByRole("button", { name: /Usar otro Riviera ID/ }));
    await act(async () => undefined);
    expect(api).toHaveBeenCalledWith({ action: "logout", rivieraId });
    expect(openPath).toHaveBeenCalledWith("/");
  });
});

describe("variante editorial oscura y acceso sin 401 ruidoso", () => {
  test("variant='editorial' aplica diseño oscuro y abre OTP al instante sin pedir compact cuando hasSession es false", async () => {
    api.mockReset().mockResolvedValueOnce({ active: true, hasSession: false });
    render(<PlayerWallet rivieraId={rivieraId} variant="editorial" />);

    const region = screen.getByRole("region", { name: "Riviera ID Digital" });
    expect(region).toHaveClass("rid-wallet--editorial");
    expect(screen.getByText("RIVIERA CARD")).toBeInTheDocument();

    const cta = await screen.findByRole("button", {
      name: /Acceder a mi Riviera Card/,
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
    api
      .mockReset()
      .mockResolvedValueOnce({ active: true, hasSession: true })
      .mockResolvedValueOnce(view);
    render(<PlayerWallet rivieraId={rivieraId} variant="editorial" />);

    const cta = await screen.findByRole("button", {
      name: /Acceder a mi Riviera Card/,
    });
    fireEvent.click(cta);

    expect(await screen.findByText(view.card.name)).toBeInTheDocument();
    expect(api).toHaveBeenCalledWith({ action: "compact", rivieraId });
  });

  test("BLACK conserva 30 visitas y gestiona WhatsApp únicamente desde la pestaña Black (con cero Clip)", async () => {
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
    api
      .mockReset()
      .mockResolvedValueOnce({ active: true, hasSession: true })
      .mockResolvedValueOnce(blackView)
      .mockResolvedValueOnce(blackView)
      .mockResolvedValueOnce({ items: [] });
    render(<PlayerWallet rivieraId={rivieraId} variant="editorial" />);

    fireEvent.click(
      await screen.findByRole("button", { name: /Acceder a mi Riviera Card/ }),
    );
    expect(await screen.findByText("Check-ins: 4 / 30")).toBeInTheDocument();
    expect(screen.getByText("26 de 30 disponibles")).toBeInTheDocument();
    expect(screen.queryByText("Instalar mi Riviera Card")).toBeNull();

    expect(screen.queryByText("Gestionar BLACK por WhatsApp")).toBeNull();

    // La pestaña Black es donde vive el único CTA de WhatsApp
    fireEvent.click(screen.getByRole("button", { name: "Black" }));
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

  test("desde perfil público cierra el modal limpiamente en el sitio sin redirigir ni cambiar la URL", async () => {
    const closeSpy = jest.fn(function (this: HTMLDialogElement) {
      this.removeAttribute("open");
      this.dispatchEvent(new Event("close"));
    });
    HTMLDialogElement.prototype.close = closeSpy;
    window.history.pushState({}, "", "/public/jugadores/j-nevyl?org=org-padelito");

    api
      .mockReset()
      .mockResolvedValueOnce({ active: true, hasSession: true })
      .mockResolvedValueOnce(view);
    render(<PlayerWallet rivieraId={rivieraId} variant="editorial" />);

    fireEvent.click(
      await screen.findByRole("button", { name: /Acceder a mi Riviera Card/ }),
    );
    expect(await screen.findByText(view.card.name)).toBeInTheDocument();

    // Tocar Ver perfil dentro del modal embebido cierra sin redirigir fuera del perfil actual
    fireEvent.click(screen.getByRole("link", { name: /Ver perfil/ }));
    expect(closeSpy).toHaveBeenCalledTimes(1);
    expect(window.location.pathname + window.location.search).toBe(
      "/public/jugadores/j-nevyl?org=org-padelito",
    );
  });
});
