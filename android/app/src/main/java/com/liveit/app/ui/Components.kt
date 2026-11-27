package com.liveit.app.ui

import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.widget.Toast
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.liveit.app.data.Api

internal val Background = Color(0xFF171512)
internal val SurfaceColor = Color(0xFF1E1C18)
internal val RaisedColor = Color(0xFF26231F)
internal val Ink = Color(0xFFE9E3D9)
internal val Muted = Color(0xFFAAA294)
internal val Faint = Color(0xFF6F685D)
internal val Green = Color(0xFF30D158)
internal val GreenInk = Color(0xFF04130A)
internal val Stroke = Color(0x14E9E3D9)
internal val Hairline = Color(0xFF2A2621)

@Composable
internal fun BrandRow(tracking: Boolean) {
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
}

@Composable
internal fun Panel(
    modifier: Modifier = Modifier,
    content: @Composable ColumnScope.() -> Unit,
) {
    Column(
        modifier = modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(20.dp))
            .background(SurfaceColor)
            .border(1.dp, Stroke, RoundedCornerShape(20.dp))
            .padding(18.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
        content = content,
    )
}

@Composable
internal fun SectionLabel(text: String) {
    Text(
        text = text,
        fontSize = 9.5.sp,
        fontWeight = FontWeight.SemiBold,
        letterSpacing = 1.4.sp,
        color = Faint,
    )
}

@Composable
internal fun StatusPill(text: String, active: Boolean) {
    Row(
        modifier = Modifier
            .clip(RoundedCornerShape(999.dp))
            .background(if (active) Color(0x1430D158) else Color(0x0FE9E3D9))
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
internal fun Metric(label: String, value: String) {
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

@Composable
internal fun PermissionRow(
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
                .background(if (granted) Green else Color(0xFF4A433A)),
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
internal fun Bar(fraction: Float, color: Color = Color(0xFFD2C8B8)) {
    Box(
        Modifier
            .fillMaxWidth()
            .height(3.dp)
            .clip(RoundedCornerShape(999.dp))
            .background(RaisedColor),
    ) {
        Box(
            Modifier
                .fillMaxWidth(fraction.coerceIn(0f, 1f))
                .height(3.dp)
                .clip(RoundedCornerShape(999.dp))
                .background(color),
        )
    }
}

@Composable
internal fun LiveitBottomBar(
    labels: List<String>,
    selected: Int,
    onSelect: (Int) -> Unit,
) {
    Column(Modifier.fillMaxWidth().background(Background)) {
        Box(Modifier.fillMaxWidth().height(1.dp).background(Hairline))
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .navigationBarsPadding()
                .padding(vertical = 10.dp),
        ) {
            labels.forEachIndexed { index, label ->
                Column(
                    modifier = Modifier
                        .weight(1f)
                        .clickable { onSelect(index) }
                        .padding(vertical = 2.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                ) {
                    Text(
                        text = label,
                        fontSize = 11.sp,
                        fontWeight = if (selected == index) FontWeight.Medium else FontWeight.Normal,
                        color = if (selected == index) Ink else Faint,
                    )
                    Spacer(Modifier.height(4.dp))
                    Box(
                        Modifier
                            .size(4.dp)
                            .clip(CircleShape)
                            .background(if (selected == index) Green else Color.Transparent),
                    )
                }
            }
        }
    }
}

internal fun formatMinutes(minutes: Int): String {
    if (minutes <= 0) return "0m"
    if (minutes < 60) return "${minutes}m"
    val hours = minutes / 60
    val rest = minutes % 60
    return if (rest == 0) "${hours}h" else "${hours}h ${rest}m"
}

internal fun formatRemaining(seconds: Long): String {
    val safe = seconds.coerceAtLeast(0)
    val minutes = safe / 60
    val rest = safe % 60
    return "%d:%02d".format(minutes, rest)
}

internal fun timeAgo(epochMillis: Long): String {
    if (epochMillis <= 0L) return "Never synced"
    val minutes = ((System.currentTimeMillis() - epochMillis) / 60_000L).coerceAtLeast(0)
    return when {
        minutes < 1 -> "Last sync just now"
        minutes < 60 -> "Last sync ${minutes}m ago"
        minutes < 1_440 -> "Last sync ${minutes / 60}h ago"
        else -> "Last sync ${minutes / 1_440}d ago"
    }
}

internal fun toast(context: Context, message: String) {
    Toast.makeText(context, message, Toast.LENGTH_SHORT).show()
}

internal data class InstalledApp(
    val packageName: String,
    val label: String,
    val category: String,
)

internal fun installedApps(context: Context): List<InstalledApp> {
    val intent = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
    @Suppress("DEPRECATION")
    val resolved = context.packageManager
        .queryIntentActivities(intent, PackageManager.MATCH_DEFAULT_ONLY)
    return resolved
        .asSequence()
        .mapNotNull { info ->
            val packageName = info.activityInfo?.packageName ?: return@mapNotNull null
            if (packageName == context.packageName || Api.isPrivatePackage(packageName)) {
                return@mapNotNull null
            }
            InstalledApp(
                packageName = packageName,
                label = info.loadLabel(context.packageManager).toString(),
                category = Api.categoryFor(packageName),
            )
        }
        .distinctBy { it.packageName }
        .sortedBy { it.label.lowercase() }
        .toList()
}
