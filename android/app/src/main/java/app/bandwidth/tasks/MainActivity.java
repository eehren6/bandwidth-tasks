package app.bandwidth.tasks;

import android.content.Intent;
import android.os.Bundle;

import java.util.concurrent.atomic.AtomicReference;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    public static final String EXTRA_QUICK_ACTION = "quick_action";
    private static final AtomicReference<String> PENDING_QUICK_ACTION = new AtomicReference<>(null);

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(BandwidthBridgePlugin.class);
        super.onCreate(savedInstanceState);
        handleQuickActionIntent(getIntent(), false);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleQuickActionIntent(intent, true);
    }

    private void handleQuickActionIntent(Intent intent, boolean notifyNow) {
        if (intent == null) return;
        String action = intent.getStringExtra(EXTRA_QUICK_ACTION);
        if (action != null && !action.isEmpty()) {
            intent.removeExtra(EXTRA_QUICK_ACTION);
            if (!notifyNow || !BandwidthBridgePlugin.dispatchQuickAction(action)) {
                PENDING_QUICK_ACTION.set(action);
            }
        }
    }

    public static String consumePendingQuickAction() {
        return PENDING_QUICK_ACTION.getAndSet(null);
    }
}
