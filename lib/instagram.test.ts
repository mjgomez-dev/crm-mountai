import { afterEach, describe, expect, it, vi } from "vitest";
import { buscarPropiedades, fichaParaAsistente, leerPublicaciones, olvidarPropiedades, propiedadDe, propiedadesDeInstagram, type PublicacionInstagram } from "./instagram";

// Textos con el formato de una inmobiliaria real (datos de ejemplo).
const LOTE: PublicacionInstagram = {
  id: "1",
  media_type: "CAROUSEL_ALBUM",
  permalink: "https://www.instagram.com/p/AAA/",
  timestamp: "2026-11-30T12:00:00+0000",
  children: { data: [{ media_type: "IMAGE", media_url: "https://cdn/1a.jpg" }, { media_type: "VIDEO", media_url: "https://cdn/1b.mp4", thumbnail_url: "https://cdn/1b.jpg" }] },
  caption: [
    "🏡 LOTE EN VENTA – LUJÁN",
    "",
    "📍 Alsina 2316 – Luján, Buenos Aires",
    "",
    "¡Una oportunidad para proyectar y construir tu próximo hogar! 🌳",
    "",
    "📐 Superficie total: 510 m²",
    "",
    "💰 Valor: USD 48.000",
    "",
    "📞 2323 623285",
    "",
    "📧 inmobiliaria@example.com",
    "",
    "Te invitamos a visitar la página",
    "https://example.com/ (link en bio)",
    "",
    "#venta #lotes #lujan",
  ].join("\n"),
};

const ALQUILER: PublicacionInstagram = {
  id: "2",
  media_type: "IMAGE",
  media_url: "https://cdn/2.jpg",
  permalink: "https://www.instagram.com/p/BBB/",
  timestamp: "2026-11-26T12:00:00+0000",
  caption: [
    "🏠 DEPÓSITO + DEPARTAMENTO EN ALQUILER – BARRIO SAN BERNARDO",
    "📍 V. Rodríguez al 200 – Luján, Buenos Aires",
    "🔹 Características:",
    "📦 Depósito de 8 x 7 m (56 m²)",
    "💰 Valor del alquiler: ARS 850.000",
    "#alquiler",
  ].join("\n"),
};

const VENDIDA: PublicacionInstagram = {
  id: "3",
  media_type: "IMAGE",
  media_url: "https://cdn/3.jpg",
  caption: "VENDIDA ✅\n🏡 CASA EN VENTA – MERCEDES\n💰 Valor: USD 120.000",
};

const CONSEJO: PublicacionInstagram = { id: "4", media_type: "IMAGE", media_url: "https://cdn/4.jpg", caption: "💡 Tip: antes de comprar, revisá la escritura. #tips" };

describe("propiedadDe", () => {
  it("entiende un lote en venta con carrusel", () => {
    const p = propiedadDe(LOTE);
    expect(p).toMatchObject({
      titulo: "LOTE EN VENTA – LUJÁN",
      operacion: "venta",
      tipo: "lote",
      ubicacion: "Alsina 2316 – Luján, Buenos Aires",
      superficie: "510 m²",
      precio: "Valor: USD 48.000",
      moneda: "USD",
      valor: 48000,
      fotos: ["https://cdn/1a.jpg", "https://cdn/1b.jpg"],
      link: "https://www.instagram.com/p/AAA/",
      disponible: true,
    });
    expect(p?.descripcion).not.toMatch(/#|2323|@|https?:|Te invitamos/);
  });

  it("entiende un alquiler en pesos y su tipo por el título", () => {
    expect(propiedadDe(ALQUILER)).toMatchObject({ operacion: "alquiler", tipo: "depósito", precio: "Valor del alquiler: ARS 850.000", moneda: "ARS", valor: 850000, superficie: "56 m²" });
  });

  it("entiende los otros formatos de precio que usa el negocio", () => {
    const con = (linea: string) => propiedadDe({ id: "x", caption: `SE VENDE CASA
${linea}
Expensas: ARS 50.000` });
    expect(con("💰 USD $57.000👈🏻")).toMatchObject({ precio: "USD $57.000", moneda: "USD", valor: 57000 });
    expect(con("💰 Oportunidad: USD 220.000")).toMatchObject({ precio: "Oportunidad: USD 220.000", valor: 220000 });
    expect(con("💰 Cada lote: USD $15.000 👈🏻")).toMatchObject({ precio: "Cada lote: USD $15.000", valor: 15000 });
    expect(con("💰 ARS $250.000 POR DÍA 👈🏻")).toMatchObject({ precio: "ARS $250.000 POR DÍA", moneda: "ARS", valor: 250000 });
    expect(con("💰 Consultá valores y disponibilidad")).toMatchObject({ precio: null, valor: null });
  });

  it("lo marcado VENDIDA no está disponible; lo que no es una propiedad, null", () => {
    expect(propiedadDe(VENDIDA)?.disponible).toBe(false);
    expect(propiedadDe(CONSEJO)).toBeNull();
    expect(propiedadDe({ id: "5" })).toBeNull();
  });
});

describe("buscarPropiedades", () => {
  const lista = [LOTE, ALQUILER, VENDIDA].map(propiedadDe).filter((p) => p !== null);

  it("filtra por operación, tipo, zona y precio, y nunca devuelve lo vendido", () => {
    expect(buscarPropiedades(lista, { operacion: "venta" }).map((p) => p.id)).toEqual(["1"]);
    expect(buscarPropiedades(lista, { operacion: "alquiler" }).map((p) => p.id)).toEqual(["2"]);
    expect(buscarPropiedades(lista, { tipo: "terreno" }).map((p) => p.id)).toEqual(["1"]);
    expect(buscarPropiedades(lista, { zona: "lujan" }).map((p) => p.id)).toEqual(["1", "2"]);
    expect(buscarPropiedades(lista, { zona: "Mercedes" })).toEqual([]);
    expect(buscarPropiedades(lista, { precioMaximo: 40000, moneda: "USD", operacion: "venta" })).toEqual([]);
    expect(buscarPropiedades(lista, { texto: "depósito san bernardo" }).map((p) => p.id)).toEqual(["2"]);
  });

  it("la ficha del asistente no lleva las URLs de las fotos", () => {
    expect(fichaParaAsistente(lista[0])).toMatchObject({ id: "1", fotos: 2, link: "https://www.instagram.com/p/AAA/" });
    expect(JSON.stringify(fichaParaAsistente(lista[0]))).not.toContain("cdn/");
  });
});

describe("leerPublicaciones y la caché", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    olvidarPropiedades();
  });

  it("sigue las páginas y explica un token caducado", async () => {
    const fetchFalso = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ data: [LOTE], paging: { next: "https://graph.test/pagina2" } }))
      .mockResolvedValueOnce(Response.json({ data: [ALQUILER] }));
    vi.stubGlobal("fetch", fetchFalso);
    expect((await leerPublicaciones("tok")).map((p) => p.id)).toEqual(["1", "2"]);
    expect(String(fetchFalso.mock.calls[1][0])).toBe("https://graph.test/pagina2");

    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ error: { code: 190, message: "expired" } }, { status: 400 })));
    await expect(leerPublicaciones("tok")).rejects.toThrow(/caducó/);
  });

  it("sin token, null; con token, guarda 10 minutos", async () => {
    expect(await propiedadesDeInstagram()).toBeNull();
    vi.stubEnv("INSTAGRAM_TOKEN", "tok");
    const fetchFalso = vi.fn().mockImplementation(async () => Response.json({ data: [LOTE, CONSEJO] }));
    vi.stubGlobal("fetch", fetchFalso);
    const ahora = Date.now();
    expect((await propiedadesDeInstagram(ahora))?.map((p) => p.id)).toEqual(["1"]);
    await propiedadesDeInstagram(ahora + 5 * 60 * 1000);
    expect(fetchFalso).toHaveBeenCalledTimes(1);
    await propiedadesDeInstagram(ahora + 11 * 60 * 1000);
    expect(fetchFalso).toHaveBeenCalledTimes(2);
  });
});

