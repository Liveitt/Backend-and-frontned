import { Link } from "react-router-dom";
import { LegalLayout, LegalSection } from "../components/LegalLayout";
import { LEGAL } from "../legal";

function Mail({ address }: { address: string }) {
  return <a href={`mailto:${address}`}>{address}</a>;
}

export function PrivacyPage() {
  return (
    <LegalLayout
      eyebrow="Legal · Privacy"
      title="Privacy Policy"
      intro="What Liveit records, why it records it, and the control you keep over it."
    >
      <LegalSection title="1. Who this policy is for">
        <p>
          Liveit is a time-and-focus application that can be self-hosted or run
          by an operator. The person or organisation that runs this Liveit
          instance (&quot;we&quot;, &quot;us&quot;) is responsible for the
          workspace and the data stored in it. You can reach us at{" "}
          <Mail address={LEGAL.privacyEmail} />.
        </p>
        <p>
          If you use a Liveit instance hosted by someone else, that operator is
          responsible for the data. If you host Liveit yourself, you are the
          operator. This policy describes the default software; an operator may
          add their own notices.
        </p>
      </LegalSection>

      <LegalSection title="2. What Liveit does">
        <p>
          Liveit brings your web browsing into one private dashboard. The browser
          extension records the active tab&apos;s hostname and time with your
          permission and sends daily aggregates to your Liveit account. The
          web app turns those aggregates into heatmaps, reports and focus
          sessions.
        </p>
      </LegalSection>

      <LegalSection title="3. Data we collect">
        <p>Depending on which features you use, Liveit may store:</p>
        <ul className="legal-list">
          <li>
            <strong>Account data.</strong> When you sign in with Google: your
            name, email address, profile picture and Google account identifier.
            We also store a session record, an essential session cookie and
            separate device tokens for each browser extension. Each token is
            bound to a random device identifier, and we keep its creation time
            and last-seen time for security and abuse detection. We do not
            store the IP address of the device.
          </li>
          <li>
            <strong>Browser extension data.</strong> The active tab&apos;s
            hostname, exact time in seconds, rounded minutes, visit count and
            visit start/end times, plus a short display label and category
            derived from the hostname. The extension also sends the browser
            family name (Chrome, Edge or Firefox) with each sync; on Firefox
            this technical field is optional and only sent with permission. It
            stores hostnames only, for example <code>github.com</code>, never
            full URLs, paths, queries or page content.
          </li>
          <li>
            <strong>Focus and planning data.</strong> Focus sessions you start
            in the web timer, your intention and goals, the focus-mode site
            allowlist, and the focus lock state.
          </li>
          <li>
            <strong>Extension local data.</strong> Stored in your browser until
            synced: connection settings (account email, device token, server
            address, update preference), a random device id, the open visit,
            today&apos;s focus lock, an update-ready flag, and per-day aggregates
            kept for up to 90 days so offline days can upload later. During focus
            mode, a blocked tab&apos;s exact URL is also kept only in browser
            session memory (never written to persistent storage or sent to the
            server) so the tab can return there when focus ends.
          </li>
          <li>
            <strong>Feedback you send.</strong> If you use the feedback form or
            prompt, we store the note or star rating, the page you were on, your
            browser and device type, and your account email so we can reply.
            Feedback is kept in the Liveit database and, when email delivery is
            configured, sent to the operator&apos;s inbox. It is not used for
            advertising or profiling.
          </li>
          <li>
            <strong>Browser preferences.</strong> A few local-storage values:
            whether the sidebar is collapsed, your recent dashboard pages and
            whether you dismissed the cookie notice. See section 4 for the full
            list.
          </li>
          <li>
            <strong>Technical data.</strong> Your hosting provider may process
            connection data such as IP address and request timestamps for
            security and to deliver the service. Liveit also writes a local
            security audit log for sign-in, sign-out, focus-lock and focus
            allowlist changes, device token creation/revocation and feedback
            receipts (event, user id/email, device name, feedback rating/page/
            platform where relevant, a one-way client reference — a hash, never
            the raw IP address — and request id). Tokens and request bodies are
            never logged. Rate limiting keeps IP addresses in memory; when a
            limit is hit the log records only a short one-way hash of the
            client key, never the address. Every font and script is served from
            this instance and the pages contain no analytics, advertising or
            tracking pixels. If you are signed in, your Google profile picture
            is loaded from Google&apos;s image host (googleusercontent.com).
          </li>
        </ul>
      </LegalSection>

      <LegalSection title="4. Cookies and local storage">
        <p>
          Liveit uses two strictly necessary cookies. Both are HttpOnly,
          SameSite=Lax and marked Secure when the deployment uses HTTPS. They
          are not used to build an advertising profile.
        </p>
        <ul className="legal-list">
          <li>
            <strong>
              <code>liveit_session</code>
            </strong>{" "}
            keeps you signed in. It contains an opaque server-side session
            token, not your profile, and lasts 30 days by default.
          </li>
          <li>
            <strong>
              <code>liveit_oauth_state</code>
            </strong>{" "}
            protects the Google sign-in redirect against cross-site request
            forgery and expires after 10 minutes.
          </li>
        </ul>
        <p>
          Liveit also stores a small set of interface preferences in your
          browser&apos;s local storage. These are not cookies and are never sent
          to the backend:
        </p>
        <ul className="legal-list">
          <li>
            <code>liveit.sidebar.collapsed</code> remembers whether the left
            navigation is minimized.
          </li>
          <li>
            <code>liveit.sidebar.explore</code> remembers whether the “More”
            navigation group is expanded.
          </li>
          <li>
            API responses are cached in memory only while the tab is open, so
            pages paint instantly; no API data is written to local storage.
          </li>
          <li>
            <code>liveit.chunk-retry</code> (sessionStorage) stops a failed
            asset load from reloading in a loop after a deploy.
          </li>
          <li>
            <code>liveit.focus.pending</code> holds a focus block that is
            waiting to be logged, and <code>liveit.focus.paused</code> remembers
            the remaining time of a paused timer so a reload does not lose it.
          </li>
          <li>
            <code>liveit.pair.backoff</code> remembers when to retry connecting
            the browser extension, keyed by your account email.
          </li>
          <li>
            <code>liveit.extension.skip</code> remembers that you chose to
            continue without the extension.
          </li>
          <li>
            <code>liveit.donated</code> remembers that you clicked the support
            link, so the site can show a thank-you note. It is a single flag —
            no name, amount or payment detail.
          </li>
          <li>
            <code>liveit.feedback.*</code> remembers whether the feedback prompt
            was sent, rated or snoozed, and roughly how often you opened the
            dashboard, so it does not nag. A session flag counts one visit per
            tab session. The note itself is sent to the backend only when you
            submit it.
          </li>
          <li>
            <code>liveit.recent-pages</code> keeps the last few dashboard pages
            you opened for the quick-search menu.
          </li>
          <li>
            <code>liveit.cookies.ack</code> remembers that you dismissed the
            cookie notice.
          </li>
        </ul>
        <p>
          Liveit does not use analytics, advertising, social-embed or cross-site
          tracking cookies. You can clear either cookie in your browser; clearing{" "}
          <code>liveit_session</code> signs you out. Clearing site data also
          removes the local preferences. The full list is in the{" "}
          <Link to="/cookies">Cookie Policy</Link>.
        </p>
      </LegalSection>

      <LegalSection title="5. What Liveit does not collect">
        <ul className="legal-list">
          <li>Camera or microphone content.</li>
          <li>Screen content, keystrokes, full browsing URLs or page content.</li>
          <li>Contacts, messages, call logs or precise location.</li>
          <li>Advertising identifiers, cross-site tracking or analytics profiles.</li>
          <li>
            Payment card or bank details — Liveit never processes payments;
            the optional donation happens off-site on Buy Me a Coffee.
          </li>
        </ul>
        <p>
          The extension records and uploads only the active tab&apos;s hostname.
          Focus mode briefly holds a blocked tab&apos;s exact URL only in local
          browser session memory to restore it when focus ends; paths and
          queries are never sent to the server.
        </p>
      </LegalSection>

      <LegalSection title="6. Why we use it">
        <p>
          We use this data to provide the service you asked for: syncing your
          browsing, drawing your reports, enforcing focus mode when you start a
          timer, and keeping your account signed in. We do not sell your data or
          use it for advertising.
        </p>
        <p>
          Where the law requires a legal basis, we rely on performance of the
          service, our legitimate interest in operating and securing it, and
          your consent for browser permissions. You can withdraw access at any
          time by removing the extension.
        </p>
      </LegalSection>

      <LegalSection title="7. Storage and sharing">
        <p>
          Data is stored in a PostgreSQL database (for example Neon) or a
          SQLite database if configured, on the backend operated for this Liveit
          instance. A hosted instance is run by its operator, who is responsible
          for that hosting. Google processes your sign-in as an identity
          provider; Google may process data outside your country under its own{" "}
          <a
            href="https://policies.google.com/privacy"
            target="_blank"
            rel="noopener noreferrer"
          >
            privacy policy
          </a>
          .
        </p>
        <p>
          We do not sell personal data or share it with ad networks. We may
          disclose data if required by law, to protect rights or safety, or to
          a hosting provider that processes it on our behalf.
        </p>
        <p>
          Liveit is free and takes no payments itself. The optional
          &quot;Buy me a coffee&quot; link opens Buy Me a Coffee in a new tab:
          payment details are handled entirely by that platform under its own
          privacy policy, and this site sets no cookies or trackers when you
          follow the link. If you choose to donate, that platform may show the
          operator your display name and email — nothing else from Liveit is
          shared with it.
        </p>
        <p>
          The web app self-hosts its typefaces, so no font request leaves this
          origin — your IP address is never sent to Google Fonts or any other
          font CDN. Liveit loads no analytics, advertising or session-recording
          scripts.
        </p>
      </LegalSection>

      <LegalSection title="8. Retention">
        <p>
          Sign-in sessions last 30 days by default. Usage data stays until it is
          deleted. On a self-hosted instance you can delete the workspace rows
          in the configured PostgreSQL database, or remove the SQLite volume
          with <code>docker compose down -v</code> when SQLite is used. You can
          sign out from Settings to end the browser session. Backups, if your
          operator keeps them, may outlive a deletion for their backup cycle.
          Security audit logs stay on the backend volume until it is removed or
          the operator prunes them.
        </p>
        <p>
          To request access, correction or deletion, contact{" "}
          <Mail address={LEGAL.privacyEmail} />. See also{" "}
          <Link to="/data-deletion">Data Deletion</Link>.
        </p>
      </LegalSection>

      <LegalSection title="9. Security">
        <p>
          Liveit uses HttpOnly, SameSite session cookies and can mark them Secure
          when served over HTTPS. Sessions are stored server-side. No system is
          perfectly secure; keep the backend on a trusted network, use HTTPS in
          production, and protect the machine that stores the database.
        </p>
      </LegalSection>

      <LegalSection title="10. Your rights">
        <p>
          Depending on where you live, you may have the right to access,
          correct, delete, restrict or object to processing, receive a portable
          copy of your data, and withdraw consent. Nothing in this policy limits
          rights that cannot be waived by law.
        </p>
        <p>
          Send requests to <Mail address={LEGAL.privacyEmail} />. You may also
          raise a matter through our <Link to="/complaints">complaints process</Link>{" "}
          or complain to your local data-protection authority.
        </p>
      </LegalSection>

      <LegalSection title="11. Children">
        <p>
          Liveit is not directed to children under {LEGAL.minimumAge}. Do not use
          the service if you are below that age. If you believe a child has
          provided data, contact us and we will help remove it.
        </p>
      </LegalSection>

      <LegalSection title="12. International transfers">
        <p>
          Your Liveit backend is wherever the operator runs it. Google sign-in
          and any hosting provider may process data in other countries. Where
          required, the operator should put appropriate safeguards in place.
        </p>
      </LegalSection>

      <LegalSection title="13. Changes">
        <p>
          We may update this policy as the app changes. The date at the top of
          this page shows the latest version. Material changes should be
          communicated in the app or on this page.
        </p>
      </LegalSection>

      <LegalSection title="14. Contact">
        <p>
          Operator: {LEGAL.operator}. Privacy contact:{" "}
          <Mail address={LEGAL.privacyEmail} />. General contact:{" "}
          <Mail address={LEGAL.contactEmail} />.
        </p>
        <p>
          See also our <Link to="/cookies">Cookie Policy</Link> and{" "}
          <Link to="/terms">Terms of Service</Link>.
        </p>
      </LegalSection>
    </LegalLayout>
  );
}

