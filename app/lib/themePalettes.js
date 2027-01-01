/**
 * Theme palettes for MADIBA SFA.
 *
 * ACTIVE_PALETTE is Option F Palm Gold, chosen by Malik.
 * Switch by changing ACTIVE_PALETTE to "current" or one of PALETTE_OPTIONS.
 */

export const ACTIVE_PALETTE = "palm-gold";

export const PALETTE_TOKEN_KEYS = [
  "bg",
  "bgAccent",
  "surface",
  "text",
  "textStrong",
  "muted",
  "border",
  "brand",
  "brandStrong",
  "shell",
  "tableHeader",
  "tableHeaderText",
  "success",
  "successBg",
  "warning",
  "warningBg",
  "danger",
  "dangerBg",
  "focus",
];

export const THEME_PALETTES = {
  current: {
    id: "current",
    name: "Current teal",
    option: null,
    description: "Existing MADIBA SFA teal scheme. Remains the live default.",
    colors: {
      bg: "#f3f7f8",
      bgAccent: "#eaf2f4",
      surface: "#ffffff",
      text: "#062f3a",
      textStrong: "#073f4c",
      muted: "#6c838a",
      border: "#d5e1e4",
      brand: "#0d6071",
      brandStrong: "#0b5364",
      shell: "#123f49",
      tableHeader: "#0f4c5c",
      tableHeaderText: "#ffffff",
      success: "#147347",
      successBg: "#eef8f2",
      warning: "#775b13",
      warningBg: "#fff8e8",
      danger: "#9b1c1c",
      dangerBg: "#fff1f1",
      focus: "#0f6172",
    },
  },
  "desert-ink": {
    id: "desert-ink",
    name: "Desert Ink",
    option: "A",
    description: "Warm sand surfaces with deep ink-navy type for outdoor glare.",
    colors: {
      bg: "#f6f1e8",
      bgAccent: "#efe6d8",
      surface: "#fffdf8",
      text: "#1b2430",
      textStrong: "#121820",
      muted: "#5c564c",
      border: "#d9cfc0",
      brand: "#1e3a5f",
      brandStrong: "#16304f",
      shell: "#1a2f4a",
      tableHeader: "#1e3a5f",
      tableHeaderText: "#ffffff",
      success: "#0f6b3c",
      successBg: "#e8f6ee",
      warning: "#8a4b08",
      warningBg: "#fff4e5",
      danger: "#9f1239",
      dangerBg: "#fde8ee",
      focus: "#1e3a5f",
    },
  },
  "oasis-green": {
    id: "oasis-green",
    name: "Oasis Green",
    option: "B",
    description: "Deep oasis green with high-contrast charcoal text for field use.",
    colors: {
      bg: "#f3f6f1",
      bgAccent: "#e7eee4",
      surface: "#ffffff",
      text: "#142017",
      textStrong: "#0f1a12",
      muted: "#4d5c50",
      border: "#cfd9cc",
      brand: "#14532d",
      brandStrong: "#0f3f22",
      shell: "#163824",
      tableHeader: "#14532d",
      tableHeaderText: "#ffffff",
      success: "#166534",
      successBg: "#eaf6ee",
      warning: "#854d0e",
      warningBg: "#fff6df",
      danger: "#b91c1c",
      dangerBg: "#fdecec",
      focus: "#14532d",
    },
  },
  "riyadh-slate": {
    id: "riyadh-slate",
    name: "Riyadh Slate",
    option: "C",
    description: "Cool slate navy with amber status accents and strong table contrast.",
    colors: {
      bg: "#f4f6f8",
      bgAccent: "#e8edf2",
      surface: "#ffffff",
      text: "#1a2332",
      textStrong: "#111827",
      muted: "#526072",
      border: "#d0d7e2",
      brand: "#1e3a5f",
      brandStrong: "#172e4c",
      shell: "#1b314d",
      tableHeader: "#1e3a5f",
      tableHeaderText: "#ffffff",
      success: "#047857",
      successBg: "#e7f6f0",
      warning: "#b45309",
      warningBg: "#fff4e8",
      danger: "#be123c",
      dangerBg: "#fde8ee",
      focus: "#1e3a5f",
    },
  },
  "saffron-indigo": {
    id: "saffron-indigo",
    name: "Saffron Indigo",
    option: "D",
    description: "Deep indigo with saffron warning accents. High outdoor contrast.",
    colors: {
      bg: "#f6f0e4",
      bgAccent: "#efe4cf",
      surface: "#fffdf8",
      text: "#1a1430",
      textStrong: "#120e24",
      muted: "#5b5470",
      border: "#ddd2bc",
      brand: "#3b1d8f",
      brandStrong: "#2a146e",
      shell: "#241456",
      tableHeader: "#2a146e",
      tableHeaderText: "#ffffff",
      success: "#0b6b3a",
      successBg: "#e5f6ec",
      warning: "#9a3b00",
      warningBg: "#ffe8cc",
      danger: "#9f1239",
      dangerBg: "#fde8ee",
      focus: "#3b1d8f",
    },
  },
  "red-sea": {
    id: "red-sea",
    name: "Red Sea Coral",
    option: "E",
    description: "Coral crimson on cool foam. Bold status colour for field glare.",
    colors: {
      bg: "#f4f7f6",
      bgAccent: "#e4eeec",
      surface: "#ffffff",
      text: "#1f1214",
      textStrong: "#140c0e",
      muted: "#6b5558",
      border: "#e4d4d6",
      brand: "#9f1239",
      brandStrong: "#881337",
      shell: "#6b1028",
      tableHeader: "#9f1239",
      tableHeaderText: "#ffffff",
      success: "#0f6b3c",
      successBg: "#e5f6ec",
      warning: "#9a3412",
      warningBg: "#ffedd5",
      danger: "#9f1239",
      dangerBg: "#fde8ee",
      focus: "#9f1239",
    },
  },
  "palm-gold": {
    id: "palm-gold",
    name: "Palm Gold",
    option: "F",
    description: "Near-black palm green with gold actions for bright daylight. Live palette.",
    colors: {
      bg: "#f7f3e6",
      bgAccent: "#ece4cc",
      surface: "#fffdf6",
      text: "#142016",
      textStrong: "#0c140e",
      muted: "#5c5644",
      border: "#ddd4b8",
      brand: "#854d0e",
      brandStrong: "#6b3d0b",
      shell: "#142016",
      tableHeader: "#142016",
      tableHeaderText: "#ffffff",
      success: "#166534",
      successBg: "#e7f6ec",
      warning: "#8a4b08",
      warningBg: "#fff1cc",
      danger: "#9f1239",
      dangerBg: "#fde8ee",
      focus: "#854d0e",
    },
  },
  "copper-dusk": {
    id: "copper-dusk",
    name: "Copper Dusk",
    option: "G",
    description: "Burnt copper and warm dusk paper. Strong buttons, warm ground.",
    colors: {
      bg: "#f8efe6",
      bgAccent: "#f0e0d0",
      surface: "#fffaf5",
      text: "#2a160f",
      textStrong: "#1c0e09",
      muted: "#6d5648",
      border: "#e4d0be",
      brand: "#9a3412",
      brandStrong: "#7c2d12",
      shell: "#5c2410",
      tableHeader: "#7c2d12",
      tableHeaderText: "#ffffff",
      success: "#0f6b3c",
      successBg: "#e5f6ec",
      warning: "#9a3412",
      warningBg: "#ffedd5",
      danger: "#9f1239",
      dangerBg: "#fde8ee",
      focus: "#9a3412",
    },
  },
};

