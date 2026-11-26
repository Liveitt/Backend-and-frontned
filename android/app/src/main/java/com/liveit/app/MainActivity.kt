package com.liveit.app

import android.Manifest
import android.app.usage.UsageStatsManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.systemBars
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import com.liveit.app.data.Api
import com.liveit.app.data.Prefs
import com.liveit.app.service.OverlayBubbleService
import com.liveit.app.service.TouchAccessibilityService
import com.liveit.app.service.UsageTrackerService
import com.liveit.app.ui.theme.LiveitTheme
import com.liveit.app.worker.SyncWorker
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter

private val Green = Color(0xFF30D158)
private val Ink = Color(0xFFF5F5F7)
private val Muted = Color(0xFFA0A0A8)
private val Faint = Color(0xFF8A8A90)
private val SurfaceColor = Color(0xFF0A0A0C)
private val Stroke = Color(0x14FFFFFF)

class MainActivity : ComponentActivity() {

    private var tick by mutableIntStateOf(0)

    private val notifications = registerForActivityResult(
        ActivityResultContracts.RequestPermission(),
    ) { tick++ }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        setContent {
            LiveitTheme {
                Surface(
                    modifier = Modifier.fillMaxSize(),
                    color = Color(0xFF050506),
                ) {
                    AppScreen(
                        tick = tick,
                        onRefresh = { tick++ },
                        requestNotifications = {
                            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                                notifications.launch(Manifest.permission.POST_NOTIFICATIONS)
                            }
                        },
                    )
                }
            }
        }
    }

    override fun onResume() {
        super.onResume()
        tick++
    }
}

