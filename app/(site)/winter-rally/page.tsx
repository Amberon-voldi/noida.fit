import type { Metadata } from "next";
import Link from "next/link";
import { auth } from "@/lib/auth";
import { BallIntro } from "@/components/tournament/BallIntro";
import { RallyCourt } from "@/components/tournament/RallyCourt";
import { RegistrationForm } from "@/components/tournament/RegistrationForm";
import { ResumePayment } from "@/components/tournament/ResumePayment";
import { formatInr } from "@/lib/pricing";
import { isRegistrationReady, myRegistrations } from "@/lib/tournament/service";
import { BBQ_PRICE, CATEGORIES, ENTRY_FEES, registrationState, TOURNAMENT, TOURNAMENT_PATH } from "@/lib/tournament/winter-rally";
import "./winter-rally.css";

const description = "Pickleball at Rally & Roast, Sector 141, Noida, on 9–10 January 2027: age divisions, open and DUPR doubles, and a new junior pair category.";
export const metadata: Metadata = {
  title: `${TOURNAMENT.name}: pickleball at Rally & Roast`, description, alternates: { canonical: TOURNAMENT_PATH },
  openGraph: { title: `${TOURNAMENT.name} · 9–10 January`, description, url: TOURNAMENT_PATH, images: [{ url: "/opengraph-image", width: 1200, height: 630 }] },
};

const NOTICES: Record<string, string> = {
  paid: "Payment received. You’re registered, and a confirmation email is on its way.",
  failed: "The payment didn’t go through. Your details are saved, so you can try again below.",
  pending: "Your bank is still confirming this payment. Check back here before paying again.",
  refund: "We received a payment we couldn’t match to your registration. Please contact us and we’ll sort it out.",
};
const days = [{ day: 1, date: "Saturday 9 January", title: "Age divisions" }, { day: 2, date: "Sunday 10 January", title: "Open + DUPR" }] as const;

export default async function WinterRallyPage({ searchParams }: { searchParams: Promise<{ payment?: string | string[] }> }) {
  const [{ payment }, session, ready] = await Promise.all([searchParams, auth(), isRegistrationReady()]);
  const mine = session ? await myRegistrations(session.user.id) : [];
  const notice = typeof payment === "string" && Object.hasOwn(NOTICES, payment) ? NOTICES[payment] : null;
  const closed = registrationState() === "closed";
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
        <a className="wr-button" href="#register">{ready ? "Register" : "How to enter"}</a>
      </div>
    </header>

    <div className="wr-wrap wr-body">
      {notice && <p className="wr-notice" role="status">{notice}</p>}
      {mine.length > 0 && <section aria-labelledby="mine"><h2 id="mine">Your registrations</h2>
        <ul className="wr-mine">{mine.map(item => <li key={item.id}>
          <div><strong>{item.name}</strong><p>{item.categories.join(", ")}</p></div>
          {item.status === "paid" ? <p className="wr-paid">Paid {formatInr(item.amount)}</p> : ready ? <ResumePayment id={item.id} label={`Pay ${formatInr(item.amount)}`} /> : <p>Not paid</p>}
        </li>)}</ul></section>}

      <section aria-labelledby="categories"><h2 id="categories">Categories</h2>
        <div className="wr-days">{days.map(({ day, date, title }) => {
          const list = CATEGORIES.filter(category => category.day === day);
          return <div key={day} className="wr-day"><h3><span>{date}</span>{title}</h3>
            <dl>{[...new Set(list.map(category => category.group))].map(group => <div key={group}><dt>{group}</dt>
              {list.filter(category => category.group === group).map(category => <dd key={category.id}><strong>{category.name}</strong><span>{category.rule}</span></dd>)}
            </div>)}</dl></div>;
        })}</div>
      </section>

      <div className="wr-roll" aria-hidden="true"><i /></div>

      <section className="wr-facts" aria-label="Prizes and prices">
        <div><h2>Prizes</h2><table><thead><tr><td /><th scope="col">Winner</th><th scope="col">Runner-up</th></tr></thead><tbody><tr><th scope="row">Singles</th><td>₹3,000</td><td>₹2,000</td></tr><tr><th scope="row">Doubles</th><td>₹6,000</td><td>₹4,000</td></tr></tbody></table>
          <p>Paid by Rally & Roast. Full prizes need at least 12 teams in the category; a category needs 6–8 teams to run.</p></div>
        <div><h2>Good to know</h2><ul>
          <li>Unlimited BBQ, veg or non-veg, is {formatInr(BBQ_PRICE)} per person, per event.</li>
          <li>Enter two categories for 10% off your entry fees, or three or more for 20% off. BBQ isn’t discounted.</li>
          <li>Rally & Roast checks DUPR ratings before play.</li>
          <li>Every player brings their original photo ID.</li>
        </ul></div>
      </section>

      <section id="register" aria-labelledby="register-title"><h2 id="register-title">Register</h2>
        {!ready ? <div className="wr-panel"><p>{closed ? "Online registration has closed. Call Rally & Roast to ask about late entries." : "Online registration opens soon. Until then, send your nomination to Rally & Roast."}</p>
          <p className="wr-phones">{TOURNAMENT.phones.map(phone => <a key={phone} href={`tel:+91${phone}`}>{phone.replace(/^(\d{5})/, "$1 ")}</a>)}</p></div>
          : !session ? <div className="wr-panel"><p>Sign in first, so your registration and payment stay on your account.</p>
            <p className="wr-actions"><Link className="wr-button" href={`/login?callbackUrl=${TOURNAMENT_PATH}`}>Sign in</Link><Link className="wr-link" href={`/signup?callbackUrl=${TOURNAMENT_PATH}`}>Create an account</Link></p></div>
          : <RegistrationForm name={session.user.name} fees={ENTRY_FEES} />}
      </section>
    </div>
  </div>;
}
