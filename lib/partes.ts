// Una respuesta del asistente puede salir en varios mensajes de WhatsApp, como escribiría una persona:
// una frase, después una propiedad por mensaje (cada una con su enlace) y la pregunta al final. Las
// partes se separan con una línea en blanco. Puro: lo usan el servidor (al enviar) y el panel (al pintar).

export const MAXIMO_PARTES = 6;

/** Las partes de una respuesta, en orden. Sin líneas en blanco, una sola. Lo que pase de 6 va en la última. */
export function partesDeRespuesta(texto: string): string[] {
  const partes = texto
    .split(/\n[ \t]*\n/)
    .map((p) => p.trim())
    .filter(Boolean);
  if (partes.length <= 1) return [texto.trim()];
  if (partes.length <= MAXIMO_PARTES) return partes;
  return [...partes.slice(0, MAXIMO_PARTES - 1), partes.slice(MAXIMO_PARTES - 1).join("\n\n")];
}

/** Si un mensaje lleva un enlace: entonces sale con su vista previa. */
export function llevaEnlace(texto: string): boolean {
  return /https?:\/\/\S+/i.test(texto);
}
