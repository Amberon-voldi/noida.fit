import type { Metadata } from "next";
import Link from "next/link";
import { LEGAL_ENTITY_NAME, PRIVACY_CONTACT, TRADING_NAME } from "@/lib/privacy";

export const metadata: Metadata = {
  title: "Delete your Dot fit account",
  description: "How to delete your Dot fit (NOIDA.FIT) account and data, what is deleted and what is kept.",
  alternates: { canonical: "/delete-account" },
};

const link = "font-semibold text-velocity underline hover:text-velocity-glow";
const mailto = `mailto:${PRIVACY_CONTACT}?subject=${encodeURIComponent("Delete my Dot fit account")}`;

export default function DeleteAccountPage() {
  return (
    <div className="min-h-full">
      <header className="public-page-header border-b border-border-subtle px-4 py-4 sm:px-6 sm:py-5 lg:px-8">
        <div className="mx-auto max-w-7xl">
          <h1 className="text-2xl font-bold tracking-tight">Delete your Dot fit account</h1>
        </div>
      </header>

      <article className="mx-auto max-w-4xl px-4 py-12 sm:px-6 sm:py-16 lg:px-8">
        <p className="leading-relaxed text-text-secondary">Dot fit is the mobile app of NOIDA.FIT, run by {LEGAL_ENTITY_NAME}, trading as {TRADING_NAME}. One account works in both the Dot fit app and on noida.fit, so deleting it removes it from both.</p>

        <div className="mt-10 space-y-10 leading-relaxed text-text-secondary">
          <section aria-labelledby="delete-how">
            <h2 id="delete-how" className="text-xl font-bold text-white">How to ask for deletion</h2>
            <ol className="mt-3 list-decimal space-y-2 pl-5">
              <li><strong className="text-white">In the Dot fit app:</strong> open the Account screen, tap <strong className="text-white">Request account deletion</strong>, then <strong className="text-white">Write email</strong>. This opens an email to us with your account&apos;s email address filled in; send it.</li>
              <li><strong className="text-white">Without the app:</strong> email <a className={link} href={mailto}>{PRIVACY_CONTACT}</a> from the email address on your account, with the subject &ldquo;Delete my Dot fit account&rdquo;.</li>
              <li>If you write from a different address, we will ask you to confirm the account is yours before deleting anything. Never send us your password.</li>
              <li>We delete the account within 30 days of confirming it is yours and email you when it is done.</li>
            </ol>
            <p className="mt-3">You can also ask us to delete only some of your data, such as your mobile number or photos, without deleting your account. Send the same email and say what you want removed. You can remove your mobile number yourself at any time in the app&apos;s Account screen or in your account settings on noida.fit.</p>
          </section>

          <section aria-labelledby="delete-what">
            <h2 id="delete-what" className="text-xl font-bold text-white">What we delete</h2>
            <ul className="mt-3 list-disc space-y-2 pl-5">
              <li>your sign-in account (name, email address, password or Google sign-in link);</li>
              <li>your profile: username, display name, city, bio, .fit ID and privacy settings;</li>
              <li>your mobile number and the names and numbers of friends you added to a booking;</li>
              <li>your saved sessions, followed clubs, RSVPs and passes for upcoming sessions;</li>
              <li>your check-in history, streaks, badges and leaderboard entries; and</li>
              <li>photos you uploaded, such as session banners and recap photos.</li>
            </ul>
          </section>

          <section aria-labelledby="delete-kept">
            <h2 id="delete-kept" className="text-xl font-bold text-white">What we keep, and for how long</h2>
            <ul className="mt-3 list-disc space-y-2 pl-5">
              <li><strong className="text-white">Payment records for paid tickets</strong> (amount, date, session and PayU&apos;s transaction reference) are kept for 8 years, as Indian tax and accounting law requires. They are separated from your profile and used only for accounts, tax and refund disputes.</li>
              <li><strong className="text-white">Security and audit logs</strong> that mention your account are kept for up to 1 year, then deleted.</li>
              <li><strong className="text-white">Backups</strong> may hold a copy of your data for up to 30 more days until they are overwritten.</li>
            </ul>
            <p className="mt-3">Deleting your account does not refund paid tickets; see the <Link className={link} href="/refund-policy">Refund Policy</Link>. Card, UPI and bank details are entered on PayU&apos;s pages and are never held by us, so there is nothing of that kind for us to delete.</p>
          </section>

          <section aria-labelledby="delete-more">
            <h2 id="delete-more" className="text-xl font-bold text-white">More information</h2>
            <p className="mt-3">Read the <Link className={link} href="/dot-fit-privacy">Dot fit Privacy Policy</Link> for how the app handles your data. Questions: <a className={link} href={`mailto:${PRIVACY_CONTACT}`}>{PRIVACY_CONTACT}</a>.</p>
          </section>
        </div>
      </article>
    </div>
  );
}