export function TermsPage() {
  return (
    <LegalLayout
      eyebrow="Legal · Terms"
      title="Terms of Service"
      intro="The rules for using this Liveit instance and its browser extension."
    >
      <LegalSection title="1. Agreement">
        <p>
          By accessing or using Liveit, you agree to these Terms. If you do not
          agree, do not use the service. If you use Liveit for an organisation,
          you confirm you have authority to accept these Terms for it.
        </p>
      </LegalSection>

      <LegalSection title="2. The service">
        <p>
          Liveit is a dashboard for browsing time, focus sessions and related
          reports. It can be self-hosted or operated as a hosted service.
          Features may change, and the software is provided without a guarantee
          of uninterrupted availability. Liveit is not a medical, mental-health,
          employment or parental-control service.
        </p>
        <p>
          Liveit is free forever: there is no paid tier, trial or credit card,
          and the core features stay free. Support is optional — if the app
          helps you, you can leave a voluntary donation through Buy Me a
          Coffee. Donations are gifts that buy no features, higher limits,
          support commitments or advantage over other users, and they are
          handled entirely by that third party under its own terms.
        </p>
      </LegalSection>

      <LegalSection title="3. Accounts">
        <p>
          The default sign-in method is Google OAuth. You are responsible for
          activity under your account and for keeping access to your Google
          account and browser tokens secure. Each account has its own isolated
          data on the backend, and each device token is bound to one browser. A
          token used from a different browser is revoked and every browser
          session for that account is signed out. Do not share tokens.
        </p>
      </LegalSection>

      <LegalSection title="4. Acceptable use">
        <p>You agree not to:</p>
        <ul className="legal-list">
          <li>use Liveit unlawfully or to harm, monitor or harass another person;</li>
          <li>install the extension on a browser without the owner&apos;s informed permission;</li>
          <li>attempt to break authentication, access another workspace, or disrupt the service;</li>
          <li>reverse engineer or copy the software except where the law expressly permits it;</li>
          <li>use the service to build a competing dataset from other people&apos;s data.</li>
        </ul>
      </LegalSection>

      <LegalSection title="5. Browser permissions and focus mode">
        <p>
          The browser extension needs permission to see the active tab&apos;s
          hostname so it can record browsing time. You grant this permission
          yourself and can remove the extension at any time.
        </p>
        <p>
          Focus mode replaces sites that are not on your allowlist with a focus
          screen. Sites you allow stay reachable. It is a focus aid, not an
          unbypassable parental control, kiosk or safety system. Do not rely on
          it for emergencies, driving, medical monitoring or protecting another
          person. You can always stop the block from the web timer.
        </p>
      </LegalSection>

      <LegalSection title="6. Your data">
        <p>
          You keep ownership of the data you create. You give the operator
          permission to store and process it to run the service, as described
          in the <Link to="/privacy">Privacy Policy</Link>. The cookies and
          local preferences used to keep you signed in and remember your view
          are described in the <Link to="/cookies">Cookie Policy</Link>. You are
          responsible for having the right to record browsing on the browser you
          connect.
        </p>
      </LegalSection>

      <LegalSection title="7. Intellectual property">
        <p>
          Liveit&apos;s name, design, code and content are owned by the operator
          or its licensors. Liveit is proprietary, closed-source software: the
          source code and repository are not public, and no open-source
          license is granted — a donation does not change this. Google and
          other third-party marks belong to their owners. These Terms do not
          grant you ownership of the software; they grant a limited,
          revocable right to use this instance.
        </p>
      </LegalSection>

      <LegalSection title="8. Third-party services">
        <p>
          Google sign-in is provided by Google under its own terms and privacy
          policy. Your network and hosting providers may also process
          connection data. Liveit is not responsible for third-party services
          it does not control.
        </p>
      </LegalSection>

      <LegalSection title="9. Availability and changes">
        <p>
          The operator may modify, suspend or discontinue the service, including
          features such as focus mode or reports. Where reasonably possible,
          changes that materially affect you will be communicated in the app or
          on this page.
        </p>
      </LegalSection>

      <LegalSection title="10. Disclaimers">
        <p>
          Usage figures are estimates derived from browser events and may be
          incomplete or inaccurate. Focus classification is a heuristic. The
          service is provided &quot;as is&quot; and &quot;as available&quot; to
          the fullest extent permitted by law, without warranties of accuracy,
          fitness for a particular purpose or non-infringement.
        </p>
      </LegalSection>

      <LegalSection title="11. Limitation of liability">
        <p>
          To the fullest extent permitted by law, the operator is not liable for
          indirect, incidental, special or consequential loss, lost data, lost
          profits, or loss caused by reliance on the reports. Nothing in these
          Terms excludes liability that cannot lawfully be excluded, including
          your statutory consumer rights.
        </p>
      </LegalSection>

      <LegalSection title="12. Termination">
        <p>
          You may stop using Liveit at any time and sign out. The operator may
          suspend access for misuse, security risk or legal reasons. Sections
          that by their nature should survive termination, such as ownership
          and liability limits, will survive.
        </p>
      </LegalSection>

      <LegalSection title="13. Governing law">
        <p>
          These Terms are governed by the laws of {LEGAL.jurisdiction}, without
          regard to conflict-of-law rules. Courts there have jurisdiction,
          except where mandatory consumer law gives you the right to a different
          forum.
        </p>
      </LegalSection>

      <LegalSection title="14. Changes">
        <p>
          We may update these Terms as the service changes. The date at the top
          shows the current version. Continued use after an update means you
          accept the revised Terms.
        </p>
      </LegalSection>

      <LegalSection title="15. Contact">
        <p>
          Questions about these Terms: <Mail address={LEGAL.contactEmail} />.
          Operator: {LEGAL.operator}.
        </p>
      </LegalSection>
    </LegalLayout>
  );
}

