import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "For Organizers",
  description:
    "Register your Noida fitness club on NOIDA.FIT, post sessions, take RSVPs or sell tickets, and run check-in on the day.",
  alternates: { canonical: "/for-organizers" },
};

const STEPS = [
  {
    number: "01",
    title: "Register your club",
    description:
      "Sign in and tell us your club’s name, activity, where you meet and how people can reach you. It takes a couple of minutes.",
  },
  {
    number: "02",
    title: "Draft your sessions",
    description:
      "Set the date, venue, spots and price for each session while the NOIDA.FIT team reviews your club. Free sessions take RSVPs; paid ones sell tickets.",
  },
  {
    number: "03",
    title: "Go live and check people in",
    description:
      "Once your club is approved, publish your sessions. On the day, scan guests in from the organizer workspace and see who came.",
  },
];

const FAQS = [
  {
    q: "Is listing on NOIDA.FIT free?",
    a: "Registering a club and posting sessions is free. Organizers set their session fee. Paid sessions sell tickets on NOIDA.FIT, paid online through PayU, and free sessions take RSVPs.",
  },
  {
    q: "What kind of communities can register?",
    a: "Any outdoor or community-based fitness group in Noida or Greater Noida — running clubs, cycling crews, calisthenics groups, sports teams, yoga circles, and more.",
  },
  {
    q: "Why is my club “in review”?",
    a: "The NOIDA.FIT team checks every new club before it appears publicly. You can draft sessions in the meantime; you can publish them as soon as the club is approved.",
  },
  {
    q: "How do I get a Verified badge?",
    a: "Registering does not grant verification. Only a community the team explicitly marks verified has that status.",
  },
  {
    q: "My venue isn’t in the list. What do I do?",
    a: "Email hello@noida.fit with the venue’s name and address and we’ll add it, then pick it when you post your session.",
  },
];

export default function ForOrganizersPage() {
  return (
    <div className="min-h-full">
      <header className="public-page-header border-b border-border-subtle">
        <div className="mx-auto max-w-7xl px-4 py-4 sm:px-6 sm:py-5 lg:px-8">
          <div className="max-w-3xl">
            <h1 className="text-2xl font-bold tracking-tight">For organizers</h1>
            <div className="mt-3 flex flex-col gap-3 sm:flex-row">
              <Link
                href="/organizer/clubs/new"
                id="organizer-submit-cta"
                className="button-primary"
              >
                Register your club
              </Link>
              <Link href="/organizer" className="button-secondary">
                Organizer workspace
              </Link>
              <a
                href="#faq"
                className="button-secondary"
              >
                Read FAQ
              </a>
            </div>
          </div>
        </div>
      </header>

      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 py-16 space-y-20">
        <p className="max-w-3xl text-sm leading-relaxed text-text-secondary">New clubs are reviewed by the NOIDA.FIT team before they go public. Sample listings are not partnerships or confirmed sessions.</p>
        {/* How It Works */}
        <section aria-labelledby="how-it-works-heading">
          <h2
            id="how-it-works-heading"
            className="text-2xl font-extrabold text-white tracking-tight mb-10"
            style={{ letterSpacing: "-0.025em" }}
          >
            How it works
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-8">
            {STEPS.map((step) => (
              <div key={step.number} className="flex flex-col gap-4">
                <div className="h-12 w-12 rounded-xl bg-velocity/10 border border-velocity flex items-center justify-center">
                  <span className="font-mono text-sm font-bold text-velocity">{step.number}</span>
                </div>
                <h3 className="text-lg font-bold text-white">{step.title}</h3>
                <p className="text-text-secondary leading-relaxed">{step.description}</p>
              </div>
            ))}
          </div>
        </section>

        {/* What you get */}
        <section aria-labelledby="benefits-heading">
          <h2
            id="benefits-heading"
            className="text-2xl font-extrabold text-white tracking-tight mb-10"
            style={{ letterSpacing: "-0.025em" }}
          >
            What you get
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
            {[
              {
                emoji: "📄",
                title: "Dedicated Community Page",
                desc: "Full profile with your schedule, captains, about section, and upcoming events.",
              },
              {
                emoji: "🔍",
                title: "Organic Discovery",
                desc: "Published listings appear in directory search and activity pages with shareable links.",
              },
              {
                emoji: "✓",
                title: "Clear first-visit details",
                desc: "Share the pace, equipment, access rules and costs a newcomer needs to know.",
              },
              {
                emoji: "📅",
                title: "Events Listing",
                desc: "Published sessions can be found by activity, date and sector. Homepage placement is not guaranteed.",
              },
            ].map((benefit) => (
              <div
                key={benefit.title}
                className="rounded-xl border border-border-subtle bg-surface p-6 flex gap-4"
              >
                <span className="text-2xl flex-shrink-0" aria-hidden="true">{benefit.emoji}</span>
                <div>
                  <h3 className="text-base font-bold text-white">{benefit.title}</h3>
                  <p className="mt-1 text-sm text-text-secondary leading-relaxed">{benefit.desc}</p>
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* FAQ */}
        <section id="faq" aria-labelledby="faq-heading">
          <h2
            id="faq-heading"
            className="text-2xl font-extrabold text-white tracking-tight mb-10"
            style={{ letterSpacing: "-0.025em" }}
          >
            Frequently Asked Questions
          </h2>
          <div className="max-w-3xl divide-y divide-border-subtle rounded-xl border border-border-subtle bg-surface overflow-hidden">
            {FAQS.map((faq, i) => (
              <details key={i} className="group px-6 py-5">
                <summary className="flex cursor-pointer items-center justify-between gap-4 text-base font-semibold text-white list-none">
                  {faq.q}
                  <svg
                    className="h-5 w-5 flex-shrink-0 text-text-muted group-open:rotate-180 transition-transform"
                    fill="none"
                    viewBox="0 0 24 24"
                    stroke="currentColor"
                    strokeWidth={2}
                    aria-hidden="true"
                  >
                    <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
                  </svg>
                </summary>
                <p className="mt-3 text-sm text-text-secondary leading-relaxed">{faq.a}</p>
              </details>
            ))}
          </div>
        </section>

        {/* CTA */}
        <div className="text-center">
          <p className="text-2xl font-bold text-white mb-4">Ready to reach Noida fitness seekers?</p>
          <p className="text-text-secondary mb-8">Register your club and start drafting sessions today.</p>
          <Link
            href="/organizer/clubs/new"
            className="inline-flex items-center gap-2 rounded-lg bg-velocity px-8 py-3.5 text-base font-bold text-slate-950 hover:bg-velocity-glow transition-colors"
          >
            Register your club
          </Link>
          <p className="mt-6 text-sm text-text-secondary">Already an organizer? <Link href="/organizer" className="inline-flex min-h-11 items-center font-semibold text-velocity">Open your workspace →</Link> · Questions? <a href="mailto:hello@noida.fit" className="font-semibold text-velocity">hello@noida.fit</a></p>
        </div>
      </div>
    </div>
  );
}
