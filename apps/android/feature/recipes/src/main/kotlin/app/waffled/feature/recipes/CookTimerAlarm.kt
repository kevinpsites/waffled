package app.waffled.feature.recipes

import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.media.RingtoneManager
import android.os.Build
import android.provider.Settings

/**
 * The out-of-app half of a cook timer: an exact wall-clock alarm, and the high-importance
 * notification it posts when that instant arrives.
 *
 * The iOS original schedules a *time-sensitive* `UNTimeIntervalNotificationTrigger`.
 * Android needs three separate pieces to get the same behaviour, and each has a way of
 * failing quietly:
 *
 *  1. **An exact alarm.** `setExactAndAllowWhileIdle` is the only scheduling that survives
 *     Doze at the minute a pan needs turning. On API 31+ it needs `SCHEDULE_EXACT_ALARM`,
 *     and on 33+ that is a **user grant** — so [canScheduleExact] is checked every time and
 *     the inexact call is used as a fallback rather than letting the exact one throw. An
 *     inexact alarm may be several minutes late in Doze; the in-app ticker is unaffected,
 *     so this degrades to "the notification is late" rather than "the timer is wrong".
 *  2. **A high-importance channel that sounds like an alarm.** The alert repeats
 *     (`FLAG_INSISTENT`) until it is stopped, tapped or swiped away, or for [RING_MS], on
 *     the alarm volume.
 *     A channel's sound and importance are fixed at creation, so the id carries a version
 *     suffix — bumping it is the only way to change either.
 *  3. **`POST_NOTIFICATIONS`.** A runtime permission on API 33+, requested by Cook Mode
 *     itself (see `CookModeScreen`). Denied, everything else still works: the alarm still
 *     fires, the post is simply dropped by the OS.
 *
 * The content intent deliberately resolves the **launcher** activity by package rather than
 * naming a class: the app module belongs to the integrator, and a feature module must not depend
 * on its activity. The extras it carries are [CookTimerLink]'s payload, which
 * `CookSessionStore.openFromNotification` turns back into a dish + step.
 */
class CookTimerAlarm(private val context: Context) : CookAlarm {

