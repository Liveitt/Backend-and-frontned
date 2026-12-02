package com.liveit.app.ui.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color

private val LiveitColors = darkColorScheme(
    primary = Color(0xFF30D158),
    onPrimary = Color(0xFF04130A),
    background = Color(0xFF171512),
    onBackground = Color(0xFFE9E3D9),
    surface = Color(0xFF1E1C18),
    onSurface = Color(0xFFE9E3D9),
    surfaceVariant = Color(0xFF26231F),
    onSurfaceVariant = Color(0xFFAAA294),
    outline = Color(0xFF37322C),
    secondary = Color(0xFF8A8275),
)

@Composable
fun LiveitTheme(content: @Composable () -> Unit) {
    MaterialTheme(colorScheme = LiveitColors, content = content)
}
