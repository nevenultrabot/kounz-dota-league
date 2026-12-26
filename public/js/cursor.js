// Kursor sa FitMape: tačka i prsten koji je prati. Samo na računaru sa mišem.
// Iznad dugmadi prsten naraste, na klik otkuca i pusti talas. U poljima za kucanje ostaje običan kursor.
const HOVER = 'a, button:not(:disabled), label, summary, input[type=range]';
const TEXT = 'input:not([type=range])';

// Na tamnoj podlozi beo, na svetloj tamnoplav.
function tone(el) {
  for (let n = el; n; n = n.parentElement) {
    if (n.matches('img, svg, svg *')) continue;
    const [r, g, b, a = 1] = getComputedStyle(n).backgroundColor.match(/[\d.]+/g).map(Number);
    if (a >= 0.5) return 0.2126 * r + 0.7152 * g + 0.0722 * b > 120 ? 'light' : 'dark';
  }
  return 'dark';
}

let layer;
// Prozor za prihvatanje i poruke crtaju se iznad svega, pa se kursor posle njih ponovo podigne na vrh.
export function raiseCursor() {
  if (!layer) return;
  layer.hidePopover();
  layer.showPopover();
}

export function startCursor() {
  const fits = matchMedia('(hover: hover) and (pointer: fine)').matches && !matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (!fits || !HTMLElement.prototype.showPopover) return;

  const root = document.documentElement;
  layer = document.createElement('div');
  layer.id = 'cursor';
  layer.popover = 'manual';
  layer.setAttribute('aria-hidden', 'true');
  layer.innerHTML = '<div class="ring"><span></span></div><div class="dot"></div>';
  document.body.append(layer);
  layer.showPopover();
  const [ring, dot] = layer.children;

  let x = 0, y = 0, rx = 0, ry = 0, raf = 0, ready = false;
  const loop = () => {
    rx += (x - rx) * 0.2;
    ry += (y - ry) * 0.2;
    dot.style.transform = `translate3d(${x}px, ${y}px, 0)`;
    ring.style.transform = `translate3d(${rx}px, ${ry}px, 0)`;
    raf = Math.abs(x - rx) + Math.abs(y - ry) > 0.1 ? requestAnimationFrame(loop) : 0;
  };
  const look = (el) => {
    layer.classList.toggle('off', !!el.closest(TEXT));
    ring.classList.toggle('hover', !!el.closest(HOVER));
    layer.dataset.tone = tone(el);
  };

  addEventListener('pointermove', (e) => {
    if (e.pointerType !== 'mouse') return;
    x = e.clientX;
    y = e.clientY;
    if (!ready) { rx = x; ry = y; ready = true; root.classList.add('has-cursor'); }
    if (e.target instanceof Element) look(e.target);
    raf ||= requestAnimationFrame(loop);
  }, { passive: true });
  addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'mouse') return;
    ring.classList.remove('click');
    void ring.offsetWidth; // pokreni animaciju ispočetka
    ring.classList.add('click');
    const wave = document.createElement('div');
    wave.className = 'wave';
    wave.style.translate = `${x}px ${y}px`;
    layer.append(wave);
    wave.addEventListener('animationend', () => wave.remove());
  });
  // Stranica se menja i dok miš stoji: osveži boju i veličinu prema onome što je sad ispod njega.
  setInterval(() => {
    const el = ready && document.elementFromPoint(x, y);
    if (el && !layer.classList.contains('out')) look(el);
  }, 400);
  document.addEventListener('mouseout', (e) => { if (!e.relatedTarget) layer.classList.add('out'); });
  document.addEventListener('mouseover', () => layer.classList.remove('out'));
}
