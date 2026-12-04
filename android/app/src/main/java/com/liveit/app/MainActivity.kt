package com.liveit.app

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.Surface
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.core.content.ContextCompat
import com.liveit.app.data.Api
import com.liveit.app.data.DayUse
import com.liveit.app.data.Prefs
import com.liveit.app.data.Usage
import com.liveit.app.service.OverlayBubbleService
import com.liveit.app.service.TouchAccessibilityService
import com.liveit.app.service.UsageTrackerService
import com.liveit.app.ui.ActivityScreen
import com.liveit.app.ui.Background
import com.liveit.app.ui.FocusScreen
import com.liveit.app.ui.LiveitBottomBar
import com.liveit.app.ui.SettingsScreen
import com.liveit.app.ui.TodayScreen
import com.liveit.app.ui.toast
import com.liveit.app.ui.theme.LiveitTheme
import com.liveit.app.worker.SyncWorker
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext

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
                    color = Background,
                ) {
                    AppShell(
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

private enum class Tab(val label: String) {
    Today("Today"),
    Apps("Apps"),
    Focus("Focus"),
    Settings("Settings"),
}

@Composable
private fun AppShell(
    tick: Int,
    onRefresh: () -> Unit,
    requestNotifications: () -> Unit,
) {
    val context = LocalContext.current
    var tabIndex by rememberSaveable { mutableIntStateOf(0) }
    val tab = Tab.entries[tabIndex]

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
    val tracking = remember(tick) { Prefs.trackerEnabled(context) }
    var bubbleOn by remember(tick) { mutableStateOf(Prefs.overlayEnabled(context)) }
    val dayState = remember {
        mutableStateOf(DayUse(0, 0, 0, 0, emptyList(), emptyList(), false))
    }
    LaunchedEffect(tick, usageGranted) {
        dayState.value = withContext(Dispatchers.IO) { Usage.today(context) }
    }
    // Usage accrues by the minute: while the app stays open, re-read the
    // day instead of only on resume, so the numbers on screen are live.
    LaunchedEffect(Unit) {
        while (true) {
            delay(60_000)
            onRefresh()
        }
    }
    val day = dayState.value
    val lastSync = remember(tick) { Prefs.lastSync(context) }

    val allowUsage = {
        context.startActivity(Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS))
    }
    val allowAccessibility = {
        context.startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS))
    }
    val allowOverlay = {
        context.startActivity(
            Intent(
                Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                Uri.parse("package:${context.packageName}"),
            ),
        )
    }

    fun startTracking() {
        if (!usageGranted || !accessibilityGranted) {
            toast(context, "Allow usage and accessibility first")
            return
        }
        UsageTrackerService.start(context)
        Prefs.setTrackerEnabled(context, true)
        toast(context, "Tracking started")
        onRefresh()
    }

    fun stopTracking() {
        UsageTrackerService.stop(context)
        toast(context, "Tracker paused")
        onRefresh()
    }

    fun syncNow() {
        if (!tracking) {
            toast(context, "Start tracking first")
            return
        }
        SyncWorker.syncNow(context)
        toast(context, "Sync queued")
    }

    fun setBubble(enabled: Boolean) {
        if (enabled) {
            context.startService(Intent(context, OverlayBubbleService::class.java))
            Prefs.setOverlayEnabled(context, true)
        } else {
            context.stopService(Intent(context, OverlayBubbleService::class.java))
            Prefs.setOverlayEnabled(context, false)
        }
        bubbleOn = enabled
    }

    Column(Modifier.fillMaxSize().background(Background)) {
        Box(Modifier.weight(1f)) {
            when (tab) {
                Tab.Today -> TodayScreen(
                    day = day,
                    tracking = tracking,
                    lastSync = lastSync,
                    accessibilityReady = accessibilityGranted,
                    onSeeAll = { tabIndex = Tab.Apps.ordinal },
                    onStartTracking = ::startTracking,
                    onStopTracking = ::stopTracking,
                    onSyncNow = ::syncNow,
                    onAllowUsage = allowUsage,
                    onOpenSettings = { tabIndex = Tab.Settings.ordinal },
                )

                Tab.Apps -> ActivityScreen(day = day, tracking = tracking)

                Tab.Focus -> FocusScreen(
                    tick = tick,
                    accessibilityGranted = accessibilityGranted,
                    onAllowAccessibility = allowAccessibility,
                )

                Tab.Settings -> SettingsScreen(
                    tracking = tracking,
                    usageGranted = usageGranted,
                    accessibilityGranted = accessibilityGranted,
                    overlayGranted = overlayGranted,
                    notificationsGranted = notificationsGranted,
                    lastSync = lastSync,
                    bubbleOn = bubbleOn,
                    onBubbleChange = ::setBubble,
                    onStartTracking = ::startTracking,
                    onStopTracking = ::stopTracking,
                    onSyncNow = ::syncNow,
                    onAllowUsage = allowUsage,
                    onAllowAccessibility = allowAccessibility,
                    onAllowOverlay = allowOverlay,
                    requestNotifications = requestNotifications,
                )
            }
        }

        LiveitBottomBar(
            labels = Tab.entries.map { it.label },
            selected = tabIndex,
            onSelect = { tabIndex = it },
        )
    }
}
