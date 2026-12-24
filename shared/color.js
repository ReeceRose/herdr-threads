// Color arithmetic. Colors are "#rrggbb"; h, s and v go from 0 to 1.

const rgb = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16) / 255);
const str = (parts) => `#${parts.map((x) => Math.round(x * 255).toString(16).padStart(2, "0")).join("")}`;

export function hsv(c) {
  const [r, g, b] = rgb(c);
  const v = Math.max(r, g, b);
  const d = v - Math.min(r, g, b);
  const h = !d ? 0 : v === r ? ((g - b) / d + 6) % 6 : v === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return { h: h / 6, s: v ? d / v : 0, v };
}

export function hex({ h, s, v }) {
  return str([5, 3, 1].map((n) => {
    const k = (n + h * 6) % 6;
    return v - v * s * Math.max(0, Math.min(k, 4 - k, 1));
  }));
}

export function mix(a, b, part) {
  const y = rgb(b);
  return str(rgb(a).map((x, i) => x + (y[i] - x) * part));
}

function light(c) {
  const [r, g, b] = rgb(c).map((x) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast, 1 to 21. */
export function contrast(a, b) {
  const [x, y] = [light(a), light(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

/** Text that reads on a color. */
export const readable = (c) => (contrast("#ececee", c) > contrast("#18181b", c) ? "#ececee" : "#18181b");
