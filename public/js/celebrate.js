// Small, happy feedback for purchase moments (no library):
//   flyToCart(from)  – a dot flies from the pressed button into the cart icon, which bounces
//   burst(from)      – a short confetti burst from an element
//   successMark(msg) – a check mark that draws itself in the middle of the screen, then fades
//   ripple           – every .btn press sends a soft ripple from the finger / cursor
// Everything is skipped when the user prefers reduced motion.

const reduce = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const centre = (el) => { const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** Restarts a one-shot CSS animation class on an element. */
export function pop(el, cls = 'fx-bump') {
  if (!el || reduce()) return;
  el.classList.remove(cls);
  void el.offsetWidth; // reflow so the animation can run again
  el.classList.add(cls);
  el.addEventListener('animationend', () => el.classList.remove(cls), { once: true });
}

export async function flyToCart(from, cart = document.getElementById('cart-btn')) {
  if (!from || !cart || reduce()) { pop(cart); return; }
  const a = centre(from); const b = centre(cart);
  const dot = document.createElement('span');
  dot.className = 'fx-fly';
  dot.style.left = `${a.x}px`; dot.style.top = `${a.y}px`;
  document.body.appendChild(dot);
  // curved path: up first, then into the cart
  const dx = b.x - a.x; const dy = b.y - a.y;
  const anim = dot.animate([
    { transform: 'translate(-50%,-50%) scale(1)', opacity: 1 },
    { transform: `translate(calc(-50% + ${dx * 0.45}px), calc(-50% + ${dy * 0.45 - 90}px)) scale(1.15)`, opacity: 1, offset: 0.45 },
    { transform: `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px)) scale(.35)`, opacity: 0.2 }
  ], { duration: 700, easing: 'cubic-bezier(.45,.05,.35,1)' });
  await anim.finished.catch(() => {});
  dot.remove();
  pop(cart);
}

const COLOURS = ['#1a7a80', '#f2a541', '#e85d75', '#3fb68b', '#5b8def', '#ffd166'];
export function burst(from, count = 26) {
  if (reduce()) return;
  const { x, y } = from ? centre(from) : { x: innerWidth / 2, y: innerHeight / 2 };
  for (let i = 0; i < count; i++) {
    const p = document.createElement('i');
    p.className = 'fx-confetti';
    p.style.left = `${x}px`; p.style.top = `${y}px`;
    p.style.background = COLOURS[i % COLOURS.length];
    if (i % 3 === 0) p.style.borderRadius = '50%';
    document.body.appendChild(p);
    const angle = (Math.PI * 2 * i) / count + Math.random() * 0.5;
    const dist = 70 + Math.random() * 90;
    const tx = Math.cos(angle) * dist; const ty = Math.sin(angle) * dist - 40;
    p.animate([
      { transform: 'translate(-50%,-50%) rotate(0) scale(1)', opacity: 1 },
      { transform: `translate(calc(-50% + ${tx}px), calc(-50% + ${ty}px)) rotate(${200 + Math.random() * 340}deg) scale(1)`, opacity: 1, offset: 0.6 },
      { transform: `translate(calc(-50% + ${tx * 1.1}px), calc(-50% + ${ty + 110}px)) rotate(${400 + Math.random() * 300}deg) scale(.6)`, opacity: 0 }
    ], { duration: 1000 + Math.random() * 500, easing: 'cubic-bezier(.2,.7,.4,1)' }).finished.then(() => p.remove(), () => p.remove());
  }
}

/** Shows a self-drawing check mark with a message; resolves when it is gone (~1.3 s). */
export async function successMark(message = '') {
  if (reduce()) return;
  const el = document.createElement('div');
  el.className = 'fx-success';
  el.setAttribute('role', 'status');
  el.innerHTML = `<div class="fx-success-card"><svg viewBox="0 0 52 52" aria-hidden="true"><circle cx="26" cy="26" r="23"/><path d="M15 27l7 7 15-16"/></svg><b></b></div>`;
  el.querySelector('b').textContent = message;
  document.body.appendChild(el);
  burst(el.querySelector('svg'), 30);
  await wait(1250);
  el.classList.add('is-out');
  await wait(260);
  el.remove();
}

/** Button press ripple, installed once for the whole page. */
export function installRipple(root = document) {
  if (root.__ripple) return;
  root.__ripple = true;
  root.addEventListener('pointerdown', (e) => {
    const btn = e.target.closest('.btn');
    if (!btn || btn.disabled || reduce()) return;
    const r = btn.getBoundingClientRect();
    const size = Math.max(r.width, r.height) * 2;
    const s = document.createElement('span');
    s.className = 'fx-ripple';
    s.style.width = s.style.height = `${size}px`;
    s.style.left = `${e.clientX - r.left - size / 2}px`;
    s.style.top = `${e.clientY - r.top - size / 2}px`;
    btn.classList.add('fx-rippling'); // clips the ripple to the button only while it runs
    btn.appendChild(s);
    s.addEventListener('animationend', () => { s.remove(); if (!btn.querySelector('.fx-ripple')) btn.classList.remove('fx-rippling'); }, { once: true });
  });
}
