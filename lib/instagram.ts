// Las propiedades del negocio salen de sus publicaciones de Instagram: el CRM las lee con la API
// oficial (Instagram API con inicio de sesión de Instagram), entiende cada texto (operación, tipo,
// zona, superficie, precio) y el asistente las busca y manda sus fotos. Lo leído se guarda unos
// minutos para no consultar Instagram en cada mensaje. Lo que el negocio borra o archiva deja de
// salir; lo marcado «VENDIDO», «ALQUILADO» o «RESERVADO» se lee pero no se ofrece.

export type Operacion = "venta" | "alquiler" | "alquiler temporal";

export interface PublicacionInstagram {
  id: string;
  caption?: string;
  media_type?: "IMAGE" | "VIDEO" | "CAROUSEL_ALBUM" | string;
  media_url?: string;
  thumbnail_url?: string;
  permalink?: string;
  timestamp?: string;
  children?: { data?: { media_type?: string; media_url?: string; thumbnail_url?: string }[] };
}

export interface Propiedad {
  id: string;
  titulo: string;
  operacion: Operacion | null;
  tipo: string | null;
  /** La línea de la dirección («Alsina 2316 – Luján, Buenos Aires»), si la hay. */
  ubicacion: string | null;
  superficie: string | null;
  /** El precio tal como lo escribe el negocio: «USD 48.000», «ARS 850.000». */
  precio: string | null;
  moneda: "USD" | "ARS" | null;
  valor: number | null;
  /** El texto sin hashtags ni datos de contacto, recortado. */
  descripcion: string;
  fotos: string[];
  link: string | null;
  publicada: string | null;
  disponible: boolean;
}

const MAXIMO_FOTOS = 10;
const MAXIMO_DESCRIPCION = 700;

/** Quita emojis y símbolos sueltos, y deja los espacios simples. */
function limpiar(texto: string): string {
  return texto
    .replace(/[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}\u{FE0F}\u{200D}\u{20E3}]/gu, " ")
    .replace(/[ \t]+/g, " ")
    .trim();
}

