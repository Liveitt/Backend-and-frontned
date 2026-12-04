package com.liveit.app.service

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.os.IBinder
import androidx.core.content.ContextCompat
import com.liveit.app.MainActivity
import com.liveit.app.R
import com.liveit.app.data.Api
import com.liveit.app.data.Prefs
import java.time.LocalDate
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

/**
 * Keeps the tracker alive and pushes a sync every five minutes.
 * The periodic WorkManager job is the safety net when this service is killed.
 */
class UsageTrackerService : Service() {

    private val scheduler = Executors.newSingleThreadScheduledExecutor()

    override fun onCreate() {
        super.onCreate()
        createChannel()
        startForeground(NOTIFICATION_ID, notification())
        Prefs.setTrackerEnabled(this, true)

        scheduler.scheduleWithFixedDelay(
            { runCatching { syncWithRepair(this) } },
            FIRST_SYNC_SECONDS,
            SYNC_EVERY_SECONDS,
            TimeUnit.SECONDS,
        )
    }

    /**
     * Sync today, and repair the last two days once with the accurate
     * reader. A normal sync only replaces the current day, so the
     * totals recorded by earlier (undercounting) builds would otherwise
     * stay wrong in the dashboard forever.
     */
    private fun syncWithRepair(context: Context) {
        val today = LocalDate.now()
        for (offset in 1..2) {
            val target = today.minusDays(offset.toLong())
            if (Prefs.isRepaired(context, target.toString())) continue
            val result = runCatching { Api.syncBlocking(context, target) }
                .getOrNull() ?: continue
            // ok = repaired. A non-retryable failure (that day had no
            // usage, auth error) must not be retried every five minutes.
            if (result.ok || !result.retryable) {
                Prefs.markRepaired(context, target.toString())
            }
        }
        Api.syncBlocking(context)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int = START_STICKY

    override fun onDestroy() {
        scheduler.shutdownNow()
        // Deliberately does NOT clear the tracker-enabled flag: only the
        // user's stop() may do that. When the system tears this service
        // down (package update, OEM kill, low memory), clearing it here
        // silently disabled every future sync until tracking was
        // re-enabled by hand.
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    private fun createChannel() {
        val manager = getSystemService(NotificationManager::class.java)
        val channel = NotificationChannel(
            CHANNEL_ID,
            "Liveit tracker",
            NotificationManager.IMPORTANCE_LOW,
        ).apply {
            description = "Shows when Liveit is counting focus and screen time."
            setShowBadge(false)
        }
        manager.createNotificationChannel(channel)
    }

    private fun notification(): Notification {
        val open = PendingIntent.getActivity(
            this,
            0,
            Intent(this, MainActivity::class.java),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        return Notification.Builder(this, CHANNEL_ID)
            .setContentTitle("Liveit is counting")
            .setContentText("Focus, screen time and reels stay on this phone.")
            .setSmallIcon(R.drawable.ic_notification)
            .setContentIntent(open)
            .setOngoing(true)
            .build()
    }

    companion object {
        private const val CHANNEL_ID = "liveit_tracking"
        private const val NOTIFICATION_ID = 41
        private const val FIRST_SYNC_SECONDS = 20L
        private const val SYNC_EVERY_SECONDS = 300L

        fun start(context: Context) {
            Prefs.setTrackerEnabled(context, true)
            ContextCompat.startForegroundService(
                context,
                Intent(context, UsageTrackerService::class.java),
            )
        }

        fun stop(context: Context) {
            Prefs.setTrackerEnabled(context, false)
            context.stopService(Intent(context, UsageTrackerService::class.java))
        }
    }
}
