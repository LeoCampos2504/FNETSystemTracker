import { describe, expect, it } from "vitest";
import { exactFormReference, extractFormReferences } from "./form-references";

describe("form references", () => {
  it("accepts the 5-digit codes Sytex used before FO-26-100000 and the 6-digit ones after", () => {
    expect(exactFormReference(" fo-26-97807 ")).toBe("FO-26-97807");
    expect(exactFormReference("FO-26-100350")).toBe("FO-26-100350");
  });

  it("rejects partial or overlong codes", () => {
    expect(exactFormReference("FO-26-9780")).toBeNull();
    expect(exactFormReference("FO-26-6103507")).toBeNull();
  });

  it("extracts both lengths from free text, never a piece of a longer number", () => {
    expect(extractFormReferences("carga FO-26-97807 y FO-26-100350, no FO-26-6103507")).toEqual(["FO-26-97807", "FO-26-100350"]);
  });
});