export function CookiePolicyPage() {
  return (
    <LegalLayout
      eyebrow="Legal · Cookies"
      title="Cookie Policy"
      intro="Liveit uses two essential cookies for sign-in and a few local preferences for your view. No analytics, advertising or cross-site tracking."
    >
      <LegalSection title="1. What cookies are">
        <p>
          Cookies are small text files a site stores in your browser. Liveit
          uses cookies for authentication and security. Some browser preferences
          are stored in local storage instead of cookies.
        </p>
      </LegalSection>

      <LegalSection title="2. Cookies Liveit uses">
        <div className="legal-table-wrap">
          <table className="legal-table">
            <thead>
              <tr>
                <th>Name</th>
                <th>Purpose</th>
                <th>Type</th>
                <th>Lifetime</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>
                  <code>liveit_session</code>
                </td>
                <td>
                  Keeps you signed in. Contains an opaque server-side session
                  token, not your profile.
                </td>
                <td>Strictly necessary</td>
                <td>30 days by default</td>
              </tr>
              <tr>
                <td>
                  <code>liveit_oauth_state</code>
                </td>
                <td>
                  Protects the Google sign-in redirect against cross-site
                  request forgery.
                </td>
                <td>Strictly necessary</td>
                <td>10 minutes</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p>
          Both cookies are HttpOnly and SameSite=Lax. They are marked Secure
          when the deployment uses HTTPS. They are not used to build an
          advertising profile.
        </p>
        <p>
          The browser extension stores connection settings, device id, the open
          visit, focus lock, update flag, an account ownership marker (your
          account email, so one account&apos;s browsing is never uploaded to
          another) and daily aggregates (kept up to 90 days) in your
          browser&apos;s extension storage so it can sync and support offline
          days. During focus mode, a blocked tab&apos;s exact URL is held only
          in browser session memory (never written to persistent storage or sent
          to the backend) so it can be restored when focus ends.
        </p>
      </LegalSection>

      <LegalSection title="3. Local storage">
        <p>
          Liveit also stores a small set of interface preferences in your
          browser. These are functional values, not cookies, and are not sent to
          the backend:
        </p>
        <ul className="legal-list">
          <li>
            <code>liveit.sidebar.collapsed</code> remembers whether the left
            navigation is minimized.
          </li>
          <li>
            <code>liveit.sidebar.explore</code> remembers whether the “More”
            navigation group is expanded.
          </li>
          <li>
            API responses are cached in memory only while the tab is open (not
            in local storage) and are cleared on sign-out or account switch.
          </li>
          <li>
            <code>liveit.chunk-retry</code> (sessionStorage) prevents repeated
            reloads if a JavaScript asset fails to load after a deploy.
          </li>
          <li>
            <code>liveit.focus.pending</code> holds a focus block that is
            waiting to be logged, and <code>liveit.focus.paused</code> remembers
            the remaining time of a paused timer so a reload does not lose it.
          </li>
          <li>
            <code>liveit.pair.backoff</code> remembers when to retry connecting
            the browser extension, keyed by your account email.
          </li>
          <li>
            <code>liveit.extension.skip</code> remembers that you chose to
            continue without the extension.
          </li>
          <li>
            <code>liveit.donated</code> remembers that you clicked the support
            link, so the site can show a thank-you note. It is a single flag —
            no name, amount or payment detail.
          </li>
          <li>
            <code>liveit.feedback.*</code> remembers whether the feedback prompt
            was sent, rated or snoozed, and roughly how often you opened the
            dashboard, so it does not nag. The note itself is only sent when you
            submit it.
          </li>
          <li>
            <code>liveit.recent-pages</code> stores the last few dashboard pages
            you opened so the quick-search menu can show them first. Only page
            names and internal paths are stored.
          </li>
          <li>
            <code>liveit.cookies.ack</code> remembers that you dismissed the
            cookie notice.
          </li>
        </ul>
        <p>
          None of these values are used for analytics or advertising. Clearing
          site data for this domain removes them; the dashboard will simply
          reset to its default layout.
        </p>
      </LegalSection>

      <LegalSection title="4. No analytics or advertising">
        <p>
          Liveit does not use Google Analytics, advertising pixels, social
          embeds, session recording or cross-site tracking cookies. It does not
          sell data. Google may set its own cookies on Google&apos;s domains
          while you complete sign-in; those are governed by Google&apos;s
          policies.
        </p>
      </LegalSection>

      <LegalSection title="5. Your choices">
        <p>
          Because the cookies above are strictly necessary, many laws do not
          require consent for them, but we still show an informational notice.
          You can block or delete cookies in your browser. Blocking{" "}
          <code>liveit_session</code> means you cannot stay signed in and the
          dashboard will not work.
        </p>
        <p>
          To sign out, use Settings → Sign out. To remove local preferences,
          clear site data for this domain.
        </p>
      </LegalSection>

      <LegalSection title="6. Third parties">
        <p>
          Google sign-in is hosted by Google. Review the{" "}
          <a
            href="https://policies.google.com/technologies/cookies"
            target="_blank"
            rel="noopener noreferrer"
          >
            Google cookie policy
          </a>{" "}
          for cookies Google may set during authentication. Your hosting
          provider may also process connection data. The optional
          &quot;Buy me a coffee&quot; donation link leaves this site for Buy Me
          a Coffee&apos;s own domain, where their cookie policy applies; no
          cookie is set here when you follow it.
        </p>
      </LegalSection>

      <LegalSection title="7. Changes and contact">
        <p>
          We may update this policy when the cookies or the app change. The date
          at the top is the latest version. Questions:{" "}
          <Mail address={LEGAL.privacyEmail} />.
        </p>
        <p>
          See the <Link to="/privacy">Privacy Policy</Link> for the data Liveit
          records.
        </p>
      </LegalSection>
    </LegalLayout>
  );
}

