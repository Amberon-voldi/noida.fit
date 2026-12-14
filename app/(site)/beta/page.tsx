import type { Metadata } from "next";
import Link from "next/link";
import { BETA } from "@/lib/beta";
import { DownloadQr } from "./DownloadQr";

export const metadata: Metadata = {
  title: "Dot fit app beta for Android",
  description: "Try the Dot fit app before everyone else: your .fit ID and check-in QR, posts from your people, run recording and story stickers. Download the Android beta.",
  alternates: { canonical: "/beta" },
};

const STEPS = [
  { title: "Download the APK", body: "Tap the download button on your Android phone. It's one file, about the size of a few photos." },
  { title: "Allow the install", body: "Open the downloaded file. If Android asks, allow your browser to install apps (Settings › Install unknown apps), then go back." },
  { title: "Install and open", body: "Tap Install. If Play Protect warns that it doesn't recognise the app, choose Install anyway: betas aren't on the Play Store yet." },
  { title: "Sign in and explore", body: "Use the same Google account or email as on noida.fit. Your .fit ID, bookings and clubs are already there." },
];

const date = new Date(`${BETA.released}T12:00:00+05:30`).toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric" });
const feedback = `mailto:${BETA.feedbackEmail}?subject=${encodeURIComponent(`Dot fit beta ${BETA.version} feedback`)}&body=${encodeURIComponent("Phone model:\nAndroid version:\n\nWhat happened:\n\nWhat you expected:\n")}`;

export default function BetaPage() {
  return (
    <div className="min-h-full">
      {/* Hero */}
      <section className="relative overflow-hidden border-b border-border-subtle">
        <div aria-hidden className="pointer-events-none absolute inset-0 bg-[radial-gradient(60%_80%_at_20%_0%,rgba(189,238,8,0.18),transparent_60%),radial-gradient(40%_60%_at_90%_10%,rgba(249,115,22,0.12),transparent_60%)]" />
        <div className="relative mx-auto flex max-w-5xl flex-col gap-10 px-4 py-14 sm:px-6 md:flex-row md:items-center md:justify-between lg:px-8 lg:py-20">
          <div className="max-w-xl space-y-6">
            <span className="inline-flex items-center gap-2 rounded-full border border-velocity/40 bg-velocity/10 px-3 py-1 font-mono text-xs uppercase tracking-widest text-velocity">
              <span className="h-1.5 w-1.5 rounded-full bg-velocity" aria-hidden /> Beta · Android
            </span>
            <h1 className="text-4xl font-black tracking-tight text-white sm:text-5xl">Test the Dot fit app before everyone else</h1>
            <p className="text-lg leading-relaxed text-text-secondary">
              Your .fit ID and check-in QR in your pocket, posts from your people, run recording and story stickers.
              Try it early, break it, and tell us what to fix.
            </p>
            <div className="flex flex-wrap items-center gap-3">
              <a href={BETA.url} download className="inline-flex min-h-12 items-center gap-2 rounded-full bg-velocity px-6 font-bold text-[#0b0f05] transition-transform hover:scale-[1.02] active:scale-[0.98]">
                <svg aria-hidden width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M12 3v12m0 0-5-5m5 5 5-5M5 21h14" /></svg>
                Download for Android
              </a>
              <a href="#install" className="inline-flex min-h-12 items-center rounded-full border border-border-subtle px-5 text-sm font-semibold text-white hover:bg-surface-hover">How to install</a>
            </div>
            <p className="font-mono text-xs text-text-secondary">
              Version {BETA.version} · {date}{BETA.sizeMb ? ` · ${BETA.sizeMb} MB` : ""} · {BETA.minAndroid} or newer
            </p>
          </div>
          <DownloadQr url="https://noida.fit/beta" />
        </div>
      </section>

      <div className="mx-auto max-w-5xl space-y-16 px-4 py-14 sm:px-6 lg:px-8">
        {/* What's in it */}
        <section aria-labelledby="new-heading" className="grid gap-8 md:grid-cols-2">
          <div>
            <h2 id="new-heading" className="mb-5 text-2xl font-bold text-white">What’s in this beta</h2>
            <ul className="space-y-3">
              {BETA.whatsNew.map(item => <li key={item} className="flex gap-3 text-text-secondary"><span aria-hidden className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-velocity" />{item}</li>)}
            </ul>
          </div>
          <div className="rounded-2xl border border-border-subtle bg-surface p-6">
            <h2 className="mb-4 text-lg font-bold text-white">Please try</h2>
            <ol className="space-y-3">
              {BETA.pleaseTry.map((item, index) => <li key={item} className="flex gap-3 text-sm text-text-secondary">
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-surface-elevated font-mono text-xs text-velocity">{index + 1}</span>{item}
              </li>)}
            </ol>
          </div>
        </section>

        {/* Install */}
        <section id="install" aria-labelledby="install-heading" className="scroll-mt-24">
          <h2 id="install-heading" className="mb-6 text-2xl font-bold text-white">How to install</h2>
          <ol className="grid gap-4 sm:grid-cols-2">
            {STEPS.map((step, index) => <li key={step.title} className="rounded-2xl border border-border-subtle bg-surface p-5">
              <p className="mb-2 font-mono text-xs uppercase tracking-widest text-velocity">Step {index + 1}</p>
              <h3 className="mb-1.5 font-bold text-white">{step.title}</h3>
              <p className="text-sm leading-relaxed text-text-secondary">{step.body}</p>
            </li>)}
          </ol>
          <p className="mt-4 text-sm text-text-secondary">
            Already have the beta? You don’t need to reinstall for most updates: the app updates itself when you open it.
            For a new version, install the new file over the old one; your runs and posts stay.
          </p>
        </section>

        {/* Feedback + known issues */}
        <section className="grid gap-6 md:grid-cols-2">
          <div className="rounded-2xl border border-velocity/30 bg-velocity/5 p-6">
            <h2 className="mb-2 text-lg font-bold text-white">Found a bug? Have an idea?</h2>
            <p className="mb-5 text-sm leading-relaxed text-text-secondary">Tell us what happened, on which phone. A screenshot helps a lot. Every report is read.</p>
            <a href={feedback} className="inline-flex min-h-11 items-center rounded-full bg-velocity px-5 text-sm font-bold text-[#0b0f05]">Send feedback</a>
          </div>
          <div className="rounded-2xl border border-border-subtle bg-surface p-6">
            <h2 className="mb-3 text-lg font-bold text-white">Known issues</h2>
            <ul className="space-y-2">
              {BETA.knownIssues.map(item => <li key={item} className="flex gap-3 text-sm text-text-secondary"><span aria-hidden className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-energy" />{item}</li>)}
            </ul>
          </div>
        </section>

        {/* Trust */}
        <section aria-labelledby="safe-heading" className="border-t border-border-subtle pt-10">
          <h2 id="safe-heading" className="mb-3 text-lg font-bold text-white">Is it safe?</h2>
          <p className="max-w-3xl text-sm leading-relaxed text-text-secondary">
            The beta is built by the NOIDA.FIT team and downloaded straight from our public GitHub releases. It asks only for what it uses:
            location while you record, the camera for check-in, and photos when you post. See <Link href="/dot-fit-privacy" className="text-velocity underline-offset-4 hover:underline">app privacy</Link>,
            and you can <Link href="/delete-account" className="text-velocity underline-offset-4 hover:underline">delete your account</Link> any time.
          </p>
          {BETA.sha256 ? <p className="mt-3 break-all font-mono text-xs text-text-secondary">SHA-256: {BETA.sha256}</p> : null}
        </section>
      </div>
    </div>
  );
}
