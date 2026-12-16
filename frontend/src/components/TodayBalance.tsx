import { motion } from "framer-motion";
import { ArrowRight, Clock3, Lightbulb, Target } from "lucide-react";
import { Link } from "react-router-dom";
import { CountUp } from "./CountUp";
import type { ActivityResponse } from "../types";
import { formatMinutes, formatNumber } from "../utils";

function bar(value: number, max: number): string {
  if (max <= 0) return "0";
  return String(Math.min(1, Math.max(0, value / max)));
}

export function TodayBalance({ data }: { data: ActivityResponse }) {
  const { today, goal_minutes: goal, screen_budget: budget } = data;
  const focusLeft = Math.max(0, goal - today.focus_minutes);
  const overBudget = today.screen_minutes > budget;
  const budgetLeft = Math.max(0, budget - today.screen_minutes);

  let nudge: string;
  let tone: "calm" | "win" | "warn" = "calm";
  if (today.focus_minutes === 0 && today.screen_minutes === 0) {
    nudge = "No sync yet today — your numbers update when the browser extension syncs.";
  } else if (overBudget) {
    tone = "warn";
    nudge = `You're ${formatMinutes(
      today.screen_minutes - budget,
    )} over your screen budget. A good moment to step away for a bit.`;
  } else if (today.focus_minutes >= goal) {
    tone = "win";
    nudge = "Focus goal met. Anything else today is a bonus.";
  } else if (focusLeft <= 60) {
    nudge = `${formatMinutes(focusLeft)} of focus left to hit today's goal.`;
  } else {
    nudge = "Start one focus block to move today's goal forward.";
  }

  return (
    <motion.section
      className="card balance-card"
      initial={{ opacity: 0, y: 14 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.5, delay: 0.05, ease: [0.22, 1, 0.36, 1] }}
      aria-labelledby="today-balance-title"
    >
      <div className="card-head">
        <div>
          <h2 className="card-title" id="today-balance-title">
            <Target size={15} aria-hidden="true" /> Today&apos;s balance
          </h2>
          <p className="card-sub">Focus earned against the screen budget.</p>
        </div>
        <Link to="/app/activity" className="btn">
          Activity <ArrowRight size={14} />
        </Link>
      </div>

      <div className="balance-body">
        <div className="balance-row">
          <div className="balance-row-head">
            <span>
              <Target size={13} aria-hidden="true" /> Focus goal
            </span>
            <strong>
              <CountUp value={today.focus_minutes} suffix="m" /> /{" "}
              {formatMinutes(goal)}
            </strong>
          </div>
          <div
            className="balance-bar"
            role="progressbar"
            aria-label="Daily focus goal"
            aria-valuemin={0}
            aria-valuemax={goal}
            aria-valuenow={Math.min(today.focus_minutes, goal)}
          >
            <span style={{ transform: `scaleX(${bar(today.focus_minutes, goal)})` }} />
          </div>
        </div>

        <div className={`balance-row${overBudget ? " over" : ""}`}>
          <div className="balance-row-head">
            <span>
              <Clock3 size={13} aria-hidden="true" /> Screen budget
            </span>
            <strong>
              {formatMinutes(today.screen_minutes)} / {formatMinutes(budget)}
            </strong>
          </div>
          <div
            className="balance-bar"
            role="progressbar"
            aria-label="Daily screen budget"
            aria-valuemin={0}
            aria-valuemax={budget}
            aria-valuenow={Math.min(today.screen_minutes, budget)}
          >
            <span style={{ transform: `scaleX(${bar(today.screen_minutes, budget)})` }} />
          </div>
          <em className={overBudget ? "balance-left over" : "balance-left"}>
            {overBudget
              ? `${formatMinutes(today.screen_minutes - budget)} over`
              : `${formatMinutes(budgetLeft)} left today`}
          </em>
        </div>

        <p className={`balance-nudge ${tone}`}>
          <Lightbulb size={14} aria-hidden="true" /> {nudge}
        </p>

        <div className="balance-foot">
          <span>
            {formatNumber(today.opens)} opens · {formatNumber(today.reels)} reels
            today
          </span>
          <Link to="/app/focus" className="btn btn-primary">
            Start a focus block <ArrowRight size={14} />
          </Link>
        </div>
      </div>
    </motion.section>
  );
}