@Composable
private fun AppScreen(
    tick: Int,
    onRefresh: () -> Unit,
    requestNotifications: () -> Unit,
) {
    val context = LocalContext.current

    val usageGranted = remember(tick) { Api.usageAccess(context) }
    val accessibilityGranted = remember(tick) { TouchAccessibilityService.isEnabled(context) }
    val overlayGranted = remember(tick) { Settings.canDrawOverlays(context) }
    val notificationsGranted = remember(tick) {
        Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU ||
            ContextCompat.checkSelfPermission(
                context,
                Manifest.permission.POST_NOTIFICATIONS,
            ) == PackageManager.PERMISSION_GRANTED
    }

    var tracking by remember(tick) { mutableStateOf(Prefs.trackerEnabled(context)) }
    var bubbleOn by remember(tick) { mutableStateOf(Prefs.overlayEnabled(context)) }
    var backend by remember { mutableStateOf(Prefs.backendUrl(context)) }
    val snapshot = remember(tick) { todaySnapshot(context) }
    val lastSync = remember(tick) { Prefs.lastSync(context) }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .windowInsetsPadding(WindowInsets.systemBars)
            .padding(horizontal = 20.dp, vertical = 16.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Box(
                Modifier
                    .size(9.dp)
                    .clip(CircleShape)
                    .background(Green),
            )
            Spacer(Modifier.width(9.dp))
            Text(
                text = "liveit.",
                fontSize = 24.sp,
                fontWeight = FontWeight.SemiBold,
                color = Ink,
                letterSpacing = (-0.6).sp,
            )
            Spacer(Modifier.weight(1f))
            StatusPill(if (tracking) "tracking" else "paused", active = tracking)
        }

        Text(
            text = "A quiet dashboard for one person. Everything stays on this phone and your own backend.",
            fontSize = 12.sp,
            lineHeight = 18.sp,
            color = Muted,
        )

        Panel {
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                SectionLabel("TODAY")
                Spacer(Modifier.weight(1f))
                Text(
                    text = LocalDate.now().format(DateTimeFormatter.ofPattern("MMM d")),
                    fontSize = 10.sp,
                    color = Faint,
                )
            }
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                Metric("On screen", formatMinutes(snapshot.screenMinutes))
                Metric("Touches", snapshot.touches.toString())
                Metric("Reels", snapshot.reels.toString())
            }
        }

        SectionLabel("SETUP")
        Panel {
            PermissionRow(
                title = "Usage access",
                detail = "Time in every app and how often it opens.",
                granted = usageGranted,
                action = "Allow",
            ) {
                context.startActivity(Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS))
            }
            PermissionRow(
                title = "Accessibility",
                detail = "Touch interactions, app switches and reel scrolls.",
                granted = accessibilityGranted,
                action = "Allow",
            ) {
                context.startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS))
            }
            PermissionRow(
                title = "Display over apps",
                detail = "The draggable Liveit focus bubble.",
                granted = overlayGranted,
                action = "Allow",
            ) {
                context.startActivity(
                    Intent(
                        Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                        Uri.parse("package:${context.packageName}"),
                    ),
                )
            }
            PermissionRow(
                title = "Notifications",
                detail = "Keeps the tracking service visible.",
                granted = notificationsGranted,
                action = "Allow",
            ) {
                requestNotifications()
            }
        }

        SectionLabel("TRACKING")
        Panel {
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Column(Modifier.weight(1f)) {
                    Text(
                        text = if (tracking) "Tracker is running" else "Tracker is paused",
                        fontSize = 15.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = Ink,
                    )
                    Text(
                        text = if (tracking) {
                            "Syncs every five minutes in the background."
                        } else {
                            "Grant usage access and accessibility first."
                        },
                        fontSize = 10.sp,
                        color = Faint,
                    )
                }
                StatusPill(if (tracking) "live" else "idle", active = tracking)
            }

            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Button(
                    onClick = {
                        when {
                            tracking -> {
                                UsageTrackerService.stop(context)
                                Prefs.setTrackerEnabled(context, false)
                                tracking = false
                                toast(context, "Tracker paused")
                                onRefresh()
                            }

                            !usageGranted || !accessibilityGranted -> {
                                toast(context, "Grant usage access and accessibility first")
                            }

                            else -> {
                                UsageTrackerService.start(context)
                                Prefs.setTrackerEnabled(context, true)
                                tracking = true
                                toast(context, "Tracking started")
                                onRefresh()
                            }
                        }
                    },
                    shape = RoundedCornerShape(11.dp),
                    colors = ButtonDefaults.buttonColors(
                        containerColor = if (tracking) Color(0xFF1A1A1E) else Green,
                        contentColor = if (tracking) Ink else Color(0xFF04130A),
                    ),
                ) {
                    Text(
                        text = if (tracking) "Stop tracking" else "Start tracking",
                        fontSize = 12.sp,
                        fontWeight = FontWeight.Medium,
                    )
                }

                OutlinedButton(
                    onClick = {
                        SyncWorker.syncNow(context)
                        toast(context, "Sync queued")
                    },
                    shape = RoundedCornerShape(11.dp),
                ) {
                    Text("Sync now", fontSize = 12.sp, color = Muted)
                }
            }

            Text(
                text = if (lastSync == 0L) "Never synced" else "Last sync ${timeAgo(lastSync)}",
                fontSize = 9.sp,
                color = Faint,
            )

            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(top = 4.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Column(Modifier.weight(1f)) {
                    Text("Focus bubble", fontSize = 13.sp, color = Ink)
                    Text(
                        text = if (overlayGranted) {
                            "A small draggable pill, tap to open Liveit."
                        } else {
                            "Allow display over apps to use it."
                        },
                        fontSize = 10.sp,
                        color = Faint,
                    )
                }
                Switch(
                    checked = bubbleOn && overlayGranted,
                    enabled = overlayGranted,
                    onCheckedChange = { enabled ->
                        if (enabled) {
                            context.startService(
                                Intent(context, OverlayBubbleService::class.java),
                            )
                            Prefs.setOverlayEnabled(context, true)
                            bubbleOn = true
                        } else {
                            context.stopService(
                                Intent(context, OverlayBubbleService::class.java),
                            )
                            Prefs.setOverlayEnabled(context, false)
                            bubbleOn = false
                        }
                    },
                    colors = SwitchDefaults.colors(
                        checkedThumbColor = Color(0xFF04130A),
                        checkedTrackColor = Green,
                        uncheckedThumbColor = Faint,
                        uncheckedTrackColor = Color(0xFF1A1A1E),
                        uncheckedBorderColor = Color(0xFF2A2A2E),
                    ),
                )
            }
        }

        SectionLabel("BACKEND")
        Panel {
            OutlinedTextField(
                value = backend,
                onValueChange = { backend = it },
                modifier = Modifier.fillMaxWidth(),
                label = { Text("Base URL", fontSize = 11.sp) },
                singleLine = true,
                shape = RoundedCornerShape(12.dp),
                textStyle = MaterialTheme.typography.bodyMedium.copy(
                    fontSize = 12.sp,
                    color = Ink,
                ),
                colors = OutlinedTextFieldDefaults.colors(
                    focusedBorderColor = Green,
                    unfocusedBorderColor = Color(0xFF2A2A2E),
                    focusedLabelColor = Green,
                    unfocusedLabelColor = Faint,
                    cursorColor = Green,
                ),
            )

            Row(verticalAlignment = Alignment.CenterVertically) {
                Button(
                    onClick = {
                        val clean = backend.trim().trimEnd('/')
                        if (!clean.startsWith("http://") && !clean.startsWith("https://")) {
                            toast(context, "Use an http:// or https:// URL")
                        } else {
                            Prefs.setBackendUrl(context, clean)
                            backend = clean
                            toast(context, "Backend saved")
                        }
                    },
                    shape = RoundedCornerShape(11.dp),
                    colors = ButtonDefaults.buttonColors(
                        containerColor = Green,
                        contentColor = Color(0xFF04130A),
                    ),
                ) {
                    Text("Save", fontSize = 12.sp, fontWeight = FontWeight.Medium)
                }
                Spacer(Modifier.weight(1f))
                Text("emulator → 10.0.2.2:8010", fontSize = 9.sp, color = Faint)
            }

            Text(
                text = "On a physical phone, use your computer's LAN address, for example http://192.168.1.20:8010.",
                fontSize = 9.5.sp,
                lineHeight = 14.sp,
                color = Faint,
            )
        }

        Text(
            text = "Touches are counted as touch interactions. Reels are estimated from short-video scroll events. Liveit never reads screen content and never sends data anywhere except your own backend.",
            fontSize = 9.5.sp,
            lineHeight = 14.sp,
            color = Color(0xFF6E6E73),
        )

        Spacer(Modifier.height(8.dp))
    }
}

