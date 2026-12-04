package com.liveit.app.data

import android.app.usage.UsageEvents
import android.app.usage.UsageStatsManager
import android.content.Context
import java.time.LocalDate
import java.time.ZoneId

data class AppUse(
    val packageName: String,
    val label: String,
    val category: String,
    val minutes: Int,
    val opens: Int,
    val touches: Int,
    val reels: Int,
)

data class CategoryUse(
    val name: String,
    val minutes: Int,
)

data class DayUse(
    val screenMinutes: Int,
    val opens: Int,
    val touches: Int,
    val reels: Int,
    val apps: List<AppUse>,
    val categories: List<CategoryUse>,
    val hasUsageAccess: Boolean,
)

/** Reads today's real phone usage. Nothing here is simulated. */
object Usage {

    fun today(context: Context): DayUse {
        if (!Api.usageAccess(context)) {
            return DayUse(0, 0, 0, 0, emptyList(), emptyList(), false)
        }

        val usage = context.getSystemService(UsageStatsManager::class.java)
        val start = LocalDate.now()
            .atStartOfDay(ZoneId.systemDefault())
            .toInstant()
            .toEpochMilli()
        val now = System.currentTimeMillis()
        val manager = context.packageManager

        val byPackage = mutableMapOf<String, Long>()
        runCatching {
            // Finest available granularity: daily buckets are written
            // lazily on several OEMs, which made "so far today" read low.
            usage.queryUsageStats(UsageStatsManager.INTERVAL_BEST, start, now).orEmpty()
                .filter { it.totalTimeInForeground > 0 }
                .forEach { stat ->
                    if (countable(context, stat.packageName)) {
                        byPackage.merge(
                            stat.packageName,
                            stat.totalTimeInForeground,
                            Long::plus,
                        )
                    }
                }
        }

        val opens = mutableMapOf<String, Int>()
        // Foreground spans read from RESUMED/PAUSED events. Merged with the
        // UsageStats buckets below (larger source wins per app), so the
        // screen never shows less time than was actually spent in an app
        // just because one of the two sources lagged.
        val eventForeground = mutableMapOf<String, Long>()
        val openSince = mutableMapOf<String, Long>()

        fun closeSpan(packageName: String, at: Long) {
            val from = openSince.remove(packageName) ?: return
            if (at > from) {
                eventForeground.merge(packageName, at - from, Long::plus)
            }
        }

        runCatching {
            val events = usage.queryEvents(start, now)
            val event = UsageEvents.Event()
            while (events.hasNextEvent()) {
                events.getNextEvent(event)
                when (event.eventType) {
                    UsageEvents.Event.ACTIVITY_RESUMED -> {
                        val packageName = event.packageName
                        if (packageName != null && countable(context, packageName)) {
                            opens.merge(packageName, 1, Int::plus)
                            // Close a span whose PAUSED event never arrived
                            // instead of dropping it when RESUMED repeats.
                            closeSpan(packageName, event.timeStamp)
                            openSince[packageName] = event.timeStamp
                        }
                    }

                    UsageEvents.Event.ACTIVITY_PAUSED -> {
                        val packageName = event.packageName
                        if (packageName != null) {
                            closeSpan(packageName, event.timeStamp)
                        }
                    }

                    UsageEvents.Event.SCREEN_NON_INTERACTIVE,
                    UsageEvents.Event.KEYGUARD_SHOWN -> {
                        val at = event.timeStamp
                        for ((packageName, from) in openSince.toMap()) {
                            if (at > from) {
                                eventForeground.merge(
                                    packageName,
                                    at - from,
                                    Long::plus,
                                )
                            }
                        }
                        openSince.clear()
                    }
                }
            }
            for ((packageName, from) in openSince.toMap()) {
                if (now > from) {
                    eventForeground.merge(packageName, now - from, Long::plus)
                }
            }
            openSince.clear()
        }

        val foreground = HashMap(byPackage)
        eventForeground.forEach { (packageName, millis) ->
            if (millis > (foreground[packageName] ?: 0L)) {
                foreground[packageName] = millis
            }
        }

        val apps = foreground.map { (packageName, millis) ->
            AppUse(
                packageName = packageName,
                label = Api.appLabel(manager, packageName),
                category = Api.categoryFor(packageName),
                minutes = (millis / 60_000L).toInt().coerceIn(0, 1_440),
                opens = opens[packageName] ?: 0,
                touches = Prefs.count(context, "touches", packageName),
                reels = Prefs.count(context, "reels", packageName),
            )
        }
            .filter { it.minutes > 0 || it.opens > 0 }
            .sortedWith(
                compareByDescending<AppUse> { it.minutes }
                    .thenByDescending { it.opens }
                    .thenBy { it.label.lowercase() },
            )

        val categories = apps
            .groupBy { it.category }
            .map { (name, list) -> CategoryUse(name, list.sumOf { it.minutes }) }
            .sortedByDescending { it.minutes }

        return DayUse(
            screenMinutes = apps.sumOf { it.minutes }.coerceAtMost(1_440),
            opens = apps.sumOf { it.opens },
            touches = Prefs.total(context, "touches"),
            reels = Prefs.total(context, "reels"),
            apps = apps,
            categories = categories,
            hasUsageAccess = true,
        )
    }

    private fun countable(context: Context, packageName: String): Boolean =
        packageName != context.packageName &&
            packageName != "android" &&
            !packageName.startsWith("com.android.systemui") &&
            !Api.isPrivatePackage(packageName)
}
