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
            usage.queryUsageStats(UsageStatsManager.INTERVAL_DAILY, start, now).orEmpty()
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
        runCatching {
            val events = usage.queryEvents(start, now)
            val event = UsageEvents.Event()
            while (events.hasNextEvent()) {
                events.getNextEvent(event)
                if (event.eventType == UsageEvents.Event.ACTIVITY_RESUMED) {
                    val packageName = event.packageName ?: continue
                    if (countable(context, packageName)) {
                        opens.merge(packageName, 1, Int::plus)
                    }
                }
            }
        }

        val apps = byPackage.map { (packageName, millis) ->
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
