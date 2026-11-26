import { type ReactNode } from "react";
import { useReducedMotion } from "framer-motion";
import {
  Area,
  Bar,
  BarChart,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { CountUp } from "./CountUp";
import type { AppAnalysis } from "../types";
import { formatMinutes, formatNumber } from "../utils";

const axisTick = { fill: "#8a8a8a", fontSize: 10.5 };

function clock(iso: string): string {
  return new Date(iso).toLocaleTimeString("en-US", {
    hour: "2-digit",
    minute: "2-digit",
  });
}

function dateTime(iso: string | null): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function hourLabel(hour: number): string {
  return String(hour).padStart(2, "0");
}

function Tip({ active, payload, label }: any) {
  if (!active || !payload?.length) return null;
  const title =
    typeof label === "number" ? `${hourLabel(label)}:00` : String(label);
  return (
    <div className="chart-tip">
      <strong>{title}</strong>
      {payload.map((item: any) => {
        const count =
          item.dataKey === "opens" ||
          item.dataKey === "count" ||
          item.dataKey === "reels";
        return (
          <span key={item.dataKey}>
            <i style={{ background: item.color ?? item.stroke ?? "#8a8a8a" }} />
            {item.name}: {count ? formatNumber(item.value) : formatMinutes(item.value)}
          </span>
        );
      })}
    </div>
  );
}

function AnalysisChart({
  title,
  subtitle,
  children,
  className = "",
}: {
  title: string;
  subtitle: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={`analysis-chart ${className}`}>
      <div className="analysis-chart-head">
        <h3>{title}</h3>
        <p>{subtitle}</p>
      </div>
      <div className="analysis-chart-body">{children}</div>
    </div>
  );
}

export function AnalysisBlock({ data }: { data: AppAnalysis }) {
  const summary = data.summary;
  const reduceMotion = useReducedMotion();
  const isOverall = data.package === "all";
  const maxDaily = Math.max(0, ...data.daily.map((point) => point.minutes));
  const tickTime = (value: number) =>
    maxDaily <= 60 ? `${Math.round(value)}m` : `${Math.round(value / 60)}h`;

  return (
    <div className="analysis">
      <div className="analysis-stats">
        <div>
          <span>Total time</span>
          <strong>
            <CountUp value={summary.total_minutes / 60} suffix="h" />
          </strong>
        </div>
        <div>
          <span>Opens</span>
          <strong>
            <CountUp value={summary.opens} />
          </strong>
        </div>
        <div>
          <span>Clicks</span>
          <strong>
            <CountUp value={summary.touches} />
          </strong>
        </div>
        <div>
          <span>Avg session</span>
          <strong>
            <CountUp value={summary.avg_session_minutes} suffix="m" />
          </strong>
        </div>
        <div>
          <span>Longest</span>
          <strong>
            <CountUp value={summary.longest_session_minutes} suffix="m" />
          </strong>
        </div>
        <div>
          <span>Last closed</span>
          <strong className="sm">{dateTime(summary.last_closed)}</strong>
        </div>
        <div>
          <span>Peak hour</span>
          <strong>{hourLabel(summary.peak_hour)}:00</strong>
        </div>
        <div>
          <span>Reels</span>
          <strong>
            <CountUp value={summary.reels} />
          </strong>
        </div>
      </div>

      <AnalysisChart
        title="Usage over time"
        subtitle={`Time and opens · last ${data.days} days`}
        className="wide"
      >
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart
            data={data.daily}
            margin={{ top: 8, right: 8, left: 0, bottom: 0 }}
          >
            <defs>
              <linearGradient id="appDailyFill" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#ededed" stopOpacity={0.22} />
                <stop offset="100%" stopColor="#ededed" stopOpacity={0} />
              </linearGradient>
            </defs>
            <CartesianGrid
              strokeDasharray="2 7"
              vertical={false}
              stroke="rgba(255,245,232,0.055)"
            />
            <XAxis
              dataKey="label"
              tick={axisTick}
              tickLine={false}
              axisLine={false}
              minTickGap={36}
              dy={8}
            />
            <YAxis
              yAxisId="left"
              tick={axisTick}
              tickLine={false}
              axisLine={false}
              width={36}
              tickFormatter={tickTime}
            />
            <YAxis yAxisId="right" orientation="right" hide />
            <Tooltip content={<Tip />} />
            <Area
              yAxisId="left"
              type="monotone"
              dataKey="minutes"
              name="Time"
              stroke="#ededed"
              strokeWidth={2}
              fill="url(#appDailyFill)"
              dot={false}
              isAnimationActive={!reduceMotion}
              animationDuration={600}
            />
            <Line
              yAxisId="right"
              type="monotone"
              dataKey="opens"
              name="Opens"
              stroke="#8a8a8a"
              strokeWidth={1.4}
              strokeDasharray="4 4"
              dot={false}
              isAnimationActive={!reduceMotion}
              animationDuration={600}
            />
          </ComposedChart>
        </ResponsiveContainer>
      </AnalysisChart>

      <div className="analysis-grid">
        <AnalysisChart title="When it opens" subtitle="Opens by hour of day">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={data.hourly}
              margin={{ top: 4, right: 4, left: 0, bottom: 0 }}
              barCategoryGap="18%"
            >
              <CartesianGrid
                strokeDasharray="2 7"
                vertical={false}
                stroke="rgba(255,245,232,0.05)"
              />
              <XAxis
                dataKey="hour"
                tick={axisTick}
                tickLine={false}
                axisLine={false}
                interval={3}
                tickFormatter={(value: number) => hourLabel(value)}
                dy={6}
              />
              <YAxis hide />
              <Tooltip content={<Tip />} cursor={{ fill: "rgba(255,245,232,0.04)" }} />
              <Bar
                dataKey="opens"
                name="Opens"
                fill="#8a8a8a"
                radius={[3, 3, 1, 1]}
                isAnimationActive={!reduceMotion}
                animationDuration={600}
              />
            </BarChart>
          </ResponsiveContainer>
        </AnalysisChart>

        <AnalysisChart title="When it is used" subtitle="Minutes by hour of day">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={data.hourly}
              margin={{ top: 4, right: 4, left: 0, bottom: 0 }}
              barCategoryGap="18%"
            >
              <CartesianGrid
                strokeDasharray="2 7"
                vertical={false}
                stroke="rgba(255,245,232,0.05)"
              />
              <XAxis
                dataKey="hour"
                tick={axisTick}
                tickLine={false}
                axisLine={false}
                interval={3}
                tickFormatter={(value: number) => hourLabel(value)}
                dy={6}
              />
              <YAxis hide />
              <Tooltip content={<Tip />} cursor={{ fill: "rgba(255,245,232,0.04)" }} />
              <Bar
                dataKey="minutes"
                name="Time"
                fill="#ededed"
                radius={[3, 3, 1, 1]}
                isAnimationActive={!reduceMotion}
                animationDuration={600}
              />
            </BarChart>
          </ResponsiveContainer>
        </AnalysisChart>
      </div>

      <div className="analysis-grid">
        <AnalysisChart title="By weekday" subtitle="Total time on each day">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={data.weekdays}
              margin={{ top: 4, right: 4, left: 0, bottom: 0 }}
              barCategoryGap="28%"
            >
              <CartesianGrid
                strokeDasharray="2 7"
                vertical={false}
                stroke="rgba(255,245,232,0.05)"
              />
              <XAxis
                dataKey="day"
                tick={axisTick}
                tickLine={false}
                axisLine={false}
                dy={6}
              />
              <YAxis hide />
              <Tooltip content={<Tip />} cursor={{ fill: "rgba(255,245,232,0.04)" }} />
              <Bar
                dataKey="minutes"
                name="Time"
                fill="#b0b0b0"
                radius={[4, 4, 1, 1]}
                isAnimationActive={!reduceMotion}
                animationDuration={600}
              />
            </BarChart>
          </ResponsiveContainer>
        </AnalysisChart>

        <AnalysisChart title="Session length" subtitle="How long each visit lasts">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={data.durations}
              margin={{ top: 4, right: 4, left: 0, bottom: 0 }}
              barCategoryGap="28%"
            >
              <CartesianGrid
                strokeDasharray="2 7"
                vertical={false}
                stroke="rgba(255,245,232,0.05)"
              />
              <XAxis
                dataKey="label"
                tick={axisTick}
                tickLine={false}
                axisLine={false}
                dy={6}
              />
              <YAxis hide />
              <Tooltip content={<Tip />} cursor={{ fill: "rgba(255,245,232,0.04)" }} />
              <Bar
                dataKey="count"
                name="Sessions"
                fill="#6f6f6f"
                radius={[4, 4, 1, 1]}
                isAnimationActive={!reduceMotion}
                animationDuration={600}
              />
            </BarChart>
          </ResponsiveContainer>
        </AnalysisChart>
      </div>

      <div className="sessions-block">
        <div className="analysis-chart-head">
          <h3>Recent sessions</h3>
          <p>Opened → closed, most recent first</p>
        </div>
        <ul className="session-list">
          {data.sessions.map((session, index) => (
            <li key={`${session.start}-${index}`}>
              {isOverall && (
                <span className="session-app">{session.app_name ?? "App"}</span>
              )}
              <span className="session-time">
                {clock(session.start)} → {clock(session.end)}
              </span>
              <span className="session-duration">
                {formatMinutes(session.minutes)}
              </span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
