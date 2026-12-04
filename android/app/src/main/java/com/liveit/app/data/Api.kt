package com.liveit.app.data

import android.app.AppOpsManager
import android.app.usage.UsageEvents
import android.app.usage.UsageStatsManager
import android.content.Context
import android.content.pm.PackageManager
import android.os.Process
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.temporal.ChronoUnit
import java.util.concurrent.TimeUnit
import kotlin.math.roundToInt

data class SyncResult(
    val ok: Boolean,
    val message: String,
    val retryable: Boolean = !ok,
)

data class FocusLockState(
    val active: Boolean,
    val endsAtMillis: Long,
    val allowed: Set<String>,
)

data class HealthResult(
    val ok: Boolean,
    val message: String,
)

object Api {
    private val json = "application/json; charset=utf-8".toMediaType()

    private fun authorized(context: Context, builder: Request.Builder): Request.Builder {
        val token = Prefs.ingestToken(context)
        if (token.isNotBlank()) builder.header("X-Liveit-Token", token)
        builder.header("X-Liveit-Device", Prefs.deviceId(context))
        return builder
    }

    private val client = OkHttpClient.Builder()
        .connectTimeout(12, TimeUnit.SECONDS)
        .readTimeout(25, TimeUnit.SECONDS)
        .writeTimeout(25, TimeUnit.SECONDS)
        .build()

    private val productive = mapOf(
        "com.notion.id" to "Productivity",
        "com.google.android.gm" to "Productivity",
        "com.google.android.apps.docs" to "Productivity",
        "com.google.android.calendar" to "Productivity",
        "com.google.android.apps.notes" to "Productivity",
        "com.slack" to "Work",
        "com.microsoft.teams" to "Work",
        "com.google.android.apps.meetings" to "Work",
    )

    private val social = setOf(
        "com.instagram.android",
        "com.whatsapp",
        "com.whatsapp.w4b",
        "com.twitter.android",
        "com.facebook.katana",
        "com.snapchat.android",
        "com.zhiliaoapp.musically",
        "com.ss.android.ugc.trill",
        "com.linkedin.android",
    )

    private val entertainment = setOf(
        "com.google.android.youtube",
        "com.netflix.mediaclient",
        "com.amazon.avod.thirdpartyclient",
        "com.spotify.music",
        "com.google.android.apps.youtube.music",
    )

    fun usageAccess(context: Context): Boolean {
        val appOps = context.getSystemService(AppOpsManager::class.java) ?: return false
        @Suppress("DEPRECATION")
        val mode = try {
            appOps.checkOpNoThrow(
                AppOpsManager.OPSTR_GET_USAGE_STATS,
                Process.myUid(),
                context.packageName,
            )
        } catch (_: SecurityException) {
            return false
        }
        if (mode == AppOpsManager.MODE_ALLOWED) return true

        // Some OEMs report MODE_DEFAULT even after the toggle is on.
        val usage = context.getSystemService(UsageStatsManager::class.java)
        val end = System.currentTimeMillis()
        return runCatching {
            usage.queryUsageStats(
                UsageStatsManager.INTERVAL_BEST,
                end - TimeUnit.DAYS.toMillis(1),
                end,
            ).orEmpty()
        }.getOrDefault(emptyList()).isNotEmpty()
    }

