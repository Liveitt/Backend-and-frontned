import { useEffect, useState } from "react";
import { WifiOff } from "lucide-react";
import "./NetworkStatus.css";

export function NetworkStatus() {
  const [isOnline, setIsOnline] = useState(() => navigator.onLine);
  const [wasOffline, setWasOffline] = useState(false);
  const [showReconnected, setShowReconnected] = useState(false);

  useEffect(() => {
    const handleOnline = () => {
      setIsOnline(true);
      if (wasOffline) {
        setShowReconnected(true);
        setTimeout(() => setShowReconnected(false), 3000);
      }
      setWasOffline(false);
    };

    const handleOffline = () => {
      setIsOnline(false);
      setWasOffline(true);
    };

    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);

    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, [wasOffline]);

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
