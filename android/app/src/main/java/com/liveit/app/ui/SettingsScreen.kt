package com.liveit.app.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.liveit.app.data.Api
import com.liveit.app.data.Prefs
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

@Composable
internal fun SettingsScreen(
    tracking: Boolean,
    usageGranted: Boolean,
    accessibilityGranted: Boolean,
    overlayGranted: Boolean,
    notificationsGranted: Boolean,
    lastSync: Long,
    bubbleOn: Boolean,
    onBubbleChange: (Boolean) -> Unit,
    onStartTracking: () -> Unit,
    onStopTracking: () -> Unit,
    onSyncNow: () -> Unit,
    onAllowUsage: () -> Unit,
    onAllowAccessibility: () -> Unit,
    onAllowOverlay: () -> Unit,
    requestNotifications: () -> Unit,
) {
    val context = LocalContext.current
    var backend by remember { mutableStateOf(Prefs.backendUrl(context)) }
    var token by remember { mutableStateOf(Prefs.ingestToken(context)) }
    var health by remember { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()
    val version = remember {
        runCatching {
            context.packageManager.getPackageInfo(context.packageName, 0).versionName
        }.getOrNull() ?: "1.0"
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .statusBarsPadding()
            .padding(horizontal = 20.dp, vertical = 16.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        BrandRow(tracking)

        Column(verticalArrangement = Arrangement.spacedBy(3.dp)) {
            Text(
                text = "Settings",
                fontSize = 30.sp,
                fontWeight = FontWeight.SemiBold,
                color = Ink,
                letterSpacing = (-0.8).sp,
            )
            Text(
                text = "Your private screen-time workspace.",
                fontSize = 11.5.sp,
                color = Muted,
            )
        }

        SectionLabel("CONNECTION")
        Panel {
            OutlinedTextField(
                value = backend,
                onValueChange = { backend = it },
                modifier = Modifier.fillMaxWidth(),
                label = { Text("Server address", fontSize = 11.sp) },
                singleLine = true,
                shape = RoundedCornerShape(12.dp),
                textStyle = androidx.compose.material3.MaterialTheme.typography.bodyMedium.copy(
                    fontSize = 12.sp,
                    color = Ink,
                ),
                colors = OutlinedTextFieldDefaults.colors(
                    focusedBorderColor = Green,
                    unfocusedBorderColor = ColorStroke,
                    focusedLabelColor = Green,
                    unfocusedLabelColor = Faint,
                    cursorColor = Green,
                ),
            )
            OutlinedTextField(
                value = token,
                onValueChange = { token = it },
                modifier = Modifier.fillMaxWidth(),
                label = { Text("Device token", fontSize = 11.sp) },
                singleLine = true,
                shape = RoundedCornerShape(12.dp),
                textStyle = androidx.compose.material3.MaterialTheme.typography.bodySmall.copy(
                    fontSize = 10.sp,
                    color = Ink,
                ),
                colors = OutlinedTextFieldDefaults.colors(
                    focusedBorderColor = Green,
                    unfocusedBorderColor = ColorStroke,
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
                            Prefs.setIngestToken(context, token)
                            backend = clean
                            token = Prefs.ingestToken(context)
                            health = null
                            toast(context, "Connection saved")
                        }
                    },
                    shape = RoundedCornerShape(10.dp),
                    colors = ButtonDefaults.buttonColors(
                        containerColor = Green,
                        contentColor = GreenInk,
                    ),
                ) {
                    Text("Save", fontSize = 11.5.sp, fontWeight = FontWeight.Medium)
                }
                Spacer(Modifier.width(8.dp))
                OutlinedButton(
                    onClick = {
                        scope.launch {
                            health = "Checking…"
                            health = withContext(Dispatchers.IO) {
                                Api.checkHealth(context, backend).message
                            }
                        }
                    },
                    shape = RoundedCornerShape(10.dp),
                ) {
                    Text("Test", fontSize = 11.5.sp, color = Muted)
                }
            }
            Text(
                text = health
                    ?: "In Liveit → Settings → Device connection, create a token named “Android phone” and paste it here. Liveit is already selected; change the server address only if you self-host.",
                fontSize = 9.5.sp,
                lineHeight = 14.sp,
                color = if (health?.startsWith("Connected") == true) Green else Faint,
            )
        }

        SectionLabel("PERMISSIONS")
        Panel {
            PermissionRow(
                title = "Usage access",
                detail = "Time in every app and how often it opens.",
                granted = usageGranted,
                action = "Allow",
                onClick = onAllowUsage,
            )
            PermissionRow(
                title = "Accessibility",
                detail = "Taps, app switches and focus blocking.",
                granted = accessibilityGranted,
                action = "Allow",
                onClick = onAllowAccessibility,
            )
            PermissionRow(
                title = "Display over apps",
                detail = "The small draggable Liveit bubble.",
                granted = overlayGranted,
                action = "Allow",
                onClick = onAllowOverlay,
            )
            PermissionRow(
                title = "Notifications",
                detail = "Keeps the tracker service visible.",
                granted = notificationsGranted,
                action = "Allow",
                onClick = requestNotifications,
            )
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
                        fontSize = 14.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = Ink,
                    )
                    Text(timeAgo(lastSync), fontSize = 9.5.sp, color = Faint)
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

        SectionLabel("FOCUS BUBBLE")
        Panel {
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Column(Modifier.weight(1f)) {
                    Text("Floating bubble", fontSize = 13.sp, color = Ink)
                    Text(
                        text = if (overlayGranted) {
                            "Tap to open Liveit, drag to move it."
                        } else {
                            "Allow display over apps to use it."
                        },
                        fontSize = 9.5.sp,
                        color = Faint,
                    )
                }
                Switch(
                    checked = bubbleOn && overlayGranted,
                    enabled = overlayGranted,
                    onCheckedChange = onBubbleChange,
                    colors = SwitchDefaults.colors(
                        checkedThumbColor = GreenInk,
                        checkedTrackColor = Green,
                        uncheckedThumbColor = Faint,
                        uncheckedTrackColor = RaisedColor,
                        uncheckedBorderColor = ColorStroke,
                    ),
                )
            }
        }

        SectionLabel("PRIVACY")
        Panel {
            Text(
                text = "Liveit counts app time, opens, taps and short-video scrolls. It never reads screen content, messages or websites. Data is sent only to the Liveit server you choose.",
                fontSize = 10.5.sp,
                lineHeight = 16.sp,
                color = Muted,
            )
            Text(
                text = "Camera, microphone, calls, contacts and Settings are left out.",
                fontSize = 10.5.sp,
                lineHeight = 16.sp,
                color = Faint,
            )
        }

        Row(
            modifier = Modifier.fillMaxWidth().padding(top = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text("Liveit for Android", fontSize = 10.sp, color = Faint)
            Spacer(Modifier.weight(1f))
            Text("v$version", fontSize = 10.sp, color = Faint)
        }
    }
}

private val ColorStroke = androidx.compose.ui.graphics.Color(0xFF37322C)
