import { describe, expect, it } from "vitest";
import { clampPage, pageFromParam, pageKeyStep } from "./pager";

describe("pager: paged panels (How to play)", () => {
  it("clamps a page index to the pages there are", () => {
    expect(clampPage(-1, 5)).toBe(0);
    expect(clampPage(0, 5)).toBe(0);
    expect(clampPage(4, 5)).toBe(4);
    expect(clampPage(9, 5)).toBe(4);
    expect(clampPage(2.7, 5)).toBe(2);
    expect(clampPage(Number.NaN, 5)).toBe(0);
    expect(clampPage(3, 0)).toBe(0);
  });

  it("reads the 1-based ?step= of the address, anything odd is the first page", () => {
    expect(pageFromParam(null, 6)).toBe(0);
    expect(pageFromParam("", 6)).toBe(0);
    expect(pageFromParam("1", 6)).toBe(0);
    expect(pageFromParam("3", 6)).toBe(2);
    expect(pageFromParam("6", 6)).toBe(5);
    expect(pageFromParam("60", 6)).toBe(5);
    expect(pageFromParam("abc", 6)).toBe(0);
  });

  it("left and right arrows page; other keys, modifiers and typing do not", () => {
    expect(pageKeyStep({ key: "ArrowRight" })).toBe(1);
    expect(pageKeyStep({ key: "ArrowLeft" })).toBe(-1);
    expect(pageKeyStep({ key: "PageDown" })).toBe(0);
    expect(pageKeyStep({ key: "ArrowRight", altKey: true })).toBe(0);
    expect(pageKeyStep({ key: "ArrowLeft", ctrlKey: true })).toBe(0);
    expect(pageKeyStep({ key: "ArrowRight", metaKey: true })).toBe(0);
    expect(pageKeyStep({ key: "ArrowRight", target: { tagName: "INPUT" } })).toBe(0);
    expect(pageKeyStep({ key: "ArrowRight", target: { tagName: "TEXTAREA" } })).toBe(0);
    expect(pageKeyStep({ key: "ArrowRight", target: { tagName: "SELECT" } })).toBe(0);
    expect(pageKeyStep({ key: "ArrowRight", target: { tagName: "DIV", isContentEditable: true } })).toBe(0);
    expect(pageKeyStep({ key: "ArrowLeft", target: { tagName: "BUTTON" } })).toBe(-1);
  });
});
