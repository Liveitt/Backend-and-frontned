package com.liveit.app.ui.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color

private val LiveitColors = darkColorScheme(
    primary = Color(0xFF30D158),
    onPrimary = Color(0xFF04130A),
    background = Color(0xFF050506),
    onBackground = Color(0xFFF5F5F7),
    surface = Color(0xFF0B0B0D),
    onSurface = Color(0xFFF5F5F7),
    surfaceVariant = Color(0xFF151518),
    onSurfaceVariant = Color(0xFFA0A0A8),
    outline = Color(0xFF2A2A2E),
    secondary = Color(0xFF8A8A90),
)

@Composable
fun LiveitTheme(content: @Composable () -> Unit) {
    MaterialTheme(colorScheme = LiveitColors, content = content)
}
