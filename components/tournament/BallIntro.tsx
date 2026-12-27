/** A pickleball as one path: the shell with its holes cut out, centred on 0,0 with radius 10. */
const circle = (x: number, y: number, r: number) => `M${(x - r).toFixed(2)} ${y.toFixed(2)}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0Z`;
const ring = (count: number, distance: number, r: number, turn: number) => Array.from({ length: count }, (_, index) => {
  const angle = (index / count) * Math.PI * 2 + turn;
  return circle(Math.cos(angle) * distance, Math.sin(angle) * distance, r);
}).join("");
const BALL = circle(0, 0, 10) + circle(0, 0, 1.5) + ring(6, 4.4, 1.25, 0) + ring(11, 7.9, .85, .2);

/**
 * The opening: a ball flies at the visitor until it fills the screen, and the page shows through its middle
 * hole. CSS only, so it starts with the first paint and never waits for scripts; it takes no clicks. Once per
 * browser session, and never with reduced motion.
 */
export function BallIntro() {
  return <>
    <div className="wr-intro" aria-hidden="true" suppressHydrationWarning>
      <svg viewBox="-50 -50 100 100" preserveAspectRatio="xMidYMid slice">
        <rect className="wr-intro-sky" x="-50" y="-50" width="100" height="100" />
        <g className="wr-intro-ball"><path d={BALL} fillRule="evenodd" fill="#b89a00" transform="translate(.22 .3)" /><path d={BALL} fillRule="evenodd" fill="#ffe21f" /></g>
      </svg>
    </div>
    {/* Before the first paint, so a returning visitor never sees it start. */}
    <script dangerouslySetInnerHTML={{ __html: `try{if(sessionStorage.wrIntro)document.querySelector(".wr-intro").dataset.seen="";sessionStorage.wrIntro="1"}catch{}` }} />
  </>;
}
