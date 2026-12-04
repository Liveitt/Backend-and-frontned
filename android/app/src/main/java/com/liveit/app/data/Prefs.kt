package com.liveit.app.data

import android.content.Context
import android.content.SharedPreferences
import java.time.LocalDate

/**
 * Everything the tracker counts lives in local SharedPreferences.
 * Keys are namespaced per day so the counters reset at midnight naturally.
 */
object Prefs {
    private const val FILE = "liveit_prefs"
    const val DEFAULT_BACKEND = "https://liveit.fastapicloud.dev"

    private fun store(context: Context): SharedPreferences =
        context.applicationContext.getSharedPreferences(FILE, Context.MODE_PRIVATE)

    fun backendUrl(context: Context): String =
        store(context).getString("backend_url", DEFAULT_BACKEND) ?: DEFAULT_BACKEND

    fun setBackendUrl(context: Context, url: String) {
        store(context).edit().putString("backend_url", url.trim().trimEnd('/')).apply()
    }

    fun ingestToken(context: Context): String =
        store(context).getString("ingest_token", "") ?: ""

    fun setIngestToken(context: Context, token: String) {
        store(context).edit().putString("ingest_token", token.trim()).apply()
    }

    fun deviceId(context: Context): String {
        val existing = store(context).getString("device_id", "") ?: ""
        if (existing.isNotBlank()) return existing
        val value = java.util.UUID.randomUUID().toString()
        store(context).edit().putString("device_id", value).apply()
        return value
    }

    fun trackerEnabled(context: Context): Boolean =
        store(context).getBoolean("tracker_enabled", false)

    fun setTrackerEnabled(context: Context, enabled: Boolean) {
        store(context).edit().putBoolean("tracker_enabled", enabled).apply()
    }

    fun overlayEnabled(context: Context): Boolean =
        store(context).getBoolean("overlay_enabled", false)

    fun setOverlayEnabled(context: Context, enabled: Boolean) {
        store(context).edit().putBoolean("overlay_enabled", enabled).apply()
    }

    fun foregroundPackage(context: Context): String =
        store(context).getString("foreground_package", "") ?: ""

    fun setForegroundPackage(context: Context, packageName: String) {
        store(context).edit().putString("foreground_package", packageName).apply()
    }

    fun lastSync(context: Context): Long = store(context).getLong("last_sync", 0L)

    fun setLastSync(context: Context, epochMillis: Long) {
        store(context).edit().putLong("last_sync", epochMillis).apply()
    }

    fun focusLockUntil(context: Context): Long =
        store(context).getLong("focus_lock_until", 0L)

    fun focusLockActive(context: Context): Boolean =
        focusLockUntil(context) > System.currentTimeMillis()

    fun focusAllowed(context: Context): Set<String> =
        store(context).getStringSet("focus_allowed", emptySet())?.toSet() ?: emptySet()

    fun setFocusLock(
        context: Context,
        active: Boolean,
        untilMillis: Long,
        allowed: Set<String>,
    ) {
        store(context).edit()
            .putLong("focus_lock_until", if (active) untilMillis else 0L)
            .putStringSet("focus_allowed", allowed)
            .apply()
    }

    fun localFocusUntil(context: Context): Long =
        store(context).getLong("local_focus_until", 0L)

    fun localFocusStarted(context: Context): Long =
        store(context).getLong("local_focus_started", 0L)

    fun localFocusActive(context: Context): Boolean =
        localFocusUntil(context) > System.currentTimeMillis()

    fun localFocusAllowed(context: Context): Set<String> =
        store(context).getStringSet("local_focus_allowed", emptySet())?.toSet() ?: emptySet()

    fun setLocalFocusAllowed(context: Context, allowed: Set<String>) {
        store(context).edit().putStringSet("local_focus_allowed", allowed).apply()
    }

    fun startLocalFocus(context: Context, untilMillis: Long, allowed: Set<String>) {
        store(context).edit()
            .putLong("local_focus_started", System.currentTimeMillis())
            .putLong("local_focus_until", untilMillis)
            .putStringSet("local_focus_allowed", allowed)
            .apply()
    }

    fun clearLocalFocus(context: Context) {
        store(context).edit()
            .putLong("local_focus_started", 0L)
            .putLong("local_focus_until", 0L)
            .apply()
    }

    fun dayKey(): String = LocalDate.now().toString()

    private fun counterKey(name: String, packageName: String, day: String = dayKey()) =
        "${name}_${day}_$packageName"

    fun bump(context: Context, name: String, packageName: String, amount: Int = 1) {
        val prefs = store(context)
        val key = counterKey(name, packageName)
        synchronized(this) {
            prefs.edit().putInt(key, prefs.getInt(key, 0) + amount).apply()
        }
    }

    fun count(context: Context, name: String, packageName: String): Int =
        store(context).getInt(counterKey(name, packageName), 0)

    fun total(context: Context, name: String): Int {
        val prefix = "${name}_${dayKey()}_"
        return store(context).all.entries
            .filter { it.key.startsWith(prefix) }
            .sumOf { (it.value as? Int) ?: 0 }
    }

    /**
     * Days whose totals were re-synced with the accurate reader.
     *
     * Earlier builds recorded less than was actually used, and a normal
     * sync only replaces the current day — so each recent day gets one
     * repair pass (yesterday and the day before) after an upgrade.
     */
    fun isRepaired(context: Context, day: String): Boolean =
        store(context).getStringSet("repaired_days", emptySet())?.contains(day) == true

    fun markRepaired(context: Context, day: String) {
        val keep = LocalDate.now().minusDays(7).toString()
        val days = store(context)
            .getStringSet("repaired_days", emptySet())
            .orEmpty()
            .filter { it >= keep }
            .toMutableSet()
        days.add(day)
        store(context).edit().putStringSet("repaired_days", days).apply()
    }

    /** Drop counters older than three days so the prefs file stays small. */
    fun prune(context: Context) {
        val store = store(context)
        val today = LocalDate.now()
        val keep = (0L..3L).map { today.minusDays(it).toString() }.toSet()
        val editor = store.edit()
        store.all.keys
            .filter { key ->
                // Keys look like `touches_2026-12-04_com.instagram.android`:
                // three parts once the package is kept intact, so an
                // unlimited split (size >= 4) only matched packages that
                // contain an underscore and every other counter lived
                // forever. limit = 3 keeps the package whole.
                val parts = key.split("_", limit = 3)
                parts.size == 3 && parts[0] in setOf("touches", "reels", "opens") &&
                    parts[1] !in keep
            }
            .forEach { key -> editor.remove(key) }
        editor.apply()
    }
}