    fun syncBlocking(context: Context, day: LocalDate = LocalDate.now()): SyncResult {
        if (!usageAccess(context)) {
            return SyncResult(false, "Usage access is not granted", retryable = false)
        }

        val flags = profileFlags(context)
        if (!flags.apps) {
            return SyncResult(false, "App tracking is turned off in settings", retryable = false)
        }

        val usage = context.getSystemService(UsageStatsManager::class.java)
        val start = day.atStartOfDay(ZoneId.systemDefault()).toInstant().toEpochMilli()
        val now = System.currentTimeMillis()

        val byPackage = mutableMapOf<String, Long>()
        runCatching {
            // INTERVAL_BEST picks the finest bucket the device keeps
            // (hourly where available). INTERVAL_DAILY buckets are only
            // written lazily on several OEMs, so a daily query for "so
            // far today" returned stale — and too small — totals.
            usage.queryUsageStats(UsageStatsManager.INTERVAL_BEST, start, now).orEmpty()
                .filter { it.totalTimeInForeground > 0 }
                .forEach { stat ->
                    byPackage.merge(stat.packageName, stat.totalTimeInForeground, Long::plus)
                }
        }.onFailure {
            return SyncResult(false, "Usage access is not granted", retryable = false)
        }

        val opens = mutableMapOf<String, Int>()
        val hourlyScreenMs = LongArray(24)
        val hourlyFocusMs = LongArray(24)
        val zone = ZoneId.systemDefault()
        val openSince = mutableMapOf<String, Long>()
        // Foreground time read from the event stream (RESUMED→PAUSED).
        // Merged into the totals below, so a device whose UsageStats
        // buckets lag still records what was actually used.
        val eventForegroundMs = mutableMapOf<String, Long>()
        val sessions = JSONArray()
        val manager = context.packageManager

        fun isoLocal(epochMillis: Long): String =
            Instant.ofEpochMilli(epochMillis)
                .atZone(zone)
                .toLocalDateTime()
                .toString()

        fun accumulate(pkg: String, from: Long, to: Long) {
            if (to <= from) return
            if (pkg == context.packageName || isPrivatePackage(pkg)) {
                return
            }
            eventForegroundMs.merge(pkg, to - from, Long::plus)
            val focus = categoryFor(pkg) == "Productivity" || categoryFor(pkg) == "Work"
            var cursor = from
            while (cursor < to) {
                val zoned = Instant.ofEpochMilli(cursor).atZone(zone)
                val nextHour = zoned.truncatedTo(ChronoUnit.HOURS)
                    .plusHours(1)
                    .toInstant()
                    .toEpochMilli()
                val sliceEnd = minOf(to, nextHour)
                val duration = sliceEnd - cursor
                hourlyScreenMs[zoned.hour] += duration
                if (focus) hourlyFocusMs[zoned.hour] += duration
                cursor = sliceEnd
            }
            val minutes = ((to - from) / 60_000L).toInt().coerceAtMost(1_440)
            if (minutes >= 1) {
                sessions.put(
                    JSONObject()
                        .put("package", pkg)
                        .put("app_name", appLabel(manager, pkg))
                        .put("start", isoLocal(from))
                        .put("end", isoLocal(to))
                        .put("minutes", minutes),
                )
            }
        }

        fun closeAll(at: Long) {
            openSince.forEach { (pkg, from) -> accumulate(pkg, from, at) }
            openSince.clear()
        }

        // A failed event query must not look like "no hours and no
        // sessions": the backend replaces those rows whenever the arrays
        // are present, so an empty array here would silently wipe the
        // day's charts while the sync still reported success. Sending
        // null makes the backend skip the replace and keep what it has.
        val eventsRead = runCatching {
            val events = usage.queryEvents(start, now)
            val event = UsageEvents.Event()
            while (events.hasNextEvent()) {
                events.getNextEvent(event)
                when (event.eventType) {
                    UsageEvents.Event.ACTIVITY_RESUMED -> {
                        event.packageName?.let { pkg ->
                            if (!isPrivatePackage(pkg)) {
                                opens.merge(pkg, 1, Int::plus)
                                // A dropped PAUSED must not erase the whole
                                // span: close anything still open for this
                                // package at the new resume timestamp.
                                openSince.remove(pkg)?.let { from ->
                                    accumulate(pkg, from, event.timeStamp)
                                }
                                openSince[pkg] = event.timeStamp
                            }
                        }
                    }

                    UsageEvents.Event.ACTIVITY_PAUSED -> {
                        event.packageName?.let { pkg ->
                            openSince.remove(pkg)?.let { from ->
                                accumulate(pkg, from, event.timeStamp)
                            }
                        }
                    }

                    UsageEvents.Event.SCREEN_NON_INTERACTIVE,
                    UsageEvents.Event.KEYGUARD_SHOWN -> closeAll(event.timeStamp)
                }
            }
            closeAll(now)
        }.isSuccess

        val hourly = JSONArray()
        for (hour in 0..23) {
            val focusMinutes = (hourlyFocusMs[hour] / 60_000.0).roundToInt()
            val screenForHour = (hourlyScreenMs[hour] / 60_000.0).roundToInt()
            if (focusMinutes > 0 || screenForHour > 0) {
                hourly.put(
                    JSONObject()
                        .put("hour", hour)
                        .put("focus_minutes", focusMinutes)
                        .put("screen_minutes", screenForHour),
                )
            }
        }

        val apps = JSONArray()
        var screenMinutes = 0

        // UsageStats buckets and the event stream each lag on different
        // devices; taking the larger of the two per package (and keeping
        // packages only one source saw) is what makes the recorded total
        // match what was actually used instead of the smaller guess.
        val foregroundByPackage = HashMap(byPackage)
        eventForegroundMs.forEach { (pkg, eventMs) ->
            if (eventMs > (foregroundByPackage[pkg] ?: 0L)) {
                foregroundByPackage[pkg] = eventMs
            }
        }

        foregroundByPackage.entries
            .filter { (pkg, _) ->
                pkg != context.packageName && !isPrivatePackage(pkg)
            }
            .sortedByDescending { it.value }
            .forEach { (pkg, millis) ->
                val minutes = (millis / 60_000L).toInt().coerceAtMost(1_440)
                if (minutes <= 0) return@forEach
                screenMinutes += minutes
                apps.put(
                    JSONObject()
                        .put("package", pkg)
                        .put("app_name", appLabel(manager, pkg))
                        .put("category", categoryFor(pkg))
                        .put("minutes", minutes)
                        .put(
                            "opens",
                            if (flags.opens) {
                                opens[pkg] ?: Prefs.count(context, "opens", pkg)
                            } else {
                                0
                            },
                        )
                        .put(
                            "touches",
                            if (flags.touches) Prefs.count(context, "touches", pkg) else 0,
                        )
                        .put(
                            "reels",
                            if (flags.reels) Prefs.count(context, "reels", pkg) else 0,
                        ),
                )
            }

        if (apps.length() == 0) {
            return SyncResult(false, "Nothing tracked yet today", retryable = false)
        }
        if (Prefs.ingestToken(context).isBlank()) {
            return SyncResult(false, "Add your device token in Settings", retryable = false)
        }

        val payload = JSONObject()
            .put("day", day.toString())
            .put("screen_minutes", screenMinutes.coerceAtMost(1_440))
            .put("apps", apps)
            .put("hourly", if (eventsRead) hourly else JSONObject.NULL)
            .put("sessions", if (eventsRead) sessions else JSONObject.NULL)

        val request = authorized(
            context,
            Request.Builder()
                .url("${Prefs.backendUrl(context)}/api/ingest/usage")
                .post(payload.toString().toRequestBody(json)),
        ).build()

        return try {
            client.newCall(request).execute().use { response ->
                if (response.isSuccessful) {
                    Prefs.setLastSync(context, System.currentTimeMillis())
                    Prefs.prune(context)
                    SyncResult(true, "Synced ${apps.length()} apps")
                } else {
                    // Only transient failures are worth retrying: a 401
                    // (revoked token), 400 (bad day) or 404 (wrong URL)
                    // would otherwise make WorkManager retry forever,
                    // burning battery while the real error never surfaces.
                    val transient = response.code in 500..599 ||
                        response.code == 408 ||
                        response.code == 429
                    SyncResult(
                        false,
                        "Liveit returned ${response.code}",
                        retryable = transient,
                    )
                }
            }
        } catch (error: IOException) {
            SyncResult(false, error.message ?: "Could not connect. Check your internet connection.")
        }
    }