export function AccessibilityPage() {
  return (
    <LegalLayout
      eyebrow="Legal · Accessibility"
      title="Accessibility Statement"
      intro="Liveit aims to be usable with a keyboard, a screen reader and reduced-motion settings."
    >
      <LegalSection title="1. Our target">
        <p>
          We design against WCAG 2.2 AA principles: readable contrast, visible
          focus, keyboard operation, semantic controls, text alternatives and
          respect for reduced-motion preferences. This statement is a goal, not
          a certification.
        </p>
      </LegalSection>

      <LegalSection title="2. What we do">
        <ul className="legal-list">
          <li>Native buttons, links, inputs and lists instead of clickable divs.</li>
          <li>Visible focus styles and labelled icon-only controls.</li>
          <li>
            <code>prefers-reduced-motion</code> support through MotionConfig
            and CSS.
          </li>
          <li>Responsive layouts with safe-area and touch-target considerations.</li>
          <li>Text summaries and labels beside charts and heatmap data.</li>
        </ul>
      </LegalSection>

      <LegalSection title="3. Known limitations">
        <ul className="legal-list">
          <li>
            Some charts are primarily visual; numeric summaries are provided,
            but not every chart has an equivalent hidden data table yet.
          </li>
          <li>
            Google sign-in is a third-party flow and its accessibility is
            controlled by Google.
          </li>
          <li>
            The browser extension records only the active tab&apos;s hostname.
            Focus blocking can always be stopped from the web timer or by
            removing the extension.
          </li>
        </ul>
      </LegalSection>

      <LegalSection title="4. Feedback">
        <p>
          If something is hard to use, tell us what happened and which device or
          assistive technology you use: <Mail address={LEGAL.contactEmail} />. We
          will try to fix it and will be honest when a fix is not possible.
        </p>
      </LegalSection>
    </LegalLayout>
  );
}

