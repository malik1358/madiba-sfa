"use client";

import { useEffect } from "react";
import { ACTIVE_PALETTE, resolvePaletteId } from "../lib/themePalettes";

export default function ThemePaletteBoot() {
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const preview = params.get("palette");
    const palette = preview ? resolvePaletteId(preview) : ACTIVE_PALETTE;
    document.documentElement.setAttribute("data-palette", palette);
    document.documentElement.setAttribute("data-theme", "light");
  }, []);

  return null;
}