@Composable
private fun Panel(content: @Composable ColumnScope.() -> Unit) {
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(22.dp))
            .background(SurfaceColor)
            .border(1.dp, Stroke, RoundedCornerShape(22.dp))
            .padding(18.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
        content = content,
    )
}

@Composable
private fun SectionLabel(text: String) {
    Text(
        text = text,
        fontSize = 9.5.sp,
        fontWeight = FontWeight.SemiBold,
        letterSpacing = 1.4.sp,
        color = Faint,
    )
}

@Composable
private fun StatusPill(text: String, active: Boolean) {
    Row(
        modifier = Modifier
            .clip(RoundedCornerShape(999.dp))
            .background(if (active) Color(0x1430D158) else Color(0x0FFFFFFF))
            .border(
                1.dp,
                if (active) Color(0x3330D158) else Stroke,
                RoundedCornerShape(999.dp),
            )
            .padding(horizontal = 10.dp, vertical = 5.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(5.dp),
    ) {
        Box(
            Modifier
                .size(5.dp)
                .clip(CircleShape)
                .background(if (active) Green else Faint),
        )
        Text(
            text = text,
            fontSize = 9.5.sp,
            color = if (active) Color(0xFFA8F3BA) else Muted,
            fontWeight = FontWeight.Medium,
        )
    }
}

@Composable
private fun PermissionRow(
    title: String,
    detail: String,
    granted: Boolean,
    action: String,
    onClick: () -> Unit,
) {
    Row(
        modifier = Modifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(
            Modifier
                .size(7.dp)
                .clip(CircleShape)
                .background(if (granted) Green else Color(0xFF3A3A3E)),
        )
        Spacer(Modifier.width(10.dp))
        Column(Modifier.weight(1f)) {
            Text(title, fontSize = 13.sp, fontWeight = FontWeight.Medium, color = Ink)
            Text(detail, fontSize = 9.5.sp, lineHeight = 13.sp, color = Faint)
        }
        TextButton(
            onClick = onClick,
            contentPadding = PaddingValues(horizontal = 8.dp, vertical = 0.dp),
        ) {
            Text(
                text = if (granted) "Review" else action,
                fontSize = 10.5.sp,
                color = if (granted) Muted else Green,
            )
        }
    }
}

@Composable
private fun Metric(label: String, value: String) {
    Column {
        Text(
            text = value,
            fontSize = 21.sp,
            fontWeight = FontWeight.SemiBold,
            color = Ink,
            letterSpacing = (-0.5).sp,
        )
        Text(label, fontSize = 9.5.sp, color = Faint)
    }
}

private data class Snapshot(
    val screenMinutes: Int,
    val touches: Int,
    val reels: Int,
)

private fun todaySnapshot(context: Context): Snapshot {
    val usage = context.getSystemService(UsageStatsManager::class.java)
    val start = LocalDate.now()
        .atStartOfDay(ZoneId.systemDefault())
        .toInstant()
        .toEpochMilli()
    val stats = runCatching {
        usage.queryUsageStats(
            UsageStatsManager.INTERVAL_DAILY,
            start,
            System.currentTimeMillis(),
        )
    }.getOrNull()
    val screen = stats.orEmpty()
        .filter {
            it.packageName != context.packageName &&
                it.packageName != "android" &&
                !it.packageName.startsWith("com.android.systemui")
        }
        .sumOf { it.totalTimeInForeground }
        .div(60_000L)
        .toInt()
        .coerceAtMost(1_440)

    return Snapshot(
        screenMinutes = screen,
        touches = Prefs.total(context, "touches"),
        reels = Prefs.total(context, "reels"),
    )
}

private fun formatMinutes(minutes: Int): String {
    if (minutes < 60) return "${minutes}m"
    val hours = minutes / 60
    val rest = minutes % 60
    return if (rest == 0) "${hours}h" else "${hours}h ${rest}m"
}

private fun timeAgo(epochMillis: Long): String {
    val minutes = ((System.currentTimeMillis() - epochMillis) / 60_000L).coerceAtLeast(0)
    return when {
        minutes < 1 -> "just now"
        minutes < 60 -> "${minutes}m ago"
        minutes < 1_440 -> "${minutes / 60}h ago"
        else -> "${minutes / 1_440}d ago"
    }
}

private fun toast(context: Context, message: String) {
    Toast.makeText(context, message, Toast.LENGTH_SHORT).show()
}