export function ContactPage() {
  return (
    <LegalLayout
      eyebrow="Legal · Contact"
      title="Contact"
      intro="Who runs this Liveit instance, and how to reach them."
    >
      <LegalSection title="Operator">
        <p>
          This instance is operated by {LEGAL.operator}. If you use a Liveit
          instance hosted by someone else, contact that operator for data
          requests or support.
        </p>
      </LegalSection>

      <LegalSection title="General support">
        <p>
          Questions about the dashboard, browser extension or focus mode:{" "}
          <Mail address={LEGAL.contactEmail} />.
        </p>
      </LegalSection>

      <LegalSection title="Privacy and data requests">
        <p>
          Access, correction, export or deletion requests:{" "}
          <Mail address={LEGAL.privacyEmail} />. Please include the email
          address you use to sign in. We aim to respond within five business
          days, though complex requests may take longer. See also{" "}
          <Link to="/data-deletion">Data deletion</Link>.
        </p>
      </LegalSection>

      <LegalSection title="Security reports">
        <p>
          If you believe you found a security issue, contact{" "}
          <Mail address={LEGAL.securityEmail} /> with steps to reproduce it.
          Please do not access other people&apos;s data or disrupt a live
          instance while testing.
        </p>
      </LegalSection>

      <LegalSection title="Complaints">
        <p>
          To complain about privacy handling, security, service quality or a
          breach of the <Link to="/terms">Terms</Link>, email{" "}
          <Mail address={LEGAL.complaintsEmail} />. We acknowledge within five
          business days. See the full{" "}
          <Link to="/complaints">complaints process</Link>.
        </p>
      </LegalSection>

      <LegalSection title="Policies">
        <p>
          Read the <Link to="/privacy">Privacy Policy</Link>,{" "}
          <Link to="/terms">Terms of Service</Link>,{" "}
          <Link to="/cookies">Cookie Policy</Link>,{" "}
          <Link to="/data-deletion">Data Deletion</Link>,{" "}
          <Link to="/accessibility">Accessibility Statement</Link> and{" "}
          <Link to="/complaints">Complaints</Link>.
        </p>
      </LegalSection>
    </LegalLayout>
  );
}

