// El corazón del puente del modo prueba: un servidor HTTP en 127.0.0.1 que hace de «Graph» para el
// CRM (lo poco que usa lib/whatsapp.ts) y que pasa al webhook, firmado, lo que llega por WhatsApp.
// No sabe si detrás hay un WhatsApp de verdad (baileys.mjs) o el de mentira de las pruebas
// (falso.mjs): los dos tienen la misma forma.
//
// Quien no está en la lista de números permitidos no existe: ni se lee, ni se marca como leído, ni
// llega al CRM, ni se le escribe. El móvil vinculado puede ser una cuenta con otros chats.

import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import {
  NO_DISPONIBLE,
  NO_PERMITIDO,
  accionDeGraph,
  autorizado,
  cuerpoWebhook,
  errorGraph,
  estaPermitido,
  firma,
  hostLocal,
  idDeWamid,
  mensajeMeta,
  wamidDe,
} from "./traducir.mjs";

const MAXIMO_CUERPO = 1_000_000;
const TIEMPO_WEBHOOK_MS = 10_000;
const REINTENTO_WEBHOOK_MS = 2_000;
/** Lo que no se pudo pasar al CRM (estaba reiniciándose) se vuelve a probar cada tanto, hasta un día. */
const REINTENTO_PENDIENTES_MS = 5_000;
const PENDIENTE_MAXIMO_MS = 24 * 60 * 60_000;

/**
 * @typedef {{ fase: "conectando" | "qr" | "conectado" | "parado" | "error", qr: string | null, numero: string | null, error: string | null }} EstadoPuente
 * @typedef {{
 *   enviar(telefono: string, texto: string): Promise<string>,
 *   enviarImagen?(telefono: string, url: string, pie?: string): Promise<string>,
 *   leer(id: string, escribiendo: boolean): Promise<void>,
 *   descargar(id: string): Promise<{ datos: Buffer, mime: string } | null>,
 *   mimeDe(id: string): string | null,
 *   cerrarSesion(): Promise<void>,
 *   parar(): Promise<void>,
 *   control?: { vincular(numero: string): void, entrante(p: { de: string, texto?: string, nombre?: string, audio?: boolean }): Promise<void>, enviados(): unknown[] },
 * }} Conexion
 * @typedef {{
 *   alCambiar(parcial: Partial<EstadoPuente>): void,
 *   alMensaje(m: any, telefono: string | null, nombre: string): Promise<boolean>,
 * }} Eventos
 */

/**
 * Arranca el puente. `leerConfig` lee cada vez el secreto y la lista de números permitidos: si el
 * CRM cambia la lista, vale para el siguiente mensaje sin reiniciar nada.
 *
 * @param {{
 *   puerto: number,
 *   urlWebhook: string,
 *   leerConfig: () => { secreto: string, permitidos: string[] } | null,
 *   crearConexion: (eventos: Eventos) => Promise<Conexion>,
 *   log: (texto: string) => void,
 *   alParar?: () => void,
 *   archivoPendientes?: string,
 * }} o
 */
