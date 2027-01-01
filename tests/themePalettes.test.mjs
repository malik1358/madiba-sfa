import test from "node:test";
import assert from "node:assert/strict";

import {
  ACTIVE_PALETTE,
  PALETTE_OPTIONS,
  THEME_PALETTES,
  contrastRatio,
  paletteContrastReport,
  resolvePaletteId,
} from "../app/lib/themePalettes.js";

test("live palette is Option F Palm Gold", () => {
  assert.equal(ACTIVE_PALETTE, "palm-gold");
  assert.equal(resolvePaletteId("unknown"), "palm-gold");
  assert.equal(THEME_PALETTES["palm-gold"].colors.tableHeader, "#142016");
  assert.equal(THEME_PALETTES["palm-gold"].colors.brand, "#854d0e");
  assert.equal(THEME_PALETTES.current.colors.tableHeader, "#0f4c5c");
});

test("named palette options stay available", () => {
  assert.deepEqual(PALETTE_OPTIONS, [
    "desert-ink",
    "oasis-green",
    "riyadh-slate",
    "saffron-indigo",
    "red-sea",
    "palm-gold",
    "copper-dusk",
  ]);
  assert.equal(THEME_PALETTES["desert-ink"].option, "A");
  assert.equal(THEME_PALETTES["oasis-green"].option, "B");
  assert.equal(THEME_PALETTES["riyadh-slate"].option, "C");
  assert.equal(THEME_PALETTES["saffron-indigo"].option, "D");
  assert.equal(THEME_PALETTES["red-sea"].option, "E");
  assert.equal(THEME_PALETTES["palm-gold"].option, "F");
  assert.equal(THEME_PALETTES["copper-dusk"].option, "G");
});

test("each palette meets WCAG AA contrast for text, headers, and status colours", () => {
  for (const id of ["current", ...PALETTE_OPTIONS]) {
    const report = paletteContrastReport(id);
    assert.ok(report.textOnBg >= 4.5, `${id} text on bg ${report.textOnBg}`);
    assert.ok(report.textOnSurface >= 4.5, `${id} text on surface ${report.textOnSurface}`);
    assert.ok(report.headerText >= 4.5, `${id} header ${report.headerText}`);
    assert.ok(report.successOnBg >= 4.5, `${id} success ${report.successOnBg}`);
    assert.ok(report.warningOnBg >= 4.5, `${id} warning ${report.warningOnBg}`);
    assert.ok(report.dangerOnBg >= 4.5, `${id} danger ${report.dangerOnBg}`);
  }
  assert.ok(contrastRatio("#ffffff", "#0f4c5c") >= 4.5);
});
