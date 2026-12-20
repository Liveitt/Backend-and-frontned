import { useEffect, useRef, useState } from "react";
import { WifiOff } from "lucide-react";
import "./NetworkStatus.css";

export function NetworkStatus() {
  const [isOnline, setIsOnline] = useState(() => navigator.onLine);
  const [showReconnected, setShowReconnected] = useState(false);
  // The offline flag and the hide timer live in refs so the listeners
  // subscribe once. Re-subscribing on every state change (the old
  // behaviour) leaked the "Back online" timeout on each transition.
  const wasOffline = useRef(!navigator.onLine);
  const hideTimer = useRef<number | undefined>(undefined);

  useEffect(() => {
    const handleOnline = () => {
      setIsOnline(true);
      if (wasOffline.current) {
        setShowReconnected(true);
        window.clearTimeout(hideTimer.current);
        hideTimer.current = window.setTimeout(
          () => setShowReconnected(false),
          3000,
        );
      }
      wasOffline.current = false;
    };

    const handleOffline = () => {
      window.clearTimeout(hideTimer.current);
      setShowReconnected(false);
      setIsOnline(false);
      wasOffline.current = true;
    };

    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);

    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
      window.clearTimeout(hideTimer.current);
    };
  }, []);

  if (showReconnected) {
    return (
      <div className="network-status online">
        <span className="network-dot" />
        <span>Back online</span>
      </div>
    );
  }

  if (!isOnline) {
    return (
      <div className="network-status offline">
        <WifiOff size={14} />
        <span>No connection</span>
        <span className="network-hint">Showing cached data</span>
      </div>
    );
  }

  return null;
}
