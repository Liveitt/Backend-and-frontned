import { motion } from "framer-motion";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { ArrowLeft, RefreshCw } from "lucide-react";
import { Segmented } from "../components/Segmented";
import { AppIcon } from "../components/AppIcon";
import { AnalysisBlock } from "../components/AnalysisBlock";
import { ErrorState, PageSkeleton } from "../components/States";
import { useApi } from "../hooks";
import type { AppAnalysis } from "../types";

const APP_RANGES = ["7", "30", "90"];

export function AppDetailPage() {
  const params = useParams<{ package: string }>();
  const [search, setSearch] = useSearchParams();
  const requestedDays = search.get("days") ?? "30";
  const days = APP_RANGES.includes(requestedDays) ? requestedDays : "30";
  const setDays = (value: string) => {
    const next = new URLSearchParams(search);
    next.set("days", value);
    setSearch(next, { replace: true });
  };

  // React Router already URI-decodes route params once; a second decode
  // would corrupt package names containing literal `%XX` sequences.
  const packageName = params.package ?? "";

  const analysis = useApi<AppAnalysis>(
    packageName
      ? `/apps/${encodeURIComponent(packageName)}/analysis?days=${days}`
      : null,
  );

  const back = (
    <Link to="/app/activity" className="back-link">
      <ArrowLeft size={14} />
      Activity
    </Link>
  );

  if (analysis.loading && !analysis.data) {
    return <PageSkeleton />;
  }

  if (analysis.error && !analysis.data && analysis.errorStatus !== 404) {
    return <ErrorState message={analysis.error} onRetry={analysis.reload} />;
  }

  if (!analysis.data) {
    return (
      <motion.main
        className="page"
      >
        {back}
        <div className="app-detail-head">
          <AppIcon pkg={packageName} size={54} />
          <div className="app-detail-copy">
            <div className="eyebrow">App analysis</div>
            <h1 className="title">No usage yet</h1>
            <p className="page-sub">
              This app has no recorded sessions in the last {days} days.
            </p>
          </div>
          <Segmented
            options={[
              { value: "7", label: "7D" },
              { value: "30", label: "30D" },
              { value: "90", label: "90D" },
            ]}
            value={days}
            onChange={setDays}
            layoutId="app-detail-range"
            label="App analysis range"
          />
        </div>
        <div className="card empty-app-card">
          <p>
            {analysis.errorStatus === 404
              ? `No usage recorded for this app in the last ${days} days.`
              : (analysis.error ?? "No usage recorded for this app.")}
          </p>
          <div className="empty-app-actions">
            <button
              type="button"
              className="btn"
              onClick={analysis.reload}
            >
              <RefreshCw size={14} /> Try again
            </button>
            {back}
          </div>
        </div>
      </motion.main>
    );
  }

  const data = analysis.data;

  return (
    <motion.main
      className="page"
    >
      {back}
      <div className="app-detail-head">
        <AppIcon pkg={packageName} size={54} />
        <div className="app-detail-copy">
          <div className="eyebrow">{data.category}</div>
          <h1 className="title">{data.app_name}</h1>
          <p className="page-sub">
            Every open, close and minute · last {data.days} days ·{" "}
            {data.summary.session_count} sessions
          </p>
        </div>
        <Segmented
          options={[
            { value: "7", label: "7D" },
            { value: "30", label: "30D" },
            { value: "90", label: "90D" },
          ]}
          value={days}
          onChange={setDays}
          layoutId="app-detail-range"
          label="App analysis range"
        />
      </div>

      <section className="card">
        <div className="card-head">
          <div>
            <h2 className="card-title">Full analysis</h2>
            <p className="card-sub">
              Usage over time, a 14-day open/close timeline, hourly use, weekday
              rhythm and session length.
            </p>
          </div>
        </div>
        <AnalysisBlock data={data} />
      </section>
    </motion.main>
  );
}
