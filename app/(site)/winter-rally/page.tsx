import type { Metadata } from "next";
import Link from "next/link";
import { auth } from "@/lib/auth";
import { BallIntro } from "@/components/tournament/BallIntro";
import { RallyCourt } from "@/components/tournament/RallyCourt";
import { RegistrationForm } from "@/components/tournament/RegistrationForm";
import { ResumePayment } from "@/components/tournament/ResumePayment";
import { formatInr } from "@/lib/pricing";
import { SITE_CONFIG } from "@/lib/config";
import { getTournamentSetup, type TournamentSetup } from "@/lib/tournament/event";
import { earlyBirdLeft, isRegistrationReady, myPasses, myRegistrations } from "@/lib/tournament/service";
import { CATEGORIES, EARLY_BIRD, ENTRY_FEES, MULTI_EVENT_DISCOUNT, PER_PERSON_FEE, TOURNAMENT, TOURNAMENT_PATH } from "@/lib/tournament/winter-rally";
import "./winter-rally.css";

const description = "Pickleball at Rally & Roast, Sector 141, Noida, on 9–10 January 2027: open age divisions on Saturday, DUPR-rated doubles on Sunday, and a new junior pair category.";
const PREVIEW = { url: "/winter-rally-preview.png", width: 1200, height: 630, alt: "Winter Rally 2.0, 9–10 January 2027: a pickleball flying over a court" };
export const metadata: Metadata = {
  title: `${TOURNAMENT.name}: pickleball at Rally & Roast`, description, alternates: { canonical: TOURNAMENT_PATH },
  openGraph: { title: `${TOURNAMENT.name} · 9–10 January`, description, url: TOURNAMENT_PATH, images: [PREVIEW] },
  twitter: { card: "summary_large_image", title: `${TOURNAMENT.name} · 9–10 January`, description, images: [PREVIEW] },
};

const NOTICES: Record<string, string> = {
  registered: "You’re registered, with nothing to pay. A confirmation email is on its way.",
  paid: "Payment received. You’re registered, and a confirmation email is on its way.",
  failed: "The payment didn’t go through. Your details are saved, so you can try again below.",
  pending: "Your bank is still confirming this payment. Check back here before paying again.",
  refund: "We received a payment we couldn’t match to your registration. Please contact us and we’ll sort it out.",
};
/** The database can't be reached: the page still opens, with registration shown as not open. */
const CLOSED: TournamentSetup = { hasEvent: false, fees: ENTRY_FEES, state: "soon", coupons: [] };
const days = [{ day: 1, date: "Saturday 9 January", title: "Open age divisions" }, { day: 2, date: "Sunday 10 January", title: "DUPR-rated doubles" }] as const;