    fun checkHealth(
        context: Context,
        baseUrl: String = Prefs.backendUrl(context),
    ): HealthResult {
        val request = Request.Builder()
            .url("${baseUrl.trim().trimEnd('/')}/api/health")
            .get()
            .build()
        return try {
            client.newCall(request).execute().use { response ->
                if (!response.isSuccessful) {
                    HealthResult(false, "Liveit returned ${response.code}")
                } else {
                    val body = JSONObject(response.body?.string() ?: "{}")
                    val version = body.optString("version").takeIf { it.isNotBlank() }
                    HealthResult(true, if (version == null) "Connected" else "Connected · v$version")
                }
            }
        } catch (error: Exception) {
            HealthResult(false, error.message ?: "Could not connect. Check your internet connection.")
        }
    }

    fun appLabel(manager: PackageManager, packageName: String): String = try {
        @Suppress("DEPRECATION")
        manager.getApplicationLabel(manager.getApplicationInfo(packageName, 0)).toString()
    } catch (_: Exception) {
        packageName.substringAfterLast('.').replaceFirstChar { it.uppercase() }
    }

    fun categoryFor(packageName: String): String = productive[packageName] ?: when {
        packageName in social -> "Social"
        packageName in entertainment -> "Entertainment"
        packageName == "com.android.chrome" -> "Browsing"
        packageName.startsWith("com.google.android.apps.maps") -> "Utilities"
        else -> "Other"
    }

