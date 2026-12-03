import { useEffect, useMemo } from "react";
import { Link, useNavigate } from "react-router-dom";
import { motion } from "framer-motion";
import {
  ArrowRight,
  CheckCircle2,
  Download,
  Globe2,
  RefreshCw,
  Settings as SettingsIcon,
} from "lucide-react";
import { PageHeader } from "../components/PageHeader";
import { useToast } from "../components/Toast";
import { EXTENSION_SKIP_KEY, useExtensionStatus } from "../extension";
import { clientPlatform } from "../utils";

export function ExtensionPage() {
  const platform = useMemo(clientPlatform, []);
  const extension = useExtensionStatus();
  const navigate = useNavigate();
  const toast = useToast();
  const detected = extension.status === "installed";

  useEffect(() => {
    if (detected) {
      try {
        window.localStorage.removeItem(EXTENSION_SKIP_KEY);
      } catch {
        /* private mode */
      }
    }
  }, [detected]);

  const continueWithout = () => {
    try {
      window.localStorage.setItem(EXTENSION_SKIP_KEY, "1");
    } catch {
      /* private mode */
    }
    navigate("/app", { replace: true });
  };

  const primary = platform.isFirefox
    ? { href: "/liveit-firefox.zip", label: "Download for Firefox" }
    : { href: "/liveit-browser-extension.zip", label: "Download extension" };
  const secondary = platform.isFirefox
    ? { href: "/liveit-browser-extension.zip", label: "Chrome / Edge build" }
    : { href: "/liveit-firefox.zip", label: "Firefox build" };

  return (
    <motion.main className="page">
      <PageHeader
        eyebrow="Browser tracker"
        title="Install the extension first"
        subtitle="Focus mode needs the Liveit extension to block distracting sites. Install it once on this browser, then everything opens normally."
        actions={
          detected ? (
            <Link to="/app" className="btn">
              Go to dashboard <ArrowRight size={14} />
            </Link>
          ) : (
            <button type="button" className="btn" onClick={continueWithout}>
              Skip for now
            </button>
          )
        }
      />

      <div className="home-stack">
        <motion.section
          className="card"
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.4, ease: [0.22, 1, 0.36, 1] }}
        >
          <div className="card-head">
            <div>
              <h2 className="card-title">Step 1 · Download</h2>
              <p className="card-sub">
                Hostnames only. The extension never reads page content, URLs or
                passwords.
              </p>
            </div>
            <span className="badge">
              <Globe2 size={11} />{" "}
              {platform.isFirefox ? "Firefox" : "Chrome / Edge"}
            </span>
          </div>

          <div className="setup-download-panel">
            <div className="setup-download-copy">
              <span className="setup-download-eyebrow">
                {detected ? "Already installed" : "Recommended for this browser"}
              </span>
              <strong>
                {detected ? "Extension detected" : primary.label}
              </strong>
              <p>
                {detected
                  ? "This browser is answering the Liveit extension check. Focus mode is enabled."
                  : "Unzip it, load it once, and leave it running."}
              </p>
            </div>
            <div className="setup-download-actions">
              {detected ? (
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => navigate("/app")}
                >
                  <ArrowRight size={14} /> Continue to dashboard
                </button>
              ) : (
                <>
                  <a
                    className="btn btn-primary"
                    href={primary.href}
                    download
                  >
                    <Download size={14} /> {primary.label}
                  </a>
                  <a className="btn" href={secondary.href} download>
                    <Download size={14} /> {secondary.label}
                  </a>
                </>
              )}
            </div>
          </div>
        </motion.section>

        <motion.section
          className="card"
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.4, delay: 0.06, ease: [0.22, 1, 0.36, 1] }}
        >
          <div className="card-head">
            <div>
              <h2 className="card-title">Step 2 · Load it in your browser</h2>
              <p className="card-sub">
                A one-time install that takes about a minute.
              </p>
            </div>
          </div>
          <ol className="browser-steps">
            <li>
              <span>01</span>
              <p>Unzip the download. Keep the folder somewhere permanent.</p>
            </li>
            <li>
              <span>02</span>
              <p>
                Open{" "}
                <code>
                  {platform.isFirefox
                    ? "about:debugging#/runtime/this-firefox"
                    : "chrome://extensions"}
                </code>{" "}
                and turn on{" "}
                <strong>
                  {platform.isFirefox ? "Temporary Add-ons" : "Developer mode"}
                </strong>
                .
              </p>
            </li>
            <li>
              <span>03</span>
              <p>
                Choose{" "}
                <strong>
                  {platform.isFirefox
                    ? "Load Temporary Add-on"
                    : "Load unpacked"}
                </strong>{" "}
                and select the unzipped folder.
              </p>
            </li>
            <li>
              <span>04</span>
              <p>
                Pin Liveit to the toolbar. It starts counting as soon as you
                browse.
              </p>
            </li>
          </ol>
        </motion.section>

        <motion.section
          className="card"
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.4, delay: 0.12, ease: [0.22, 1, 0.36, 1] }}
        >
          <div className="card-head">
            <div>
              <h2 className="card-title">Step 3 · Connect this browser</h2>
              <p className="card-sub">
                Pair it with your account using a private device token.
              </p>
            </div>
          </div>
          <ol className="browser-steps">
            <li>
              <span>01</span>
              <p>
                Open{" "}
                <Link to="/app/settings" className="inline-link">
                  Settings → Device connection
                </Link>{" "}
                and create a token named <strong>“Browser extension”</strong>.
              </p>
            </li>
            <li>
              <span>02</span>
              <p>
                Open the extension options (toolbar icon → Settings) and paste
                the token. The server address is already filled in.
              </p>
            </li>
            <li>
              <span>03</span>
              <p>
                Press <strong>Test</strong>, save, then reload this page so the
                dashboard can detect the extension.
              </p>
            </li>
          </ol>

          <div className="extension-check-row">
            <div>
              <strong>
                {detected
                  ? "Extension detected"
                  : extension.status === "checking"
                    ? "Checking this browser…"
                    : "Extension not detected yet"}
              </strong>
              <span>
                {detected
                  ? "Focus mode and site tracking are ready."
                  : "Install it above, then check again or reload the page."}
              </span>
            </div>
            <button
              type="button"
              className="btn"
              onClick={() => {
                extension.check();
                toast("Checking for the extension…");
              }}
              disabled={extension.status === "checking"}
            >
              {detected ? <CheckCircle2 size={14} /> : <RefreshCw size={14} />}
              {detected ? "Detected" : "Check again"}
            </button>
          </div>

          <div className="extension-page-foot">
            <Link to="/app/settings" className="btn">
              <SettingsIcon size={14} /> Open device settings
            </Link>
            <button type="button" className="btn" onClick={continueWithout}>
              Continue without extension
            </button>
          </div>
          <p className="card-foot-note">
            Without the extension, focus mode stays locked and laptop sites
            can&apos;t be tracked or blocked.
          </p>
        </motion.section>
      </div>
    </motion.main>
  );
}
