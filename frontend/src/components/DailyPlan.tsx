import { useEffect, useRef, useState, type FormEvent } from "react";
import { motion } from "framer-motion";
import {
  Check,
  ListChecks,
  Plus,
  RotateCcw,
  Sparkles,
  X,
} from "lucide-react";
import { api } from "../api";
import { useApi } from "../hooks";
import { useToast } from "./Toast";
import type { CarryOverResponse, Goal, GoalsResponse } from "../types";

const CATEGORY = "Today";

export function DailyPlan() {
  const { data, error, reload } = useApi<GoalsResponse>("/goals");
  const toast = useToast();
  const [intention, setIntention] = useState("");
  const [title, setTitle] = useState("");
  const [pending, setPending] = useState<string | null>(null);
  const [intentionSaving, setIntentionSaving] = useState(false);
  const savedIntention = useRef("");
  const intentionRef = useRef("");
  const goalInput = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!data) return;
    // Never clobber text the person is typing or has not saved yet. The
    // cached response paints first and is replaced by a fresh one a moment
    // later; without this guard that refresh wiped mid-sentence input.
    if (intentionRef.current !== savedIntention.current) {
      savedIntention.current = data.intention;
      return;
    }
    setIntention(data.intention);
    intentionRef.current = data.intention;
    savedIntention.current = data.intention;
  }, [data]);

  const saveIntention = async () => {
    const value = intention.trim().slice(0, 280);
    if (value === savedIntention.current) return;
    setIntentionSaving(true);
    try {
      await api("/intention", {
        method: "PUT",
        body: JSON.stringify({ text: value }),
      });
      savedIntention.current = value;
      // Only mirror the saved value when nothing new was typed meanwhile.
      if (intentionRef.current === value) {
        setIntention(value);
        intentionRef.current = value;
      }
      toast(value ? "Intention saved" : "Intention cleared");
    } catch {
      // Keep whatever is on screen; a failed save must not erase typing.
      toast("Could not save that intention");
    } finally {
      setIntentionSaving(false);
    }
  };

  const addGoal = async (event: FormEvent) => {
    event.preventDefault();
    const value = title.trim();
    if (pending) return;
    if (!value) {
      goalInput.current?.focus();
      return;
    }
    setPending("new");
    try {
      await api<Goal>("/goals", {
        method: "POST",
        body: JSON.stringify({ title: value, category: CATEGORY }),
      });
      setTitle("");
      reload();
    } catch {
      toast("Could not add that goal");
    } finally {
      setPending(null);
    }
  };

  const toggleGoal = async (goal: Goal) => {
    if (pending) return;
    setPending(String(goal.id));
    try {
      await api(`/goals/${goal.id}`, {
        method: "PATCH",
        body: JSON.stringify({ done: !goal.done }),
      });
      reload();
    } catch {
      toast("Could not update that goal");
    } finally {
      setPending(null);
    }
  };

  const removeGoal = async (goal: Goal) => {
    if (pending) return;
    setPending(String(goal.id));
    try {
      await api(`/goals/${goal.id}`, { method: "DELETE" });
      reload();
    } catch {
      toast("Could not remove that goal");
    } finally {
      setPending(null);
    }
  };

  const carryOver = async () => {
    if (pending) return;
    setPending("carry");
    try {
      const result = await api<CarryOverResponse>("/goals/carry-over", {
        method: "POST",
      });
      toast(
        result.copied > 0
          ? `Brought over ${result.copied} unfinished ${
              result.copied === 1 ? "goal" : "goals"
            }`
          : "Nothing left to carry over",
      );
      reload();
    } catch {
      toast("Could not carry goals over");
    } finally {
      setPending(null);
    }
  };

  const goals = data?.goals ?? [];
  const done = data?.progress.done ?? 0;
  const total = data?.progress.total ?? 0;
  const pct = total > 0 ? Math.round((done / total) * 100) : 0;

  return (
    <motion.section
      className="card plan-card"
      id="today-plan"
      initial={{ opacity: 0, y: 14 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
      aria-labelledby="today-plan-title"
    >
      <div className="card-head">
        <div>
          <h2 className="card-title" id="today-plan-title">
            <ListChecks size={15} aria-hidden="true" /> Today&apos;s plan
          </h2>
          <p className="card-sub">One intention, a few honest goals.</p>
        </div>
        <span className="progress-pill" aria-label={`${done} of ${total} goals done`}>
          {total > 0 ? `${done}/${total} done` : "no goals yet"}
        </span>
      </div>

      <div className="plan-body">
        <label className="plan-intention" htmlFor="plan-intention">
          <span className="plan-label">
            <Sparkles size={12} aria-hidden="true" /> Today&apos;s intention
          </span>
          <span className="plan-intention-row">
            <textarea
              id="plan-intention"
              rows={2}
              maxLength={280}
              value={intention}
              placeholder="What would make today feel complete?"
              onChange={(event) => {
                setIntention(event.target.value);
                intentionRef.current = event.target.value;
              }}
              onBlur={saveIntention}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.shiftKey) {
                  event.preventDefault();
                  event.currentTarget.blur();
                }
              }}
              disabled={!data}
            />
            {intentionSaving && <em className="plan-saving">saving…</em>}
          </span>
        </label>

        {total > 0 && done === total && (
          <p className="plan-done">
            <Check size={13} aria-hidden="true" /> All {total} done. Protect the
            rest of the day.
          </p>
        )}

        {total > 0 && (
          <div
            className="plan-progress"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={total}
            aria-valuenow={done}
            aria-label="Goals completed today"
          >
            <span style={{ transform: `scaleX(${pct / 100})` }} />
          </div>
        )}

        {!data ? (
          <div className="plan-empty">
            <p>
              {error
                ? `Could not load today's plan: ${error}`
                : "Loading today's plan…"}
            </p>
            {error && (
              <button type="button" className="plan-carry" onClick={reload}>
                <RotateCcw size={13} /> Try again
              </button>
            )}
          </div>
        ) : goals.length === 0 ? (
          <div className="plan-empty">
            <p>No goals yet. Add the one thing that would make today count.</p>
            <button
              type="button"
              className="plan-carry"
              onClick={carryOver}
              disabled={pending === "carry"}
            >
              <RotateCcw size={13} /> Carry over unfinished goals
            </button>
          </div>
        ) : (
          <ul className="plan-goals">
            {goals.map((goal) => (
              <li key={goal.id} className={`plan-goal${goal.done ? " done" : ""}`}>
                <button
                  type="button"
                  className="plan-check"
                  aria-pressed={goal.done}
                  aria-label={
                    goal.done ? `Mark ${goal.title} as not done` : `Complete ${goal.title}`
                  }
                  onClick={() => toggleGoal(goal)}
                  disabled={pending === String(goal.id)}
                >
                  {goal.done && <Check size={12} strokeWidth={3} />}
                </button>
                <span className="plan-goal-title">{goal.title}</span>
                <span className="plan-goal-cat">{goal.category}</span>
                <button
                  type="button"
                  className="plan-remove"
                  aria-label={`Remove ${goal.title}`}
                  onClick={() => removeGoal(goal)}
                  disabled={pending === String(goal.id)}
                >
                  <X size={13} />
                </button>
              </li>
            ))}
          </ul>
        )}

        <form className="plan-add" onSubmit={addGoal}>
          <label className="sr-only" htmlFor="plan-new-goal">
            Add a goal for today
          </label>
          <input
            id="plan-new-goal"
            ref={goalInput}
            type="text"
            maxLength={240}
            value={title}
            placeholder="Add a goal…"
            onChange={(event) => setTitle(event.target.value)}
            disabled={!data || pending === "new"}
          />
          <button
            type="submit"
            className="btn btn-primary plan-add-btn"
            disabled={!data || pending === "new"}
          >
            <Plus size={14} /> Add
          </button>
        </form>
      </div>
    </motion.section>
  );
}
