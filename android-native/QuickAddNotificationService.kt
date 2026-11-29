package app.bandwidth.tasks

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Intent
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat

/**
 * Persistent ("hanging") Android Quick-Add Notification Service.
 * Displays an ongoing notification in the Android notification shade with
 * 1-tap "+ Task" and "+ Note" action buttons.
 */
class QuickAddNotificationService : Service() {
    companion object {
        const val CHANNEL_ID = "bandwidth_quick_add_channel"
        const val NOTIFICATION_ID = 4201
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        createChannel()

        val addTaskIntent = Intent(this, MainActivity::class.java).apply {
            putExtra("quick_action", "new_task")
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
        }
        val addTaskPending = PendingIntent.getActivity(
            this,
            10,
            addTaskIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val addNoteIntent = Intent(this, MainActivity::class.java).apply {
            putExtra("quick_action", "new_note")
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
        }
        val addNotePending = PendingIntent.getActivity(
            this,
            11,
            addNoteIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val notification = NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.ic_input_add)
            .setContentTitle("Bandwidth Quick Add")
            .setContentText("Tap to add a task or note anytime")
            .setOngoing(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setContentIntent(addTaskPending)
            .addAction(0, "+ Task", addTaskPending)
            .addAction(0, "+ Note", addNotePending)
            .build()

        startForeground(NOTIFICATION_ID, notification)
        return START_STICKY
    }

    private fun createChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel(
                CHANNEL_ID,
                "Quick Add Bar",
                NotificationManager.IMPORTANCE_LOW
            ).apply {
                description = "Persistent notification for quick-adding tasks and notes"
            }
            val mgr = getSystemService(NotificationManager::class.java)
            mgr.createNotificationChannel(channel)
        }
    }

    override fun onBind(intent: Intent?): IBinder? = null
}
