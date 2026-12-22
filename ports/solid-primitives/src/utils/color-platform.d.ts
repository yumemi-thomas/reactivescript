// @solid-primitives/utils/colors. See NOTICE for credits.
export function angle(x: number, y: number): number;
export function polar(radius: number, hue: number): [number, number];
export function finite(x: number): boolean;
export function isText(value: unknown): value is string;
export function invalid(value: string): never;
export function steps(name: string, count: number): number[];
export function format(text: string): ColorFormat | undefined;
export function tokens(text: string): { space: ColorSpace; values: number[] } | undefined;
export const min: typeof Math.min, max: typeof Math.max, round: typeof Math.round, pow: typeof Math.pow, cbrt: typeof Math.cbrt;
export function color(space: ColorSpace, values: number[], rules: object): Color;

export type ColorIntlTranslations = Record<"hue" | "saturation" | "lightness" | "brightness" | "red" | "green" | "blue" | "alpha" | "very dark" | "dark" | "light" | "very light" | "pale" | "grayish" | "vibrant" | "black" | "white" | "gray" | "pink" | "pink red" | "red orange" | "brown" | "orange" | "orange yellow" | "brown yellow" | "yellow" | "yellow green" | "green cyan" | "cyan" | "cyan blue" | "blue purple" | "purple" | "purple magenta" | "magenta" | "magenta pink", string> & {
  colorName(lightness: string, chroma: string, hue: string): string;
  transparentColorName(lightness: string, chroma: string, hue: string, transparency: string): string;
};
export const english: ColorIntlTranslations;

export type ColorFormat = "hex" | "hexa" | "rgb" | "rgba" | "hsl" | "hsla" | "hsb" | "hsba";
export type ColorSpace = "rgb" | "hsl" | "hsb";
export type ColorChannel =
  "hue" | "saturation" | "brightness" | "lightness" | "red" | "green" | "blue" | "alpha";
export type ColorAxes = {
  xChannel: ColorChannel;
  yChannel: ColorChannel;
  zChannel: ColorChannel;
};
export interface ColorChannelRange {
  minValue: number;
  maxValue: number;
  step: number;
  pageSize: number;
}
export interface Color {
  toFormat(format: ColorFormat): Color;
  toString(format?: ColorFormat | "css"): string;
  clone(): Color;
  toHexInt(): number;
  getChannelValue(channel: ColorChannel): number;
  withChannelValue(channel: ColorChannel, value: number): Color;
  getChannelRange(channel: ColorChannel): ColorChannelRange;
  getChannelName(channel: ColorChannel, translations: ColorIntlTranslations): string;
  getChannelFormatOptions(channel: ColorChannel): Intl.NumberFormatOptions;
  formatChannelValue(channel: ColorChannel): string;
  getColorSpace(): ColorSpace;
  getColorSpaceAxes(xyChannels: { xChannel?: ColorChannel; yChannel?: ColorChannel }): ColorAxes;
  getColorChannels(): [ColorChannel, ColorChannel, ColorChannel];
  getColorName(translations: ColorIntlTranslations): string;
  getHueName(translations: ColorIntlTranslations): string;
}
