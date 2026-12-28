import { useEffect, useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { motion } from "framer-motion";
import { ExternalLink, Star, X } from "lucide-react";
import { useLocation } from "react-router-dom";

import { api } from "../api";
import { useAuth } from "../auth";
import { CHROME_STORE_URL, FIREFOX_ADDON_URL } from "../extension";
import { useFocusTrap } from "../hooks";
import { LEGAL } from "../legal";
import { lockBodyScroll, unlockBodyScroll } from "../scrollLock";
import { clientPlatform } from "../utils";
import { useToast } from "./Toast";

/**
 * Feedback is a courtesy, not a gate. It is offered once from Settings and
 * once in a small prompt after the dashboard has actually been used, then
 * stays quiet for a month (or forever, once sent/rated).
 */
const DONE_PREFIX = "liveit.feedback.done";
const RATED_PREFIX = "liveit.feedback.rated";
const SNOOZE_PREFIX = "liveit.feedback.snooze";
const VISITS_PREFIX = "liveit.feedback.visits";
const SESSION_PREFIX = "liveit.feedback.visit-counted";
const SNOOZE_MS = 30 * 24 * 60 * 60 * 1000;
const SECOND_VISIT_DELAY_MS = 45_000;
const FIRST_VISIT_DELAY_MS = 5 * 60 * 1000;
const SKIP_PROMPT_PATHS = new Set(["/app/focus", "/app/extension"]);

function accountKey(prefix: string, account: string): string {
  return `${prefix}:${account}`;
}

function read(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    /* private mode */
  }
}

function markDone(account: string): void {
  write(accountKey(DONE_PREFIX, account), "1");
}

function markRated(account: string): void {
  write(accountKey(RATED_PREFIX, account), "1");
  markDone(account);
}

function platformLabel(): string {
  const platform = clientPlatform();
  const browser = platform.isFirefox
    ? "Firefox"
    : platform.isChromium
      ? "Chromium"
      : "Other";
  return `${browser} · ${platform.isMobile ? "mobile" : "desktop"}`;
}

export function StarRating({
  value,
  onChange,
  label = "Rate Liveit",
}: {
  value: number | null;
  onChange: (value: number | null) => void;
  label?: string;
}) {
  return (
    <div className="feedback-stars" role="radiogroup" aria-label={label}>
      {[1, 2, 3, 4, 5].map((star) => {
        const active = value !== null && value >= star;
        return (
          <button
            key={star}
            type="button"
            role="radio"
            aria-checked={value === star}
            aria-label={`${star} ${star === 1 ? "star" : "stars"}`}
            className={`feedback-star${active ? " active" : ""}`}
            onClick={() => onChange(value === star ? null : star)}
          >
            <Star
              size={22}
              strokeWidth={1.6}
              fill={active ? "currentColor" : "none"}
              aria-hidden="true"
            />
          </button>
        );
      })}
    </div>
  );
}

/**
 * The same form is used in Settings and in the prompt, so a note written in
 * either place goes through one validation and one success state.
 */
export function FeedbackForm({
  onSent,
  onRated,
}: {
  onSent?: () => void;
  onRated?: () => void;
}) {
  const { user } = useAuth();
  const toast = useToast();
  const platform = clientPlatform();
  const storeUrl = platform.isFirefox ? FIREFOX_ADDON_URL : CHROME_STORE_URL;
  const storeName = platform.isFirefox ? "Firefox Add-ons" : "Chrome Web Store";
  const account = user?.id ?? "anon";
  const [rating, setRating] = useState<number | null>(null);
  const [message, setMessage] = useState("");
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);

  const submit = async (event?: FormEvent) => {
    event?.preventDefault();
    if (sending) return;
    if (!message.trim() && rating === null) {
      toast("Add a note or pick a star rating");
      return;
    }
    setSending(true);
    try {
      await api("/feedback", {
        method: "POST",
        body: JSON.stringify({
          message: message.trim(),
          rating,
          page: window.location.pathname,
          platform: platformLabel(),
        }),
      });
      markDone(account);
      setSent(true);
      toast("Feedback sent — thank you");
      onSent?.();
    } catch (cause) {
      toast(
        cause instanceof Error ? cause.message : "Could not send feedback",
      );
    } finally {
      setSending(false);
    }
  };

  if (sent) {
    return (
      <div className="feedback-thanks" role="status">
        <strong>Thank you — that helps.</strong>
        <p>
          Your note reached the Liveit maker. If a reply is needed, it goes to{" "}
          {user?.email ?? "your account email"}.
        </p>
        <a
          className="btn"
          href={storeUrl}
          target="_blank"
          rel="noopener noreferrer"
          onClick={() => {
            markRated(account);
            onRated?.();
          }}
        >
          <ExternalLink size={13} /> Rate Liveit on {storeName}
        </a>
      </div>
    );
  }

  return (
    <form className="feedback-form" onSubmit={submit}>
      <div className="feedback-rating-row">
        <StarRating value={rating} onChange={setRating} />
        <span className="feedback-rating-label">
          {rating ? `${rating}/5` : "Optional"}
        </span>
      </div>
      <label className="feedback-field">
        <span className="field-label">What should we fix or add?</span>
        <textarea
          className="feedback-textarea"
          value={message}
          maxLength={4000}
          rows={5}
          placeholder="A bug, a missing feature, anything that felt slow or confusing…"
          onChange={(event) => setMessage(event.target.value)}
        />
      </label>
      <div className="feedback-actions">
        <button
          type="submit"
          className="btn btn-primary"
          disabled={sending || (!message.trim() && rating === null)}
        >
          {sending ? "Sending…" : "Send feedback"}
        </button>
        {!platform.isMobile && (
          <a
            className="btn"
            href={storeUrl}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => {
              markRated(account);
              onRated?.();
            }}
          >
            <ExternalLink size={13} /> Rate on {storeName}
          </a>
        )}
      </div>
      <p className="feedback-note">
        Goes straight to the Liveit maker. We&apos;ll reply to{" "}
        {user?.email ?? "your account email"} if needed. Prefer email?{" "}
        <a href={`mailto:${LEGAL.contactEmail}`}>{LEGAL.contactEmail}</a>. The
        extension is live on the Chrome Web Store and Firefox Add-ons.
      </p>
    </form>
  );
}

