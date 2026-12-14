/** Finite, bounded pointer geometry; invalid input always settles the artwork. */
export function heroPointerFrame(x: number, y: number, width: number, height: number) {
  if (![x, y, width, height].every(Number.isFinite) || width <= 0 || height <= 0) return { x: 0, y: 0, rotation: 0 };
  const horizontal = Math.max(-1, Math.min(1, x / width * 2 - 1));
  const vertical = Math.max(-1, Math.min(1, y / height * 2 - 1));
  return { x: horizontal * 18, y: vertical * 14, rotation: horizontal * 5 };
}

/** Position of a card in the deck when `active` is on top; 0 is the front card. */
export function deckPosition(index: number, active: number, count: number): number {
  if (!Number.isInteger(index) || !Number.isInteger(active) || !Number.isInteger(count) || count <= 0) return 0;
  return ((index - active) % count + count) % count;
}

/**
 * Pointer tilt shares landing mode; no render-on-pointer, timers, continuous RAF, or touch/scroll interception.
 * The deck is swiped (pointer drag on the top card, or ← → when focused): it always works with JavaScript and only
 * animates when motion is allowed.
 */
export function createHeroInteraction(root: HTMLElement, canMove: () => boolean) {
  const hero = root.querySelector<HTMLElement>(".kinetic-hero");
  const deck = root.querySelector<HTMLElement>("[data-hero-deck]");
  const status = deck?.querySelector<HTMLElement>("[data-deck-status]");
  const cards = deck ? Array.from(deck.querySelectorAll<HTMLElement>("[data-deck-card]")) : [];
  if (!hero || !deck || !cards.length) return { sync() {}, destroy() {} };
  // Older browsers without visibility observation get the readable static deck.
  let visible = false;
  let suspended = false;
  let disposed = false;
  let frame = 0;
  let active = 0;
  let pointer: { x: number; y: number } | null = null;
  let leaving: Animation | null = null;
  let drag: { id: number; startX: number; startY: number; dx: number; lastX: number; lastT: number; velocity: number; card: HTMLElement; horizontal: boolean | null } | null = null;
  const running = () => !disposed && visible && !suspended && canMove();
  const settle = () => {
    deck.style.removeProperty("--hero-x");
    deck.style.removeProperty("--hero-y");
    deck.style.removeProperty("--hero-roll");
  };
  const layout = () => cards.forEach((card, index) => {
    const position = deckPosition(index, active, cards.length);
    card.dataset.pos = String(position);
    card.inert = position !== 0;
    if (position === 0) card.removeAttribute("aria-hidden"); else card.setAttribute("aria-hidden", "true");
  });
  const advance = () => {
    active = (active + 1) % cards.length;
    layout();
    if (status) status.textContent = `${cards[active].dataset.deckLabel ?? "Next"} — ${active + 1} of ${cards.length}`;
  };
  const finishLeaving = () => {
    const animation = leaving;
    if (!animation) return;
    leaving = null;
    delete deck.dataset.shuffling;
    advance();
    // The card has been parked at the hidden back position before its fill is released.
    animation.cancel();
  };
  const stop = () => {
    cancelAnimationFrame(frame); frame = 0; pointer = null; settle();
    finishLeaving();
  };
  const sync = () => {
    const tilting = running();
    deck.dataset.tilt = tilting ? "running" : "still";
    if (!tilting) stop();
  };
  const update = () => {
    frame = 0;
    if (!running() || !pointer) { settle(); return; }
    // One geometry read, then batched writes. The measured hero is never transformed.
    const rect = hero.getBoundingClientRect();
    const pose = heroPointerFrame(pointer.x - rect.left, pointer.y - rect.top, rect.width, rect.height);
    deck.style.setProperty("--hero-x", `${pose.x.toFixed(2)}px`);
    deck.style.setProperty("--hero-y", `${pose.y.toFixed(2)}px`);
    deck.style.setProperty("--hero-roll", `${pose.rotation.toFixed(2)}deg`);
  };
  const move = (event: PointerEvent) => {
    // Touch remains native vertical scrolling; the native button supplies tap interaction.
    if (!running() || event.pointerType === "touch") return;
    pointer = { x: event.clientX, y: event.clientY };
    if (!frame) frame = requestAnimationFrame(update);
  };
  const leave = () => { pointer = null; if (!frame && running()) frame = requestAnimationFrame(update); };
  const dealt = (event: AnimationEvent) => {
    if ((event.target as HTMLElement).dataset?.pos === "3") deck.dataset.dealt = "true";
  };
  /** Sends the top card to the back, flying off to the left (-1) or right (1), from wherever a drag left it. */
  const next = (direction: -1 | 1 = -1, from = "none") => {
    if (disposed || leaving) return;
    deck.dataset.dealt = "true";
    const front = cards[active];
    if (!running() || typeof front.animate !== "function") { front.style.removeProperty("transform"); advance(); return; }
    deck.dataset.shuffling = "true";
    const animation = front.animate([
      { transform: from, opacity: 1 },
      { transform: `translate3d(${118 * direction}%, 6%, 0) rotate(${18 * direction}deg)`, opacity: 0 },
    ], { duration: 300, easing: "cubic-bezier(.33,0,.67,1)", fill: "forwards" });
    front.style.removeProperty("transform");
    leaving = animation;
    const done = () => { if (leaving === animation) finishLeaving(); };
    void animation.finished.then(done, done);
  };
  // Swipe: drag the top card sideways. Vertical drags stay page scrolls (touch-action: pan-y on the plane).
  const down = (event: PointerEvent) => {
    if (leaving || drag || event.button > 0) return;
    const card = (event.target as HTMLElement).closest<HTMLElement>("[data-deck-card]");
    if (!card || card.dataset.pos !== "0" || (event.target as HTMLElement).closest("a")) return;
    drag = { id: event.pointerId, startX: event.clientX, startY: event.clientY, dx: 0, lastX: event.clientX, lastT: event.timeStamp, velocity: 0, card, horizontal: null };
  };
  const dragMove = (event: PointerEvent) => {
    if (!drag || event.pointerId !== drag.id) return;
    const dx = event.clientX - drag.startX, dy = event.clientY - drag.startY;
    if (drag.horizontal === null) {
      if (Math.abs(dx) < 6 && Math.abs(dy) < 6) return;
      drag.horizontal = Math.abs(dx) > Math.abs(dy);
      if (!drag.horizontal) { drag = null; return; }
      deck.dataset.dragging = "true";
      drag.card.setPointerCapture?.(event.pointerId);
    }
    const dt = Math.max(1, event.timeStamp - drag.lastT);
    drag.velocity = (event.clientX - drag.lastX) / dt;
    drag.lastX = event.clientX; drag.lastT = event.timeStamp; drag.dx = dx;
    drag.card.style.transform = `translate3d(${dx}px, ${Math.abs(dx) * 0.04}px, 0) rotate(${dx * 0.05}deg)`;
  };
  const up = (event: PointerEvent) => {
    if (!drag || event.pointerId !== drag.id) return;
    const { card, dx, velocity, horizontal } = drag;
    drag = null;
    delete deck.dataset.dragging;
    if (!horizontal) return;
    deck.dataset.swiped = "true";
    setTimeout(() => delete deck.dataset.swiped, 0);
    const width = card.getBoundingClientRect().width || 1;
    const from = card.style.transform || "none";
    if (Math.abs(dx) > width * 0.28 || Math.abs(velocity) > 0.5) { next(dx < 0 ? -1 : 1, from); return; }
    // Not far enough: ease back into place.
    card.style.removeProperty("transform");
    if (running() && typeof card.animate === "function") card.animate([{ transform: from }, { transform: "none" }], { duration: 220, easing: "cubic-bezier(.16,1,.3,1)" });
  };
  const key = (event: KeyboardEvent) => {
    if (event.target !== deck || (event.key !== "ArrowLeft" && event.key !== "ArrowRight")) return;
    event.preventDefault();
    next(event.key === "ArrowLeft" ? -1 : 1);
  };
  // A swipe that ends on the card's link shouldn't also follow it.
  const click = (event: MouseEvent) => { if (deck.dataset.swiped) { event.preventDefault(); delete deck.dataset.swiped; } };
  const hide = () => { suspended = true; sync(); };
  const show = () => { suspended = false; sync(); };
  const observer = typeof IntersectionObserver === "function" ? new IntersectionObserver(entries => {
    visible = entries.some(entry => entry.isIntersecting); sync();
  }, { threshold: 0 }) : null;
  observer?.observe(deck);
  hero.addEventListener("pointermove", move, { passive: true });
  hero.addEventListener("pointerleave", leave, { passive: true });
  hero.addEventListener("pointercancel", leave, { passive: true });
  deck.addEventListener("pointerdown", down);
  deck.addEventListener("pointermove", dragMove);
  deck.addEventListener("pointerup", up);
  deck.addEventListener("pointercancel", up);
  deck.addEventListener("keydown", key);
  deck.addEventListener("click", click, true);
  deck.addEventListener("animationend", dealt);
  window.addEventListener("pagehide", hide);
  window.addEventListener("pageshow", show);
  deck.dataset.interactive = "true";
  sync();
  return {
    sync,
    destroy() {
      stop(); disposed = true; observer?.disconnect();
      hero.removeEventListener("pointermove", move);
      hero.removeEventListener("pointerleave", leave);
      hero.removeEventListener("pointercancel", leave);
      deck.removeEventListener("pointerdown", down);
      deck.removeEventListener("pointermove", dragMove);
      deck.removeEventListener("pointerup", up);
      deck.removeEventListener("pointercancel", up);
      deck.removeEventListener("keydown", key);
      deck.removeEventListener("click", click, true);
      deck.removeEventListener("animationend", dealt);
      window.removeEventListener("pagehide", hide);
      window.removeEventListener("pageshow", show);
      deck.dataset.tilt = "still";
      delete deck.dataset.interactive;
    },
  };
}
