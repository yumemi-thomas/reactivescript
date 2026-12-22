// Adapted from @solid-primitives/utils/colors. Portions based on Kobalte
// (MIT, Copyright Fabien Marie-Louise) and React Spectrum
// (Apache 2.0, Copyright 2020 Adobe). See NOTICE.
export const round = Math.round, min = Math.min, max = Math.max;
export const pow = Math.pow, cbrt = Math.cbrt;
export const finite = Number.isFinite;
export const angle = (x, y) => Math.atan2(y, x) * 180 / Math.PI;
export const polar = (radius, hue) => [radius * Math.cos(hue * Math.PI / 180), radius * Math.sin(hue * Math.PI / 180)];
export const isText = value => typeof value === "string";
export const invalid = value => { throw new Error("Invalid color value: " + value); };
export function steps(name, count) {
  if (!Number.isInteger(count) || count < 2) throw new Error(name + ": steps must be a finite integer >= 2");
  return Array.from({ length: count }, (_, i) => i / (count - 1));
}

const hex = /^#[\da-f]+$/i;
export function format(text) {
  if (hex.test(text)) {
    if (text.length === 4 || text.length === 7) return "hex";
    if (text.length === 5 || text.length === 9) return "hexa";
  }
  return /^(rgba?|hsla?|hsba?)\(/i.exec(text)?.[1].toLowerCase();
}
const decimal = String.raw`[-+]?\d+(?:\.\d+)?`;
const separator = String.raw`(?:\s*,\s*|\s+)`;
const triple = [decimal, decimal + "%", decimal + "%"].join(separator);
const hslAlpha = String.raw`(?:\s*[,/]\s*|\s+)${decimal}`;
const hsl = new RegExp(`hsl\\((${triple}(?:${hslAlpha})?)\\)|hsla\\((${triple}${hslAlpha})\\)`);
const hsb = new RegExp(`hsb\\((${triple})\\)|hsba\\((${triple}${separator}${decimal})\\)`);

export function tokens(text) {
  if (hex.test(text) && [4, 5, 7, 9].includes(text.length)) {
    const chars = text.slice(1);
    const bytes = (chars.length <= 4 ? chars.replace(/./g, "$&$&") : chars).match(/../g).map(s => parseInt(s, 16));
    if (bytes.length === 4) bytes[3] /= 255;
    return { space: "rgb", values: bytes };
  }
  const rgb = /^rgba?\((.*)\)$/.exec(text);
  if (rgb) {
    const values = rgb[1].replace(/[,/]/g, " ").trim().split(/\s+/).map((word, i) =>
      word.endsWith("%") ? Number(word.slice(0, -1)) / 100 * (i === 3 ? 1 : 255) : Number(word));
    return { space: "rgb", values };
  }
  const brightness = hsb.exec(text);
  const match = brightness ?? hsl.exec(text);
  if (!match) return;
  const values = (match[1] ?? match[2]).split(/[,/\s]+/).map(word => Number(word.replace("%", "")));
  return { space: brightness ? "hsb" : "hsl", values };
}

const hues = [
  [0, "pink"], [15, "red"], [48, "orange"], [94, "yellow"], [135, "green"], [175, "cyan"],
  [264, "blue"], [284, "purple"], [320, "magenta"], [349, "pink"], [360, "pink"],
];
const percent = { style: "percent", maximumFractionDigits: 2 };
const intl = (value, options) => new Intl.NumberFormat(undefined, options).format(value);
function hueName(color, labels) {
  let [lightness, chroma, hue] = color.rules.oklch(color);
  if (chroma < 0.001) return [labels.gray, lightness, chroma];
  const end = hues.findIndex(([limit]) => hue < limit);
  if (end < 1) throw new Error("Unexpected hue");
  const [start, name] = hues[end - 1], [limit, next] = hues[end];
  let family = name;
  if (family === "orange") {
    if (lightness < 0.68) family = "brown";
    else lightness = lightness - 0.68 + 0.55;
  }
  if (hue > (start + limit) / 2 && family !== next) family += " " + next;
  else if (family === "yellow" && lightness < 0.85) family = "yellow green";
  return [labels[family], lightness, chroma];
}
function requireIndex(color, key) {
  const index = key === "alpha" ? 3 : color.getColorChannels().indexOf(key);
  if (index < 0) throw new Error("Unsupported color channel: " + key);
  return index;
}

// Keeping the method surface on one prototype makes chained transformations
// cheap. Numeric conversion and color-selection rules come from colors.rx.
class Color {
  constructor(space, values, rules) {
    this.space = space;
    this.values = values;
    this.rules = rules;
  }
  getColorSpace() { return this.space; }
  getColorChannels() { return this.rules.channels(this.space); }
  getChannelValue(key) { return this.values[requireIndex(this, key)]; }
  getChannelName(key, labels) { return labels[key]; }
  getColorSpaceAxes({ xChannel, yChannel }) {
    const channels = this.getColorChannels();
    xChannel ||= channels.find(k => k !== yChannel);
    yChannel ||= channels.find(k => k !== xChannel);
    return { xChannel, yChannel, zChannel: channels.find(k => k !== xChannel && k !== yChannel) };
  }
  clone() { return new Color(this.space, this.values.slice(), this.rules); }
  withChannelValue(key, value) {
    const next = this.clone();
    next.values[requireIndex(this, key)] = value;
    return next;
  }
  getChannelRange(key) {
    requireIndex(this, key);
    return this.rules.range(this.space, key);
  }
  getChannelFormatOptions(key) {
    requireIndex(this, key);
    return key === "hue" ? { style: "unit", unit: "degree", unitDisplay: "narrow" } :
      key === "alpha" || this.space !== "rgb" ? percent : { style: "decimal" };
  }
  formatChannelValue(key) {
    const value = this.getChannelValue(key);
    return intl(this.space !== "rgb" && key !== "hue" && key !== "alpha" ? value / 100 : value, this.getChannelFormatOptions(key));
  }
  getHueName(labels) { return hueName(this, labels)[0]; }
  getColorName(labels) {
    const [name, l, c] = hueName(this, labels);
    if (l > 0.999) return labels.white;
    if (l < 0.001) return labels.black;
    const tone = labels[this.rules.tone(l)] || "", chroma = labels[this.rules.saturation(l, c)] || "";
    const alpha = this.values[3];
    const text = alpha < 1 ? labels.transparentColorName(tone, chroma, name, intl(1 - alpha, { style: "percent" })) :
      labels.colorName(tone, chroma, name);
    return text.replace(/\s+/g, " ").trim();
  }
  toHexInt() {
    const [r, g, b] = this.toFormat("rgb").values;
    return (r << 16) | (g << 8) | b;
  }
  toFormat(format) {
    const target = format.startsWith("hex") && this.space === "rgb" ? "rgb" : format.slice(0, 3);
    if (this.space === target) return this;
    if (!["rgb", "hsl", "hsb"].includes(target)) throw new Error("Unsupported color conversion: " + this.space + " -> " + format);
    return new Color(target, this.rules.convert(this.values, this.space, target), this.rules);
  }
  toString(format = "css") {
    const mode = format === "css" ? this.space === "rgb" ? "rgb" : "hsla" : format;
    const [a, b, c, opacity] = this.toFormat(mode.startsWith("hex") ? "rgb" : mode).values;
    if (mode.startsWith("hex")) {
      const bytes = mode === "hex" ? [a, b, c] : [a, b, c, Math.round(opacity * 255)];
      return "#" + bytes.map(value => value.toString(16).padStart(2, "0")).join("").toUpperCase();
    }
    const suffix = opacity === 1 || opacity === 100 ? "" : " / " + opacity;
    if (mode === "rgb" || mode === "rgba") {
      return mode + "(" + [a, b, c].join(", ") + (mode === "rgb" ? suffix : ", " + opacity) + ")";
    }
    const extras = mode === "hsba" ? " " + opacity : mode === "hsla" ? " / " + opacity : mode === "hsl" ? suffix : "";
    return mode + "(" + a + " " + this.rules.precise(b) + "% " + this.rules.precise(c) + "%" + extras + ")";
  }
}
export const color = (space, values, rules) => new Color(space, values, rules);

export const english = {
  // Channel names
  hue: "Hue",
  saturation: "Saturation",
  lightness: "Lightness",
  brightness: "Brightness",
  red: "Red",
  green: "Green",
  blue: "Blue",
  alpha: "Alpha",

  // Full color name composers
  colorName: (lightness, chroma, hue) =>
    `${lightness} ${chroma} ${hue}`,
  transparentColorName: (
    lightness,
    chroma,
    hue,
    percentTransparent,
  ) => `${lightness} ${chroma} ${hue}, ${percentTransparent} transparent`,

  // Lightness descriptors
  "very dark": "very dark",
  dark: "dark",
  light: "light",
  "very light": "very light",

  // Chroma descriptors
  pale: "pale",
  grayish: "grayish",
  vibrant: "vibrant",

  // Achromatic
  black: "black",
  white: "white",
  gray: "gray",

  // Hue families (in OKLCH hue order).
  // Note: "red", "green", "blue" are intentionally absent — the channel name
  // entries above ("Red", "Green", "Blue") serve as their hue family labels too.
  pink: "pink",
  "pink red": "pink red",
  "red orange": "red orange",
  brown: "brown",
  orange: "orange",
  "orange yellow": "orange yellow",
  "brown yellow": "brown yellow",
  yellow: "yellow",
  "yellow green": "yellow green",
  "green cyan": "green cyan",
  cyan: "cyan",
  "cyan blue": "cyan blue",
  "blue purple": "blue purple",
  purple: "purple",
  "purple magenta": "purple magenta",
  magenta: "magenta",
  "magenta pink": "magenta pink",
};
