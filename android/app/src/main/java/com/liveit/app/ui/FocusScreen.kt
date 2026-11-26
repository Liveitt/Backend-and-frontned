package com.liveit.app.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Checkbox
import androidx.compose.material3.CheckboxDefaults
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.liveit.app.data.Prefs
import com.liveit.app.service.TouchAccessibilityService
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext

private val DURATIONS = listOf(25, 52, 90)

@Composable
internal fun FocusScreen(
    tick: Int,
    accessibilityGranted: Boolean,
    onAllowAccessibility: () -> Unit,
) {
    val context = LocalContext.current
    val appsState = remember { mutableStateOf(emptyList<InstalledApp>()) }
    val apps = appsState.value
    LaunchedEffect(tick) {
        appsState.value = withContext(Dispatchers.IO) { installedApps(context) }
    }
    var selected by remember { mutableStateOf(Prefs.localFocusAllowed(context)) }
    var minutes by rememberSaveable { mutableIntStateOf(25) }
    var focusUntil by remember(tick) { mutableLongStateOf(Prefs.localFocusUntil(context)) }
    var focusStarted by remember(tick) { mutableLongStateOf(Prefs.localFocusStarted(context)) }
    var now by remember { mutableLongStateOf(System.currentTimeMillis()) }

    LaunchedEffect(Unit) {
        while (true) {
            delay(1_000)
            now = System.currentTimeMillis()
        }
    }

    val active = focusUntil > now
    val remaining = ((focusUntil - now) / 1_000L).coerceAtLeast(0)
    val total = (focusUntil - focusStarted).coerceAtLeast(1L)
    val elapsedFraction = if (active) {
        ((now - focusStarted).toFloat() / total.toFloat()).coerceIn(0f, 1f)
    } else {
        0f
    }

    Column(Modifier.fillMaxSize()) {
        LazyColumn(
            modifier = Modifier.weight(1f).statusBarsPadding(),
            contentPadding = PaddingValues(start = 20.dp, end = 20.dp, top = 16.dp, bottom = 20.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            item { BrandRow(Prefs.trackerEnabled(context)) }

            item {
                Column(verticalArrangement = Arrangement.spacedBy(3.dp)) {
                    Text(
                        text = "Focus",
                        fontSize = 30.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = Ink,
                        letterSpacing = (-0.8).sp,
                    )
                    Text(
                        text = if (active) {
                            "Other apps stay off this screen until the timer ends."
                        } else {
                            "Pick a length and the apps you still want to use."
                        },
                        fontSize = 11.5.sp,
                        lineHeight = 16.sp,
                        color = Muted,
                    )
                }
            }

            if (active) {
                item {
                    Panel {
                        SectionLabel("FOCUS MODE")
                        Text(
                            text = formatRemaining(remaining),
                            fontSize = 52.sp,
                            fontFamily = FontFamily.Monospace,
                            fontWeight = FontWeight.Medium,
                            color = Ink,
                            letterSpacing = (-1.5).sp,
                        )
                        Bar(fraction = elapsedFraction, color = Green)
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Text(
                                text = "Ends at ${endClock(focusUntil)}",
                                fontSize = 10.sp,
                                color = Faint,
                            )
                            Spacer(Modifier.weight(1f))
                            Text(
                                text = "${selected.size} apps allowed",
                                fontSize = 10.sp,
                                color = Faint,
                            )
                        }
                    }
                }
            } else {
                item {
                    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        SectionLabel("HOW LONG")
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            DURATIONS.forEach { value ->
                                DurationPill(
                                    minutes = value,
                                    selected = minutes == value,
                                    onClick = { minutes = value },
                                )
                            }
                        }
                    }
                }

                item {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        SectionLabel("APPS YOU CAN USE")
                        Spacer(Modifier.weight(1f))
                        Text(
                            text = "${selected.size} chosen",
                            fontSize = 9.5.sp,
                            color = Faint,
                        )
                    }
                }

                item {
                    Panel {
                        Text(
                            text = "Everything else goes back to the home screen. Phone, keyboard and Settings always stay available.",
                            fontSize = 11.sp,
                            lineHeight = 16.sp,
                            color = Muted,
                        )
                    }
                }

                if (apps.isEmpty()) {
                    item {
                        Panel {
                            Text(
                                "No apps found to allow.",
                                fontSize = 11.sp,
                                color = Muted,
                            )
                        }
                    }
                } else {
                    items(apps, key = { it.packageName }) { app ->
                        AppToggleRow(
                            label = app.label,
                            category = app.category,
                            checked = app.packageName in selected,
                            onToggle = {
                                selected = if (app.packageName in selected) {
                                    selected - app.packageName
                                } else {
                                    selected + app.packageName
                                }
                                Prefs.setLocalFocusAllowed(context, selected)
                            },
                        )
                    }
                }

                item {
                    Text(
                        text = "Focus blocking uses Android Accessibility. You can always turn it off in Android Settings.",
                        fontSize = 9.5.sp,
                        lineHeight = 14.sp,
                        color = Faint,
                    )
                }
            }
        }

        Box(
            modifier = Modifier
                .fillMaxWidth()
                .background(Background)
                .padding(horizontal = 20.dp, vertical = 12.dp),
        ) {
            if (active) {
                OutlinedButton(
                    onClick = {
                        Prefs.clearLocalFocus(context)
                        focusUntil = 0L
                        TouchAccessibilityService.instance?.enforceNow()
                        toast(context, "Focus ended")
                    },
                    modifier = Modifier.fillMaxWidth(),
                    shape = RoundedCornerShape(12.dp),
                ) {
                    Text("End focus", fontSize = 12.5.sp, color = Ink)
                }
            } else {
                Button(
                    onClick = {
                        when {
                            !accessibilityGranted -> {
                                toast(context, "Allow accessibility first")
                                onAllowAccessibility()
                            }

                            selected.isEmpty() -> {
                                toast(context, "Choose at least one app")
                            }

                            else -> {
                                val started = System.currentTimeMillis()
                                val until = started + minutes * 60_000L
                                Prefs.startLocalFocus(context, until, selected)
                                focusStarted = started
                                focusUntil = until
                                TouchAccessibilityService.instance?.enforceNow()
                                toast(context, "Focus started for $minutes minutes")
                            }
                        }
                    },
                    modifier = Modifier.fillMaxWidth(),
                    shape = RoundedCornerShape(12.dp),
                    colors = ButtonDefaults.buttonColors(
                        containerColor = Green,
                        contentColor = GreenInk,
                    ),
                ) {
                    Text(
                        text = "Start $minutes min focus",
                        fontSize = 12.5.sp,
                        fontWeight = FontWeight.SemiBold,
                    )
                }
            }
        }
    }
}

