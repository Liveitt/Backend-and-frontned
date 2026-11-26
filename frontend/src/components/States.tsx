import { WifiOff, RotateCw } from "lucide-react";

export function PageSkeleton() {
  return (
    <main className="page skeleton-page" aria-busy="true" aria-label="Loading">
      <div className="sk-head">
        <div className="sk sk-eyebrow" />
        <div className="sk sk-title" />
        <div className="sk sk-sub" />
      </div>
      <div className="sk-hero card">
        <div className="sk-stat-row">
          {Array.from({ length: 5 }).map((_, index) => (
            <div key={index} className="sk-stat">
              <div className="sk sk-label" />
              <div className="sk sk-value" />
            </div>
          ))}
        </div>
        <div className="sk sk-heat" />
      </div>
      <div className="sk-grid">
        <div className="sk sk-card" />
        <div className="sk sk-card" />
      </div>
    </main>
  );
}

export function ErrorState({
  message,
  onRetry,
}: {
  message: string;
  onRetry: () => void;
}) {
  return (
    <main className="page">
      <div className="error-card card">
        <span className="error-icon">
          <WifiOff size={22} strokeWidth={1.7} />
        </span>
        <h2>Can&apos;t reach the backend</h2>
        <p>
          {message}. Start the stack with{" "}
          <code>docker compose up --build</code> from the project root, then try
          again.
        </p>
        <button type="button" className="btn btn-primary" onClick={onRetry}>
          <RotateCw size={14} /> Retry
        </button>
      </div>
    </main>
  );
}