/**
 * One-time post-use prompt. It waits until the user has actually spent time
 * in the dashboard (five minutes on a first visit, or 45 seconds on a later
 * one), never interrupts Focus/Extension setup, and can be snoozed.
 */
export function FeedbackPrompt() {
  const { user } = useAuth();
  const location = useLocation();
  const account = user?.id ?? "anon";
  const [due, setDue] = useState(false);
  const [open, setOpen] = useState(false);
  const backdropRef = useRef<HTMLDivElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  useFocusTrap(dialogRef, open);

  useEffect(() => {
    if (read(accountKey(DONE_PREFIX, account))) return;
    if (read(accountKey(RATED_PREFIX, account))) return;
    const snoozedUntil = Number(
      read(accountKey(SNOOZE_PREFIX, account)) || 0,
    );
    if (snoozedUntil > Date.now()) return;

    const sessionKey = accountKey(SESSION_PREFIX, account);
    let counted = false;
    try {
      counted = window.sessionStorage.getItem(sessionKey) === "1";
    } catch {
      /* private mode */
    }
    let visits = Number(read(accountKey(VISITS_PREFIX, account)) || 0);
    if (!counted) {
      visits += 1;
      write(accountKey(VISITS_PREFIX, account), String(visits));
      try {
        window.sessionStorage.setItem(sessionKey, "1");
      } catch {
        /* private mode */
      }
    }
    // If storage is blocked, "done/snoozed" can never stick — never nag.
    if (read(accountKey(VISITS_PREFIX, account)) === null) return;

    const delay =
      visits >= 2 ? SECOND_VISIT_DELAY_MS : FIRST_VISIT_DELAY_MS;
    const timer = window.setTimeout(() => setDue(true), delay);
    return () => window.clearTimeout(timer);
  }, [account]);

  useEffect(() => {
    if (!due || open) return;
    const canOpen = () => {
      if (read(accountKey(DONE_PREFIX, account))) return false;
      if (read(accountKey(RATED_PREFIX, account))) return false;
      const snoozedUntil = Number(
        read(accountKey(SNOOZE_PREFIX, account)) || 0,
      );
      if (snoozedUntil > Date.now()) return false;
      if (SKIP_PROMPT_PATHS.has(location.pathname)) return false;
      return !document.querySelector("[data-modal-open]");
    };
    if (canOpen()) {
      setOpen(true);
      return;
    }
    // Wait until any open dialog (day detail or command palette) closes so
    // two focus traps and Escape handlers never stack on top of each other.
    if (typeof MutationObserver === "undefined") return;
    const observer = new MutationObserver(() => {
      if (!canOpen()) return;
      observer.disconnect();
      setOpen(true);
    });
    observer.observe(document.body, { childList: true });
    return () => observer.disconnect();
  }, [account, due, location.pathname, open]);

  useEffect(() => {
    if (!open) return;
    lockBodyScroll();
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      const modals = document.querySelectorAll("[data-modal-open]");
      if (modals.length > 0 && modals[modals.length - 1] !== backdropRef.current) {
        return;
      }
      event.stopImmediatePropagation();
      // Escape counts as "not now": closing without recording it would let
      // the prompt reopen on the next route change.
      write(
        accountKey(SNOOZE_PREFIX, account),
        String(Date.now() + SNOOZE_MS),
      );
      setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => {
      unlockBodyScroll();
      window.removeEventListener("keydown", onKey);
    };
  }, [account, open]);

  if (!open) return null;

  const close = () => setOpen(false);
  const snooze = () => {
    write(
      accountKey(SNOOZE_PREFIX, account),
      String(Date.now() + SNOOZE_MS),
    );
    close();
  };

  return createPortal(
    <motion.div
      ref={backdropRef}
      className="day-modal-backdrop"
      data-modal-open
      role="presentation"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.18 }}
      onClick={snooze}
    >
      <motion.div
        className="day-modal feedback-dialog"
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="feedback-prompt-title"
        initial={{ opacity: 0, y: 14, scale: 0.99 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
        onClick={(event) => event.stopPropagation()}
      >
        <header className="day-modal-head">
          <div>
            <span className="eyebrow">Feedback</span>
            <h2 id="feedback-prompt-title" className="day-modal-title">
              How&apos;s Liveit treating you?
            </h2>
            <p className="day-modal-sub">
              You&apos;ve been using it for a bit. A quick note or rating helps
              decide what to build next.
            </p>
          </div>
          <button
            type="button"
            className="btn day-modal-close"
            aria-label="Close feedback prompt"
            onClick={snooze}
          >
            <X size={14} />
          </button>
        </header>
        <div className="feedback-dialog-body">
          <FeedbackForm onSent={close} onRated={close} />
          <button type="button" className="feedback-dismiss" onClick={snooze}>
            Not now
          </button>
        </div>
      </motion.div>
    </motion.div>,
    document.body,
  );
}
