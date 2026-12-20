import { Link } from "react-router-dom";
import { LegalLayout, LegalSection } from "../components/LegalLayout";
import { CHROME_STORE_URL, FIREFOX_ADDON_URL } from "../extension";
import { LEGAL } from "../legal";

/**
 * A crawlable public page for brand searches ("Liveit app", "Liveit screen
 * time tracker"). The backend pre-renders this route with matching title,
 * description, canonical and AboutPage structured data; the SPA fills in the
 * same content for people who arrive with JavaScript.
 */
export function AboutPage() {
  return (
    <LegalLayout
      eyebrow="About"
      title="About Liveit"
      intro="Liveit is a private screen-time and focus tracker for the browser: one calm dashboard for where your attention goes, and a timer that helps you protect the hours that matter."
    >
      <LegalSection title="What Liveit is">
        <p>
          Liveit is an independent, free app for seeing your own attention
          honestly. Browser minutes by hostname, focus sessions and distraction
          blocking live together, so the numbers describe a day rather than a
          scoreboard.
        </p>
        <p>
          It is built for one person at a time. There are no teams, ads,
          third-party analytics or paid tier — just a private workspace that
          belongs to the account you sign in with.
        </p>
      </LegalSection>

      <LegalSection title="How tracking works">
        <p>
          The <strong>Liveit browser extension</strong> records the active tab&apos;s
          hostname and minutes for Chrome, Edge and Firefox. It never reads full
          URLs, paths, query strings, page content, form data or credentials. A
          daily aggregate is synced to your own Liveit account.
        </p>
        <p>
          <strong>Focus mode</strong> is the action half: start a Pomodoro,
          52/17 or deep-work block and the extension replaces distracting sites
          with a focus screen until the timer ends. Sites on your allow-list stay
          reachable, and focus minutes are counted once.
        </p>
      </LegalSection>

      <LegalSection title="Android app — coming soon">
        <p>
          There is no Android app in this release. Liveit currently ships the
          browser extension for Chrome, Edge and Firefox. The Android app is
          planned and will join the same dashboard later; nothing here asks you
          to install an app that does not exist yet.
        </p>
      </LegalSection>

      <LegalSection title="Privacy by design">
        <p>
          Hostnames only — never page content. Accounts are isolated from each
          other, device tokens are stored as hashes, and traffic uses HTTPS.
          Liveit does not sell data, build advertising profiles or load
          third-party tracking scripts.
        </p>
        <p>
          You can export the last year of data as JSON from Settings, revoke a
          browser token on its own, or ask for deletion. The{" "}
          <Link to="/privacy">Privacy Policy</Link> explains exactly what is
          stored and why.
        </p>
      </LegalSection>

      <LegalSection title="Free, and staying that way">
        <p>
          Liveit has no trial, paid tier or credit card. If it helps, an optional
          donation through Buy me a coffee keeps the lights on; donations unlock
          nothing extra. The project stays small on purpose so the privacy
          promises remain easy to keep.
        </p>
      </LegalSection>

      <LegalSection title="Start here">
        <ul className="legal-list">
          <li>
            <Link to="/">Open the Liveit home page</Link> and start with Google —
            no credit card, no setup fee.
          </li>
          <li>
            <a href={CHROME_STORE_URL} target="_blank" rel="noopener noreferrer">
              Install the Liveit extension for Chrome
            </a>{" "}
            from the Chrome Web Store, or{" "}
            <a href={FIREFOX_ADDON_URL} target="_blank" rel="noopener noreferrer">
              add it to Firefox
            </a>{" "}
            from Mozilla Add-ons.
          </li>
          <li>
            Questions or feedback: <a href={`mailto:${LEGAL.contactEmail}`}>{LEGAL.contactEmail}</a>{" "}
            or the <Link to="/contact">contact page</Link>. The Android app is
            coming later.
          </li>
        </ul>
      </LegalSection>
    </LegalLayout>
  );
}
