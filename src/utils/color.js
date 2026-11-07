// Brand colour helpers. A restaurant picks any colour; the app picks text colours that stay
// readable on it (WCAG AA, 4.5:1) so a pale or bright brand can never make buttons unreadable.

export const isHexColor = (v) => /^#[0-9a-f]{6}$/i.test(v);

const channels = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

function luminance(hex) {
  const [r, g, b] = channels(hex).map((v) => v / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const INK = '#1c1917';

function mixWithBlack(hex, amount) {
  const mixed = channels(hex).map((v) => Math.round(v * (1 - amount)));
  return `#${mixed.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}

// Darken `hex` toward black until it reaches `ratio` against white.
function darkenTo(hex, ratio) {
  let out = hex;
  for (let amount = 0; contrast(out, '#ffffff') < ratio && amount < 1; amount += 0.03) out = mixWithBlack(hex, amount);
  return out;
}

// ink: text on top of the brand colour (buttons).
// strong: brand darkened to 5:1 on white, so it still reaches 4.5:1 on cream and light grey cards
//         (links, prices, outline buttons).
// deep: darkened to 7:1, for text on the pale brand tint behind chips.
export function brandTokens(hex) {
  const brand = isHexColor(hex) ? hex : '#f97316';
  const ink = contrast(brand, '#ffffff') >= contrast(brand, INK) ? '#ffffff' : INK;
  return { brand, ink, strong: darkenTo(brand, 5), deep: darkenTo(brand, 7) };
}

// Inline style that themes a subtree with a restaurant's colour.
export function themeStyle(hex) {
  const t = brandTokens(hex);
  return { '--brand': t.brand, '--brand-ink': t.ink, '--brand-strong': t.strong, '--brand-deep': t.deep };
}
