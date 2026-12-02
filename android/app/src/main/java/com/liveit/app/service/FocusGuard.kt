package com.liveit.app.service

import android.accessibilityservice.AccessibilityService
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Handler
import android.os.Looper
import android.view.inputmethod.InputMethodManager
import android.widget.Toast
import com.liveit.app.data.Api
import com.liveit.app.data.Prefs
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicLong

/**
 * Enforces focus locks from the phone timer or from the web timer.
 *
 * While a lock is active, any app that is not on the allowlist is sent back to
 * the home screen. System essentials stay reachable on purpose: the launcher,
 * phone/dialer, the keyboard, notifications, permission prompts and Settings,
 * so a lock can always be turned off and the phone stays usable.
 */
object FocusGuard {

    private const val EVENT_REFRESH_MS = 5_000L

    private val executor = Executors.newSingleThreadExecutor()
    private val inFlight = AtomicBoolean(false)
    private val lastEventRefresh = AtomicLong(0L)
    private val lastBlockAt = AtomicLong(0L)

    @Volatile
    private var essentialsCache: Set<String>? = null

    /** Called from window changes; throttled so typing does not spam the backend. */
    fun maybeRefresh(context: Context) {
        val now = System.currentTimeMillis()
        val previous = lastEventRefresh.get()
        if (now - previous < EVENT_REFRESH_MS) return
        if (!lastEventRefresh.compareAndSet(previous, now)) return
        refresh(context)
    }

    /** Fetches the web lock when no phone timer is running, then re-checks the screen. */
    fun refresh(context: Context) {
        if (Prefs.localFocusActive(context)) {
            Handler(Looper.getMainLooper()).post {
                TouchAccessibilityService.instance?.enforceNow()
            }
            return
        }
        if (!inFlight.compareAndSet(false, true)) return
        val app = context.applicationContext
        executor.execute {
            try {
                val lock = Api.fetchFocusLock(app) ?: return@execute
                Prefs.setFocusLock(app, lock.active, lock.endsAtMillis, lock.allowed)
                if (lock.active) {
                    Handler(Looper.getMainLooper()).post {
                        TouchAccessibilityService.instance?.enforceNow()
                    }
                }
            } finally {
                inFlight.set(false)
            }
        }
    }

    fun blocks(context: Context, packageName: String): Boolean {
        if (packageName.isBlank()) return false
        if (packageName == context.packageName) return false
        if (packageName in essentials(context)) return false

        if (Prefs.localFocusActive(context)) {
            return packageName !in Prefs.localFocusAllowed(context)
        }
        if (!Prefs.focusLockActive(context)) return false
        return packageName !in Prefs.focusAllowed(context)
    }

    fun block(service: TouchAccessibilityService, packageName: String) {
        service.performGlobalAction(AccessibilityService.GLOBAL_ACTION_HOME)
        val now = System.currentTimeMillis()
        val last = lastBlockAt.get()
        if (now - last > 1_800L && lastBlockAt.compareAndSet(last, now)) {
            val label = Api.appLabel(service.packageManager, packageName)
            Toast.makeText(
                service,
                "Focus mode — $label is blocked",
                Toast.LENGTH_SHORT,
            ).show()
        }
    }

    private fun essentials(context: Context): Set<String> {
        essentialsCache?.let { return it }
        synchronized(this) {
            essentialsCache?.let { return it }
            val built = buildEssentials(context)
            essentialsCache = built
            return built
        }
    }

    private fun buildEssentials(context: Context): Set<String> {
        val packages = mutableSetOf(
            "android",
            "com.android.systemui",
            "com.android.settings",
            "com.google.android.settings",
            "com.android.phone",
            "com.android.dialer",
            "com.google.android.dialer",
            "com.samsung.android.dialer",
            "com.oneplus.dialer",
            "com.android.incallui",
            "com.android.emergency",
            "com.google.android.apps.safetyhub",
            "com.android.permissioncontroller",
            "com.google.android.permissioncontroller",
            "com.android.packageinstaller",
            "com.google.android.packageinstaller",
            "com.android.credentialmanager",
            "com.android.documentsui",
            "com.google.android.documentsui",
            "com.android.intentresolver",
            "com.google.android.intentresolver",
            "com.google.android.gms",
            "com.google.android.gsf",
            "com.android.bluetooth",
            // Common launchers, in case resolving the home intent is inconclusive.
            "com.android.launcher",
            "com.android.launcher3",
            "com.google.android.apps.nexuslauncher",
            "com.miui.home",
            "com.sec.android.app.launcher",
            "com.oneplus.launcher",
            "com.oppo.launcher",
            "com.vivo.launcher",
            "com.huawei.android.launcher",
            // Common keyboards, in case the enabled-IME list is empty.
            "com.google.android.inputmethod.latin",
            "com.samsung.android.honeyboard",
            "com.android.inputmethod.latin",
        )

        val home = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME)
        @Suppress("DEPRECATION")
        context.packageManager
            .resolveActivity(home, PackageManager.MATCH_DEFAULT_ONLY)
            ?.activityInfo
            ?.packageName
            ?.let { packages.add(it) }

        context.getSystemService(InputMethodManager::class.java)
            ?.enabledInputMethodList
            ?.forEach { info -> packages.add(info.packageName) }

        return packages
    }
}
