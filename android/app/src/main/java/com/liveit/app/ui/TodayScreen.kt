package com.liveit.app.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.liveit.app.data.AppUse
import com.liveit.app.data.DayUse
import java.time.LocalDate
import java.time.format.DateTimeFormatter

@Composable
internal fun TodayScreen(
    day: DayUse,
    tracking: Boolean,
    lastSync: Long,
    accessibilityReady: Boolean,
    onSeeAll: () -> Unit,
    onStartTracking: () -> Unit,
    onStopTracking: () -> Unit,
    onSyncNow: () -> Unit,
    onAllowUsage: () -> Unit,
    onOpenSettings: () -> Unit,
) {
    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .statusBarsPadding()
            .padding(horizontal = 20.dp, vertical = 16.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        BrandRow(tracking)

        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.Bottom,
        ) {
            Text(
                text = "Today",
                fontSize = 30.sp,
                fontWeight = FontWeight.SemiBold,
                color = Ink,
                letterSpacing = (-0.8).sp,
            )
            Spacer(Modifier.weight(1f))
            Text(
                text = LocalDate.now().format(DateTimeFormatter.ofPattern("MMM d")),
                fontSize = 10.sp,
                color = Faint,
            )
        }

        Panel {
            SectionLabel("ON SCREEN TODAY")
            Text(
                text = if (day.hasUsageAccess) formatMinutes(day.screenMinutes) else "—",
                fontSize = 42.sp,
                fontWeight = FontWeight.SemiBold,
                color = Ink,
                letterSpacing = (-1.4).sp,
            )
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                Metric("Opens", if (day.hasUsageAccess) day.opens.toString() else "—")
                Metric("Touches", if (day.hasUsageAccess) day.touches.toString() else "—")
                Metric("Reels", if (day.hasUsageAccess) day.reels.toString() else "—")
            }
            if (!day.hasUsageAccess) {
                Text(
                    text = "Allow usage access to see your real phone time.",
                    fontSize = 11.sp,
                    lineHeight = 16.sp,
                    color = Muted,
                )
                OutlinedButton(
                    onClick = onAllowUsage,
                    shape = RoundedCornerShape(10.dp),
                ) {
                    Text("Allow usage access", fontSize = 11.5.sp, color = Ink)
                }
            }
        }

        if (!accessibilityReady) {
            Panel {
                SectionLabel("FOCUS NEEDS ACCESSIBILITY")
                Text(
                    text = "Turn it on in Settings so Liveit can count taps and run focus mode.",
                    fontSize = 11.5.sp,
                    lineHeight = 16.sp,
                    color = Muted,
                )
                OutlinedButton(
                    onClick = onOpenSettings,
                    shape = RoundedCornerShape(10.dp),
                ) {
                    Text("Open settings", fontSize = 11.5.sp, color = Ink)
                }
            }
        }

        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            SectionLabel("TOP APPS")
            Spacer(Modifier.weight(1f))
            if (day.apps.isNotEmpty()) {
                TextButton(
                    onClick = onSeeAll,
                    contentPadding = androidx.compose.foundation.layout.PaddingValues(0.dp),
                ) {
                    Text("See all", fontSize = 10.5.sp, color = Muted)
                }
            }
        }

        Panel {
            if (day.apps.isEmpty()) {
                Text(
                    text = if (day.hasUsageAccess) {
                        "No app time yet today. Open a few apps, then sync."
                    } else {
                        "Your app list will appear here once usage access is on."
                    },
                    fontSize = 12.sp,
                    lineHeight = 17.sp,
                    color = Muted,
                )
            } else {
                val top = day.apps.take(5)
                val max = top.first().minutes.coerceAtLeast(1)
                top.forEach { app ->
                    AppRow(app = app, maxMinutes = max)
                }
            }
        }

        Panel {
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Column(Modifier.weight(1f)) {
                    Text(
                        text = if (tracking) "Tracker is running" else "Tracker is paused",
                        fontSize = 14.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = Ink,
                    )
                    Text(
                        text = timeAgo(lastSync),
                        fontSize = 9.5.sp,
                        color = Faint,
                    )
                }
                StatusPill(if (tracking) "live" else "idle", active = tracking)
            }

            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Button(
                    onClick = if (tracking) onStopTracking else onStartTracking,
                    shape = RoundedCornerShape(10.dp),
                    colors = ButtonDefaults.buttonColors(
                        containerColor = if (tracking) RaisedColor else Green,
                        contentColor = if (tracking) Ink else GreenInk,
                    ),
                ) {
                    Text(
                        text = if (tracking) "Stop tracking" else "Start tracking",
                        fontSize = 11.5.sp,
                        fontWeight = FontWeight.Medium,
                    )
                }
                OutlinedButton(
                    onClick = onSyncNow,
                    shape = RoundedCornerShape(10.dp),
                ) {
                    Text("Sync now", fontSize = 11.5.sp, color = Muted)
                }
            }
        }

        Spacer(Modifier.height(8.dp))
    }
}

@Composable
private fun AppRow(app: AppUse, maxMinutes: Int) {
    Column(verticalArrangement = Arrangement.spacedBy(5.dp)) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(
                text = app.label,
                fontSize = 12.5.sp,
                fontWeight = FontWeight.Medium,
                color = Ink,
                modifier = Modifier.weight(1f),
            )
            Spacer(Modifier.width(12.dp))
            Text(
                text = formatMinutes(app.minutes),
                fontSize = 11.5.sp,
                color = Muted,
            )
        }
        Bar(fraction = app.minutes / maxMinutes.toFloat())
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(app.category, fontSize = 9.sp, color = Faint)
            Spacer(Modifier.weight(1f))
            Text("${app.opens} opens", fontSize = 9.sp, color = Faint)
        }
    }
}
