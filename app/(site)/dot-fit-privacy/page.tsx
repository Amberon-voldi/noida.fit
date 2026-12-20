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

const DOT_FIT_PRIVACY_EFFECTIVE_DATE = "21 December 2026";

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
              <li><strong className="text-white">Profile:</strong> username, display name, city, optional bio, profile photo and banner, your .fit ID, member-since date and your privacy settings.</li>
              <li><strong className="text-white">Location data:</strong> see section 4. In short, precise location only while you record an activity, and the route of that activity once you save it.</li>
              <li><strong className="text-white">Fitness and activity data:</strong> for each run, walk or ride you record: the route, distance, duration, moving time, pace or speed, elevation gain, split times and, if you allow physical activity access, the step count and cadence from your phone&apos;s own step counter. Also the session you recorded it at, if you link it to one.</li>
              <li><strong className="text-white">Posts and social activity:</strong> posts you share, with their text and photos, comments, kudos, the people and clubs you follow, and your follow requests.</li>
              <li><strong className="text-white">Moments:</strong> the note, photo and voice note of each moment you drop, the spot where you dropped it (precise location), the venue it was near, who you shared it with, and which members viewed it.</li>
              <li><strong className="text-white">Mobile number:</strong> the number you give when booking or at checkout, which PayU requires for paid tickets. You can change or remove it in the app&apos;s Account screen.</li>
              <li><strong className="text-white">Friends you bring:</strong> when you book spots for friends, the name and mobile number you enter for each friend, used to issue their pass and let the organizer reach them about that session.</li>
              <li><strong className="text-white">Sessions and check-ins:</strong> sessions you save, clubs you follow, RSVPs, tickets, gift links you claim, and check-ins recorded by an organizer, plus the streaks, badges, passport and leaderboard totals built from them and from your recorded activities.</li>
              <li><strong className="text-white">Ticket payments:</strong> the ticket price, payment status and PayU&apos;s transaction reference. You pay on PayU&apos;s own pages, opened in an in-app browser; we never see or store card, UPI or bank details.</li>
              <li><strong className="text-white">Notifications:</strong> if you allow notifications, a push token for your phone, so we can send reminders and updates you have switched on.</li>
              <li><strong className="text-white">Photos you upload:</strong> photos you choose for your profile, banner, posts or, as an organizer, a session banner or recap. They are stored with our hosting provider and shown where you post them.</li>
            </ul>
            <p className="mt-3">Dot fit does not collect your contacts, call logs, SMS or advertising identifiers. It contains no ads and no third-party analytics or advertising tools.</p>
          </section>

          <section aria-labelledby="app-location">
            <h2 id="app-location" className="text-xl font-bold text-white">4. Location data</h2>
            <ul className="mt-3 list-disc space-y-2 pl-5">
              <li><strong className="text-white">While you record an activity:</strong> when you tap Start to record a run, walk or ride, the app collects your precise location (GPS) about once a second to draw your route and measure distance and pace. If you allow location &ldquo;all the time&rdquo;, it keeps collecting it while the screen is off or you use another app, for that recording only, and shows a notification the whole time. Location collection stops as soon as you finish or discard the recording. The app does not collect location in the background at any other time.</li>
              <li><strong className="text-white">When you save an activity:</strong> its route (the recorded points with their times and altitude) is uploaded to your account, so you can see it on your other devices and so it appears to others as you choose: everyone, only your followers, or only you. Privacy zones you set (for example around your home) cut the part of your routes inside them out of what others see.</li>
              <li><strong className="text-white">When you drop a moment:</strong> the app takes a fresh GPS fix so the moment is pinned where you are standing, and uploads that spot with the moment. It refuses mock locations and fixes that aren&apos;t precise enough.</li>
              <li><strong className="text-white">On your device only:</strong> your position on Explore&apos;s map and finding whether you are at a venue are worked out on your phone and not sent to us.</li>
            </ul>
            <p className="mt-3">We use location data only to record and show your activities and the features above. We do not use it for advertising, do not sell it, and do not share it with anyone except the hosting providers in section 8. You can turn location off in your phone&apos;s settings at any time; you then cannot record activities with a route.</p>
          </section>

          <section aria-labelledby="app-permissions">
            <h2 id="app-permissions" className="text-xl font-bold text-white">5. Device permissions</h2>
            <p className="mt-3">Before Android asks for location or physical activity access, the app shows a screen explaining what each is for. Each permission is asked for only when you use the feature, and you can turn any of them off in your phone&apos;s settings at any time.</p>
            <ul className="mt-3 list-disc space-y-2 pl-5">
              <li><strong className="text-white">Location (while using the app, and optionally all the time):</strong> to record activities, as described in section 4.</li>
              <li><strong className="text-white">Physical activity:</strong> to read your phone&apos;s step counter during a recording. Optional.</li>
              <li><strong className="text-white">Camera:</strong> to scan .fit ID and guest pass QR codes at check-in (organizers), and to take a photo for a post, a moment or a session. Scanning happens on your device; camera frames are not stored or sent.</li>
              <li><strong className="text-white">Photos:</strong> when you pick a photo for your profile, a post or a session, the app receives only the photo you select, not your gallery.</li>
              <li><strong className="text-white">Microphone:</strong> only while you record a voice note for a moment. The recording is uploaded with the moment when you drop it.</li>
              <li><strong className="text-white">Notifications:</strong> to send reminders and updates you have switched on.</li>
            </ul>
          </section>

          <section aria-labelledby="app-device">
            <h2 id="app-device" className="text-xl font-bold text-white">6. What stays on your device</h2>
            <p className="mt-3">To keep you signed in, the app stores a session key in your phone&apos;s secure storage (Android Keystore or iOS Keychain). It also keeps the last loaded list of sessions, clubs and places so Explore works offline, map areas you download, and recorded activities until they are uploaded.</p>
            <p className="mt-3"><strong className="text-white">Moments</strong> (notes, photos and voice notes you pin on the map where you stand) are kept on your phone and uploaded to your account when you drop them, so the people you share them with can see them and you keep them on your other devices. Moments you dropped before 21 December 2026 were promised to stay on your phone: they are never uploaded.</p>
            <p className="mt-3">Maps are drawn from OpenFreeMap&apos;s map tiles. To show a map, the app requests the tiles for the area on screen from OpenFreeMap; these requests contain no account details, and your recorded routes are never sent to them.</p>
          </section>

          <section aria-labelledby="app-use">
            <h2 id="app-use" className="text-xl font-bold text-white">7. Why we use your data</h2>
            <ul className="mt-3 list-disc space-y-2 pl-5">
              <li>to create, sign in to and secure your account;</li>
              <li>to record, save and show your activities, and build your weekly recap, streaks, badges, passport and leaderboard totals;</li>
              <li>to show sessions, clubs and places and let you save, follow and RSVP;</li>
              <li>to show your posts and activities to the people you choose, and theirs to you;</li>
              <li>to sell tickets through PayU, issue passes for you and your friends, and handle refunds;</li>
              <li>to check you in at sessions;</li>
              <li>to let organizers run their sessions: guest lists, check-in and session pages;</li>
              <li>to send notifications you have switched on; and</li>
              <li>to answer your messages and requests.</li>
            </ul>
            <p className="mt-3">We do not sell your data and do not share it with advertisers or data brokers.</p>
          </section>

          <section aria-labelledby="app-sharing">
            <h2 id="app-sharing" className="text-xl font-bold text-white">8. Who can see your data</h2>
            <ul className="mt-3 list-disc space-y-2 pl-5">
              <li><strong className="text-white">Your activities and posts:</strong> each activity is shown to everyone, only your followers, or only you, as you choose for it (your default is in Settings). Others see its route without the parts inside your privacy zones, and its distance, time, pace and steps. Posts are shown to the audience you pick.</li>
              <li><strong className="text-white">Your moments:</strong> each moment is shown for a week, with its photo, voice note, note, the spot and the venue, to members whose follow request you accepted. If your profile is public, every signed-in member can also see it, on the map where you dropped it and from your profile. After a week only you see it. The spot is left out for others, and the moment isn&apos;t put on the map, when it falls inside one of your privacy zones. You see which members viewed your moments; they don&apos;t see who else did.</li>
              <li><strong className="text-white">Other members:</strong> every follow is a request that you accept or ignore. Signed-in members can find you by name, username or .fit ID, or by scanning the QR on your .fit card, and see your display name, username, photo and .fit ID, so they can ask to follow you, even when your profile is private. Your profile is private by default. If you make it public, others also see your city, bio and member-since date. Your first name and last initial appear on events you are going to and on leaderboards only if you switch those settings on.</li>
              <li><strong className="text-white">Organizers:</strong> the organizer of a session you book sees what they need to run it: your display name, your booking and check-in status, and, for friends you bring or guests, the name and mobile number given for that spot. Organizers may use it only for that session.</li>
              <li><strong className="text-white">Service providers:</strong> Appwrite (accounts and database, data stored in {DATA_STORAGE_REGION}), Amazon Web Services (hosting and uploaded photos), PayU (payments), Expo and Google Firebase Cloud Messaging (delivering push notifications), OpenFreeMap (map tiles, as in section 6) and Google (only if you choose Continue with Google). They process data only to run the service for us.</li>
              <li><strong className="text-white">The law:</strong> we may disclose data if Indian law or a valid legal order requires it.</li>
            </ul>
            <p className="mt-3">Your email address, mobile number, saved sessions and payment details are never shown on your public profile.</p>
          </section>

          <section aria-labelledby="app-security">
            <h2 id="app-security" className="text-xl font-bold text-white">9. Security</h2>
            <p className="mt-3">All data between the app and our servers is encrypted in transit over HTTPS. The session key is kept in the phone&apos;s secure storage, and our servers check that each request comes from the account it affects. No system is risk-free; if a breach affects you, we will tell you and the authorities as the law requires.</p>
          </section>

          <section aria-labelledby="app-retention">
            <h2 id="app-retention" className="text-xl font-bold text-white">10. How long we keep data, and deleting your account</h2>
            <p className="mt-3">We keep your account data, including your activities and their routes, while your account is open. You can delete any of your posts and moments in the app (a moment&apos;s photo, voice note and views go with it), and set any activity to only you. Moments stay in your archive until you delete them. To have a particular activity and its route deleted from our servers, email us at the address below. You can ask us to delete your account, or only some of your data, from the app (Account → Request account deletion) or by emailing <a className={link} href={`mailto:${PRIVACY_CONTACT}`}>{PRIVACY_CONTACT}</a>. We delete it within 30 days of confirming the account is yours. Payment records for paid tickets are kept for 8 years as Indian tax law requires, security logs for up to 1 year, and backups for up to 30 days. See <Link className={link} href="/delete-account">Delete your Dot fit account</Link> for the full details.</p>
          </section>

          <section aria-labelledby="app-rights">
            <h2 id="app-rights" className="text-xl font-bold text-white">11. Your rights</h2>
            <p className="mt-3">Under the Digital Personal Data Protection Act, 2023 and other applicable law, you can ask for a summary of the data we hold about you, ask us to correct or delete it, withdraw consent, nominate someone to act for you, and complain. Email <a className={link} href={`mailto:${PRIVACY_CONTACT}`}>{PRIVACY_CONTACT}</a> from the address on your account. If we do not resolve your complaint, you may complain to the Data Protection Board of India.</p>
          </section>

          <section aria-labelledby="app-changes">
            <h2 id="app-changes" className="text-xl font-bold text-white">12. Changes</h2>
            <p className="mt-3">If the app starts collecting new kinds of data or uses data in a new way, we will update this policy and its effective date before the change, and ask for your consent where the law requires it.</p>
          </section>

          <section aria-labelledby="app-contact">
            <h2 id="app-contact" className="text-xl font-bold text-white">13. Contact</h2>
            <p className="mt-3">{LEGAL_ENTITY_NAME}, trading as {TRADING_NAME}, {REGISTERED_ADDRESS}; <a className={link} href={`mailto:${PRIVACY_CONTACT}`}>{PRIVACY_CONTACT}</a>; <a className={link} href={`tel:+91${LEGAL_PHONE}`}>+91 {LEGAL_PHONE}</a>. This policy is governed by the laws of India.</p>
          </section>
        </div>
      </article>
    </div>
  );
}
