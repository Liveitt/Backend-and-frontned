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

/** Recompute the day's progress from the goals themselves.
 *
 * The list is the source of truth. A server bundle can be a frame behind
 * while a mutation is in flight, and trusting its stale `progress` was what
 * made the card jump to "all done" at the wrong time.
 */
function withGoals(bundle: GoalsResponse, goals: Goal[]): GoalsResponse {
  const done = goals.reduce((count, goal) => count + (goal.done ? 1 : 0), 0);
  return {
    ...bundle,
    goals,
    progress: { done, total: goals.length },
  };
}

function sortGoals(goals: Goal[]): Goal[] {
  return [...goals].sort(
    (a, b) => a.position - b.position || a.id.localeCompare(b.id),
  );
}

/** Optimistic goals get a temporary client-side id until the server replies. */
const TEMP_PREFIX = "tmp_";
function isTempId(id: string): boolean {
  return id.startsWith(TEMP_PREFIX);
}

export function DailyPlan() {
  const { data, error, reload, mutate } = useApi<GoalsResponse>("/goals");
  const toast = useToast();
  const [intention, setIntention] = useState("");
  const [title, setTitle] = useState("");
  const [adding, setAdding] = useState(false);
  const [carrying, setCarrying] = useState(false);
  const [pendingIds, setPendingIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [intentionSaving, setIntentionSaving] = useState(false);
  const savedIntention = useRef("");
  const intentionRef = useRef("");
  const goalInput = useRef<HTMLInputElement | null>(null);
  // A ref mirrors the rendered pending set so two clicks in the same tick
  // cannot start two mutations for one goal.
  const inFlight = useRef<Set<string>>(new Set());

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
    const raw = intentionRef.current;
    const value = raw.trim().slice(0, 280);
    if (value === savedIntention.current) {
      if (raw !== value) {
        setIntention(value);
        intentionRef.current = value;
      }
      return;
    }
    setIntentionSaving(true);
    try {
      await api("/intention", {
        method: "PUT",
        body: JSON.stringify({ text: value }),
      });
      savedIntention.current = value;
      // Keep the in-memory /goals cache in sync so switching pages and
      // coming back does not flash the previous intention before refetch.
      editPlan((bundle) => ({ ...bundle, intention: value }));
      // Only mirror the saved value when nothing new was typed meanwhile.
      if (intentionRef.current === raw) {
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

  const editPlan = (edit: (bundle: GoalsResponse) => GoalsResponse) => {
    mutate((previous) => (previous ? edit(previous) : previous));
  };

  const replaceGoal = (id: string, next: Goal) => {
    editPlan((bundle) =>
      withGoals(
        bundle,
        bundle.goals.map((goal) => (goal.id === id ? next : goal)),
      ),
    );
  };

  const beginGoal = (id: string) => {
    if (inFlight.current.has(id)) return false;
    inFlight.current.add(id);
    setPendingIds(new Set(inFlight.current));
    return true;
  };

  const endGoal = (id: string) => {
    inFlight.current.delete(id);
    setPendingIds(new Set(inFlight.current));
  };

  const addGoal = async (event: FormEvent) => {
    event.preventDefault();
    const value = title.trim();
    if (adding) return;
    if (!value) {
      goalInput.current?.focus();
      return;
    }

    // Paint the new goal immediately; the temporary id never reaches the API.
    const tempId = `${TEMP_PREFIX}${Date.now()}_${Math.random()
      .toString(36)
      .slice(2, 8)}`;
    const nextPosition =
      Math.max(-1, ...(data?.goals ?? []).map((goal) => goal.position)) + 1;
    const optimistic: Goal = {
      id: tempId,
      title: value,
      category: CATEGORY,
      done: false,
      position: nextPosition,
    };
    setAdding(true);
    setTitle("");
    editPlan((bundle) => withGoals(bundle, [...bundle.goals, optimistic]));

    try {
      const saved = await api<Goal>("/goals", {
        method: "POST",
        body: JSON.stringify({ title: value, category: CATEGORY }),
      });
      editPlan((bundle) => {
        if (bundle.goals.some((goal) => goal.id === tempId)) {
          return withGoals(
            bundle,
            bundle.goals.map((goal) => (goal.id === tempId ? saved : goal)),
          );
        }
        if (bundle.goals.some((goal) => goal.id === saved.id)) {
          return bundle;
        }
        return withGoals(bundle, [...bundle.goals, saved]);
      });
    } catch {
      editPlan((bundle) =>
        withGoals(
          bundle,
          bundle.goals.filter((goal) => goal.id !== tempId),
        ),
      );
      setTitle(value);
      toast("Could not add that goal");
    } finally {
      setAdding(false);
      goalInput.current?.focus();
    }
  };

  const toggleGoal = async (goal: Goal) => {
    if (isTempId(goal.id) || !beginGoal(goal.id)) return;
    const nextDone = !goal.done;
    const previousDone = goal.done;

    replaceGoal(goal.id, { ...goal, done: nextDone });
    try {
      const saved = await api<Goal>(`/goals/${goal.id}`, {
        method: "PATCH",
        body: JSON.stringify({ done: nextDone }),
      });
      replaceGoal(saved.id, saved);
    } catch {
      replaceGoal(goal.id, { ...goal, done: previousDone });
      toast("Could not update that goal");
    } finally {
      endGoal(goal.id);
    }
  };

  const removeGoal = async (goal: Goal) => {
    if (isTempId(goal.id) || !beginGoal(goal.id)) return;
    const snapshot = data?.goals ?? [];
    const index = snapshot.findIndex((item) => item.id === goal.id);

    editPlan((bundle) =>
      withGoals(
        bundle,
        bundle.goals.filter((item) => item.id !== goal.id),
      ),
    );

    try {
      await api(`/goals/${goal.id}`, { method: "DELETE" });
    } catch {
      // Put it back where it was, unless a refresh already restored it.
      editPlan((bundle) => {
        if (bundle.goals.some((item) => item.id === goal.id)) return bundle;
        const goals = [...bundle.goals];
        goals.splice(Math.max(0, index), 0, goal);
        return withGoals(bundle, sortGoals(goals));
      });
      toast("Could not remove that goal");
    } finally {
      endGoal(goal.id);
    }
  };

  const carryOver = async () => {
    if (carrying) return;
    setCarrying(true);
    try {
      const result = await api<CarryOverResponse>("/goals/carry-over", {
        method: "POST",
      });
      mutate(result);
      toast(
        result.copied > 0
          ? `Brought over ${result.copied} unfinished ${
              result.copied === 1 ? "goal" : "goals"
            }`
          : "Nothing left to carry over",
      );
    } catch {
      toast("Could not carry goals over");
    } finally {
      setCarrying(false);
    }
  };

  const goals = sortGoals(data?.goals ?? []);
  const total = goals.length;
  const done = goals.reduce((count, goal) => count + (goal.done ? 1 : 0), 0);
  const remaining = total - done;
  const allDone = total > 0 && done === total;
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
        <span
          className={`progress-pill${allDone ? " is-complete" : ""}`}
          aria-label={`${done} of ${total} goals done`}
        >
          {total === 0
            ? "no goals yet"
            : allDone
              ? "all done"
              : `${done} of ${total}`}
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

        <p className="sr-only" role="status" aria-live="polite">
          {total === 0
            ? ""
            : allDone
              ? `All ${total} goals done.`
              : `${done} of ${total} goals done, ${remaining} left.`}
        </p>

        {allDone ? (
          <p className="plan-done">
            <Check size={13} aria-hidden="true" /> Today&apos;s plan is complete.
          </p>
        ) : total > 0 ? (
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
        ) : null}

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
        ) : total === 0 ? (
          <div className="plan-empty">
            <p>No goals yet. Add the one thing that would make today count.</p>
            <button
              type="button"
              className="plan-carry"
              onClick={carryOver}
              disabled={carrying}
            >
              <RotateCcw size={13} /> Carry over unfinished goals
            </button>
          </div>
        ) : (
          <ul className="plan-goals">
            {goals.map((goal) => {
              const pending = pendingIds.has(goal.id);
              return (
                <li
                  key={goal.id}
                  className={`plan-goal${goal.done ? " done" : ""}${
                    pending ? " is-pending" : ""
                  }`}
                >
                  <button
                    type="button"
                    className="plan-check"
                    aria-pressed={goal.done}
                    aria-label={
                      goal.done
                        ? `Mark ${goal.title} as not done`
                        : `Complete ${goal.title}`
                    }
                    onClick={() => toggleGoal(goal)}
                    disabled={pending || isTempId(goal.id)}
                  >
                    {goal.done && <Check size={12} strokeWidth={3} />}
                  </button>
                  <span className="plan-goal-title">{goal.title}</span>
                  {goal.category && goal.category !== CATEGORY && (
                    <span className="plan-goal-cat">{goal.category}</span>
                  )}
                  <button
                    type="button"
                    className="plan-remove"
                    aria-label={`Remove ${goal.title}`}
                    onClick={() => removeGoal(goal)}
                    disabled={pending || isTempId(goal.id)}
                  >
                    <X size={13} />
                  </button>
                </li>
              );
            })}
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
            disabled={!data || adding}
          />
          <button
            type="submit"
            className="btn btn-primary plan-add-btn"
            disabled={!data || adding}
          >
            <Plus size={14} /> {adding ? "Adding…" : "Add"}
          </button>
        </form>
      </div>
    </motion.section>
  );
}
