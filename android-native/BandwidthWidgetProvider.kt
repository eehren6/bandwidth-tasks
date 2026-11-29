package app.bandwidth.tasks

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.widget.RemoteViews

/**
 * Native Android Home-Screen Widget for Bandwidth.
 * Supports configurable background transparency via SharedPreferences ("widget_alpha", 30..100).
 */
class BandwidthWidgetProvider : AppWidgetProvider() {
    override fun onUpdate(
        context: Context,
        appWidgetManager: AppWidgetManager,
        appWidgetIds: IntArray
    ) {
        val prefs = context.getSharedPreferences("bandwidth_widget_prefs", Context.MODE_PRIVATE)
        val alphaPct = prefs.getInt("widget_alpha", 88).coerceIn(25, 100)
        val alphaByte = (alphaPct * 255) / 100
        val bgColor = Color.argb(alphaByte, 26, 28, 30)

        for (appWidgetId in appWidgetIds) {
            val views = RemoteViews(context.packageName, R.layout.widget_bandwidth)
            views.setInt(R.id.widget_root, "setBackgroundColor", bgColor)

            val openIntent = Intent(context, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
            }
            val pendingOpen = PendingIntent.getActivity(
                context,
                0,
                openIntent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
            views.setOnClickPendingIntent(R.id.widget_root, pendingOpen)

            val quickAddIntent = Intent(context, MainActivity::class.java).apply {
                putExtra("quick_action", "new_task")
                flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
            }
            val pendingAdd = PendingIntent.getActivity(
                context,
                1,
                quickAddIntent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
            views.setOnClickPendingIntent(R.id.widget_add_btn, pendingAdd)

            appWidgetManager.updateAppWidget(appWidgetId, views)
        }
    }
}
