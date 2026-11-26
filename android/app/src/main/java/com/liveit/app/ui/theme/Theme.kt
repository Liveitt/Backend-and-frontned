package com.liveit.app.ui.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color

private val LiveitColors = darkColorScheme(
    primary = Color(0xFF30D158),
    onPrimary = Color(0xFF04130A),
    background = Color(0xFF1B1B1B),
    onBackground = Color(0xFFE8E8E8),
    surface = Color(0xFF222222),
    onSurface = Color(0xFFE8E8E8),
    surfaceVariant = Color(0xFF2A2A2A),
    onSurfaceVariant = Color(0xFFADADAD),
    outline = Color(0xFF383838),
    secondary = Color(0xFF949494),
)

@Composable
fun LiveitTheme(content: @Composable () -> Unit) {
    MaterialTheme(colorScheme = LiveitColors, content = content)
}