export function ComplaintsPage() {
  return (
    <LegalLayout
      eyebrow="Legal · Complaints"
      title="Complaints"
      intro="How to raise a complaint about Liveit, and what to expect after you do."
    >
      <LegalSection title="1. How to complain">
        <p>
          Email <Mail address={LEGAL.complaintsEmail} /> with the subject
          &quot;Complaint&quot;. Please include:
        </p>
        <ul className="legal-list">
          <li>
            The email address you use to sign in, so we can find your account.
          </li>
          <li>What happened and when, in your own words.</li>
          <li>What a fair resolution looks like for you.</li>
          <li>
            Any screenshots or reference details that help — please strip
            unrelated personal data from them first.
          </li>
        </ul>
      </LegalSection>

      <LegalSection title="2. What complaints cover">
        <ul className="legal-list">
          <li>
            <strong>Privacy and data:</strong> access, correction, export,
            deletion, or how your data is handled — see the{" "}
            <Link to="/privacy">Privacy Policy</Link>.
          </li>
          <li>
            <strong>Security:</strong> suspected vulnerabilities or
            unauthorised access to an account.
          </li>
          <li>
            <strong>Service:</strong> broken features, lost data, sync failures
            or focus mode not working as described.
          </li>
          <li>
            <strong>Account:</strong> sign-in problems, a blocked or revoked
            device token, or a sign-out you cannot complete.
          </li>
          <li>
            <strong>Conduct:</strong> content or behaviour that breaches the{" "}
            <Link to="/terms">Terms of Service</Link>.
          </li>
        </ul>
        <p>
          General questions that are not complaints go to{" "}
          <Mail address={LEGAL.contactEmail} /> instead.
        </p>
      </LegalSection>

      <LegalSection title="3. What happens next">
        <p>
          We acknowledge every complaint within five business days. We
          investigate and reply with an outcome — or with what we are doing
          about it and when you can expect a full answer — within 14 calendar
          days. Complex matters may take longer; if that happens, we will say
          why and give a new deadline.
        </p>
        <p>
          Keep your evidence (screenshots, dates, the emails you received)
          until the complaint is closed. We use what you send only to
          investigate and answer your complaint.
        </p>
      </LegalSection>

      <LegalSection title="4. If you are not satisfied">
        <p>
          Reply to our outcome and explain why it does not resolve the issue;
          we will review it once more. You may also complain to your local
          data-protection or consumer-protection authority at any time, and
          nothing in this process limits rights you have under applicable law.
        </p>
      </LegalSection>

      <LegalSection title="5. Security reports">
        <p>
          Vulnerabilities go to <Mail address={LEGAL.securityEmail} /> with
          steps to reproduce. Please do not access other people&apos;s data or
          disrupt a live instance while testing. See{" "}
          <Link to="/contact">Contact</Link>.
        </p>
      </LegalSection>
    </LegalLayout>
  );
}