    override fun schedule(timer: CookTimer, link: CookTimerLink) {
        ensureChannel(context)
        val manager = context.getSystemService(AlarmManager::class.java) ?: return
        val pending = alarmIntent(context, timer, link)

        // Re-adding under the same request code replaces, so calling this on start, on
        // resume and on +1:00 is idempotent — which is what the store relies on.
        if (canScheduleExact(context)) {
            manager.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, timer.fireAtMillis, pending)
        } else {
            // Not granted (or revoked mid-cook). Late is worse than exact but far better
            // than throwing SecurityException and losing the alert entirely.
            manager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, timer.fireAtMillis, pending)
        }
    }

    override fun cancel(timerId: String) {
        context.getSystemService(AlarmManager::class.java)
            ?.cancel(cancelIntent(context, timerId))
        notificationManager(context)?.cancel(timerId, NOTIFICATION_ID)
    }

    override fun ring(timer: CookTimer, link: CookTimerLink): Boolean {
        val manager = notificationManager(context) ?: return false
        ensureChannel(context)
        if (!manager.areNotificationsEnabled()) return false
        if (manager.getNotificationChannel(CHANNEL_ID)?.importance == NotificationManager.IMPORTANCE_NONE) return false
        return post(context, fireIntent(context, timer, link))
    }

    override fun onStopped(handler: (String) -> Unit) {
        stopHandler = handler
    }

    override fun stop() {
        // Deliberately nothing. `CookSessionStore.end()` already cancels every timer by
        // tag, so nothing of ours is left — and `cancelAll()` is APP-wide: it would take
        // the calendar's event reminders down with it every time someone left Cook Mode.
        // The in-app chime stops with the Cook Mode screen, which owns it.
    }

    companion object {
        /**
         * Bump the suffix to change the channel's sound or importance: both are fixed once
         * created, and the user's own override always wins after that.
         */
        const val CHANNEL_ID = "waffled.cook.timers.v2"
        private const val OLD_CHANNEL_ID = "waffled.cook.timers.v1"

        /** How long an alert nobody answers keeps ringing. */
        const val RING_MS = 10 * 60 * 1000L

        /** One id for every cook notification; the per-timer identity is the tag. */
        const val NOTIFICATION_ID = 4201

        internal const val EXTRA_NAME = "cookTimerName"
        internal const val ACTION_FIRE = "app.waffled.feature.recipes.COOK_TIMER"
        internal const val ACTION_CLEARED = "app.waffled.feature.recipes.COOK_TIMER_CLEARED"
        internal const val EXTRA_RUNG_AT = "cookTimerRungAt"
        internal const val ACTION_STOP = "app.waffled.feature.recipes.COOK_TIMER_STOP"

        /** The live session, when this process has one; without it Stop edits the saved session. */
        private var stopHandler: ((String) -> Unit)? = null

        internal fun stopTimer(context: Context, timerId: String) {
            notificationManager(context)?.cancel(timerId, NOTIFICATION_ID)
            stopHandler?.invoke(timerId)
            // Also when a live store exists: it may not have read the saved session yet.
            val disk = SharedPrefsCookStateStore(context)
            disk.load()?.takeIf { s -> s.timers.any { it.id == timerId } }?.let { disk.save(it.without(timerId)) }
        }

        /** Set the saved cook's alerts again, when the phone has dropped them all. */
        internal fun rearm(context: Context) {
            val saved = SharedPrefsCookStateStore(context).load() ?: return
            val alarm = CookTimerAlarm(context)
            for (t in saved.timersToRearm(System.currentTimeMillis())) {
                alarm.schedule(t, CookTimerLink(t.dishId, t.stepIndex, saved.session?.plateId))
            }
        }

        /**
         * Is an exact alarm allowed right now?
         *
         * True below API 31 (no gate), and on 31+ only when the permission is granted —
         * which the user can revoke at any point, including mid-cook.
         */
        fun canScheduleExact(context: Context): Boolean {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return true
            return context.getSystemService(AlarmManager::class.java)?.canScheduleExactAlarms() == true
        }

        /**
         * Where to send someone to grant exact alarms, or null when there is nothing to
         * grant. Offer it once, next to the timer — never as a blocking gate, because
         * inexact alarms still work.
         */
        fun exactAlarmSettings(context: Context): Intent? {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S || canScheduleExact(context)) return null
            return Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM)
                .setData(android.net.Uri.parse("package:${context.packageName}"))
        }

        internal fun notificationManager(context: Context): NotificationManager? =
            context.getSystemService(NotificationManager::class.java)

        /**
         * The channel a ringing timer posts on.
         *
         * `IMPORTANCE_HIGH` is what makes it heads-up and audible — the Android answer to
         * iOS's time-sensitive interruption level. Creating an existing channel is a no-op,
         * so this is safe to call on every schedule.
         */
        internal fun ensureChannel(context: Context) {
            val manager = notificationManager(context) ?: return
            if (manager.getNotificationChannel(CHANNEL_ID) != null) return
            manager.deleteNotificationChannel(OLD_CHANNEL_ID)
            manager.createNotificationChannel(
                NotificationChannel(CHANNEL_ID, "Cook timers", NotificationManager.IMPORTANCE_HIGH).apply {
                    description = "Rings when a step's timer is up while you're cooking."
                    enableVibration(true)
                    setSound(
                        RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM)
                            ?: RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION),
                        CookChime.attributes,
                    )
                    setShowBadge(false)
                },
            )
        }

        /** A stable request code per timer, so re-scheduling replaces rather than piles up. */
        private fun requestCode(timerId: String): Int = timerId.hashCode()

        private fun fireIntent(context: Context, timer: CookTimer, link: CookTimerLink): Intent =
            Intent(context, CookTimerReceiver::class.java)
                .setAction(ACTION_FIRE)
                .putExtra(EXTRA_NAME, timer.displayName)
                .also { link.writeTo(it, timer.id) }

        private fun alarmIntent(context: Context, timer: CookTimer, link: CookTimerLink): PendingIntent =
            PendingIntent.getBroadcast(
                context,
                requestCode(timer.id),
                fireIntent(context, timer, link),
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
            )

        /** Post the repeating alert [fire] describes; it stops on Stop, a tap or a swipe. */
        internal fun post(context: Context, fire: Intent): Boolean {
            val manager = notificationManager(context) ?: return false
            val name = fire.getStringExtra(EXTRA_NAME) ?: "Cook"
            val timerId = fire.getStringExtra(CookTimerLink.KEY_TIMER) ?: return false
            ensureChannel(context)
            fun answer(action: String) = PendingIntent.getBroadcast(
                context,
                requestCode(timerId),
                Intent(context, CookTimerReceiver::class.java)
                    .setAction(action)
                    .putExtra(CookTimerLink.KEY_TIMER, timerId)
                    .putExtra(EXTRA_RUNG_AT, System.currentTimeMillis()),
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
            )
            val alert = Notification.Builder(context, CHANNEL_ID)
                .setContentTitle("Timer done")
                // Several timers can ring at once, so this has to say WHICH pan.
                .setContentText("$name — your cook timer is up.")
                .setSmallIcon(android.R.drawable.ic_popup_reminder)
                .setCategory(Notification.CATEGORY_ALARM)
                .setVisibility(Notification.VISIBILITY_PUBLIC)
                .setAutoCancel(true)
                .setTimeoutAfter(RING_MS)
                .setDeleteIntent(answer(ACTION_CLEARED))
                .addAction(Notification.Action.Builder(null, "Stop", answer(ACTION_STOP)).build())
                .apply { openAppIntent(context, fire)?.let(::setContentIntent) }
                .build()
            alert.flags = alert.flags or Notification.FLAG_INSISTENT
            // The OS drops the post when notifications are off; that must not crash us.
            return runCatching { manager.notify(timerId, NOTIFICATION_ID, alert) }.isSuccess
        }

        /**
         * A PendingIntent equal to the scheduled one for cancellation purposes.
         *
         * Equality ignores extras, so the action + request code are enough — which is why
         * cancelling doesn't need the timer's name or link back.
         */
        private fun cancelIntent(context: Context, timerId: String): PendingIntent =
            PendingIntent.getBroadcast(
                context,
                requestCode(timerId),
                Intent(context, CookTimerReceiver::class.java).setAction(ACTION_FIRE),
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
            )

        /**
         * The tap target: the app's own launcher activity, resolved by package.
         *
         * Named by class nowhere on purpose — the app module is the integrator’s, and a feature
         * module that imported `MainActivity` would invert the dependency.
         */
        internal fun openAppIntent(context: Context, source: Intent): PendingIntent? {
            val launch = context.packageManager.getLaunchIntentForPackage(context.packageName)
                ?: return null
            launch.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
            source.extras?.let { launch.putExtras(it) }
            return PendingIntent.getActivity(
                context,
                source.getStringExtra(CookTimerLink.KEY_TIMER).hashCode(),
                launch,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
            )
        }
    }
}

