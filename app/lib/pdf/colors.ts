/** WCAG color math, shared by the PDF renderer and the admin UI. */

export function parseHex(hex: string | undefined, fallback = "#5bc4ee"): [number, number, number] {
  const m = /^#?([0-9a-f]{6})$/i.exec((hex ?? "").trim()) ?? /^#?([0-9a-f]{6})$/i.exec(fallback)!;
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function luminance([r, g, b]: [number, number, number]) {
  const c = [r, g, b].map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}

export const contrastRatio = (a: [number, number, number], b: [number, number, number]) => {
  const [l1, l2] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (l1 + 0.05) / (l2 + 0.05);
};

/**
 * Black or white, whichever reads better on `bg`. One of the two always
 * reaches at least 4.58:1, so any background color meets WCAG AA.
 */
export function textColorOn(bg: [number, number, number]): [number, number, number] {
  const dark: [number, number, number] = [0, 0, 0];
  const light: [number, number, number] = [255, 255, 255];
  return contrastRatio(bg, dark) >= contrastRatio(bg, light) ? dark : light;
}