    private val PRIVATE_HINTS = listOf(
        "camera",
        "recorder",
        "voicerecord",
        "dialer",
        "phone",
        "contacts",
        "settings",
        "systemui",
        "keyguard",
        "permissioncontroller",
        "credential",
    )

    /**
     * Liveit never reads camera or microphone data. It also leaves the most
     * private apps out of the record entirely: capture, calls, contacts, settings.
     */
    fun isPrivatePackage(packageName: String): Boolean {
        val name = packageName.lowercase()
        return name == "android" || PRIVATE_HINTS.any { hint -> hint in name }
    }

    /**
     * The focus lock lives on the backend so the web timer can switch it on for
     * this phone. Returns null when the backend is unreachable; the last known
     * lock stays cached in Prefs meanwhile.
     */
    fun fetchFocusLock(context: Context): FocusLockState? {
        return try {
            val request = authorized(
                context,
                Request.Builder().url("${Prefs.backendUrl(context)}/api/focus/lock").get(),
            ).build()
            client.newCall(request).execute().use { response ->
                if (response.code == 401 || response.code == 403) {
                    // A rotated or missing token must not leave an old lock on.
                    return FocusLockState(false, 0L, emptySet())
                }
                if (!response.isSuccessful) return null
                val body = JSONObject(response.body?.string() ?: "{}")
                val allowed = mutableSetOf<String>()
                body.optJSONArray("allowed")?.let { array ->
                    for (index in 0 until array.length()) {
                        val packageName = array.optString(index)
                        if (packageName.isNotBlank()) allowed.add(packageName)
                    }
                }
                val endsAt = body.optLong("ends_at_epoch_ms", 0L).takeIf { it > 0L }
                    ?: (System.currentTimeMillis() +
                        body.optLong("remaining_seconds", 0L) * 1_000L)
                FocusLockState(
                    active = body.optBoolean("active", false) &&
                        endsAt > System.currentTimeMillis(),
                    endsAtMillis = endsAt,
                    allowed = allowed,
                )
            }
        } catch (_: Exception) {
            null
        }
    }

    private data class ProfileFlags(
        val apps: Boolean,
        val opens: Boolean,
        val touches: Boolean,
        val reels: Boolean,
    )

    /** Read the recording switches from the same backend the dashboard writes to. */
    private fun profileFlags(context: Context): ProfileFlags {
        return try {
            val request = authorized(
                context,
                Request.Builder().url("${Prefs.backendUrl(context)}/api/profile").get(),
            ).build()
            client.newCall(request).execute().use { response ->
                if (!response.isSuccessful) {
                    ProfileFlags(true, true, true, true)
                } else {
                    val body = JSONObject(response.body?.string() ?: "{}")
                    ProfileFlags(
                        body.optBoolean("track_apps", true),
                        body.optBoolean("track_opens", true),
                        body.optBoolean("track_touches", true),
                        body.optBoolean("track_reels", true),
                    )
                }
            }
        } catch (_: Exception) {
            ProfileFlags(true, true, true, true)
        }
    }
}