/**
 * Posts the alert when a scheduled cook timer comes due, and stops it from the alert.
 *
 * Declared in this module's own manifest — a feature module owns its own components, and
 * the merge carries it into the app.
 */
class CookTimerReceiver : BroadcastReceiver() {

    override fun onReceive(context: Context, intent: Intent) {
        val timerId = intent.getStringExtra(CookTimerLink.KEY_TIMER) ?: return
        when (intent.action) {
            CookTimerAlarm.ACTION_STOP -> CookTimerAlarm.stopTimer(context, timerId)
            // Android says "cleared" for a swipe and for its own timeout alike. Only a swipe is
            // an answer: a timer that rang unheard is still up when the cook comes back.
            CookTimerAlarm.ACTION_CLEARED -> {
                val rungFor = System.currentTimeMillis() - intent.getLongExtra(CookTimerAlarm.EXTRA_RUNG_AT, 0)
                if (rungFor < CookTimerAlarm.RING_MS) CookTimerAlarm.stopTimer(context, timerId)
            }
            // Cook Mode may have taken this one over, or paused it, as the alarm came due.
            CookTimerAlarm.ACTION_FIRE ->
                if (SharedPrefsCookStateStore(context).load()?.awaits(timerId) == true) CookTimerAlarm.post(context, intent)
        }
    }
}

/**
 * A reboot and an app update both drop scheduled alarms, and allowing exact alarms doesn't
 * change the ones already set. In each case the saved cook's timers are set again.
 */
class CookTimerRearmReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action in ACTIONS) CookTimerAlarm.rearm(context)
    }

    private companion object {
        val ACTIONS = setOf(
            Intent.ACTION_BOOT_COMPLETED,
            Intent.ACTION_MY_PACKAGE_REPLACED,
            "android.app.action.SCHEDULE_EXACT_ALARM_PERMISSION_STATE_CHANGED",
        )
    }
}

/** Write this link into intent extras — the [Intent] side of [CookTimerLink.payload]. */
fun CookTimerLink.writeTo(intent: Intent, timerId: String) {
    for ((key, value) in payload(timerId)) {
        when (value) {
            is String -> intent.putExtra(key, value)
            is Int -> intent.putExtra(key, value)
            else -> Unit
        }
    }
}

/**
 * Read a cook-timer link back off a tapped notification's intent.
 *
 * null ⇒ this intent is not one of ours (a normal launch, an OIDC return), so the caller
 * falls through to its other handlers rather than treating it as a cook deep-link.
 */
fun cookTimerLinkFrom(intent: Intent?): CookTimerLink? {
    val extras = intent?.extras ?: return null
    val payload = buildMap<String, Any?> {
        extras.getString(CookTimerLink.KEY_DISH)?.let { put(CookTimerLink.KEY_DISH, it) }
        extras.getString(CookTimerLink.KEY_RECIPE)?.let { put(CookTimerLink.KEY_RECIPE, it) }
        extras.getString(CookTimerLink.KEY_PLATE)?.let { put(CookTimerLink.KEY_PLATE, it) }
        put(CookTimerLink.KEY_STEP, extras.getInt(CookTimerLink.KEY_STEP, 0))
    }
    return CookTimerLink.from(payload)
}
