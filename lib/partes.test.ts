import { describe, expect, it } from "vitest";
import { llevaEnlace, partesDeRespuesta } from "./partes";

describe("partesDeRespuesta", () => {
  it("sin líneas en blanco es un solo mensaje, aunque tenga saltos", () => {
    expect(partesDeRespuesta("Hola, ¿qué buscás?")).toEqual(["Hola, ¿qué buscás?"]);
    expect(partesDeRespuesta("Uno\nDos")).toEqual(["Uno\nDos"]);
  });

  it("separa por líneas en blanco y quita los espacios", () => {
    expect(partesDeRespuesta("Tengo dos:\n\n  Lote en Luján, USD 48.000. https://a.test  \n \nCasa en Mercedes. https://b.test\n\n¿Cuál te gusta?")).toEqual([
      "Tengo dos:",
      "Lote en Luján, USD 48.000. https://a.test",
      "Casa en Mercedes. https://b.test",
      "¿Cuál te gusta?",
    ]);
  });

  it("como mucho 6 mensajes: lo que sobra va en el último", () => {
    const partes = partesDeRespuesta(["1", "2", "3", "4", "5", "6", "7", "8"].join("\n\n"));
    expect(partes).toHaveLength(6);
    expect(partes[5]).toBe("6\n\n7\n\n8");
  });

  it("llevaEnlace", () => {
    expect(llevaEnlace("Mirá: https://a.test/x")).toBe(true);
    expect(llevaEnlace("Sin enlace")).toBe(false);
  });
});