export const PALETTE_OPTIONS = [
  "desert-ink",
  "oasis-green",
  "riyadh-slate",
  "saffron-indigo",
  "red-sea",
  "palm-gold",
  "copper-dusk",
];

export function resolvePaletteId(value) {
  const id = String(value || "").trim().toLowerCase();
  return THEME_PALETTES[id] ? id : ACTIVE_PALETTE;
}

export function paletteById(value) {
  return THEME_PALETTES[resolvePaletteId(value)];
}

function hexToRgb(hex) {
  const raw = String(hex || "").replace("#", "").trim();
  const full = raw.length === 3 ? raw.split("").map((ch) => ch + ch).join("") : raw;
  if (!/^[0-9a-fA-F]{6}$/.test(full)) return null;
  return {
    r: parseInt(full.slice(0, 2), 16),
    g: parseInt(full.slice(2, 4), 16),
    b: parseInt(full.slice(4, 6), 16),
  };
}

function channelLuminance(channel) {
  const value = channel / 255;
  return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
}

export function relativeLuminance(hex) {
  const rgb = hexToRgb(hex);
  if (!rgb) return 0;
  return 0.2126 * channelLuminance(rgb.r) + 0.7152 * channelLuminance(rgb.g) + 0.0722 * channelLuminance(rgb.b);
}

export function contrastRatio(foreground, background) {
  const lighter = Math.max(relativeLuminance(foreground), relativeLuminance(background));
  const darker = Math.min(relativeLuminance(foreground), relativeLuminance(background));
  return (lighter + 0.05) / (darker + 0.05);
}

export function paletteContrastReport(paletteId) {
  const palette = paletteById(paletteId);
  const colors = palette.colors;
  return {
    id: palette.id,
    textOnBg: contrastRatio(colors.text, colors.bg),
    textOnSurface: contrastRatio(colors.text, colors.surface),
    headerText: contrastRatio(colors.tableHeaderText, colors.tableHeader),
    brandOnSurface: contrastRatio(colors.brand, colors.surface),
    successOnBg: contrastRatio(colors.success, colors.successBg),
    warningOnBg: contrastRatio(colors.warning, colors.warningBg),
    dangerOnBg: contrastRatio(colors.danger, colors.dangerBg),
  };
}

export function paletteCssVars(paletteId) {
  const colors = paletteById(paletteId).colors;
  return {
    "--sfa-bg": colors.bg,
    "--sfa-bg-accent": colors.bgAccent,
    "--sfa-surface": colors.surface,
    "--sfa-text": colors.text,
    "--sfa-text-strong": colors.textStrong,
    "--sfa-muted": colors.muted,
    "--sfa-border": colors.border,
    "--sfa-brand": colors.brand,
    "--sfa-brand-strong": colors.brandStrong,
    "--sfa-shell": colors.shell,
    "--sfa-table-header": colors.tableHeader,
    "--sfa-table-header-text": colors.tableHeaderText,
    "--sfa-success": colors.success,
    "--sfa-success-bg": colors.successBg,
    "--sfa-warning": colors.warning,
    "--sfa-warning-bg": colors.warningBg,
    "--sfa-danger": colors.danger,
    "--sfa-danger-bg": colors.dangerBg,
    "--sfa-focus": colors.focus,
  };
}