export async function arrancarNucleo(o) {
  /** @type {EstadoPuente} */
  const estado = { fase: "conectando", qr: null, numero: null, error: null };
  const secreto = () => o.leerConfig()?.secreto ?? "";
  const permitidos = () => o.leerConfig()?.permitidos ?? [];

  const enviarAlCrm = (cuerpo) =>
    fetch(o.urlWebhook, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Hub-Signature-256": firma(cuerpo, secreto()) },
      body: cuerpo,
      signal: AbortSignal.timeout(TIEMPO_WEBHOOK_MS),
    });

  // Los mensajes que el CRM no pudo recibir (se estaba reiniciando o actualizando): se guardan en la
  // carpeta de la sesión, para que tampoco se pierdan si el puente se reinicia, y se reintentan.
  // WhatsApp ya los dio por entregados: si se tiraran, no volverían a llegar.
  /** @type {{ cuerpo: string, desde: number }[]} */
  let pendientes = [];
  try {
    if (o.archivoPendientes) pendientes = JSON.parse(readFileSync(o.archivoPendientes, "utf8")).filter((p) => typeof p?.cuerpo === "string");
  } catch {
    pendientes = [];
  }
  const guardarPendientes = () => {
    if (!o.archivoPendientes) return;
    try {
      writeFileSync(`${o.archivoPendientes}.tmp`, JSON.stringify(pendientes), { mode: 0o600 });
      renameSync(`${o.archivoPendientes}.tmp`, o.archivoPendientes);
    } catch {
      // Sin disco, siguen en memoria mientras el puente esté en marcha.
    }
  };
  let reintentando = null;
  const programarPendientes = () => {
    if (reintentando || pendientes.length === 0) return;
    reintentando = setTimeout(() => {
      reintentando = null;
      void soltarPendientes();
    }, REINTENTO_PENDIENTES_MS);
    reintentando.unref?.();
  };
  async function soltarPendientes() {
    let entregados = 0;
    while (pendientes.length > 0) {
      const [primero] = pendientes;
      if (Date.now() - primero.desde > PENDIENTE_MAXIMO_MS) {
        pendientes.shift();
        o.log("Descartado un mensaje que el CRM no pudo recibir en todo un día");
        continue;
      }
      const r = await enviarAlCrm(primero.cuerpo).catch(() => null);
      if (!r || r.status >= 500) break; // sigue sin contestar: se prueba otra vez luego
      if (!r.ok) o.log(`El CRM ha respondido ${r.status} a un mensaje del modo prueba`);
      pendientes.shift();
      entregados += 1;
    }
    guardarPendientes();
    if (entregados > 0) o.log(`Entregados al CRM ${entregados} mensaje(s) que esperaban a que volviera`);
    programarPendientes();
  }

  async function pasarAlWebhook(telefono, nombre, mensaje) {
    const cuerpo = JSON.stringify(cuerpoWebhook(telefono, nombre, mensaje));
    // Con otros esperando, este va detrás: así se contestan en orden.
    if (pendientes.length === 0) {
      const r = await enviarAlCrm(cuerpo).catch(async () => {
        // El CRM puede estar arrancando: un segundo intento antes de dejarlo esperando.
        await new Promise((resolver) => setTimeout(resolver, REINTENTO_WEBHOOK_MS));
        return enviarAlCrm(cuerpo).catch(() => null);
      });
      if (r && r.status < 500) {
        if (!r.ok) o.log(`El CRM ha respondido ${r.status} a un mensaje del modo prueba`);
        return;
      }
    }
    pendientes.push({ cuerpo, desde: Date.now() });
    guardarPendientes();
    o.log("El CRM no contesta ahora mismo: el mensaje queda guardado y se le pasa en cuanto vuelva");
    programarPendientes();
  }
  programarPendientes();

  /** @type {Eventos} */
  const eventos = {
    alCambiar(parcial) {
      Object.assign(estado, parcial);
    },
    async alMensaje(m, telefono, nombre) {
      if (!telefono || !estaPermitido(telefono, permitidos())) return false;
      const mensaje = mensajeMeta(m, telefono);
      if (!mensaje) return false;
      await pasarAlWebhook(telefono, nombre, mensaje);
      return true;
    },
  };

  const conexion = await o.crearConexion(eventos);

  /** @returns {Promise<[number, unknown]>} */
  async function atenderGraph(cuerpo) {
    const accion = accionDeGraph(cuerpo);
    if (accion.tipo === "plantilla") return [400, errorGraph(NO_DISPONIBLE)];
    if (accion.tipo === "no-valida") return [400, errorGraph("El modo prueba no sabe enviar ese mensaje")];
    if (estado.fase !== "conectado") return [503, errorGraph("WhatsApp no está vinculado: escanea el QR del modo prueba")];
    if (accion.tipo === "leido") {
      const id = idDeWamid(accion.wamid);
      if (id) await conexion.leer(id, accion.escribiendo).catch(() => undefined);
      return [200, { success: true }];
    }
    if (!estaPermitido(accion.to, permitidos())) {
      o.log("Bloqueado un envío a un número que no está en la lista del modo prueba");
      return [403, errorGraph(NO_PERMITIDO)];
    }
    if (accion.tipo === "imagen") {
      if (!conexion.enviarImagen) return [400, errorGraph("El modo prueba no sabe enviar imágenes")];
      const idImagen = await conexion.enviarImagen(accion.to, accion.url, accion.pie);
      return [200, { messaging_product: "whatsapp", contacts: [{ input: accion.to, wa_id: accion.to }], messages: [{ id: wamidDe(idImagen) }] }];
    }
    const id = await conexion.enviar(accion.to, accion.texto);
    return [200, { messaging_product: "whatsapp", contacts: [{ input: accion.to, wa_id: accion.to }], messages: [{ id: wamidDe(id) }] }];
  }

  const servidor = createServer(async (req, res) => {
    const json = (status, cuerpo) => {
      res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
      res.end(JSON.stringify(cuerpo));
    };
    const leerCuerpo = async () => {
      let texto = "";
      for await (const trozo of req) {
        texto += trozo;
        if (texto.length > MAXIMO_CUERPO) throw new Error("demasiado grande");
      }
      try {
        return texto ? JSON.parse(texto) : {};
      } catch {
        return null;
      }
    };

    try {
      if (!hostLocal(req.headers.host)) return json(404, errorGraph("No encontrado"));
      if (!autorizado(req.headers.authorization, secreto())) return json(401, errorGraph("Sin permiso"));
      const ruta = (req.url ?? "/").split("?")[0];

      if (req.method === "GET" && ruta === "/estado") return json(200, estado);

      if (req.method === "POST" && /^\/graph\/[^/]+\/messages$/.test(ruta)) {
        const cuerpo = await leerCuerpo();
        const [status, respuesta] = await atenderGraph(cuerpo).catch((error) => [500, errorGraph(`No se ha podido enviar: ${error?.message ?? error}`)]);
        return json(status, respuesta);
      }

      // Notas de voz, en los dos pasos de Meta: primero la URL del archivo y luego el archivo.
      const media = req.method === "GET" && ruta.match(/^\/graph\/([^/]+)$/);
      if (media) {
        const mime = conexion.mimeDe(media[1]);
        if (!mime) return json(404, errorGraph("Ese audio no ha pasado por el modo prueba"));
        const host = req.headers.host;
        return json(200, { url: `http://${host}/archivo/${encodeURIComponent(media[1])}`, mime_type: mime });
      }
      const archivo = req.method === "GET" && ruta.match(/^\/archivo\/([^/]+)$/);
      if (archivo) {
        const descargado = await conexion.descargar(decodeURIComponent(archivo[1])).catch(() => null);
        if (!descargado) return json(502, errorGraph("No se ha podido descargar la nota de voz"));
        res.writeHead(200, { "Content-Type": descargado.mime, "Cache-Control": "no-store" });
        return res.end(descargado.datos);
      }

      if (req.method === "POST" && ruta === "/desvincular") {
        await conexion.cerrarSesion().catch((error) => o.log(`No se ha podido cerrar la sesión en el móvil: ${error?.message ?? error}`));
        Object.assign(estado, { fase: "parado", qr: null, numero: null, error: null });
        return json(200, { ok: true });
      }

      if (req.method === "POST" && ruta === "/parar") {
        json(200, { ok: true });
        o.alParar?.();
        return;
      }

      // Solo con el WhatsApp de mentira de las pruebas (falso.mjs): nunca existe con Baileys.
      if (conexion.control) {
        if (req.method === "POST" && ruta === "/falso/vincular") {
          const cuerpo = await leerCuerpo();
          conexion.control.vincular(String(cuerpo?.numero ?? ""));
          return json(200, { ok: true });
        }
        if (req.method === "POST" && ruta === "/falso/entrante") {
          const cuerpo = await leerCuerpo();
          await conexion.control.entrante({ de: String(cuerpo?.de ?? ""), texto: cuerpo?.texto, nombre: cuerpo?.nombre, audio: cuerpo?.audio === true });
          return json(200, { ok: true });
        }
        if (req.method === "GET" && ruta === "/falso/enviados") return json(200, { enviados: conexion.control.enviados() });
      }

      return json(404, errorGraph("No encontrado"));
    } catch (error) {
      return json(500, errorGraph(`Error del modo prueba: ${error?.message ?? error}`));
    }
  });

  await new Promise((resolver, rechazar) => {
    servidor.once("error", rechazar);
    servidor.listen(o.puerto, "127.0.0.1", () => {
      servidor.off("error", rechazar);
      resolver(undefined);
    });
  });

  const direccion = servidor.address();
  return {
    puerto: typeof direccion === "object" && direccion ? direccion.port : o.puerto,
    estado: () => ({ ...estado }),
    async cerrar() {
      await conexion.parar().catch(() => undefined);
      await new Promise((resolver) => servidor.close(() => resolver(undefined)));
    },
  };
}