export default async function WinterRallyPage({ searchParams }: { searchParams: Promise<{ payment?: string | string[] }> }) {
  const [{ payment }, session, setup] = await Promise.all([searchParams, auth(), getTournamentSetup().catch(() => CLOSED)]);
  const [ready, mine, early] = await Promise.all([isRegistrationReady(setup), session ? myRegistrations(session.user.id) : [], earlyBirdLeft().catch(() => 0)]);
  const seated = setup.hasEvent && mine.some(item => item.status === "paid");
  const passes = session && seated ? await myPasses(session.user.id, SITE_CONFIG.url) : [];
  const notice = typeof payment === "string" && Object.hasOwn(NOTICES, payment) ? NOTICES[payment] : null;
  const closed = setup.state === "closed";
  return <div className="wr">
    {/* Not on the way back from paying, or for someone checking their registration. */}
    {!notice && !mine.length && <BallIntro />}
    <header className="wr-hero">
      <RallyCourt />
      <div className="wr-wrap">
        <p className="wr-host">Rally & Roast Smashdown Open</p>
        <h1><span><b>Winter </b></span><span><b>Rally 2.0</b></span></h1>
        <p className="wr-date">9–10 January 2027</p>
        <p className="wr-place"><Link href={TOURNAMENT.placePath}>{TOURNAMENT.venue}, {TOURNAMENT.sector}</Link></p>
        {/* Back from paying: the result is the first thing on the page. */}
        {notice ? <><p className="wr-notice" role="status">{notice}</p>{mine.length > 0 && <a className="wr-button" href="#mine">See your registration</a>}</>
          : <a className="wr-button" href="#register">{ready ? "Register" : "How to enter"}</a>}
      </div>
    </header>

    <div className="wr-wrap wr-body">
      {mine.length > 0 && <section aria-labelledby="mine"><h2 id="mine">Your registrations</h2>
        <ul className="wr-mine">{mine.map(item => <li key={item.id}>
          <div><strong>{item.name}</strong><p>{item.categories.join(", ")}</p></div>
          {item.status === "paid" ? <p className="wr-paid">{item.amount ? `Paid ${formatInr(item.amount)}` : "Registered"}</p> : ready ? <ResumePayment id={item.id} label={`Pay ${formatInr(item.amount)}`} /> : <p>Not paid</p>}
        </li>)}</ul>
        {seated && <div className="wr-panel wr-passes"><h3>Check-in passes</h3>
          <p>Check in at the desk with the QR on <Link href="/fitness-id">your .fit ID</Link>.{passes.length > 0 && " Send the other players their own pass:"}</p>
          {passes.length > 0 && <ul>{passes.map(pass => <li key={pass.id}><strong>{pass.name}</strong><span><a href={`https://wa.me/?text=${encodeURIComponent(`${pass.name}, here’s your check-in pass for ${TOURNAMENT.name}: ${pass.url}`)}`} target="_blank" rel="noopener noreferrer">Send on WhatsApp</a><a href={pass.url}>Open pass</a></span></li>)}</ul>}
        </div>}</section>}

      <section aria-labelledby="categories"><h2 id="categories">Categories</h2>
        <div className="wr-days">{days.map(({ day, date, title }) => {
          const list = CATEGORIES.filter(category => category.day === day);
          return <div key={day} className="wr-day"><h3><span>{date}</span>{title}</h3>
            <dl>{[...new Set(list.map(category => category.group))].map(group => {
              // The age divisions share one rule, said once; Sunday's categories each have their own.
              const items = list.filter(category => category.group === group);
              return day === 1 ? <div key={group}><dt>{group}</dt>
                <dd className="wr-names">{items.map(category => <span key={category.id}>{category.name}</span>)}</dd></div>
                : <div key={group}><dt>{group}</dt>{items.map(category => <dd key={category.id}><strong>{category.name}</strong><span>{category.rule}</span></dd>)}</div>;
            })}</dl></div>;
        })}</div>
      </section>

      <div className="wr-roll" aria-hidden="true"><i /></div>

      <section className="wr-facts" aria-label="Prizes and prices">
        <div><h2>Prizes</h2><table><thead><tr><td /><th scope="col">Winner</th><th scope="col">Runner-up</th></tr></thead><tbody><tr><th scope="row">Singles</th><td>₹3,000</td><td>₹2,000</td></tr><tr><th scope="row">Doubles</th><td>₹6,000</td><td>₹4,000</td></tr></tbody></table>
          <p>Paid by Rally & Roast. Full prizes need at least 12 teams in the category; a category needs 6–8 teams to run.</p></div>
        <div><h2>Good to know</h2><ul>
          <li>{formatInr(PER_PERSON_FEE)} a person for each event, with unlimited BBQ, veg or non-veg, included. In doubles, whoever registers pays for both players.</li>
          <li>Enter more events, pay less: {MULTI_EVENT_DISCOUNT.slice(2).map((percent, index) => `${index + 2} events ${percent}% off`).join(", ")}{MULTI_EVENT_DISCOUNT.length - 1 === 5 ? " or more" : ""}. Singles and doubles both count.</li>
          <li>Early bird: an extra {EARLY_BIRD.percent}% off for the first {EARLY_BIRD.places} registrations.</li>
          <li>Rally & Roast checks DUPR ratings before play.</li>
          <li>Every player brings their original photo ID.</li>
          <li><strong>No refunds for backing out on the day:</strong> if you or your partner pull out on the day of the tournament, the registration fee isn’t refunded.</li>
        </ul></div>
      </section>

      <section id="register" aria-labelledby="register-title"><h2 id="register-title">Register</h2>
        {ready && early > 0 && <p className="wr-early"><strong>Early bird: extra {EARLY_BIRD.percent}% off</strong> for the first {EARLY_BIRD.places} registrations. {early} {early === 1 ? "place" : "places"} left.</p>}
        {!ready ? <div className="wr-panel"><p>{closed ? "Online registration has closed. Call Rally & Roast to ask about late entries." : "Online registration opens soon. Until then, send your nomination to Rally & Roast."}</p>
          <p className="wr-phones">{TOURNAMENT.phones.map(phone => <a key={phone} href={`tel:+91${phone}`}>{phone.replace(/^(\d{5})/, "$1 ")}</a>)}</p></div>
          : !session ? <div className="wr-panel"><p>Sign in first, so your registration and payment stay on your account.</p>
            <p className="wr-actions"><Link className="wr-button" href={`/login?callbackUrl=${TOURNAMENT_PATH}`}>Sign in</Link><Link className="wr-link" href={`/signup?callbackUrl=${TOURNAMENT_PATH}`}>Create an account</Link></p></div>
          : <RegistrationForm name={session.user.name} fees={setup.fees} codes={setup.hasEvent} earlyBird={early > 0} />}
      </section>
    </div>
  </div>;
}
