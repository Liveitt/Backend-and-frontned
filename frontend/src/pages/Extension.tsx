import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { motion } from "framer-motion";
import {
  ArrowRight,
  CheckCircle2,
  Download,
  ExternalLink,
  Globe2,
  RefreshCw,
  Settings as SettingsIcon,
} from "lucide-react";
import { PageHeader } from "../components/PageHeader";
import { useToast } from "../components/Toast";
import { useAuth } from "../auth";
import {
  CHROME_STORE_URL,
  EXTENSION_SKIP_KEY,
  FIREFOX_ADDON_URL,
  ensureExtensionPaired,
  useExtensionStatus,
} from "../extension";
import { clientPlatform } from "../utils";

type LinkState = "checking" | "paired" | "error";

export function ExtensionPage() {
  const platform = useMemo(clientPlatform, []);
  const extension = useExtensionStatus();
  const { user } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();
  const detected = extension.status === "installed";
  const [linkState, setLinkState] = useState<LinkState>("checking");
  const linked = linkState === "paired";
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const connect = async (quiet = false) => {
    setLinkState("checking");
    // Manual retries bypass the failure backoff — the person is asking
    // for it — while the automatic pairing above still waits it out.
    const result = await ensureExtensionPaired(user?.email ?? null, true);
    if (!mounted.current) return;
    if (result === "paired") {
      setLinkState("paired");
      if (!quiet) toast("Browser connected — tracking starts now");
      return;
    }
    setLinkState("error");
    if (!quiet) {
      toast(
        result === "missing"
          ? detected
            ? "Update the extension to the latest version, then reload this page."
            : "Extension not detected yet. Load it above, then try again."
          : "Could not connect. Reload the page and try again.",
      );
    }
  };

  useEffect(() => {
    // The detection ping takes up to ~900ms; treating "still checking"
    // as "not installed" flashed the error state before the answer came.
    if (extension.status === "checking") return;
    if (!detected || !user?.email) {
      setLinkState("error");
      return;
    }
    try {
      window.localStorage.removeItem(EXTENSION_SKIP_KEY);
    } catch {
      /* private mode */
    }
    let alive = true;
    setLinkState("checking");
    void ensureExtensionPaired(user.email).then((result) => {
      if (alive) setLinkState(result === "paired" ? "paired" : "error");
    });
    return () => {
      alive = false;
    };
  }, [detected, extension.status, user?.email]);

  const continueWithout = () => {
    try {
      window.localStorage.setItem(EXTENSION_SKIP_KEY, "1");
    } catch {
      /* private mode */
    }
    window.dispatchEvent(new Event("liveit-extension-skip"));
    navigate("/app", { replace: true });
  };

  const isChrome = platform.isChromium && !platform.isEdge;
  const isEdge = platform.isEdge;
  const isDesktop = !platform.isMobile;
  const isSupportedDesktop =
    isDesktop && (platform.isFirefox || isChrome || isEdge);
  const primary = !isDesktop
    ? { href: "#", label: "Open on a laptop", store: false }
    : platform.isFirefox
      ? { href: FIREFOX_ADDON_URL, label: "Add to Firefox", store: true }
      : isChrome
        ? { href: CHROME_STORE_URL, label: "Add to Chrome", store: true }
        : isEdge
          ? {
              href: "/liveit-browser-extension.zip",
              label: "Download for Edge",
              store: false,
            }
          : { href: CHROME_STORE_URL, label: "Chrome Web Store", store: true };
  const secondary = !isDesktop
    ? { href: "#", label: "", store: false }
    : platform.isFirefox
      ? { href: CHROME_STORE_URL, label: "Chrome Web Store", store: true }
      : { href: FIREFOX_ADDON_URL, label: "Firefox Add-ons", store: true };

  return (
    <motion.main className="page">
      <PageHeader
        eyebrow="Browser tracker"
        title={linked ? "Your browser is connected" : "Install the extension first"}
        subtitle={
          linked
            ? "Site tracking and focus blocking are active on this browser. Nothing else to set up."
            : "Focus mode needs the Liveit extension to block distracting sites. Install it once on this browser, then everything opens normally."
        }
        actions={
          linked ? (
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
              <h2 className="card-title">
                Step 1 · Install
              </h2>
              <p className="card-sub">
                Hostnames only. The extension never reads page content, URLs or
                passwords.
              </p>
            </div>
            <span className="badge">
              <Globe2 size={11} />{" "}
              {!isDesktop
                ? "Desktop"
                : platform.isFirefox
                  ? "Firefox"
                  : isChrome
                    ? "Chrome"
                    : isEdge
                      ? "Edge"
                      : "Desktop browser"}
            </span>
          </div>

          <div className="setup-download-panel">
            <div className="setup-download-copy">
              <span className="setup-download-eyebrow">
                {linked
                  ? "Connected"
                  : detected
                    ? "Installed · connecting"
                    : !isDesktop
                      ? "Desktop only"
                      : !isSupportedDesktop
                        ? "Chrome, Edge or Firefox"
                        : "Recommended for this browser"}
              </span>
              <strong>
                {linked
                  ? "This browser is ready"
                  : detected
                    ? "Extension detected"
                    : !isDesktop
                      ? "Install it on your laptop"
                      : !isSupportedDesktop
                        ? "Open in Chrome, Edge or Firefox"
                        : primary.label}
              </strong>
              <p>
                {linked
                  ? "Site tracking and focus blocking are active. Nothing else to set up."
                  : detected
                    ? "Liveit is connecting this browser to your account automatically."
                    : !isDesktop
                      ? "The extension runs in Chrome, Edge and Firefox on a computer. Open Liveit on your laptop to install it — the Android app is coming later."
                      : platform.isFirefox
                        ? "One click from Mozilla Add-ons — it stays installed and updates itself."
                        : isChrome
                          ? "One click from the Chrome Web Store — it stays installed and updates itself."
                          : isEdge
                            ? "Unzip it, load it once, and leave it running."
                            : "The extension runs in Chrome, Edge and Firefox on desktop. Open Liveit in one of those browsers to install it."}
              </p>
            </div>
            <div className="setup-download-actions">
              {linked ? (
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => navigate("/app")}
                >
                  <ArrowRight size={14} /> Continue to dashboard
                </button>
              ) : detected ? (
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => void connect()}
                  disabled={linkState === "checking"}
                >
                  {linkState === "checking" ? (
                    <RefreshCw size={14} />
                  ) : (
                    <CheckCircle2 size={14} />
                  )}
                  {linkState === "checking"
                    ? "Connecting…"
                    : "Connect this browser"}
                </button>
              ) : (
                !isDesktop ? (
                  <span className="field-hint">
                    Open liveit.site on a laptop to install the extension.
                  </span>
                ) : (
                  <>
                    {primary.store ? (
                      <a
                        className="btn btn-primary"
                        href={primary.href}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        <ExternalLink size={14} /> {primary.label}
                      </a>
                    ) : (
                      <a
                        className="btn btn-primary"
                        href={primary.href}
                        download
                      >
                        <Download size={14} /> {primary.label}
                      </a>
                    )}
                    {secondary.store ? (
                      <a
                        className="btn"
                        href={secondary.href}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        <ExternalLink size={14} /> {secondary.label}
                      </a>
                    ) : (
                      <a className="btn" href={secondary.href} download>
                        <Download size={14} /> {secondary.label}
                      </a>
                    )}
                  </>
                )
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
              <h2 className="card-title">
                Step 2 ·{" "}
                {!isDesktop
                  ? "Install it on a laptop"
                  : platform.isFirefox
                    ? "Add it to Firefox"
                    : isChrome
                      ? "Add it to Chrome"
                      : isEdge
                        ? "Load it in Edge"
                        : "Use Chrome, Edge or Firefox"}
              </h2>
              <p className="card-sub">
                {!isDesktop
                  ? "Phone browsers cannot install extensions. Open this page on a laptop."
                  : platform.isFirefox
                    ? "Install from the official Mozilla Add-ons listing — no developer mode."
                    : isChrome
                      ? "Install from the official Chrome Web Store listing — no developer mode."
                      : isEdge
                        ? "A one-time install that takes about a minute."
                        : "This browser does not run Chrome or Firefox extensions."}
              </p>
            </div>
          </div>
          {!isDesktop ? (
            <p className="empty-note">
              Browsers on a phone cannot install Liveit. Open this page on your
              laptop, install the extension once, and the dashboard will fill
              automatically. The Android app is coming later.
            </p>
          ) : !isSupportedDesktop ? (
            <p className="empty-note">
              The Liveit extension is built for Chrome, Edge and Firefox on
              desktop. Open Liveit in one of those browsers, install the
              extension once, and your dashboard will fill automatically.
            </p>
          ) : platform.isFirefox ? (
            <ol className="browser-steps">
              <li>
                <span>01</span>
                <p>
                  Open the{" "}
                  <a
                    href={FIREFOX_ADDON_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Liveit page on Mozilla Add-ons
                  </a>
                  .
                </p>
              </li>
              <li>
                <span>02</span>
                <p>
                  Choose <strong>Add to Firefox</strong> and approve the
                  permissions.
                </p>
              </li>
              <li>
                <span>03</span>
                <p>
                  Pin Liveit to the toolbar. It starts counting as soon as you
                  browse.
                </p>
              </li>
            </ol>
          ) : isChrome ? (
            <ol className="browser-steps">
              <li>
                <span>01</span>
                <p>
                  Open the{" "}
                  <a
                    href={CHROME_STORE_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Liveit page on the Chrome Web Store
                  </a>
                  .
                </p>
              </li>
              <li>
                <span>02</span>
                <p>
                  Choose <strong>Add to Chrome</strong> and approve the
                  permissions.
                </p>
              </li>
              <li>
                <span>03</span>
                <p>
                  Pin Liveit to the toolbar. It starts counting as soon as you
                  browse.
                </p>
              </li>
            </ol>
          ) : (
            <ol className="browser-steps">
              <li>
                <span>01</span>
                <p>Unzip the download. Keep the folder somewhere permanent.</p>
              </li>
              <li>
                <span>02</span>
                <p>
                  Open <code>edge://extensions</code> and turn on{" "}
                  <strong>Developer mode</strong>.
                </p>
              </li>
              <li>
                <span>03</span>
                <p>
                  Choose <strong>Load unpacked</strong> and select the unzipped
                  folder.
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
          )}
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
                The extension connects to your account automatically.
              </p>
            </div>
          </div>
          <ol className="browser-steps">
            <li>
              <span>01</span>
              <p>Stay signed in to Liveit in this browser.</p>
            </li>
            <li>
              <span>02</span>
              <p>
                The extension pairs with your account and starts syncing. There
                is no token to copy.
              </p>
            </li>
            <li>
              <span>03</span>
              <p>
                If it does not connect, press the button below and reload this
                page.
              </p>
            </li>
          </ol>

          <div className="extension-check-row">
            <div>
              <strong>
                {linked
                  ? "Browser connected"
                  : linkState === "checking"
                    ? "Connecting this browser…"
                    : detected
                      ? "Update the extension to the latest version"
                      : "Extension not detected"}
              </strong>
              <span>
                {linked
                  ? "Site tracking and focus blocking are ready."
                  : detected
                    ? platform.isFirefox
                      ? "Update it from Mozilla Add-ons above, reload it in your browser, then refresh this page."
                      : isChrome
                        ? "Update it from the Chrome Web Store above, reload it in your browser, then refresh this page."
                        : "Download the latest build above, reload it in your browser, then refresh this page."
                    : "Install the extension above, then check again."}
              </span>
            </div>
            <button
              type="button"
              className="btn"
              onClick={() => {
                extension.check();
                void connect();
              }}
              disabled={linkState === "checking"}
            >
              {linked ? <CheckCircle2 size={14} /> : <RefreshCw size={14} />}
              {linked ? "Connected" : "Connect this browser"}
            </button>
          </div>

          <div className="extension-page-foot">
            <Link to="/app/settings" className="btn">
              <SettingsIcon size={14} /> Open settings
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
