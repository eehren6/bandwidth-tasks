package app.bandwidth.tasks;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.widget.RemoteViews;

import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Compact 2x1 Android Home-Screen Widget for an individual Bandwidth Note.
 * Displays the selected note's title and a "+" button to jump straight into editing/adding.
 */
public class NoteWidgetProvider extends AppWidgetProvider {

    public static final String KEY_NOTES_JSON = "notes_json";
    private static final String KEY_WIDGET_NOTE_ID_PREFIX = "note_widget_id_";
    private static final String KEY_WIDGET_NOTE_TITLE_PREFIX = "note_widget_title_";

    @Override
    public void onUpdate(Context context, AppWidgetManager appWidgetManager, int[] appWidgetIds) {
        for (int appWidgetId : appWidgetIds) {
            updateSingleWidget(context, appWidgetManager, appWidgetId);
        }
    }

    @Override
    public void onDeleted(Context context, int[] appWidgetIds) {
        SharedPreferences prefs = context.getSharedPreferences(
            BandwidthWidgetProvider.PREFS_NAME,
            Context.MODE_PRIVATE
        );
        SharedPreferences.Editor editor = prefs.edit();
        for (int appWidgetId : appWidgetIds) {
            editor.remove(KEY_WIDGET_NOTE_ID_PREFIX + appWidgetId);
            editor.remove(KEY_WIDGET_NOTE_TITLE_PREFIX + appWidgetId);
        }
        editor.apply();
    }

    public static void saveWidgetNoteSelection(
        Context context,
        int appWidgetId,
        String noteId,
        String noteTitle
    ) {
        SharedPreferences prefs = context.getSharedPreferences(
            BandwidthWidgetProvider.PREFS_NAME,
            Context.MODE_PRIVATE
        );
        prefs.edit()
            .putString(KEY_WIDGET_NOTE_ID_PREFIX + appWidgetId, noteId != null ? noteId : "")
            .putString(KEY_WIDGET_NOTE_TITLE_PREFIX + appWidgetId, noteTitle != null ? noteTitle : "Note")
            .apply();
    }

    public static void updateAllWidgets(Context context) {
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        ComponentName component = new ComponentName(context, NoteWidgetProvider.class);
        int[] ids = manager.getAppWidgetIds(component);
        if (ids != null && ids.length > 0) {
            for (int id : ids) {
                updateSingleWidget(context, manager, id);
            }
        }
    }

    public static void updateSingleWidget(
        Context context,
        AppWidgetManager appWidgetManager,
        int appWidgetId
    ) {
        SharedPreferences prefs = context.getSharedPreferences(
            BandwidthWidgetProvider.PREFS_NAME,
            Context.MODE_PRIVATE
        );
        int alphaPercent = Math.max(
            25,
            Math.min(100, prefs.getInt(BandwidthWidgetProvider.KEY_ALPHA_PERCENT, 88))
        );
        boolean darkMode = prefs.getBoolean(BandwidthWidgetProvider.KEY_DARK_MODE, true);
        String noteId = prefs.getString(KEY_WIDGET_NOTE_ID_PREFIX + appWidgetId, "");
        String displayTitle = prefs.getString(KEY_WIDGET_NOTE_TITLE_PREFIX + appWidgetId, "New Note");

        // Refresh title from latest synced notes list if the note was renamed
        if (noteId != null && !noteId.isEmpty()) {
            String notesJson = prefs.getString(KEY_NOTES_JSON, "[]");
            try {
                JSONArray arr = new JSONArray(notesJson);
                for (int i = 0; i < arr.length(); i++) {
                    JSONObject obj = arr.getJSONObject(i);
                    if (noteId.equals(obj.optString("id", ""))) {
                        String latestTitle = obj.optString("title", "").trim();
                        if (!latestTitle.isEmpty()) {
                            displayTitle = latestTitle;
                        }
                        break;
                    }
                }
            } catch (Exception ignored) {
                // Keep cached title
            }
        }

        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget_note);

        views.setImageViewResource(
            R.id.note_widget_bg,
            darkMode ? R.drawable.widget_bg_dark : R.drawable.widget_bg_light
        );
        int alphaByte = (alphaPercent * 255) / 100;
        views.setInt(R.id.note_widget_bg, "setImageAlpha", alphaByte);

        int primaryText = darkMode ? Color.parseColor("#E3E3E3") : Color.parseColor("#1F1F1F");
        views.setTextViewText(R.id.note_widget_title, displayTitle);
        views.setTextColor(R.id.note_widget_title, primaryText);

        String quickAction = (noteId != null && !noteId.isEmpty())
            ? ("open_note:" + noteId)
            : "new_note";

        Intent openIntent = new Intent(context, MainActivity.class);
        openIntent.putExtra(MainActivity.EXTRA_QUICK_ACTION, quickAction);
        openIntent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent pendingOpen = PendingIntent.getActivity(
            context,
            4000 + appWidgetId,
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
        views.setOnClickPendingIntent(R.id.note_widget_root, pendingOpen);
        views.setOnClickPendingIntent(R.id.note_widget_add_btn, pendingOpen);

        appWidgetManager.updateAppWidget(appWidgetId, views);
    }
}