@Composable
private fun DurationPill(minutes: Int, selected: Boolean, onClick: () -> Unit) {
    Text(
        text = "$minutes min",
        fontSize = 11.sp,
        fontWeight = if (selected) FontWeight.Medium else FontWeight.Normal,
        color = if (selected) GreenInk else Muted,
        modifier = Modifier
            .clip(RoundedCornerShape(999.dp))
            .background(if (selected) Green else SurfaceColor)
            .clickable(onClick = onClick)
            .padding(horizontal = 14.dp, vertical = 8.dp),
    )
}

@Composable
private fun AppToggleRow(
    label: String,
    category: String,
    checked: Boolean,
    onToggle: () -> Unit,
) {
    Row(
        modifier = Modifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Checkbox(
            checked = checked,
            onCheckedChange = { onToggle() },
            colors = CheckboxDefaults.colors(
                checkedColor = Green,
                checkmarkColor = GreenInk,
                uncheckedColor = Faint,
            ),
        )
        Spacer(Modifier.width(4.dp))
        Column(Modifier.weight(1f)) {
            Text(
                text = label,
                fontSize = 12.5.sp,
                color = Ink,
                fontWeight = FontWeight.Medium,
            )
            Text(category, fontSize = 9.sp, color = Faint)
        }
    }
}

private fun endClock(epochMillis: Long): String {
    val time = java.time.Instant.ofEpochMilli(epochMillis)
        .atZone(java.time.ZoneId.systemDefault())
        .toLocalTime()
    return "%02d:%02d".format(time.hour, time.minute)
}
