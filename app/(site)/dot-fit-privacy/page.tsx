import type { Metadata } from "next";
import Link from "next/link";
import {
  DATA_STORAGE_REGION,
  LEGAL_ENTITY_DESCRIPTION,
  LEGAL_ENTITY_NAME,
  LEGAL_PHONE,
  PRIVACY_CONTACT,
  REGISTERED_ADDRESS,
  TRADING_NAME,
} from "@/lib/privacy";

const DOT_FIT_PRIVACY_EFFECTIVE_DATE = "8 December 2026";

export const metadata: Metadata = {
  title: "Dot fit Privacy Policy",
  description: "How the Dot fit mobile app for Android and iOS collects, uses and protects your data.",
  alternates: { canonical: "/dot-fit-privacy" },
};

const link = "font-semibold text-velocity underline hover:text-velocity-glow";

export default function DotFitPrivacyPage() {
  return (
    <div className="min-h-full">
      <header className="public-page-header border-b border-border-subtle px-4 py-4 sm:px-6 sm:py-5 lg:px-8">
        <div className="mx-auto max-w-7xl">
          <h1 className="text-2xl font-bold tracking-tight">Dot fit Privacy Policy</h1>
        </div>
      </header>

      <article className="mx-auto max-w-4xl px-4 py-12 sm:px-6 sm:py-16 lg:px-8">
        <p className="text-sm text-text-secondary">Effective date: {DOT_FIT_PRIVACY_EFFECTIVE_DATE}</p>
        <div className="mt-10 space-y-10 leading-relaxed text-text-secondary">
          <section aria-labelledby="app-who">
            <h2 id="app-who" className="text-xl font-bold text-white">1. Who we are</h2>
            <p className="mt-3">Dot fit is the mobile app of NOIDA.FIT for Android and iOS (app ID dotfit.matiumtech.com). It is operated by {LEGAL_ENTITY_NAME}, {LEGAL_ENTITY_DESCRIPTION}, trading as {TRADING_NAME}, {REGISTERED_ADDRESS}. In this policy, we, us and our mean {LEGAL_ENTITY_NAME}; you means anyone who uses the Dot fit app.</p>
            <p className="mt-3">Dot fit uses the same accounts, tickets and check-ins as the noida.fit website. This policy covers the app. The <Link className={link} href="/privacy">NOIDA.FIT Privacy Policy</Link> covers the website, and both describe the same account data. Privacy questions: <a className={link} href={`mailto:${PRIVACY_CONTACT}`}>{PRIVACY_CONTACT}</a>.</p>
          </section>

          <section aria-labelledby="app-age">
            <h2 id="app-age" className="text-xl font-bold text-white">2. Who can use Dot fit</h2>
            <p className="mt-3">Dot fit is for people who are 18 or older. We do not knowingly collect data from anyone under 18. If you believe a child has an account, contact <a className={link} href={`mailto:${PRIVACY_CONTACT}`}>{PRIVACY_CONTACT}</a> and we will delete it.</p>
          </section>

          <section aria-labelledby="app-collect">
            <h2 id="app-collect" className="text-xl font-bold text-white">3. What the app collects</h2>
            <ul className="mt-3 list-disc space-y-2 pl-5">
              <li><strong className="text-white">Account:</strong> your name, email address and password when you sign up with email, or your name, email address and Google account identifier when you continue with Google. Passwords are handled by our account provider, Appwrite, and are never shown to us.</li>
              <li><strong className="text-white">Profile:</strong> username, display name, city, optional bio, your .fit ID, member-since date and your privacy settings.</li>
              <li><strong className="text-white">Mobile number:</strong> the number you give when booking or at checkout, which PayU requires for paid tickets. You can change or remove it in the app&apos;s Account screen.</li>
              <li><strong className="text-white">Friends you bring:</strong> when you book spots for friends, the name and mobile number you enter for each friend, used to issue their pass and let the organizer reach them about that session.</li>
              <li><strong className="text-white">Activity in the app:</strong> sessions you save, clubs you follow, RSVPs, tickets, gift links you claim, and check-ins recorded by an organizer, plus the streaks, badges, passport and leaderboard totals built from them.</li>
              <li><strong className="text-white">Ticket payments:</strong> the ticket price, payment status and PayU&apos;s transaction reference. You pay on PayU&apos;s own pages, opened in an in-app browser; we never see or store card, UPI or bank details.</li>
              <li><strong className="text-white">Photos (organizers only, optional):</strong> if you organize a club, photos you choose from your gallery or take with the camera for a session banner or recap. They are uploaded and shown on that session&apos;s page.</li>
            </ul>
            <p className="mt-3">Dot fit does not collect your location, contacts, call logs, SMS, health or fitness sensor data, or advertising identifiers. It contains no ads and no third-party analytics, advertising or crash-reporting tools.</p>
          </section>

          <section aria-labelledby="app-permissions">
            <h2 id="app-permissions" className="text-xl font-bold text-white">4. Device permissions</h2>
            <ul className="mt-3 list-disc space-y-2 pl-5">
              <li><strong className="text-white">Camera:</strong> used by organizers to scan members&apos; .fit ID and guest pass QR codes at check-in, and to take a banner or recap photo. Scanning happens on your device; camera frames are not stored or sent to us. Only a photo you choose to upload leaves your device.</li>
              <li><strong className="text-white">Photos:</strong> used only when you pick a banner or recap photo. The app receives just the photo you select, not your gallery.</li>
            </ul>
            <p className="mt-3">Both are asked for only when you use those features, and you can turn them off in your phone&apos;s settings at any time. The app does not use the microphone.</p>
          </section>

          <section aria-labelledby="app-device">
            <h2 id="app-device" className="text-xl font-bold text-white">5. What stays on your device</h2>
            <p className="mt-3">To keep you signed in, the app stores a session key in your phone&apos;s secure storage (Android Keystore or iOS Keychain). It also keeps the last loaded list of sessions, clubs and places so Explore works offline. Signing out removes the session key; uninstalling the app removes everything it stored.</p>
          </section>

          <section aria-labelledby="app-use">
            <h2 id="app-use" className="text-xl font-bold text-white">6. Why we use your data</h2>
            <ul className="mt-3 list-disc space-y-2 pl-5">
              <li>to create, sign in to and secure your account;</li>
              <li>to show sessions, clubs and places and let you save, follow and RSVP;</li>
              <li>to sell tickets through PayU, issue passes for you and your friends, and handle refunds;</li>
              <li>to check you in and build your .fit ID, streaks, badges and passport;</li>
              <li>to let organizers run their sessions: guest lists, check-in and session pages; and</li>
              <li>to answer your messages and requests.</li>
            </ul>
            <p className="mt-3">We do not sell your data and do not share it with advertisers or data brokers.</p>
          </section>

          <section aria-labelledby="app-sharing">
            <h2 id="app-sharing" className="text-xl font-bold text-white">7. Who can see your data</h2>
            <ul className="mt-3 list-disc space-y-2 pl-5">
              <li><strong className="text-white">Other members:</strong> your profile is private by default. If you make it public, others see your display name, username, city, bio, .fit ID and member-since date. Your first name and last initial appear on events you are going to and on leaderboards only if you switch those settings on.</li>
              <li><strong className="text-white">Organizers:</strong> the organizer of a session you book sees what they need to run it: your display name, your booking and check-in status, and, for friends you bring or guests, the name and mobile number given for that spot. Organizers may use it only for that session.</li>
              <li><strong className="text-white">Service providers:</strong> Appwrite (accounts and database, data stored in {DATA_STORAGE_REGION}), Amazon Web Services (hosting), PayU (payments) and Google (only if you choose Continue with Google). They process data only to run the service for us.</li>
              <li><strong className="text-white">The law:</strong> we may disclose data if Indian law or a valid legal order requires it.</li>
            </ul>
            <p className="mt-3">Your email address, mobile number, saved sessions and payment details are never shown on your public profile.</p>
          </section>

          <section aria-labelledby="app-security">
            <h2 id="app-security" className="text-xl font-bold text-white">8. Security</h2>
            <p className="mt-3">All data between the app and our servers is encrypted in transit over HTTPS. The session key is kept in the phone&apos;s secure storage, and our servers check that each request comes from the account it affects. No system is risk-free; if a breach affects you, we will tell you and the authorities as the law requires.</p>
          </section>

          <section aria-labelledby="app-retention">
            <h2 id="app-retention" className="text-xl font-bold text-white">9. How long we keep data, and deleting your account</h2>
            <p className="mt-3">We keep your account data while your account is open. You can ask us to delete your account, or only some of your data, from the app (Account → Request account deletion) or by emailing <a className={link} href={`mailto:${PRIVACY_CONTACT}`}>{PRIVACY_CONTACT}</a>. We delete it within 30 days of confirming the account is yours. Payment records for paid tickets are kept for 8 years as Indian tax law requires, security logs for up to 1 year, and backups for up to 30 days. See <Link className={link} href="/delete-account">Delete your Dot fit account</Link> for the full details.</p>
          </section>

          <section aria-labelledby="app-rights">
            <h2 id="app-rights" className="text-xl font-bold text-white">10. Your rights</h2>
            <p className="mt-3">Under the Digital Personal Data Protection Act, 2023 and other applicable law, you can ask for a summary of the data we hold about you, ask us to correct or delete it, withdraw consent, nominate someone to act for you, and complain. Email <a className={link} href={`mailto:${PRIVACY_CONTACT}`}>{PRIVACY_CONTACT}</a> from the address on your account. If we do not resolve your complaint, you may complain to the Data Protection Board of India.</p>
          </section>

          <section aria-labelledby="app-changes">
            <h2 id="app-changes" className="text-xl font-bold text-white">11. Changes</h2>
            <p className="mt-3">If the app starts collecting new kinds of data or uses data in a new way, we will update this policy and its effective date before the change, and ask for your consent where the law requires it.</p>
          </section>

          <section aria-labelledby="app-contact">
            <h2 id="app-contact" className="text-xl font-bold text-white">12. Contact</h2>
            <p className="mt-3">{LEGAL_ENTITY_NAME}, trading as {TRADING_NAME}, {REGISTERED_ADDRESS}; <a className={link} href={`mailto:${PRIVACY_CONTACT}`}>{PRIVACY_CONTACT}</a>; <a className={link} href={`tel:+91${LEGAL_PHONE}`}>+91 {LEGAL_PHONE}</a>. This policy is governed by the laws of India.</p>
          </section>
        </div>
      </article>
    </div>
  );
}
