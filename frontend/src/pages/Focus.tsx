import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { motion } from "framer-motion";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  Coffee,
  Download,
  Flame,
  Pause,
  Play,
  RotateCcw,
  ShieldCheck,
  Target,
  Timer,
} from "lucide-react";
import { Link, useNavigate } from "react-router-dom";
import { useAuth } from "../auth";
import { PageHeader } from "../components/PageHeader";
import { Segmented } from "../components/Segmented";
import { CountUp } from "../components/CountUp";
import { Ring } from "../components/Ring";
import { PageSkeleton, ErrorState } from "../components/States";
import { useToast } from "../components/Toast";
import { useApi } from "../hooks";
import { api } from "../api";
import {
  clampFocusStartToWindow,
  clearPausedFocus,
  clearPendingFocus,
  focusStartOutsideWindow,
  isRetryableFocusError,
  notifyFocusComplete,
  readPausedFocus,
  readPendingFocus,
  rememberPausedFocus,
  rememberPendingFocus,
  takePendingFocus,
  type PendingFocus,
} from "../focusSession";
import {
  ensureExtensionPaired,
  refreshExtensionFocus,
  useExtensionStatus,
} from "../extension";
import type { ActivityResponse, FocusLockResponse, FocusStats } from "../types";
import { clientPlatform, formatMinutes, formatNumber, localDateTimeIso } from "../utils";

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
    blurb: "One long, uninterrupted block. Close the other tabs.",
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

function FocusDailyTip({ active, payload, label }: any) {
  if (!active || !payload?.length) return null;
  const minutes = Number(payload[0].value) || 0;
  // Nothing happened that day: the faint cursor band already marks the
  // slot, so a "0m" popup only adds noise over empty space.
  if (minutes <= 0) return null;
  return (
    <div className="chart-tip">
      <strong>{label}</strong>
      <span>
        <i style={{ background: "#e9e3d9" }} />
        {formatMinutes(minutes)} focus
      </span>
    </div>
  );
}

