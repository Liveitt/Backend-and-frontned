import type { ReactNode } from "react";
import { useEffect } from "react";
import { Link } from "react-router-dom";
import { ArrowLeft } from "lucide-react";
import { useAuth } from "../auth";
import { LEGAL } from "../legal";
import { DonateLink } from "./DonateLink";

export function LegalFooter() {
  return (
    <footer className="legal-footer">
      <div className="legal-footer-top">
        <span>
          © {new Date().getFullYear()} {LEGAL.operator}
        </span>
        <span>Built for one person at a time.</span>
      </div>
      <nav className="legal-footer-links" aria-label="Legal">
        <Link to="/about">About</Link>
        <Link to="/privacy">Privacy</Link>
        <Link to="/terms">Terms</Link>
        <Link to="/cookies">Cookies</Link>
        <Link to="/data-deletion">Data deletion</Link>
        <Link to="/accessibility">Accessibility</Link>
        <Link to="/contact">Contact</Link>
        <Link to="/complaints">Complaints</Link>
        <DonateLink />
      </nav>
    </footer>
  );
}

export function LegalSection({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <section className="legal-section">
      <h2>{title}</h2>
      {children}
    </section>
  );
}

export function LegalLayout({
  eyebrow,
  title,
  intro,
  children,
}: {
  eyebrow: string;
  title: string;
  intro?: string;
  children: ReactNode;
}) {
  const { user } = useAuth();
  const backTo = user ? "/app" : "/";

  useEffect(() => {
    const previous = document.title;
    document.title = title.includes(LEGAL.appName)
      ? title
      : `${title} · ${LEGAL.appName}`;
    return () => {
      document.title = previous || "Liveit";
    };
  }, [title]);

  return (
    <div className="legal-page">
      <header className="legal-top">
        <Link to="/" className="legal-brand" aria-label="Liveit home">
          <span className="brand-mark">
            <span className="brand-pulse" />
          </span>
          <span className="brand-word">Liveit</span>
        </Link>
        <Link to={backTo} className="legal-back">
          <ArrowLeft size={14} />
          {user ? "Dashboard" : "Home"}
        </Link>
      </header>

      <main className="legal-main">
        <span className="eyebrow">{eyebrow}</span>
        <h1 className="legal-title">{title}</h1>
        {intro && <p className="legal-intro">{intro}</p>}
        <p className="legal-meta">
          Last updated {LEGAL.lastUpdated} · Applies to {LEGAL.appName}
        </p>
        <div className="legal-body">{children}</div>
      </main>

      <LegalFooter />
    </div>
  );
}
