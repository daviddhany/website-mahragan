// Motion helpers (no library). The "slidePill" effect from the reference:
// a highlight pill moves to the newly selected item; its LEADING edge travels first
// (0.36 s, power3.out) and the TRAILING edge catches up (0.55 s, power3.inOut), so the pill
// stretches toward the target and then settles. Drawn with clip-path on a full-size layer.

const reduceMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const EASE = {
  out3: (t) => 1 - (1 - t) ** 3,
  inOut3: (t) => (t < 0.5 ? 4 * t * t * t : 1 - ((-2 * t + 2) ** 3) / 2)
};

/** Animates numeric fields of `state` to `to` values; returns a cancel function. */
function tween(state, to, duration, ease, onUpdate) {
  const from = {};
  Object.keys(to).forEach((k) => { from[k] = state[k]; });
  const start = performance.now();
  let raf = 0;
  const frame = (now) => {
    const t = Math.min(1, (now - start) / duration);
    const e = ease(t);
    Object.keys(to).forEach((k) => { state[k] = from[k] + (to[k] - from[k]) * e; });
    onUpdate();
    if (t < 1) raf = requestAnimationFrame(frame);
  };
  raf = requestAnimationFrame(frame);
  return () => cancelAnimationFrame(raf);
}

/** Edges of `el` inside `box` as insets (l, r, t, b), including scroll offsets. */
function edgesOf(box, el) {
  const b = box.getBoundingClientRect();
  const r = el.getBoundingClientRect();
  const W = box.scrollWidth;
  const H = box.scrollHeight;
  const l = r.left - b.left + box.scrollLeft;
  const t = r.top - b.top + box.scrollTop;
  return { l, r: W - l - r.width, t, b: H - t - r.height };
}

/**
 * Creates (or returns) the pill layer of a container. `variant`: "fill" (a highlight behind the
 * item) or "line" (an underline at the item's bottom edge).
 */
export function pillFor(box, variant = 'fill') {
  let pill = box.querySelector(':scope > .motion-pill');
  if (!pill) {
    pill = document.createElement('span');
    pill.className = `motion-pill motion-pill-${variant}`;
    pill.setAttribute('aria-hidden', 'true');
    box.prepend(pill);
    pill.__st = null;
    pill.__variant = variant;
  }
  return pill;
}

function paint(pill) {
  const s = pill.__st;
  pill.style.clipPath = `inset(${s.t}px ${s.r}px ${s.b}px ${s.l}px round var(--pill-radius, 12px))`;
  pill.style.opacity = '1';
}

/**
 * Moves the pill to `el`. `from` (optional) = edges to start from (e.g. remembered across re-renders).
 */
export function slidePill(pill, el, { from = null, instant = false } = {}) {
  const box = pill.parentElement;
  if (!box || !el) { pill.style.opacity = '0'; return null; }
  // the layer spans the whole scrollable area so it scrolls with the items
  pill.style.width = `${box.scrollWidth}px`;
  pill.style.height = `${box.scrollHeight}px`;
  const to = edgesOf(box, el);
  if (pill.__variant === 'line') to.t = box.scrollHeight - to.b - 3; // a 3px underline at the item's bottom
  if (!pill.__st && from) pill.__st = { ...from };
  if (!pill.__st || instant || reduceMotion()) {
    pill.__st = { ...to };
    paint(pill);
    return pill.__st;
  }
  (pill.__cancel || []).forEach((c) => c());
  const st = pill.__st;
  const horizontal = Math.abs(to.l - st.l) > Math.abs(to.t - st.t);
  let lead; let trail;
  if (horizontal) { const fwd = to.l > st.l; lead = fwd ? 'r' : 'l'; trail = fwd ? 'l' : 'r'; } else { const fwd = to.t > st.t; lead = fwd ? 'b' : 't'; trail = fwd ? 't' : 'b'; }
  const cross = horizontal ? ['t', 'b'] : ['l', 'r'];
  const draw = () => paint(pill);
  pill.__cancel = [
    tween(st, { [lead]: to[lead] }, 360, EASE.out3, draw),
    tween(st, { [trail]: to[trail] }, 550, EASE.inOut3, draw),
    tween(st, { [cross[0]]: to[cross[0]], [cross[1]]: to[cross[1]] }, 360, EASE.out3, draw)
  ];
  return to;
}

/** Keeps a container's pill on its `.is-active` child, re-measuring on resize. */
export function bindPill(box, { variant = 'fill', selector = '.is-active', from = null } = {}) {
  if (!box) return null;
  const pill = pillFor(box, variant);
  const sync = (opts = {}) => slidePill(pill, box.querySelector(selector), opts);
  sync({ from, instant: !from });
  if (!box.__ro) {
    box.__ro = new ResizeObserver(() => sync({ instant: true }));
    box.__ro.observe(box);
  }
  return { pill, sync };
}

/** Counts dashboard numbers up when they first appear (stat tiles, headline figures). */
export function countUp(root) {
  if (reduceMotion()) return;
  root.querySelectorAll('.stat-value .num, .stat-value.num, .rank-big .num, [data-count]').forEach((el) => {
    if (el.dataset.counted) return;
    el.dataset.counted = '1';
    const target = Number(el.dataset.count ?? String(el.textContent).replace(/[^\d.]/g, ''));
    if (!Number.isFinite(target) || target === 0) return;
    const fmt = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
    const st = { v: 0 };
    tween(st, { v: target }, 900, EASE.out3, () => { el.textContent = fmt.format(Math.round(st.v)); });
  });
}
