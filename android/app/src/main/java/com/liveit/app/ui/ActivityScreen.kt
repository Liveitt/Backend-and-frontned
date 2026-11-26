package com.liveit.app.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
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
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.liveit.app.data.AppUse
import com.liveit.app.data.DayUse

private val FILTERS = listOf("All", "Social", "Work", "Fun", "Other")

@Composable
internal fun ActivityScreen(day: DayUse, tracking: Boolean) {
    var filter by rememberSaveable { mutableStateOf("All") }
    val apps = day.apps.filter { matches(it, filter) }
    val max = day.apps.firstOrNull()?.minutes?.coerceAtLeast(1) ?: 1

    LazyColumn(
        modifier = Modifier.fillMaxSize().statusBarsPadding(),
        contentPadding = androidx.compose.foundation.layout.PaddingValues(
            start = 20.dp,
            end = 20.dp,
            top = 16.dp,
            bottom = 24.dp,
        ),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        item {
            BrandRow(tracking)
        }
        item {
            Column(verticalArrangement = Arrangement.spacedBy(3.dp)) {
                Text(
                    text = "Apps",
                    fontSize = 30.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = Ink,
                    letterSpacing = (-0.8).sp,
                )
                Text(
                    text = if (day.hasUsageAccess) {
                        "${formatMinutes(day.screenMinutes)} across ${day.apps.size} apps today"
                    } else {
                        "Allow usage access to see your apps."
                    },
                    fontSize = 11.5.sp,
                    color = Muted,
                )
            }
        }
        item {
            Row(
                modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
                horizontalArrangement = Arrangement.spacedBy(7.dp),
            ) {
                FILTERS.forEach { name ->
                    FilterPill(
                        text = name,
                        selected = filter == name,
                        onClick = { filter = name },
                    )
                }
            }
        }
        if (apps.isEmpty()) {
            item {
                Panel {
                    Text(
                        text = if (day.hasUsageAccess) {
                            "No apps in this group yet today."
                        } else {
                            "Turn on usage access, open a few apps, then sync."
                        },
                        fontSize = 12.sp,
                        lineHeight = 17.sp,
                        color = Muted,
                    )
                }
            }
        } else {
            items(apps, key = { it.packageName }) { app ->
                AppCard(app = app, maxMinutes = max)
            }
        }
    }
}

@Composable
private fun FilterPill(text: String, selected: Boolean, onClick: () -> Unit) {
    Text(
        text = text,
        fontSize = 10.5.sp,
        fontWeight = if (selected) FontWeight.Medium else FontWeight.Normal,
        color = if (selected) GreenInk else Muted,
        modifier = Modifier
            .clip(RoundedCornerShape(999.dp))
            .background(if (selected) Green else SurfaceColor)
            .clickable(onClick = onClick)
            .padding(horizontal = 12.dp, vertical = 7.dp),
    )
}

@Composable
private fun AppCard(app: AppUse, maxMinutes: Int) {
    var expanded by rememberSaveable { mutableStateOf(false) }
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(16.dp))
            .background(SurfaceColor)
            .clickable { expanded = !expanded }
            .padding(15.dp),
        verticalArrangement = Arrangement.spacedBy(7.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Box(
                modifier = Modifier
                    .width(28.dp)
                    .height(28.dp)
                    .clip(RoundedCornerShape(8.dp))
                    .background(RaisedColor),
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    text = app.label.take(1).uppercase(),
                    fontSize = 12.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = Muted,
                )
            }
            Spacer(Modifier.width(10.dp))
            Column(Modifier.weight(1f)) {
                Text(
                    text = app.label,
                    fontSize = 13.sp,
                    fontWeight = FontWeight.Medium,
                    color = Ink,
                )
                Text(app.category, fontSize = 9.5.sp, color = Faint)
            }
            Text(
                text = formatMinutes(app.minutes),
                fontSize = 12.sp,
                color = Muted,
            )
        }
        Bar(fraction = app.minutes / maxMinutes.toFloat())
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text("${app.opens} opens", fontSize = 9.sp, color = Faint)
            Spacer(Modifier.weight(1f))
            Text("${app.touches} taps · ${app.reels} reels", fontSize = 9.sp, color = Faint)
        }
        if (expanded) {
            Text(
                text = app.packageName,
                fontSize = 9.sp,
                color = Faint,
            )
        }
    }
}

private fun matches(app: AppUse, filter: String): Boolean = when (filter) {
    "Social" -> app.category == "Social"
    "Work" -> app.category == "Productivity" || app.category == "Work"
    "Fun" -> app.category == "Entertainment" || app.category == "Browsing"
    "Other" -> app.category == "Utilities" || app.category == "Other"
    else -> true
}
