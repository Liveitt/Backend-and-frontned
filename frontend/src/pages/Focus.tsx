import { useCallback, useEffect, useRef, useState } from "react";
import { motion } from "framer-motion";
import {
  Check,
  Coffee,
  Flame,
  Pause,
  Play,
  RotateCcw,
  Target,
  Timer,
} from "lucide-react";
import { PageHeader } from "../components/PageHeader";
import { Ring } from "../components/Ring";
import { PageSkeleton, ErrorState } from "../components/States";
import { useToast } from "../components/Toast";
import { useApi } from "../hooks";
import { api } from "../api";
import type { ActivityResponse } from "../types";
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

const RITUALS = [
  "Phone in another room",
  "One tab, one task",
  "Water within reach",
  "Notifications off",
];

const TIPS = [
  "Write the next action before you start the timer.",
  "When you want to switch, note it and stay two more minutes.",
  "End each block by writing where the next one begins.",
  "Protect the first hour; the rest of the day follows it.",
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
  const toast = useToast();

  const [techniqueId, setTechniqueId] = useState("pomodoro");
  const [phase, setPhase] = useState<"focus" | "break">("focus");
  const [secondsLeft, setSecondsLeft] = useState(25 * 60);
  const [running, setRunning] = useState(false);
  const [rounds, setRounds] = useState(0);
  const [checked, setChecked] = useState<boolean[]>(
    RITUALS.map(() => false),
  );
  const completing = useRef(false);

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

  useEffect(() => {
    if (!running) return;

    if (secondsLeft <= 0) {
      if (completing.current) return;
      completing.current = true;
      setRunning(false);

      if (phase === "focus") {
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
  }, [running, secondsLeft, phase, technique, logFocus, toast]);

  const chooseTechnique = (id: string) => {
    const next = TECHNIQUES.find((item) => item.id === id);
    if (!next) return;
    setTechniqueId(id);
    setPhase("focus");
    setSecondsLeft(next.focus * 60);
    setRunning(false);
    setRounds(0);
  };

  const toggle = () => {
    if (secondsLeft <= 0) {
      setSecondsLeft(
        (phase === "focus" ? technique.focus : technique.break) * 60,
      );
    }
    setRunning((value) => !value);
  };

  const reset = () => {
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
  const checkedCount = checked.filter(Boolean).length;

  return (
    <motion.main
      className="page"
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -6 }}
      transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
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

      <div className="focus-grid">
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

          <div className="focus-meta">
            <span>
              <Target size={13} /> {rounds} {rounds === 1 ? "round" : "rounds"}{" "}
              this method
            </span>
            <span>{formatMinutes(data.today.focus_minutes)} focused today</span>
          </div>
        </motion.section>

        <div className="side-stack">
          <motion.section
            className="card"
            initial={{ opacity: 0, y: 14 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.5, delay: 0.06, ease: [0.22, 1, 0.36, 1] }}
          >
            <div className="card-head">
              <div>
                <h2 className="card-title">Pre-focus ritual</h2>
                <p className="card-sub">
                  {checkedCount} of {RITUALS.length} cleared
                </p>
              </div>
            </div>
            <ul className="ritual-list">
              {RITUALS.map((ritual, index) => (
                <li key={ritual}>
                  <button
                    type="button"
                    className={`ritual${checked[index] ? " done" : ""}`}
                    aria-pressed={checked[index]}
                    onClick={() =>
                      setChecked((items) =>
                        items.map((item, itemIndex) =>
                          itemIndex === index ? !item : item,
                        ),
                      )
                    }
                  >
                    <span className="ritual-check">
                      {checked[index] && <Check size={11} strokeWidth={3} />}
                    </span>
                    {ritual}
                  </button>
                </li>
              ))}
            </ul>
          </motion.section>

          <motion.section
            className="card"
            initial={{ opacity: 0, y: 14 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.5, delay: 0.12, ease: [0.22, 1, 0.36, 1] }}
          >
            <div className="card-head">
              <div>
                <h2 className="card-title">To protect focus</h2>
                <p className="card-sub">Small rules, repeated</p>
              </div>
            </div>
            <ul className="tip-list">
              {TIPS.map((tip) => (
                <li key={tip}>{tip}</li>
              ))}
            </ul>
          </motion.section>
        </div>
      </div>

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
    </motion.main>
  );
}