export function DataDeletionPage() {
  return (
    <LegalLayout
      eyebrow="Legal · Data"
      title="Data Deletion"
      intro="How to remove your account data from this Liveit instance."
    >
      <LegalSection title="1. Request deletion">
        <p>
          Email <Mail address={LEGAL.privacyEmail} /> from the Google address
          you use to sign in, with the subject &quot;Delete my Liveit
          data&quot;. The operator will confirm what will be removed and when.
        </p>
      </LegalSection>

      <LegalSection title="2. What deletion covers">
        <ul className="legal-list">
          <li>Your Google account record (name, email, picture, Google ID).</li>
          <li>Your sign-in sessions and session cookies.</li>
          <li>
            Usage, session, focus, intention, goal and settings records tied to
            your account, including all per-device tokens and device
            identifiers.
          </li>
          <li>Backups according to the operator&apos;s backup cycle.</li>
        </ul>
        <p>
          Each account has its own data. Deleting your account removes your
          records; it does not remove another account&apos;s data. Ask the
          operator if you need a copy of the records before deletion.
        </p>
        <p>
          Rows from the pre-isolation shared workspace cannot be attributed to a
          specific person. They are quarantined under a non-account owner, are
          not shown to any signed-in user, and can be deleted by the operator.
        </p>
      </LegalSection>

      <LegalSection title="3. Delete a self-hosted instance">
        <p>
          If you use SQLite, stop the stack and remove the database volume:
        </p>
        <p>
          <code>docker compose down -v</code>
        </p>
        <p>
          If you use PostgreSQL (for example Neon), delete your account&apos;s
          rows or the database in the provider&apos;s console. Then remove the
          local audit volume with <code>docker compose down -v</code> if you no
          longer need it.
        </p>
        <p>
          After either path, revoke Liveit&apos;s access in your Google Account
          permissions, clear cookies and site data for the app domain (including
          the local preferences listed in the{" "}
          <Link to="/cookies">Cookie Policy</Link>), and remove any backups you
          keep. If the browser extension is still installed, remove it from your
          browser.
        </p>
      </LegalSection>

      <LegalSection title="4. What may remain">
        <p>
          Hosting and security logs may remain for the operator&apos;s log
          retention period. Backups may remain until their cycle completes.
          Data required for legal obligations may be retained where the law
          requires it.
        </p>
      </LegalSection>

      <LegalSection title="5. Contact">
        <p>
          Privacy: <Mail address={LEGAL.privacyEmail} />. General:{" "}
          <Mail address={LEGAL.contactEmail} />.
        </p>
      </LegalSection>
    </LegalLayout>
  );
}

