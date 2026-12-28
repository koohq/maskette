// Colour arithmetic for the corrections made on this screen. OKLab keeps the hue steady while the lightness changes.

export type Oklab = { a: number; b: number; l: number };

/** Light of an 8-bit channel value, 0 to 1. */
export const linearLight = Float64Array.from({ length: 256 }, (_, value) => {
  const share = value / 255;
  return share <= 0.04045 ? share / 12.92 : ((share + 0.055) / 1.055) ** 2.4;
});

/** All three on a scale of 100. */
export function toOklab(red: number, green: number, blue: number, out: Oklab) {
  const r = linearLight[red] ?? 0;
  const g = linearLight[green] ?? 0;
  const b = linearLight[blue] ?? 0;
  const long = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const medium = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const short = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  out.l = 100 * (0.2104542553 * long + 0.793617785 * medium - 0.0040720468 * short);
  out.a = 100 * (1.9779984951 * long - 2.428592205 * medium + 0.4505937099 * short);
  out.b = 100 * (0.0259040371 * long + 0.7827717662 * medium - 0.808675766 * short);
}

/** The result is linear light and can lie a little outside 0 to 1. */
export function fromOklab(l: number, a: number, b: number, out: { b: number; g: number; r: number }) {
  const long = ((l + 0.3963377774 * a + 0.2158037573 * b) / 100) ** 3;
  const medium = ((l - 0.1055613458 * a - 0.0638541728 * b) / 100) ** 3;
  const short = ((l - 0.0894841775 * a - 1.291485548 * b) / 100) ** 3;
  out.r = 4.0767416621 * long - 3.3077115913 * medium + 0.2309699292 * short;
  out.g = -1.2684380046 * long + 2.6097574011 * medium - 0.3413193965 * short;
  out.b = -0.0041960863 * long - 0.7034186147 * medium + 1.707614701 * short;
}

export function toByte(linear: number) {
  const share = linear <= 0.0031308 ? linear * 12.92 : 1.055 * linear ** (1 / 2.4) - 0.055;
  return Math.round(Math.min(1, Math.max(0, share)) * 255);
}

export function smoothstep(from: number, to: number, value: number) {
  const share = Math.min(1, Math.max(0, (value - from) / (to - from)));
  return share * share * (3 - 2 * share);
}

export function median(values: number[]) {
  values.sort((left, right) => left - right);
  return values[values.length >> 1] ?? 0;
}
