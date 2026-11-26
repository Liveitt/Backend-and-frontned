import { useCallback, useEffect, useRef, useState } from "react";
import { motion } from "framer-motion";
import {
  Coffee,
  Flame,
  Pause,
  Play,
  RotateCcw,
  ShieldCheck,
  Target,
  Timer,
} from "lucide-react";
import { Link } from "react-router-dom";
import { PageHeader } from "../components/PageHeader";
import { Ring } from "../components/Ring";
import { PageSkeleton, ErrorState } from "../components/States";
import { useToast } from "../components/Toast";
import { useApi } from "../hooks";
import { api } from "../api";
import type { ActivityResponse, FocusLockResponse } from "../types";
import { formatMinutes } from "../utils";

const TECHNIQUES = [
  {
    id: "pomodoro",
    name: "Pomodoro",
    focus: 25,
    break: 5,
    blurb: "25 minutes on, 5 off. The classic starting point.",
  },
  {
    id: "52-17",
    name: "52 / 17",
    focus: 52,
    break: 17,
    blurb: "A longer block for work that needs momentum.",
  },
  {
    id: "deep",
    name: "Deep work",
    focus: 90,
    break: 20,
    blurb: "One long, uninterrupted block. Phone elsewhere.",
  },
  {
    id: "sprint",
    name: "Sprint",
    focus: 45,
    break: 15,
    blurb: "A steady 45-minute push with a short reset.",
  },
];

function clock(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  return `${String(minutes).padStart(2, "0")}:${String(rest).padStart(2, "0")}`;
}

