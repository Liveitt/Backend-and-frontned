package com.liveit.app.service

import android.accessibilityservice.AccessibilityService
import android.content.ComponentName
import android.content.Context
import android.provider.Settings
import android.view.accessibility.AccessibilityEvent
import com.liveit.app.data.Prefs

/**
 * Counts touch interactions, app switches and short-video scrolls.
 * It never reads screen content: canRetrieveWindowContent is false.
 */
class TouchAccessibilityService : AccessibilityService() {

    override fun onServiceConnected() {
        super.onServiceConnected()
        instance = this
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        if (event == null) return
        val fromEvent = event.packageName?.toString()
        val pkg = fromEvent?.takeIf { it.isNotBlank() }
            ?: Prefs.foregroundPackage(this)
        if (pkg.isBlank() || pkg == packageName) return

        when (event.eventType) {
            AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED -> {
                if (pkg != "com.android.systemui") {
                    Prefs.setForegroundPackage(this, pkg)
                }
            }

            AccessibilityEvent.TYPE_TOUCH_INTERACTION_START -> {
                Prefs.bump(this, "touches", pkg)
            }

            AccessibilityEvent.TYPE_VIEW_SCROLLED -> {
                if (pkg in REEL_PACKAGES) Prefs.bump(this, "reels", pkg)
            }
        }
    }

    override fun onInterrupt() = Unit

    companion object {
        /** Apps where vertical scrolling is effectively reel / short-video scrolling. */
        val REEL_PACKAGES = setOf(
            "com.instagram.android",
            "com.google.android.youtube",
            "com.zhiliaoapp.musically",
            "com.ss.android.ugc.trill",
            "com.snapchat.android",
            "com.facebook.katana",
        )

        @Volatile
        var instance: TouchAccessibilityService? = null

        fun isEnabled(context: Context): Boolean {
            val enabled = Settings.Secure.getString(
                context.contentResolver,
                Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES,
            ) ?: return false
            val expected = ComponentName(context, TouchAccessibilityService::class.java)
            return enabled.split(':').any {
                ComponentName.unflattenFromString(it) == expected
            }
        }
    }
}
