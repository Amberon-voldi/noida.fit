/** Cut-outs from an event's receipt flyer, by event slug: its page opens with the receipt floating down (ReceiptIntro). */
export interface ReceiptArt { receipt: string; drink: string }

const RECEIPTS: Record<string, ReceiptArt> = {
  "for-the-lost-ones-run-002-2027-01-10": { receipt: "/images/lapata/run-002-receipt.webp", drink: "/images/lapata/run-002-drink.webp" },
};

export const receiptFor = (slug: string): ReceiptArt | undefined => Object.hasOwn(RECEIPTS, slug) ? RECEIPTS[slug] : undefined;

/** The paper is hinged in this many strips, so it bends as it falls. */
export const RECEIPT_STRIPS = 14;

/**
 * Plays the entrance once per session (never with reduced motion): the receipt falls and sways like a slip of
 * paper, lands where it sits on the flyer, the flyer appears around it, and the flyer shrinks onto the page's own
 * banner. Any tap, key or wheel skips it. Serialised with toString() into an inline script, so it must stay
 * self-contained. Without `target` it finds the overlay just before its own script tag.
 */
export function playReceiptIntro(key: string, target?: HTMLElement | null) {
  const intro = target ?? document.currentScript?.previousElementSibling as HTMLElement | null;
  try {
    if (!intro || sessionStorage.getItem(key) || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    sessionStorage.setItem(key, "1");
  } catch {
    return;
  }
  const one = (name: string) => intro.querySelector<HTMLElement>(name)!;
  const poster = one(".ri-poster"), paper = one(".ri-paper"), shadow = one(".ri-shadow"), drink = one(".ri-drink"), flyer = one(".ri-flyer") as HTMLImageElement, backdrop = one(".ri-stripes");
  const strips = [...intro.querySelectorAll<HTMLElement>(".ri-strip")], shades = [...intro.querySelectorAll<HTMLElement>(".ri-shade")];
  const FALL = 1850, LANDED = FALL + 480, FLIGHT = 460, turn = Math.PI * 2;
  intro.setAttribute("data-play", "");
  // The phone's own bars take the page's theme colour: paint them too, so the orange runs edge to edge.
  const bars = [...document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')], colours = bars.map(bar => bar.content);
  bars.forEach(bar => { bar.content = "#ff4b20"; });
  const unpaint = () => { intro.setAttribute("data-clear", ""); bars.forEach((bar, index) => { bar.content = colours[index]; }); };

  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    unpaint();
    removeEventListener("keydown", skip);
    removeEventListener("wheel", skip);
    intro.removeAttribute("data-play");
    intro.removeAttribute("data-skip");
    intro.removeAttribute("data-clear");
    intro.getAnimations({ subtree: true }).forEach(animation => animation.cancel());
  };
  const skip = () => {
    if (done || intro.hasAttribute("data-skip")) return;
    intro.setAttribute("data-skip", "");
    unpaint();
    setTimeout(finish, 240);
  };
  intro.addEventListener("pointerdown", skip);
  addEventListener("keydown", skip);
  addEventListener("wheel", skip, { passive: true });

  const fall = () => {
    const unit = poster.getBoundingClientRect().width / 1080, drop = innerHeight / 2 + 1350 * unit * .47;
    const steps = 72, path: Keyframe[] = [], cast: Keyframe[] = [], bends: Keyframe[][] = strips.map(() => []), tones: Keyframe[][] = strips.map(() => []);
    for (let index = 0; index <= steps; index++) {
      const t = index / steps, left = 1 - t;
      // Two swings that die away as it lands; paper hangs at the end of each swing and slips down between them.
      const swing = Math.sin(turn * 2 * t) * Math.pow(left, .8), slip = Math.sin(turn * 4 * t) * .021 * Math.sqrt(left);
      const settle = 1 - Math.pow(left, 1.7);
      const x = swing * 130 * unit, y = -drop * (1 - Math.min(1, settle + slip * Math.min(1, left * 4)));
      const roll = swing * 15, tilt = Math.cos(turn * 2 * t + .5) * 34 * Math.pow(left, .9), yaw = swing * -26;
      path.push({ offset: t, transform: `translate3d(${x}px, ${y}px, ${90 * left * unit}px) rotateX(${tilt}deg) rotateY(${yaw}deg) rotateZ(${roll - 2.35}deg)` });
      const height = Math.pow(left, 1.1);
      cast.push({ offset: t, opacity: .34 * (1 - height * .75), transform: `translate(${x + (11 + 190 * height) * unit}px, ${y + (12 + 240 * height) * unit}px) rotate(${roll - 2.35}deg) scale(${1 - height * .1})` });
      // A ripple runs down the slip, with some slack curl; the printed end flaps the most.
      const live = Math.min(1, left * 3.2) * Math.min(1, .35 + left);
      let lean = 0;
      strips.forEach((_, strip) => {
        const bend = strip ? live * (4.5 + strip * .8) * (Math.sin(turn * 2 * t - strip * .52) + .35 * Math.sin(turn * 5 * t - strip * .9)) : 0;
        lean += bend;
        bends[strip].push({ offset: t, transform: `translateY(${strip ? 100 : 0}%) rotateX(${bend}deg)` });
        tones[strip].push({ offset: t, opacity: Math.min(.42, Math.abs(lean) / 130) });
      });
    }
    const timing: KeyframeAnimationOptions = { duration: FALL, fill: "both", easing: "linear" };
    paper.animate(path, timing);
    shadow.animate(cast, timing);
    strips.forEach((strip, index) => strip.animate(bends[index], timing));
    shades.forEach((shade, index) => shade.animate(tones[index], timing));
    drink.animate([
      { opacity: 0, transform: "translateY(18%) scale(.3) rotate(-22deg)" }, { opacity: 1, transform: "translateY(-4%) scale(1.14) rotate(7deg)", offset: .5 },
      { opacity: 1, transform: "scale(.96) rotate(-3deg)", offset: .76 }, { opacity: 1, transform: "none" },
    ], { duration: 340, delay: FALL - 140, fill: "both", easing: "ease-out" });
    // Without the flyer (not loaded yet, or failed) the receipt simply fades onto the page.
    setTimeout(() => { if (!done && flyer.naturalWidth) flyer.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 180, fill: "both" }); }, FALL + 180);
    setTimeout(land, LANDED);
    setTimeout(finish, LANDED + FLIGHT + 260);
  };

  // The flyer on screen and the page's banner are the same picture, so it only has to move and scale onto it.
  const land = () => {
    if (done || intro.hasAttribute("data-skip")) return;
    unpaint();
    const banner = document.querySelector<HTMLElement>("#main-content .detail-hero-header .detail-hero-media");
    const fade: KeyframeAnimationOptions = { duration: FLIGHT * .8, fill: "both", easing: "ease-in-out" };
    [backdrop, one(".ri-skip")].forEach(layer => layer.animate([{ opacity: 1 }, { opacity: 0 }], fade));
    if (!banner || !flyer.naturalWidth) { poster.animate([{ opacity: 1 }, { opacity: 0 }], fade); return; }
    const from = poster.getBoundingClientRect(), to = banner.getBoundingClientRect();
    const scale = Math.min(to.width / from.width, to.height / from.height);
    const move = `translate(${to.left + to.width / 2 - from.left - from.width / 2}px, ${to.top + to.height / 2 - from.top - from.height / 2}px) scale(${scale})`;
    poster.animate([{ transform: "none" }, { transform: move }], { duration: FLIGHT, fill: "both", easing: "cubic-bezier(.65, 0, .25, 1)" });
    poster.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 240, delay: FLIGHT, fill: "both" });
  };

  // Start on a clean frame once the receipt is decoded and the page is parsed; a slow phone waits at most 1.5s.
  let started = false;
  const start = () => requestAnimationFrame(() => requestAnimationFrame(() => { if (!started && !done) { started = true; fall(); } }));
  const art = new Image();
  art.src = intro.dataset.receipt!;
  void Promise.all([
    art.decode().catch(() => undefined),
    new Promise<void>(resolve => { if (document.readyState !== "loading") resolve(); else addEventListener("DOMContentLoaded", () => resolve(), { once: true }); }),
  ]).then(start);
  setTimeout(start, 1500);
}