export function FocusPage() {
  const { data, error, reload } = useApi<ActivityResponse>(
    "/activity?range=week",
  );
  const lock = useApi<FocusLockResponse>("/focus/lock");
  const toast = useToast();

  const [techniqueId, setTechniqueId] = useState("pomodoro");
  const [phase, setPhase] = useState<"focus" | "break">("focus");
  const [secondsLeft, setSecondsLeft] = useState(25 * 60);
  const [running, setRunning] = useState(false);
  const [rounds, setRounds] = useState(0);
  const completing = useRef(false);
  const lockQueue = useRef<Promise<unknown>>(Promise.resolve());

  const technique =
    TECHNIQUES.find((item) => item.id === techniqueId) ?? TECHNIQUES[0];

  const logFocus = useCallback(
    async (minutes: number) => {
      try {
        await api("/focus-sessions", {
          method: "POST",
          body: JSON.stringify({ minutes, label: technique.name }),
        });
        reload();
      } catch {
        toast("Could not log that focus block");
      }
    },
    [reload, technique.name, toast],
  );

  const setPhoneLock = useCallback(
    (active: boolean, seconds = 0) => {
      lockQueue.current = lockQueue.current
        .catch(() => undefined)
        .then(() =>
          api<FocusLockResponse>("/focus/lock", {
            method: "PUT",
            body: JSON.stringify({
              active,
              minutes: Math.max(1, Math.ceil(seconds / 60)),
              label: technique.name,
            }),
          }),
        )
        .then(() => lock.reload())
        .catch(() => {
          toast("Could not update the phone focus lock");
        });
    },
    [lock.reload, technique.name, toast],
  );

  useEffect(() => {
    if (!lock.data?.active) return;
    const timer = window.setInterval(() => lock.reload(), 30_000);
    return () => window.clearInterval(timer);
  }, [lock.data?.active, lock.reload]);

  useEffect(() => {
    if (!running) return;

    if (secondsLeft <= 0) {
      if (completing.current) return;
      completing.current = true;
      setRunning(false);

      if (phase === "focus") {
        void setPhoneLock(false);
        void logFocus(technique.focus);
        setRounds((value) => value + 1);
        setPhase("break");
        setSecondsLeft(technique.break * 60);
        toast(`Focus block done — ${technique.break} minute break`);
      } else {
        setPhase("focus");
        setSecondsLeft(technique.focus * 60);
        toast("Break over — ready for the next block");
      }

      window.setTimeout(() => {
        completing.current = false;
      }, 300);
      return;
    }

    const timer = window.setTimeout(
      () => setSecondsLeft((value) => value - 1),
      1000,
    );
    return () => window.clearTimeout(timer);
  }, [running, secondsLeft, phase, technique, logFocus, setPhoneLock, toast]);

  const chooseTechnique = (id: string) => {
    const next = TECHNIQUES.find((item) => item.id === id);
    if (!next) return;
    if (running || lock.data?.active) void setPhoneLock(false);
    setTechniqueId(id);
    setPhase("focus");
    setSecondsLeft(next.focus * 60);
    setRunning(false);
    setRounds(0);
  };

  const toggle = () => {
    if (running) {
      void setPhoneLock(false);
      setRunning(false);
      return;
    }
    const remaining =
      secondsLeft <= 0
        ? (phase === "focus" ? technique.focus : technique.break) * 60
        : secondsLeft;
    if (secondsLeft <= 0) setSecondsLeft(remaining);
    if (phase === "focus") void setPhoneLock(true, remaining);
    setRunning(true);
  };

  const reset = () => {
    if (running || lock.data?.active) void setPhoneLock(false);
    setRunning(false);
    setPhase("focus");
    setSecondsLeft(technique.focus * 60);
  };

  if (error && !data) {
    return <ErrorState message={error} onRetry={reload} />;
  }
  if (!data) {
    return <PageSkeleton />;
  }

  const totalSeconds =
    (phase === "focus" ? technique.focus : technique.break) * 60;

  return (
    <motion.main
      className="page"
    >
      <PageHeader
        eyebrow="Deep work"
        title="Focus"
        subtitle="Pick a method, close the loop, and let the timer decide when to stop."
        actions={
          <span className="badge">
            <Flame size={11} /> {data.stats.current_streak} day streak
          </span>
        }
      />

      <div className="home-stack">
        <motion.section
          className="card focus-timer-card"
          initial={{ opacity: 0, y: 14 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
        >
          <div className="card-head">
            <div>
              <h2 className="card-title">{technique.name}</h2>
              <p className="card-sub">{technique.blurb}</p>
            </div>
            <span className="badge">
              {phase === "focus" ? <Timer size={10} /> : <Coffee size={10} />}
              {phase === "focus" ? "focus" : "break"}
            </span>
          </div>

          <Ring value={totalSeconds - secondsLeft} max={totalSeconds} size={220}>
            <div className="ring-value timer-value">{clock(secondsLeft)}</div>
            <div className="ring-label">
              {running
                ? phase === "focus"
                  ? "stay with it"
                  : "step away"
                : phase === "focus"
                  ? "ready"
                  : "break"}
            </div>
          </Ring>

          <div className="timer-actions">
            <button
              type="button"
              className="btn btn-primary timer-main"
              onClick={toggle}
            >
              {running ? <Pause size={15} /> : <Play size={15} />}
              {running ? "Pause" : secondsLeft === 0 ? "Start again" : "Start"}
            </button>
            <button
              type="button"
              className="btn btn-icon"
              onClick={reset}
              aria-label="Reset timer"
            >
              <RotateCcw size={14} />
            </button>
          </div>

          <div className={`focus-lock${lock.data?.active ? " on" : ""}`}>
            <span className="focus-lock-icon">
              <ShieldCheck size={15} />
            </span>
            <div className="focus-lock-copy">
              <strong>
                {lock.data?.active ? "Focus lock is on" : "Focus lock"}
              </strong>
              <span>
                {lock.data?.active
                  ? lock.data.allowed.length === 0
                    ? "No apps allowed — only phone essentials can open right now."
                    : "Apps you haven't allowed in Settings are blocked on your phone."
                  : "Starting the timer blocks every app you haven't allowed in Settings."}
              </span>
            </div>
            <Link to="/app/settings" className="focus-lock-link">
              {lock.data && lock.data.allowed.length > 0
                ? `${lock.data.allowed.length} allowed`
                : "Choose apps"}
            </Link>
            {lock.data?.active && !running && (
              <button
                type="button"
                className="focus-lock-stop"
                onClick={() => setPhoneLock(false)}
              >
                Stop lock
              </button>
            )}
          </div>

          <div className="focus-meta">
            <span>
              <Target size={13} /> {rounds} {rounds === 1 ? "round" : "rounds"}{" "}
              this method
            </span>
            <span>{formatMinutes(data.today.focus_minutes)} focused today</span>
          </div>
        </motion.section>

      <motion.section
        className="card techniques-card"
        initial={{ opacity: 0, y: 14 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.5, delay: 0.16, ease: [0.22, 1, 0.36, 1] }}
      >
        <div className="card-head">
          <div>
            <h2 className="card-title">Study methods</h2>
            <p className="card-sub">Pick the rhythm that fits the work</p>
          </div>
        </div>
        <div className="technique-grid">
          {TECHNIQUES.map((item) => (
            <button
              type="button"
              key={item.id}
              className={`technique${item.id === techniqueId ? " active" : ""}`}
              aria-pressed={item.id === techniqueId}
              onClick={() => chooseTechnique(item.id)}
            >
              <span className="technique-time">
                {item.focus}/{item.break}
              </span>
              <strong>{item.name}</strong>
              <span className="technique-blurb">{item.blurb}</span>
            </button>
          ))}
        </div>
      </motion.section>
      </div>
    </motion.main>
  );
}