export function FocusPage() {
  const { data, error, reload } = useApi<ActivityResponse>(
    "/activity?range=week",
  );
  const lock = useApi<FocusLockResponse>("/focus/lock");
  const [historyDays, setHistoryDays] = useState("30");
  const history = useApi<FocusStats>(`/focus/stats?days=${historyDays}`);
  const toast = useToast();
  const navigate = useNavigate();
  const { user } = useAuth();
  const platform = useMemo(clientPlatform, []);
  const extension = useExtensionStatus();
  // Desktop focus mode is enforced by the browser extension, so it cannot
  // start until that extension is actually present in this browser.
  const extensionBlocked = platform.isDesktop && extension.status !== "installed";

  const [initialPaused] = useState(() => {
    const stored = readPausedFocus();
    if (!stored) return null;
    const technique = TECHNIQUES.find(
      (item) => item.id === stored.techniqueId,
    );
    if (!technique) {
      // A technique removed in a newer build must not pair its stored
      // countdown with the fallback Pomodoro duration/phase.
      clearPausedFocus();
      return null;
    }
    const fullSeconds =
      (stored.phase === "focus" ? technique.focus : technique.break) * 60;
    return {
      ...stored,
      secondsLeft: Math.min(stored.secondsLeft, fullSeconds),
    };
  });
  const [techniqueId, setTechniqueId] = useState(
    () => initialPaused?.techniqueId ?? "pomodoro",
  );
  const [phase, setPhase] = useState<"focus" | "break">(
    () => initialPaused?.phase ?? "focus",
  );
  const initialTechnique =
    TECHNIQUES.find((item) => item.id === techniqueId) ?? TECHNIQUES[0];
  const [secondsLeft, setSecondsLeft] = useState(() => {
    if (initialPaused) return initialPaused.secondsLeft;
    return (
      (phase === "focus" ? initialTechnique.focus : initialTechnique.break) *
      60
    );
  });
  const [paused, setPaused] = useState(() => Boolean(initialPaused));
  // Original start of the current focus block, kept across pauses and
  // reloads so a resumed block is logged where it began, not where it resumed.
  const startedAt = useRef<number | null>(
    initialPaused?.phase === "focus" ? (initialPaused.startedAt ?? null) : null,
  );
  const [running, setRunning] = useState(false);
  const [rounds, setRounds] = useState(0);
  const completing = useRef(false);
  const resumeChecked = useRef(false);
  const lockWasActive = useRef(false);
  // Guards the async pairing step of Start: while it is in flight a second
  // click must not re-anchor the timer or issue a duplicate lock request, and
  // switching methods, resetting or unmounting must cancel the pending start.
  const starting = useRef(false);
  const startGeneration = useRef(0);
  const completeTimer = useRef<number | null>(null);
  // Absolute wall-clock end of the current interval. Deriving the countdown
  // from this keeps it accurate when a background tab throttles timers.
  const endAt = useRef<number | null>(null);
  const lockQueue = useRef<Promise<unknown>>(Promise.resolve());
  // Whether this tab successfully wrote the pending block to storage.
  // If storage says the block is gone, the shell (or another tab) has
  // already logged it and this page must not log it a second time.
  const pendingStored = useRef(false);

  const technique =
    TECHNIQUES.find((item) => item.id === techniqueId) ?? TECHNIQUES[0];

  const logFocus = useCallback(
    async (
      minutes: number,
      pending: PendingFocus | null = null,
      blockStartedAt: number | null = null,
    ) => {
      try {
        const rawStartedAt =
          pending?.startedAt ??
          blockStartedAt ??
          (pending?.endAt != null
            ? pending.endAt - minutes * 60_000
            : Date.now() - minutes * 60_000);
        await api("/focus-sessions", {
          method: "POST",
          body: JSON.stringify({
            minutes,
            label: pending?.label ?? technique.name,
            started_at: localDateTimeIso(
              clampFocusStartToWindow(
                rawStartedAt,
                minutes,
                Date.now(),
                pending?.endAt ?? null,
              ),
            ),
          }),
        });
        reload();
        history.reload();
      } catch (error) {
        // Put the block back so the shell's flush retries it instead of
        // losing the session to one bad request. This path only runs
        // from natural completion, so mark it: the lock is already being
        // released and the retry must not be mistaken for an early stop.
        // Transient failures do not consume the permanent-rejection budget.
        if (pending)
          rememberPendingFocus({
            ...pending,
            ownerId: pending.ownerId ?? user?.id,
            attempts: isRetryableFocusError(error)
              ? (pending.attempts ?? 0)
              : (pending.attempts ?? 0) + 1,
            completed: true,
          });
        toast("Could not log that focus block");
      }
    },
    [history.reload, reload, technique.name, toast],
  );

  const setFocusLock = useCallback(
    (active: boolean, seconds = 0): Promise<FocusLockResponse | null> => {
      const task = lockQueue.current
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
        .then((result) => {
          refreshExtensionFocus();
          // The focus-lock-changed event below is also delivered to this
          // page's own listener, which reloads `lock`. Calling lock.reload()
          // here as well fired two identical GETs on every start/stop, so the
          // dispatch is the single reload trigger.
          window.dispatchEvent(new Event("liveit:focus-lock-changed"));
          return result;
        })
        .catch(() => {
          toast("Could not update the focus lock");
          return null;
        });
      lockQueue.current = task;
      return task;
    },
    [technique.name, toast],
  );

  useEffect(
    () => () => {
      startGeneration.current += 1;
      if (completeTimer.current !== null) {
        window.clearTimeout(completeTimer.current);
        completeTimer.current = null;
      }
    },
    [],
  );

  useEffect(() => {
    const timer = window.setInterval(() => lock.reload(), 30_000);
    const onChange = () => lock.reload();
    const onLogged = () => {
      reload();
      history.reload();
    };
    window.addEventListener("liveit:focus-lock-changed", onChange);
    window.addEventListener("liveit:focus-logged", onLogged);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("liveit:focus-lock-changed", onChange);
      window.removeEventListener("liveit:focus-logged", onLogged);
    };
  }, [history.reload, lock.reload, reload]);

  // A reload, route change or auto-update must not look like focus stopped.
  // If the server still has an active lock, resume the timer from it.
  useEffect(() => {
    if (resumeChecked.current || !lock.data) return;
    if (paused) {
      // A paused timer is local state, never a reason to resume an old server
      // deadline. If the stop request failed offline, release that lock now
      // instead of letting the page log the original full block later.
      resumeChecked.current = true;
      if (lock.data.active) void setFocusLock(false);
      return;
    }
    if (!lock.data.active) return;
    // Use the server's relative remaining time anchored to when this response
    // was actually fetched. `ends_at` is on the server's clock (so device skew
    // shifts it), while anchoring to `Date.now()` on a stale cache hit would
    // push the timer forward by the cache's age (or revive a block expired
    // while the laptop slept).
    const rawRemaining = lock.data.remaining_seconds;
    const hasRemaining =
      typeof rawRemaining === "number" && Number.isFinite(rawRemaining);
    const serverEndsAt = lock.data.ends_at_epoch_ms ?? 0;
    const anchor = lock.updatedAt ?? Date.now();
    const endsAt = hasRemaining
      ? anchor + Math.max(0, rawRemaining) * 1000
      : serverEndsAt;
    if (endsAt <= Date.now()) return;
    resumeChecked.current = true;
    // Restore the method that started this lock. Without this, a reload
    // resumed every lock as Pomodoro and logged the wrong focus minutes.
    const resumed = TECHNIQUES.find(
      (item) => item.name === (lock.data?.label || "").trim(),
    );
    if (resumed) setTechniqueId(resumed.id);
    setPhase("focus");
    const resumedMinutes = resumed ? resumed.focus : technique.focus;
    const stored = readPendingFocus();
    // Keep the original start from the pending record (it survives pauses and
    // reloads). The server rounds lock minutes up and network latency shifts
    // deadlines by a few seconds, so treat nearby deadlines as the same block.
    const storedMatches =
      stored !== null &&
      stored.startedAt !== undefined &&
      stored.minutes === resumedMinutes &&
      Math.abs(stored.endAt - endsAt) <= 120_000;
    startedAt.current = storedMatches
      ? stored.startedAt!
      : endsAt - resumedMinutes * 60_000;
    endAt.current = endsAt;
    setSecondsLeft(Math.max(1, Math.ceil((endsAt - Date.now()) / 1000)));
    setRunning(true);
    // Persist the resumed block too: if this tab goes away before the
    // countdown ends, the shell still logs it when the deadline passes.
    pendingStored.current = rememberPendingFocus({
      ownerId: user?.id,
      endAt: endsAt,
      minutes: resumedMinutes,
      label: resumed ? resumed.name : technique.name,
      startedAt: startedAt.current,
    });
  }, [
    lock.data,
    lock.updatedAt,
    paused,
    setFocusLock,
    technique.focus,
    technique.name,
  ]);

  // Warn user before leaving page during active focus session
  useEffect(() => {
    if (!lock.data?.active && !running) return;
    
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      return (event.returnValue = "Focus mode is active. Are you sure you want to leave?");
    };
    
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [lock.data?.active, running]);

  // If the lock was active and is now off, the user stopped it from the
  // extension popup or another tab (or it expired while this tab
  // slept). Stop the local timer instead of starting the lock again — renewing
  // here used to undo an emergency stop within 20 seconds.
  useEffect(() => {
    if (lock.data?.active) {
      lockWasActive.current = true;
      return;
    }
    if (!lock.data || !lockWasActive.current) return;
    lockWasActive.current = false;
    // Natural expiry is a completion, not an external stop: leave the
    // pending record alone so the completion path can log the block. The
    // clock tick already reaches zero and finishes it.
    const deadline = endAt.current;
    if (deadline !== null && Date.now() >= deadline) {
      return;
    }
    // An expired focus lock (or one whose server deadline arrived while the
    // local clock lagged behind) still carries its old `ends_at`; an explicit
    // stop clears it to null. Treat that natural expiry as a completed block
    // instead of discarding a full focus session as an early stop.
    const lockLabel = (lock.data.label || "").trim();
    if (
      running &&
      phase === "focus" &&
      lock.data.ends_at_epoch_ms != null &&
      (!lockLabel || lockLabel === technique.name)
    ) {
      endAt.current = Date.now();
      setSecondsLeft(0);
      return;
    }
    endAt.current = null;
    // Stopped from the popup or another tab before the deadline: the block
    // never finished here, so drop its pending log.
    clearPendingFocus();
    pendingStored.current = false;
    if (!running || phase !== "focus") return;
    setRunning(false);
    setPaused(false);
    startedAt.current = null;
    // An early stop is not a completed block. Reset the countdown so the next
    // Start begins a fresh full block; leaving the leftover seconds made the
    // next run count down a short timer while still logging the full
    // technique minutes.
    setSecondsLeft(technique.focus * 60);
  }, [lock.data, running, phase, technique.focus, technique.name]);

  // Derive the clock from an absolute deadline instead of decrementing once
  // per timeout. Background tabs throttle timers, which used to make the
  // timer drift far behind the server lock.
  useEffect(() => {
    if (!running) return;
    const tick = () => {
      const deadline = endAt.current;
      if (!deadline) return;
      setSecondsLeft(Math.max(0, Math.ceil((deadline - Date.now()) / 1000)));
    };
    tick();
    const timer = window.setInterval(tick, 500);
    const onVisible = () => tick();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [running]);

  useEffect(() => {
    if (!running || secondsLeft > 0) return;
    if (completing.current) return;
    completing.current = true;
    // Keep endAt at the deadline that just passed instead of clearing it to
    // null. The external-stop effect below distinguishes a natural completion
    // from a remote stop with `Date.now() >= endAt`; nulling it here made that
    // effect mistake the finishing block for an early stop and clear the retry
    // record that logFocus writes back when its POST fails — losing the session
    // from history, streaks and goal days. setRunning(false) already stops the
    // clock, and every start/resume path overwrites endAt.
    setRunning(false);
    clearPausedFocus();
    setPaused(false);
    const blockStartedAt = startedAt.current;
    startedAt.current = null;

    if (phase === "focus") {
      const pending = takePendingFocus();
      // If the shell's flush already logged this block a few seconds
      // after the deadline, the record is gone — do not post it twice.
      const alreadyLogged = pendingStored.current && pending === null;
      pendingStored.current = false;
      void setFocusLock(false);
      if (!alreadyLogged) {
        void logFocus(technique.focus, pending, blockStartedAt);
        notifyFocusComplete(technique.focus, technique.name);
      }
      setRounds((value) => value + 1);
      setPhase("break");
      setSecondsLeft(technique.break * 60);
      toast(`Focus block done — ${technique.break} minute break`);
    } else {
      setPhase("focus");
      setSecondsLeft(technique.focus * 60);
      toast("Break over — ready for the next block");
    }

    if (completeTimer.current !== null) {
      window.clearTimeout(completeTimer.current);
    }
    completeTimer.current = window.setTimeout(() => {
      completeTimer.current = null;
      completing.current = false;
    }, 300);
  }, [running, secondsLeft, phase, technique, logFocus, setFocusLock, toast]);

  const chooseTechnique = (id: string) => {
    const next = TECHNIQUES.find((item) => item.id === id);
    if (!next) return;
    startGeneration.current += 1;
    if (running || lock.data?.active) void setFocusLock(false);
    lockWasActive.current = false;
    endAt.current = null;
    clearPendingFocus();
    clearPausedFocus();
    pendingStored.current = false;
    startedAt.current = null;
    setPaused(false);
    setTechniqueId(id);
    setPhase("focus");
    setSecondsLeft(next.focus * 60);
    setRunning(false);
    setRounds(0);
  };

  const toggle = async () => {
    if (running) {
      const deadline = endAt.current;
      const remaining =
        deadline !== null
          ? Math.max(0, Math.ceil((deadline - Date.now()) / 1000))
          : secondsLeft;
      // Let the completion effect handle a click at exactly zero instead of
      // freezing the timer at 00:00.
      if (remaining <= 0) return;
      setSecondsLeft(remaining);
      if (phase === "focus") {
        if (startedAt.current === null) {
          startedAt.current =
            deadline !== null
              ? deadline - technique.focus * 60_000
              : Date.now() - (technique.focus * 60_000 - remaining * 1000);
        }
        rememberPausedFocus({
          ownerId: user?.id,
          techniqueId,
          phase,
          secondsLeft: remaining,
          startedAt: startedAt.current,
        });
      } else {
        rememberPausedFocus({
          ownerId: user?.id,
          techniqueId,
          phase,
          secondsLeft: remaining,
        });
      }
      lockWasActive.current = false;
      endAt.current = null;
      clearPendingFocus();
      pendingStored.current = false;
      void setFocusLock(false);
      setRunning(false);
      setPaused(true);
      return;
    }
    const remaining =
      secondsLeft <= 0
        ? (phase === "focus" ? technique.focus : technique.break) * 60
        : secondsLeft;

    if (phase === "focus") {
      if (platform.isDesktop && extensionBlocked) {
        if (extension.status === "missing") {
          toast("Install the browser extension before starting focus");
          navigate("/app/extension");
        }
        return;
      }
      if (starting.current) return;
      starting.current = true;
      const gen = ++startGeneration.current;
      // Ask while still inside the Start click gesture (before any await) so
      // browsers with strict gesture requirements actually show the prompt.
      try {
        if (
          typeof Notification !== "undefined" &&
          Notification.permission === "default"
        ) {
          void Notification.requestPermission();
        }
      } catch {
        /* unsupported platform */
      }
      let locked: FocusLockResponse | null = null;
      try {
        if (platform.isDesktop) {
          const link = await ensureExtensionPaired(user?.email ?? null);
          if (gen !== startGeneration.current) return;
          if (link !== "paired") {
            toast(
              link === "missing"
                ? "Install the browser extension before starting focus"
                : "Could not connect the browser extension. Try again from the extension page.",
            );
            navigate("/app/extension");
            return;
          }
        }
        // Confirm the server focus lock before running the countdown or
        // storing a pending block: if PUT /focus/lock fails, running locally
        // with no server lock would leave the block unenforced and make
        // background flush drop the completed session on navigation/reload.
        locked = await setFocusLock(true, remaining);
      } finally {
        starting.current = false;
      }
      if (gen !== startGeneration.current) {
        if (locked?.active) void setFocusLock(false);
        return;
      }
      if (!locked?.active) return;
    }

    if (secondsLeft <= 0) setSecondsLeft(remaining);
    const resuming = paused;
    if (phase === "focus") {
      if (
        !resuming ||
        startedAt.current === null ||
        focusStartOutsideWindow(startedAt.current)
      ) {
        // Keep the elapsed-before-pause time when re-anchoring a stale pause
        // so the logged block still lasts `technique.focus` minutes ending
        // when the resumed countdown finishes.
        startedAt.current = resuming
          ? Date.now() - (technique.focus * 60_000 - remaining * 1000)
          : Date.now();
      }
    } else {
      startedAt.current = null;
    }
    clearPausedFocus();
    setPaused(false);
    resumeChecked.current = true;
    lockWasActive.current = false;
    endAt.current = Date.now() + remaining * 1000;
    if (phase === "focus") {
      pendingStored.current = rememberPendingFocus({
        ownerId: user?.id,
        endAt: endAt.current,
        minutes: technique.focus,
        label: technique.name,
        startedAt: startedAt.current ?? Date.now(),
      });
    }
    setRunning(true);
  };

  const reset = () => {
    startGeneration.current += 1;
    if (running || lock.data?.active) void setFocusLock(false);
    lockWasActive.current = false;
    endAt.current = null;
    clearPendingFocus();
    clearPausedFocus();
    pendingStored.current = false;
    startedAt.current = null;
    setPaused(false);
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
  const focusHistory = history.data;
  const peakFocusHour = focusHistory?.hours.reduce(
    (best, item) => (item.minutes > best.minutes ? item : best),
    { hour: 0, minutes: 0 },
  );
  const peakFocusWeekday = focusHistory?.weekdays.reduce(
    (best, item) => (item.minutes > best.minutes ? item : best),
    { day: "—", minutes: 0 },
  );
  const allowedDomainCount = lock.data?.allowed_domains?.length ?? 0;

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
                : paused
                  ? "paused"
                  : phase === "focus"
                    ? "ready"
                    : "break"}
            </div>
          </Ring>

          {extensionBlocked && !running && (
            <div className="focus-extension-gate">
              <Download size={16} />
              <div>
                <strong>
                  {extension.status === "checking"
                    ? "Checking for the browser extension…"
                    : "Install the browser extension to start focus"}
                </strong>
                <span>
                  Focus mode blocks distracting sites through the Liveit
                  extension. Without it there is nothing to enforce.
                </span>
              </div>
              {extension.status !== "checking" && (
                <Link to="/app/extension" className="btn btn-primary">
                  Download extension
                </Link>
              )}
            </div>
          )}

          <div className="timer-actions">
            <button
              type="button"
              className="btn btn-primary timer-main"
              onClick={toggle}
              disabled={extensionBlocked && !running}
              title={
                extensionBlocked && !running
                  ? extension.status === "checking"
                    ? "Checking for the browser extension…"
                    : "Install the browser extension to start"
                  : undefined
              }
            >
              {extensionBlocked && !running ? (
                <>
                  <Play size={15} />
                  {extension.status === "checking"
                    ? "Checking extension…"
                    : "Start"}
                </>
              ) : running ? (
                <>
                  <Pause size={15} /> Pause
                </>
              ) : (
                <>
                  <Play size={15} />{" "}
                  {secondsLeft === 0 ? "Start again" : "Start"}
                </>
              )}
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
                  ? allowedDomainCount === 0
                    ? "No sites exempt — only this dashboard can open right now."
                    : "Sites you haven't exempted in Settings are blocked while focus runs."
                  : "Starting the timer blocks every site you haven't exempted."}
              </span>
            </div>
            <Link to="/app/settings" className="focus-lock-link">
              {allowedDomainCount > 0
                ? `${allowedDomainCount} ${allowedDomainCount === 1 ? "site" : "sites"}`
                : "Choose exemptions"}
            </Link>
            {lock.data?.active && !running && (
              <button
                type="button"
                className="focus-lock-stop"
                onClick={() => setFocusLock(false)}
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
            <span className="focus-meta-goal">
              {formatMinutes(data.today.focus_minutes)} of{" "}
              {formatMinutes(data.goal_minutes)} goal
              <span
                className="balance-bar"
                style={{ width: 76 }}
                role="progressbar"
                aria-label="Daily focus goal"
                aria-valuemin={0}
                aria-valuemax={data.goal_minutes}
                aria-valuenow={Math.min(
                  data.today.focus_minutes,
                  data.goal_minutes,
                )}
              >
                <span
                  style={{
                    transform: `scaleX(${Math.min(
                      1,
                      Math.max(
                        0,
                        data.today.focus_minutes /
                          Math.max(1, data.goal_minutes),
                      ),
                    )})`,
                  }}
                />
              </span>
            </span>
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

      <motion.section
        className="card focus-history-card"
        initial={{ opacity: 0, y: 14 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.5, delay: 0.2, ease: [0.22, 1, 0.36, 1] }}
      >
        <div className="card-head">
          <div>
            <h2 className="card-title">Focus history</h2>
            <p className="card-sub">
              Completed timer blocks, methods and the hours you protect
            </p>
          </div>
          <Segmented
            options={[
              { value: "7", label: "7D" },
              { value: "30", label: "30D" },
              { value: "90", label: "90D" },
            ]}
            value={historyDays}
            onChange={setHistoryDays}
            layoutId="focus-history-range"
            label="Focus history range"
          />
        </div>

        {!focusHistory ? (
          <p className="empty-note">
            {history.error ? `Could not load focus history: ${history.error}` : "Loading focus history…"}
          </p>
        ) : !focusHistory.has_data ? (
          <p className="empty-note">
            No focus blocks yet. Start a timer and completed blocks appear here.
          </p>
        ) : (
          <>
            <div className="focus-history-stats">
              <div>
                <span>Focus time</span>
                <strong>{formatMinutes(focusHistory.summary.total_minutes)}</strong>
                <em>{focusHistory.days} days</em>
              </div>
              <div>
                <span>Blocks</span>
                <strong>
                  <CountUp value={focusHistory.summary.sessions} />
                </strong>
                <em>
                  {formatMinutes(focusHistory.summary.avg_session_minutes)} avg
                </em>
              </div>
              <div>
                <span>Longest block</span>
                <strong>
                  {formatMinutes(focusHistory.summary.longest_session_minutes)}
                </strong>
                <em>{bestFocusDay(focusHistory.summary.best_day)}</em>
              </div>
              <div>
                <span>Goal days</span>
                <strong>
                  {focusHistory.summary.goal_days}/{focusHistory.days}
                </strong>
                <em>{focusHistory.summary.goal_completion_pct}% of days</em>
              </div>
              <div>
                <span>Focus streak</span>
                <strong>{focusHistory.summary.current_streak}d</strong>
                <em>best {focusHistory.summary.longest_streak} days</em>
              </div>
            </div>

            <div className="focus-history-grid">
              <div className="focus-history-chart">
                <div className="focus-history-chart-head">
                  <h3>Daily focus blocks</h3>
                  <span>{formatNumber(focusHistory.summary.sessions)} blocks</span>
                </div>
                <ResponsiveContainer width="100%" height={190}>
                  <BarChart
                    data={focusHistory.daily}
                    margin={{ top: 6, right: 4, left: -18, bottom: 0 }}
                  >
                    <CartesianGrid
                      strokeDasharray="2 7"
                      vertical={false}
                      stroke="rgba(255,245,232,0.05)"
                    />
                    <XAxis
                      dataKey="label"
                      tick={{ fill: "#938a7d", fontSize: 10 }}
                      tickLine={false}
                      axisLine={false}
                      minTickGap={22}
                    />
                    <YAxis
                      tick={{ fill: "#938a7d", fontSize: 10 }}
                      tickLine={false}
                      axisLine={false}
                      tickFormatter={(value) => `${Math.round(Number(value))}m`}
                    />
                    <Tooltip
                      content={<FocusDailyTip />}
                      cursor={{ fill: "rgba(233, 227, 217, 0.05)" }}
                    />
                    <Bar
                      dataKey="minutes"
                      fill="#e9e3d9"
                      radius={[3, 3, 0, 0]}
                      maxBarSize={20}
                      isAnimationActive={false}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>

              <div className="focus-history-side">
                <div>
                  <h3>Methods</h3>
                  <ul className="focus-method-list">
                    {focusHistory.techniques.map((item) => (
                      <li key={item.label}>
                        <span>{item.label}</span>
                        <strong>{formatMinutes(item.minutes)}</strong>
                        <em>{item.sessions} blocks</em>
                        <i style={{ width: `${item.share_pct}%` }} />
                      </li>
                    ))}
                  </ul>
                </div>
                <div className="focus-history-when">
                  <h3>When focus held</h3>
                  <p>
                    Peak hour{" "}
                    <strong>
                      {peakFocusHour && peakFocusHour.minutes > 0
                        ? `${String(peakFocusHour.hour).padStart(2, "0")}:00`
                        : "—"}
                    </strong>
                    , strongest weekday{" "}
                    <strong>
                      {peakFocusWeekday && peakFocusWeekday.minutes > 0
                        ? peakFocusWeekday.day
                        : "—"}
                    </strong>
                    .
                  </p>
                </div>
              </div>
            </div>

            <div className="focus-recent">
              <h3>Recent blocks</h3>
              <div className="focus-recent-list">
                {focusHistory.recent.slice(0, 6).map((session) => (
                  <div key={`${session.started_at}-${session.label}`}>
                    <span>{session.label}</span>
                    <strong>{formatMinutes(session.minutes)}</strong>
                    <em>
                      {new Date(session.started_at).toLocaleString("en-US", {
                        month: "short",
                        day: "numeric",
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </em>
                  </div>
                ))}
              </div>
            </div>
          </>
        )}
      </motion.section>
      </div>
    </motion.main>
  );
}

function bestFocusDay(day: FocusStats["summary"]["best_day"]): string {
  return day ? `${day.label} · ${formatMinutes(day.minutes)}` : "no blocks yet";
}
