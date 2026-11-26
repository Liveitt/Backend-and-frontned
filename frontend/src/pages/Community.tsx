import { motion } from "framer-motion";
import { Link } from "react-router-dom";
import { Users } from "lucide-react";
import { PageHeader } from "../components/PageHeader";

export function CommunityPage() {
  return (
    <motion.main
      className="page"
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -6 }}
      transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
    >
      <PageHeader
        eyebrow="Quiet company"
        title="Community"
        subtitle="A small circle for shared wins, focus rooms and a leaderboard that doesn't shout."
      />

      <motion.div
        className="card coming-soon"
        initial={{ opacity: 0, y: 14 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
      >
        <span className="coming-icon">
          <Users size={22} />
        </span>
        <span className="coming-eyebrow">Coming soon</span>
        <h2>Built after the solo work.</h2>
        <p>
          Liveit is a single-user workspace right now. Community — shared wins,
          focus rooms and a quiet leaderboard — is the next thing on the list.
          No feed to scroll until then.
        </p>
        <Link to="/focus" className="btn btn-primary">
          Start a focus block
        </Link>
      </motion.div>
    </motion.main>
  );
}
