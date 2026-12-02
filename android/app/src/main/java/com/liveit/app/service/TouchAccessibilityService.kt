package com.liveit.app.service

import android.accessibilityservice.AccessibilityService
import android.annotation.SuppressLint
import android.content.ComponentName
import android.content.Context
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.view.accessibility.AccessibilityEvent
import com.liveit.app.data.Api
import com.liveit.app.data.Prefs

/**
 * Counts touch interactions, app switches and short-video scrolls, and enforces
 * focus mode. It never reads screen content: canRetrieveWindowContent is false.
 */
class TouchAccessibilityService : AccessibilityService() {

    private val handler = Handler(Looper.getMainLooper())
    private val focusPoller = object : Runnable {
        override fun run() {
            FocusGuard.refresh(this@TouchAccessibilityService)
            handler.postDelayed(this, FOCUS_POLL_MS)
        }
    }

    override fun onServiceConnected() {
        super.onServiceConnected()
        instance = this
        handler.removeCallbacks(focusPoller)
        handler.post(focusPoller)
    }

    @SuppressLint("SwitchIntDef")
    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        if (event == null) return
        val fromEvent = event.packageName?.toString()
        val pkg = fromEvent?.takeIf { it.isNotBlank() }
            ?: Prefs.foregroundPackage(this)
        if (pkg.isBlank() || pkg == packageName) return

        // Block first: a disallowed app must not become the recorded foreground.
        if (event.eventType == AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED) {
            FocusGuard.maybeRefresh(this)
            if (FocusGuard.blocks(this, pkg)) {
                FocusGuard.block(this, pkg)
                Prefs.setForegroundPackage(this, "")
                return
            }
        }

        // Never count taps inside camera, voice recorder, calls, contacts or settings.
        if (Api.isPrivatePackage(pkg)) {
            if (event.eventType == AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED) {
                Prefs.setForegroundPackage(this, "")
            }
            return
        }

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

    /** Re-check whatever is on screen right after a new lock or allowlist arrives. */
    fun enforceNow() {
        val pkg = Prefs.foregroundPackage(this)
        if (pkg.isNotBlank() && FocusGuard.blocks(this, pkg)) {
            FocusGuard.block(this, pkg)
            Prefs.setForegroundPackage(this, "")
        }
    }

    override fun onInterrupt() = Unit

    override fun onDestroy() {
        handler.removeCallbacks(focusPoller)
        if (instance === this) instance = null
        super.onDestroy()
    }

    companion object {
        private const val FOCUS_POLL_MS = 15_000L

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
