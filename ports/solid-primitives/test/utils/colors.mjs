import makeModule from "@rx-ports/solid-primitives/utils/colors";
import { createApp } from "@reactivescript/runtime";
const api = makeModule(createApp({ root: null }));
export const { normalizeHue, getColorChannels, tryParseColor, parseColor, isValidColor, detectColorFormat, normalizeColor, lighten, darken, saturate, desaturate, complement, mix, contrastRatio, isReadable, colorToOKLCH, colorScale, perceptualColorScale } = api;
export const COLOR_INTL_TRANSLATIONS = api.COLOR_INTL_TRANSLATIONS();