describe("la web del negocio (WooCommerce)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    olvidarPropiedades();
  });

  const PRODUCTO = {
    id: 5072,
    name: "CASA EN VENTA &#8211; LUJ&Aacute;N",
    description: "<p>📍 Gral. Las Heras 2124 &#8211; Luján, Buenos Aires</p><p>📐 Superficie: 462 m²<br />💰 Valor: USD 85.000</p>",
    permalink: "https://web.test/Propiedades/casa/",
    images: [{ src: "https://web.test/1.jpg" }, { src: "https://web.test/2.jpg" }],
    is_in_stock: true,
  };

  it("salta los avisos de PHP, lee el producto como una publicación y sigue las páginas", async () => {
    vi.stubEnv("CATALOGO_WEB_URL", "https://web.test/");
    const fetchFalso = vi
      .fn()
      // Una página llena (100) sigue en la siguiente, aunque no venga X-WP-TotalPages; una incompleta es la última.
      .mockResolvedValueOnce(new Response(`<br /><b>Warning</b>: algo [mal]\n${JSON.stringify([PRODUCTO, ...Array.from({ length: 99 }, (_, i) => ({ ...PRODUCTO, id: 9000 + i }))])}`))
      .mockResolvedValueOnce(new Response(JSON.stringify([{ ...PRODUCTO, id: 1, name: "LOTE EN VENTA", is_in_stock: false }])));
    vi.stubGlobal("fetch", fetchFalso);
    const lista = await propiedadesDeInstagram();
    expect(String(fetchFalso.mock.calls[0][0])).toBe("https://web.test/wp-json/wc/store/v1/products?per_page=100&page=1");
    expect(lista?.[0]).toMatchObject({
      id: "web-5072",
      titulo: "CASA EN VENTA – LUJÁN",
      operacion: "venta",
      tipo: "casa",
      ubicacion: "Gral. Las Heras 2124 – Luján, Buenos Aires",
      superficie: "462 m²",
      valor: 85000,
      fotos: ["https://web.test/1.jpg", "https://web.test/2.jpg"],
      link: "https://web.test/Propiedades/casa/",
      disponible: true,
    });
    expect(lista?.at(-1)?.disponible).toBe(false);
    expect(fetchFalso).toHaveBeenCalledTimes(2);
  });

  it("con CATALOGO_ENLACES_URL, el enlace es el de la ficha en la web nueva", async () => {
    vi.stubEnv("CATALOGO_WEB_URL", "https://web.test/");
    vi.stubEnv("CATALOGO_ENLACES_URL", "https://nueva.test/");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify([{ ...PRODUCTO, slug: "casa-en-venta-lujan" }]))));
    expect((await propiedadesDeInstagram())?.[0]?.link).toBe("https://nueva.test/propiedad/casa-en-venta-lujan");
  });

  it("con Instagram conectado, gana Instagram", async () => {
    vi.stubEnv("CATALOGO_WEB_URL", "https://web.test/");
    vi.stubEnv("INSTAGRAM_TOKEN", "tok");
    const fetchFalso = vi.fn().mockImplementation(async () => Response.json({ data: [LOTE] }));
    vi.stubGlobal("fetch", fetchFalso);
    expect((await propiedadesDeInstagram())?.map((p) => p.id)).toEqual(["1"]);
    expect(String(fetchFalso.mock.calls[0][0])).toContain("/me/media");
  });
});
