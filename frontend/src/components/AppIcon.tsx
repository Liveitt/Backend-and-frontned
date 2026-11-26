import {
  AppWindow,
  Chrome,
  Instagram,
  Mail,
  MapPin,
  MessageCircle,
  Music2,
  NotebookPen,
  Slack,
  Twitter,
  Youtube,
  type LucideIcon,
} from "lucide-react";

const icons: Record<string, LucideIcon> = {
  "com.instagram.android": Instagram,
  "com.google.android.youtube": Youtube,
  "com.whatsapp": MessageCircle,
  "com.twitter.android": Twitter,
  "com.android.chrome": Chrome,
  "com.notion.id": NotebookPen,
  "com.spotify.music": Music2,
  "com.google.android.gm": Mail,
  "com.slack": Slack,
  "com.google.android.apps.maps": MapPin,
};

export function AppIcon({ pkg, size = 38 }: { pkg: string; size?: number }) {
  const Icon = icons[pkg] ?? AppWindow;
  return (
    <span
      className="app-icon"
      style={{ width: size, height: size, borderRadius: size * 0.3 }}
    >
      <Icon size={size * 0.5} strokeWidth={1.8} />
    </span>
  );
}
