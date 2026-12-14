import { describe, expect, test } from "vite-plus/test";
import { isPlainAscii, toAscii } from "../src/shared/ascii.ts";

describe("plain copy for Toastmasters' form", () => {
  test.each([
    ["José", "Jose"],
    ["Zoë Ångström", "Zoe Angstrom"],
    ["O’Brien-Smith", "O'Brien-Smith"],
    ["Łukasz Wąsowski", "Lukasz Wasowski"],
    ["Straße 5", "Strasse 5"],
    ["Søren Kierkegaard", "Soren Kierkegaard"],
    ["Ægir Þórsson", "AEgir Thorsson"],
    ["Nguyễn Thị Minh", "Nguyen Thi Minh"],
    ["Mary–Kate", "Mary-Kate"],
    ["123 Main St. #4", "123 Main St. #4"],
  ])("%s → %s", (input, expected) => {
    expect(toAscii(input)).toEqual({ text: expected, lossy: false });
    expect(isPlainAscii(expected)).toBe(true);
  });

  test("a name with no plain-letter spelling is flagged, not silently mangled", () => {
    expect(toAscii("王 Wei")).toEqual({ text: "Wei", lossy: true });
    expect(toAscii("Анна")).toEqual({ text: "", lossy: true });
  });

  test("recognises text that needs no change", () => {
    expect(isPlainAscii("Pat O'Brien")).toBe(true);
    expect(isPlainAscii("José")).toBe(false);
    expect(isPlainAscii("O’Brien")).toBe(false);
  });
});
