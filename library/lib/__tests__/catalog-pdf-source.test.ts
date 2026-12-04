/** Task 1670 — ONE owner for "is there a PDF of this paper on disk?" and ONE
 *  spelling of where it lives. */
import { describe, expect, it } from "vitest";
import { hasPdfSource, libraryPdfPath, type PdfStatus } from "../catalog";

const has = (pdf: PdfStatus) => hasPdfSource({ pdf });

describe("hasPdfSource", () => {
  it("a present PDF source (format absent defaults to pdf)", () => {
    expect(has({ present: true })).toBe(true);
    expect(has({ present: true, format: "pdf" })).toBe(true);
  });
  it("a .docx that superseded a kept .pdf alternate", () => {
    expect(has({ present: true, format: "docx", alternates: ["k.PDF"] })).toBe(true);
  });
  it("a .docx or .tex source with no PDF alternate", () => {
    expect(has({ present: true, format: "docx" })).toBe(false);
    expect(has({ present: true, format: "tex", alternates: ["k.docx"] })).toBe(false);
  });
  it("no source on disk", () => {
    expect(has({ present: false, format: "pdf" })).toBe(false);
  });
});

describe("libraryPdfPath", () => {
  it("is papers/<citekey>/<citekey>.pdf", () => {
    expect(libraryPdfPath("jackson2001")).toBe("papers/jackson2001/jackson2001.pdf");
  });
});
