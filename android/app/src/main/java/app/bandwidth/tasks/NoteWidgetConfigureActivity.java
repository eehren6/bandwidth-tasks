package app.bandwidth.tasks;

import android.app.Activity;
import android.app.AlertDialog;
import android.appwidget.AppWidgetManager;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Bundle;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;

/**
 * Configuration picker launched when adding a Bandwidth Individual Note widget.
 * Lets the user pick any synced note (or "+ Create New Note").
 */
public class NoteWidgetConfigureActivity extends Activity {

    private int appWidgetId = AppWidgetManager.INVALID_APPWIDGET_ID;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        setResult(RESULT_CANCELED);

        Intent intent = getIntent();
        Bundle extras = intent != null ? intent.getExtras() : null;
        if (extras != null) {
            appWidgetId = extras.getInt(
                AppWidgetManager.EXTRA_APPWIDGET_ID,
                AppWidgetManager.INVALID_APPWIDGET_ID
            );
        }

        if (appWidgetId == AppWidgetManager.INVALID_APPWIDGET_ID) {
            finish();
            return;
        }

        SharedPreferences prefs = getSharedPreferences(
            BandwidthWidgetProvider.PREFS_NAME,
            Context.MODE_PRIVATE
        );
        String notesJson = prefs.getString(NoteWidgetProvider.KEY_NOTES_JSON, "[]");

        final List<String> noteIds = new ArrayList<>();
        final List<String> noteLabels = new ArrayList<>();

        try {
            JSONArray arr = new JSONArray(notesJson);
            for (int i = 0; i < arr.length(); i++) {
                JSONObject obj = arr.getJSONObject(i);
                String id = obj.optString("id", "").trim();
                String title = obj.optString("title", "").trim();
                if (!id.isEmpty()) {
                    noteIds.add(id);
                    noteLabels.add(title.isEmpty() ? "Untitled Note" : title);
                }
            }
        } catch (Exception ignored) {
            // Fall through with empty list
        }

        // Always include a quick-create option at the end
        noteIds.add("");
        noteLabels.add("+ New Note Shortcut");

        CharSequence[] items = noteLabels.toArray(new CharSequence[0]);

        AlertDialog dialog = new AlertDialog.Builder(this)
            .setTitle("Choose Note for Widget")
            .setItems(items, (d, which) -> {
                String chosenId = noteIds.get(which);
                String chosenTitle = chosenId.isEmpty() ? "New Note" : noteLabels.get(which);
                NoteWidgetProvider.saveWidgetNoteSelection(this, appWidgetId, chosenId, chosenTitle);

                AppWidgetManager manager = AppWidgetManager.getInstance(this);
                NoteWidgetProvider.updateSingleWidget(this, manager, appWidgetId);

                Intent resultValue = new Intent();
                resultValue.putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, appWidgetId);
                setResult(RESULT_OK, resultValue);
                finish();
            })
            .setNegativeButton("Cancel", (d, which) -> finish())
            .setOnCancelListener(d -> finish())
            .create();

        dialog.show();
    }
}