function sinAcentos(texto: string): string {
  return texto.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

const TIPOS: [RegExp, string][] = [
  [/\bcasa quinta\b|\bquinta\b/, "casa quinta"],
  [/\bfondo de comercio\b/, "fondo de comercio"],
  [/\blotes?\b|\bterrenos?\b/, "lote"],
  [/\bd[uú]plex\b|\bduplex\b/, "dúplex"],
  [/\bdepartamentos?\b|\bdeptos?\b|\bmonoambientes?\b/, "departamento"],
  [/\bph\b/, "PH"],
  [/\blocal(es)? comercial(es)?\b|\blocal(es)?\b/, "local"],
  [/\bdep[oó]sitos?\b/, "depósito"],
  [/\bgalp[oó]n(es)?\b/, "galpón"],
  [/\boficinas?\b/, "oficina"],
  [/\bcampos?\b|\bchacras?\b/, "campo"],
  [/\bcasas?\b/, "casa"],
];

/** El tipo que aparece antes en el texto: «DEPÓSITO + DEPARTAMENTO» es un depósito. */
function tipoDe(texto: string): string | null {
  const t = sinAcentos(texto);
  let mejor: { donde: number; tipo: string } | null = null;
  for (const [re, tipo] of TIPOS) {
    const m = re.exec(t);
    if (m && (!mejor || m.index < mejor.donde)) mejor = { donde: m.index, tipo };
  }
  return mejor?.tipo ?? null;
}

function operacionDe(texto: string): Operacion | null {
  const t = sinAcentos(texto);
  if (/alquiler temporal|alquiler temporario|temporada/.test(t)) return "alquiler temporal";
  if (/\balquil\w*|\brenta\b/.test(t)) return "alquiler";
  if (/\bventa\b|\bvendo\b|\bse vende\b/.test(t)) return "venta";
  return null;
}

/** «48.000» → 48000; «1.200.000» → 1200000; «48,5» → 48. */
function numero(texto: string): number | null {
  const limpio = texto.replace(/[.\s](?=\d{3}\b)/g, "").replace(/,\d{1,2}$/, "").replace(/[^\d]/g, "");
  return limpio ? Number(limpio) : null;
}

/** «USD 48.000», «USD $57.000», «U$S 30.000», «ARS $250.000», «$ 850.000» (pesos). */
const CIFRA = /(u\$s|us\$|usd|u\$d|ars)?\s*(\$)?\s*(\d{1,3}(?:[.\s]\d{3})+|\d+)(?:,\d{1,2})?(\s*mil\b)?/i;

/**
 * El precio sale de la línea del 💰 o de la que dice «Valor»/«Precio» (no de las expensas), y se
 * guarda tal cual lo escribe el negocio, sin emojis: «Cada lote: USD $15.000», «ARS $250.000 POR DÍA».
 */
function precioDe(caption: string): Pick<Propiedad, "precio" | "moneda" | "valor"> {
  const lineas = caption.split(/\r?\n/).map((l) => l.trim());
  const candidatas = [
    ...lineas.filter((l) => l.includes("💰")),
    ...lineas.filter((l) => /\b(valor|precio)/i.test(l) && !/expensas/i.test(l)),
  ];
  for (const linea of candidatas) {
    const m = linea.match(CIFRA);
    if (!m || (!m[1] && !m[2])) continue;
    const moneda: "USD" | "ARS" = m[1] && !/ars/i.test(m[1]) ? "USD" : "ARS";
    let valor = numero(m[3]);
    if (valor !== null && m[4]) valor *= 1000;
    const precio = limpiar(linea.replace(/👈\S*/gu, "")).replace(/^[:\s-]+/, "").slice(0, 100);
    return { precio, moneda, valor };
  }
  return { precio: null, moneda: null, valor: null };
}

function superficieDe(caption: string): string | null {
  const superficie = /([\d.,]+)\s*m(?:²|2)(?![\p{L}\d])/iu;
  const linea = caption.split(/\r?\n/).find((l) => /superficie/i.test(l) && superficie.test(l));
  const m = linea?.match(superficie) ?? caption.match(superficie);
  return m ? `${m[1]} m²` : null;
}

const NO_DISPONIBLE = /\b(VENDID[OA]S?|ALQUILAD[OA]S?|RESERVAD[OA]S?)\b/;

/** Lo que no es la ficha: hashtags, teléfonos, mails, la invitación a la web y los enlaces. */
function descripcionDe(caption: string): string {
  const lineas = caption
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !/^#/.test(l) && !/@\w|https?:\/\/|www\.|te invitamos|link en (la )?bio/i.test(l) && !/^[\p{Extended_Pictographic}\s]*\+?[\d\s()-]{8,}$/u.test(l));
  const texto = limpiar(lineas.join(" · ").replace(/#\S+/g, ""));
  return texto.length > MAXIMO_DESCRIPCION ? `${texto.slice(0, MAXIMO_DESCRIPCION - 1)}…` : texto;
}

function fotosDe(p: PublicacionInstagram): string[] {
  const urls: string[] = [];
  if (p.media_type === "CAROUSEL_ALBUM") {
    for (const hijo of p.children?.data ?? []) {
      const url = hijo.media_type === "VIDEO" ? hijo.thumbnail_url : hijo.media_url;
      if (url) urls.push(url);
    }
  } else {
    const url = p.media_type === "VIDEO" ? p.thumbnail_url : p.media_url;
    if (url) urls.push(url);
  }
  return urls.slice(0, MAXIMO_FOTOS);
}

/** Una publicación como propiedad, o null si no parece una (un consejo, un saludo…). */
export function propiedadDe(p: PublicacionInstagram): Propiedad | null {
  const caption = p.caption ?? "";
  const lineas = caption.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lineas.length === 0) return null;
  const titulo = limpiar(lineas[0]).slice(0, 120);
  const operacion = operacionDe(lineas.slice(0, 3).join(" ")) ?? operacionDe(caption);
  const { precio, moneda, valor } = precioDe(caption);
  if (!operacion && !precio) return null;
  const linea = lineas.find((l) => l.startsWith("📍"));
  return {
    id: p.id,
    titulo,
    operacion,
    tipo: tipoDe(titulo) ?? tipoDe(caption),
    ubicacion: linea ? limpiar(linea) : null,
    superficie: superficieDe(caption),
    precio,
    moneda,
    valor,
    descripcion: descripcionDe(caption),
    fotos: fotosDe(p),
    link: p.permalink ?? null,
    publicada: p.timestamp ?? null,
    disponible: !NO_DISPONIBLE.test(caption),
  };
}

// ---- La búsqueda ----

export interface FiltroPropiedades {
  operacion?: Operacion | "alquiler" | null;
  tipo?: string | null;
  zona?: string | null;
  precioMaximo?: number | null;
  moneda?: "USD" | "ARS" | null;
  texto?: string | null;
}

const VACIAS = new Set(["de", "del", "la", "el", "en", "y", "a", "con", "para", "los", "las", "un", "una", "que", "por", "algo", "tenes", "tienen", "hay", "busco"]);

function palabras(texto: string): string[] {
  return sinAcentos(texto)
    .split(/[^a-z0-9ñ]+/)
    .filter((p) => p.length > 2 && !VACIAS.has(p));
}

/** Las disponibles que cumplen el filtro, las que más coinciden primero y, a igualdad, las más nuevas. */
export function buscarPropiedades(lista: Propiedad[], f: FiltroPropiedades, maximo = 5): Propiedad[] {
  const zona = f.zona ? sinAcentos(f.zona) : null;
  const tipo = f.tipo ? tipoDe(f.tipo) ?? sinAcentos(f.tipo) : null;
  const buscadas = palabras(f.texto ?? "");
  const puntuadas = lista
    .filter((p) => p.disponible)
    .filter((p) => !f.operacion || (f.operacion === "alquiler" ? p.operacion?.startsWith("alquiler") : p.operacion === f.operacion))
    .filter((p) => !tipo || p.tipo === tipo)
    .filter((p) => !zona || sinAcentos(`${p.titulo} ${p.ubicacion ?? ""} ${p.descripcion}`).includes(zona))
    .filter((p) => !f.precioMaximo || p.valor === null || (f.moneda && p.moneda !== f.moneda) || p.valor <= f.precioMaximo)
    .map((p) => {
      const texto = sinAcentos(`${p.titulo} ${p.ubicacion ?? ""} ${p.descripcion}`);
      return { p, puntos: buscadas.filter((b) => texto.includes(b)).length };
    })
    .filter((x) => buscadas.length === 0 || x.puntos > 0 || zona || tipo || f.operacion);
  puntuadas.sort((a, b) => b.puntos - a.puntos || (b.p.publicada ?? "").localeCompare(a.p.publicada ?? ""));
  return puntuadas.slice(0, maximo).map((x) => x.p);
}

/** Lo que ve el asistente de cada una: sin las URLs de las fotos, que no le sirven. */
export function fichaParaAsistente(p: Propiedad) {
  return {
    id: p.id,
    titulo: p.titulo,
    operacion: p.operacion,
    tipo: p.tipo,
    ubicacion: p.ubicacion,
    superficie: p.superficie,
    precio: p.precio,
    descripcion: p.descripcion,
    link: p.link,
    fotos: p.fotos.length,
  };
}

// ---- La API de Instagram ----

const CAMPOS = "id,caption,media_type,media_url,thumbnail_url,permalink,timestamp,children{media_type,media_url,thumbnail_url}";
const POR_PAGINA = 50;
const MAXIMO_PUBLICACIONES = 200;
const TIEMPO_MAXIMO_MS = 15_000;
const VIGENCIA_MS = 10 * 60 * 1000;

export class ErrorInstagram extends Error {}

function base(): string {
  return process.env.INSTAGRAM_BASE_URL || "https://graph.instagram.com";
}

/** Las últimas publicaciones de la cuenta del token (hasta 200), de la más nueva a la más vieja. */
export async function leerPublicaciones(token: string): Promise<PublicacionInstagram[]> {
  const publicaciones: PublicacionInstagram[] = [];
  let url: string | null = `${base()}/me/media?fields=${encodeURIComponent(CAMPOS)}&limit=${POR_PAGINA}&access_token=${encodeURIComponent(token)}`;
  while (url && publicaciones.length < MAXIMO_PUBLICACIONES) {
    const respuesta: Response = await fetch(url, { signal: AbortSignal.timeout(TIEMPO_MAXIMO_MS) });
    const datos = (await respuesta.json().catch(() => ({}))) as { data?: PublicacionInstagram[]; paging?: { next?: string }; error?: { message?: string; code?: number } };
    if (!respuesta.ok) {
      const caducado = datos.error?.code === 190;
      throw new ErrorInstagram(caducado ? "La conexión con Instagram caducó: vuelve a conectarla en Ajustes → Conexiones" : `Instagram respondió ${respuesta.status}`);
    }
    publicaciones.push(...(datos.data ?? []));
    url = datos.paging?.next ?? null;
  }
  return publicaciones.slice(0, MAXIMO_PUBLICACIONES);
}

/** La cuenta del token: para comprobarlo al guardarlo. */
export async function cuentaDe(token: string): Promise<{ id: string; usuario: string }> {
  const respuesta = await fetch(`${base()}/me?fields=id,username&access_token=${encodeURIComponent(token)}`, { signal: AbortSignal.timeout(TIEMPO_MAXIMO_MS) });
  const datos = (await respuesta.json().catch(() => ({}))) as { id?: string; username?: string };
  if (!respuesta.ok || !datos.id) throw new ErrorInstagram("Instagram no acepta esa clave");
  return { id: datos.id, usuario: datos.username ?? "" };
}

// ---- La web del negocio (WooCommerce) ----
// Mientras el negocio no conecta su Instagram, las mismas propiedades pueden salir de su web si es una
// tienda WooCommerce: su lista pública de productos (/wp-json/wc/store/v1/products) trae el título,
// la descripción, las fotos y el enlace. La descripción se lee igual que un texto de Instagram.

const PAGINAS_WEB = 3;

interface ProductoWeb {
  id: number;
  name?: string;
  description?: string;
  short_description?: string;
  permalink?: string;
  slug?: string;
  images?: { src?: string }[];
  is_purchasable?: boolean;
  is_in_stock?: boolean;
}

const ENTIDADES: Record<string, string> = {
  amp: "&", quot: '"', apos: "'", lt: "<", gt: ">", nbsp: " ", ndash: "–", mdash: "—", hellip: "…", laquo: "«", raquo: "»", deg: "°", sup2: "²",
  aacute: "á", eacute: "é", iacute: "í", oacute: "ó", uacute: "ú", ntilde: "ñ", uuml: "ü",
  Aacute: "Á", Eacute: "É", Iacute: "Í", Oacute: "Ó", Uacute: "Ú", Ntilde: "Ñ", Uuml: "Ü",
};

function textoDeHtml(html: string): string {
  return html
    .replace(/<\s*br\s*\/?>/gi, "\n")
    .replace(/<\/(p|li|div|h\d)>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n: string) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&([a-z0-9]+);/gi, (todo: string, n: string) => ENTIDADES[n] ?? ENTIDADES[n.toLowerCase()] ?? todo);
}

/** Un producto de la web como si fuera una publicación: el título, en la primera línea. */
/**
 * El enlace que manda el asistente. Con CATALOGO_ENLACES_URL (la web nueva del negocio, que lee este mismo
 * WordPress), el de su ficha ahí; si no, el del WordPress.
 */
function enlaceDeProducto(p: ProductoWeb): string | undefined {
  const base = process.env.CATALOGO_ENLACES_URL?.trim().replace(/\/+$/, "");
  if (base && base.startsWith("https://") && p.slug && /^[a-z0-9-]+$/i.test(p.slug)) return `${base}/propiedad/${p.slug}`;
  return p.permalink;
}

export function publicacionDeProducto(p: ProductoWeb): PublicacionInstagram {
  const titulo = textoDeHtml(p.name ?? "").trim();
  const cuerpo = textoDeHtml(p.description || p.short_description || "");
  const fotos = (p.images ?? []).map((i) => i.src).filter((s): s is string => typeof s === "string" && s.startsWith("https://"));
  return {
    id: `web-${p.id}`,
    caption: `${titulo}\n${p.is_in_stock === false ? "VENDIDO\n" : ""}${cuerpo}`,
    media_type: "CAROUSEL_ALBUM",
    permalink: enlaceDeProducto(p),
    children: { data: fotos.map((url) => ({ media_type: "IMAGE", media_url: url })) },
  };
}

/** La lista pública de la web. Algunas webs escriben avisos de PHP antes del JSON: se saltan. */
export async function leerCatalogoWeb(web: string): Promise<PublicacionInstagram[]> {
  const raiz = web.replace(/\/+$/, "");
  const publicaciones: PublicacionInstagram[] = [];
  for (let pagina = 1; pagina <= PAGINAS_WEB; pagina++) {
    const respuesta = await fetch(`${raiz}/wp-json/wc/store/v1/products?per_page=100&page=${pagina}`, { signal: AbortSignal.timeout(TIEMPO_MAXIMO_MS) });
    if (!respuesta.ok) {
      if (pagina > 1) break;
      throw new ErrorInstagram(`La web respondió ${respuesta.status}`);
    }
    const texto = await respuesta.text();
    const inicio = texto.search(/\[\s*(\{|\])/);
    let productos: ProductoWeb[];
    try {
      productos = JSON.parse(inicio >= 0 ? texto.slice(inicio) : texto) as ProductoWeb[];
    } catch {
      throw new ErrorInstagram("La web no devolvió su lista de propiedades");
    }
    if (!Array.isArray(productos) || productos.length === 0) break;
    publicaciones.push(...productos.map(publicacionDeProducto));
    // Una página incompleta es la última. X-WP-TotalPages no sirve: hay WordPress que no lo mandan a
    // todos los clientes (al de este servidor, no), y se perdían las propiedades de la página 2.
    if (productos.length < 100) break;
  }
  return publicaciones;
}

const global_ = globalThis as unknown as { __instagram?: { fuente: string; hasta: number; lista: Propiedad[] } };

/** De dónde salen hoy las propiedades: Instagram si está conectado; si no, la web (CATALOGO_WEB_URL). */
export function fuenteDePropiedades(): { tipo: "instagram"; token: string } | { tipo: "web"; url: string } | null {
  if (process.env.INSTAGRAM_TOKEN) return { tipo: "instagram", token: process.env.INSTAGRAM_TOKEN };
  const web = process.env.CATALOGO_WEB_URL;
  if (web && /^https:\/\//.test(web)) return { tipo: "web", url: web };
  return null;
}

/** Las propiedades del negocio, guardadas 10 minutos. Sin Instagram ni web, null. */
export async function propiedadesDeInstagram(ahora = Date.now()): Promise<Propiedad[] | null> {
  const fuente = fuenteDePropiedades();
  if (!fuente) return null;
  const clave = fuente.tipo === "instagram" ? `ig:${fuente.token}` : `web:${fuente.url}`;
  const guardadas = global_.__instagram;
  if (guardadas && guardadas.fuente === clave && guardadas.hasta > ahora) return guardadas.lista;
  const publicaciones = fuente.tipo === "instagram" ? await leerPublicaciones(fuente.token) : await leerCatalogoWeb(fuente.url);
  const lista = publicaciones.map(propiedadDe).filter((p): p is Propiedad => p !== null);
  global_.__instagram = { fuente: clave, hasta: ahora + VIGENCIA_MS, lista };
  return lista;
}

/** Para las pruebas y al cambiar la clave: la próxima lectura va a Instagram. */
export function olvidarPropiedades(): void {
  global_.__instagram = undefined;
}
