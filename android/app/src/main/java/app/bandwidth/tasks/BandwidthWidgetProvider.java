package app.bandwidth.tasks;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.view.View;
import android.widget.RemoteViews;

import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Native Android Home-Screen Widget for Bandwidth.
 * Shows Today's Bandwidth bar + top 5 open tasks with configurable transparency (25%..100%).
 */
public class BandwidthWidgetProvider extends AppWidgetProvider {

    public static final String PREFS_NAME = "bandwidth_widget_prefs";
    public static final String KEY_METRIC_LABEL = "metric_label";
    public static final String KEY_USED_PERCENT = "used_percent";
    public static final String KEY_CAPACITY_PERCENT = "capacity_percent";
    public static final String KEY_TASKS_JSON = "tasks_json";
    public static final String KEY_ALPHA_PERCENT = "widget_alpha";
    public static final String KEY_DARK_MODE = "dark_mode";
    public static final String KEY_WIDGET_TITLE = "widget_title";
    public static final String KEY_WIDGET_LIST_ID = "widget_list_id";

    private static final int[] TASK_ROW_IDS = new int[] {
        R.id.widget_task_1,
        R.id.widget_task_2,
        R.id.widget_task_3,
        R.id.widget_task_4,
        R.id.widget_task_5
    };

    @Override
    public void onUpdate(Context context, AppWidgetManager appWidgetManager, int[] appWidgetIds) {
        for (int appWidgetId : appWidgetIds) {
            updateSingleWidget(context, appWidgetManager, appWidgetId);
        }
    }

    public static void updateAllWidgets(Context context) {
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        ComponentName component = new ComponentName(context, BandwidthWidgetProvider.class);
        int[] ids = manager.getAppWidgetIds(component);
        if (ids != null && ids.length > 0) {
            for (int id : ids) {
                updateSingleWidget(context, manager, id);
            }
        }
    }

    private static void updateSingleWidget(
        Context context,
        AppWidgetManager appWidgetManager,
        int appWidgetId
    ) {
        SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        String metricLabel = prefs.getString(KEY_METRIC_LABEL, "Bandwidth");
        String widgetTitle = prefs.getString(KEY_WIDGET_TITLE, "");
        String widgetListId = prefs.getString(KEY_WIDGET_LIST_ID, "");
        int usedPercent = prefs.getInt(KEY_USED_PERCENT, 0);
        int capacityPercent = Math.max(10, prefs.getInt(KEY_CAPACITY_PERCENT, 100));
        int alphaPercent = Math.max(25, Math.min(100, prefs.getInt(KEY_ALPHA_PERCENT, 88)));
        boolean darkMode = prefs.getBoolean(KEY_DARK_MODE, true);
        String tasksJson = prefs.getString(KEY_TASKS_JSON, "[]");

        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget_bandwidth);

        // Rounded card background + transparency
        views.setImageViewResource(
            R.id.widget_bg_image,
            darkMode ? R.drawable.widget_bg_dark : R.drawable.widget_bg_light
        );
        int alphaByte = (alphaPercent * 255) / 100;
        views.setInt(R.id.widget_bg_image, "setImageAlpha", alphaByte);

        int primaryText = darkMode ? Color.parseColor("#E3E3E3") : Color.parseColor("#1F1F1F");
        int secondaryText = darkMode ? Color.parseColor("#B0B5BA") : Color.parseColor("#5F6368");

        String resolvedTitle = (widgetTitle != null && !widgetTitle.trim().isEmpty())
            ? widgetTitle.trim()
            : ("Today · " + metricLabel);
        views.setTextViewText(R.id.widget_title, resolvedTitle);
        views.setTextColor(R.id.widget_title, secondaryText);

        views.setTextViewText(R.id.widget_percent, usedPercent + "% / " + capacityPercent + "%");
        views.setTextColor(R.id.widget_percent, primaryText);

        int barProgress = Math.max(0, Math.min(100, (int) Math.round((usedPercent * 100.0) / capacityPercent)));
        views.setProgressBar(R.id.widget_progress, 100, barProgress, false);

        // Render up to 5 tasks
        int shown = 0;
        try {
            JSONArray arr = new JSONArray(tasksJson);
            for (int i = 0; i < TASK_ROW_IDS.length; i++) {
                if (i < arr.length()) {
                    JSONObject item = arr.getJSONObject(i);
                    String title = item.optString("title", "");
                    int bw = item.optInt("bandwidth", 0);
                    boolean done = item.optBoolean("completed", false);
                    String bullet = done ? "✓ " : "○ ";
                    String label = bw > 0 ? (bullet + title + " (" + bw + "%)") : (bullet + title);
                    views.setTextViewText(TASK_ROW_IDS[i], label);
                    views.setTextColor(TASK_ROW_IDS[i], done ? secondaryText : primaryText);
                    views.setViewVisibility(TASK_ROW_IDS[i], View.VISIBLE);
                    shown++;
                } else {
                    views.setViewVisibility(TASK_ROW_IDS[i], View.GONE);
                }
            }
        } catch (Exception ignored) {
            for (int rowId : TASK_ROW_IDS) {
                views.setViewVisibility(rowId, View.GONE);
            }
        }

        views.setViewVisibility(R.id.widget_empty, shown == 0 ? View.VISIBLE : View.GONE);
        views.setTextColor(R.id.widget_empty, secondaryText);

        // Tap card -> open configured list or Today view
        Intent openIntent = new Intent(context, MainActivity.class);
        String openAction = (widgetListId != null && !widgetListId.trim().isEmpty())
            ? ("open_list:" + widgetListId.trim())
            : "open_today";
        openIntent.putExtra(MainActivity.EXTRA_QUICK_ACTION, openAction);
        openIntent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent pendingOpen = PendingIntent.getActivity(
            context,
            100,
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
        views.setOnClickPendingIntent(R.id.widget_root, pendingOpen);

        // Tap "+" -> open quick-add task (pre-selecting configured list when set)
        Intent addIntent = new Intent(context, MainActivity.class);
        String addAction = (widgetListId != null && !widgetListId.trim().isEmpty())
            ? ("new_task_list:" + widgetListId.trim())
            : "new_task";
        addIntent.putExtra(MainActivity.EXTRA_QUICK_ACTION, addAction);
        addIntent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent pendingAdd = PendingIntent.getActivity(
            context,
            101,
            addIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
        views.setOnClickPendingIntent(R.id.widget_add_btn, pendingAdd);

        appWidgetManager.updateAppWidget(appWidgetId, views);
    }
}
