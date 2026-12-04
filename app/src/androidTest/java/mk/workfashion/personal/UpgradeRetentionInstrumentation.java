package mk.workfashion.personal;

import android.app.Activity;
import android.app.Instrumentation;
import android.content.Context;
import android.content.SharedPreferences;
import android.os.Bundle;
import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.Arrays;
import org.json.JSONObject;

/** Same-signer harness for an actual 3.7.7 -> 3.7.8 install -r in a CI emulator. */
public class UpgradeRetentionInstrumentation extends Instrumentation {
    private String phase;
    private static final String STATE = "{\"appId\":\"workfashion-personal-time\",\"schemaVersion\":1,\"settings\":{\"name\":\"SYNTHETIC_UPGRADE\",\"company\":\"CI ONLY\",\"trackStart\":\"2026-11-01\",\"start\":\"08:00\",\"end\":\"16:00\",\"workdays\":[1,2,3,4,5],\"dayMinutes\":480,\"weekMinutes\":2400,\"breaksIncluded\":true},\"budgets\":{},\"records\":{\"2026-11-18\":{\"type\":\"work\",\"start\":\"09:30\",\"end\":\"18:00\",\"overnight\":false,\"pause\":30,\"pausePaid\":false,\"note\":\"Synthetic manual hours must survive upgrade\"}},\"trips\":[],\"audit\":[],\"lastBackupAt\":null}";
    private static final byte[] ATTACHMENT = "Synthetic attachment: no real records".getBytes(StandardCharsets.UTF_8);
    private static final String DOCUMENT = "documents/0123456789abcdef0123456789abcdef.txt";
    private static final String PREFERENCES = "wfag_shared_device";

    @Override public void onCreate(Bundle arguments) {
        super.onCreate(arguments);
        phase = arguments == null ? "" : arguments.getString("phase", "");
        start();
    }

    private void check(boolean condition, String message) throws Exception {
        if (!condition) throw new Exception(message);
    }

    private File file(String path) { return new File(getTargetContext().getFilesDir(), path); }

    private void seed() throws Exception {
        Context context = getTargetContext();
        check("mk.workfashion.personal.standalone".equals(context.getPackageName()), "Wrong target package");
        check(context.getPackageManager().getPackageInfo(context.getPackageName(), 0).versionCode == 37, "Seed must run on the exact old version");
        Files.write(file("workfashion-state.json").toPath(), STATE.getBytes(StandardCharsets.UTF_8));
        Files.write(file("before-restore.json").toPath(), STATE.getBytes(StandardCharsets.UTF_8));
        File documents = file("documents");
        check(documents.isDirectory() || documents.mkdirs(), "Could not create synthetic document folder");
        Files.write(file(DOCUMENT).toPath(), ATTACHMENT);
        SharedPreferences prefs = context.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE);
        check(prefs.edit().putString("token", "CI_SYNTHETIC_NOT_A_REAL_TOKEN")
                .putString("origin", "https://invalid.example")
                .putString("password_accountant", "CI_SYNTHETIC_ACCOUNTING")
                .putString("password_colleague", "CI_SYNTHETIC_GOODS")
                .putInt("upgradeOriginalUid", android.os.Process.myUid()).commit(), "Could not save synthetic preferences");
    }

    private void verify() throws Exception {
        Context context = getTargetContext();
        check(context.getPackageManager().getPackageInfo(context.getPackageName(), 0).versionCode == 38, "Updated version is not 38");
        byte[] expected = STATE.getBytes(StandardCharsets.UTF_8);
        check(Arrays.equals(expected, Files.readAllBytes(file("workfashion-state.json").toPath())), "State changed or disappeared during upgrade");
        check(Arrays.equals(expected, Files.readAllBytes(file("before-restore.json").toPath())), "Safety backup changed or disappeared during upgrade");
        check(Arrays.equals(ATTACHMENT, Files.readAllBytes(file(DOCUMENT).toPath())), "Attachment changed or disappeared during upgrade");
        SharedPreferences prefs = context.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE);
        check("CI_SYNTHETIC_NOT_A_REAL_TOKEN".equals(prefs.getString("token", "")), "Device access preference was lost");
        check("https://invalid.example".equals(prefs.getString("origin", "")), "Portal origin was lost");
        check("CI_SYNTHETIC_ACCOUNTING".equals(prefs.getString("password_accountant", "")), "Accounting access preference was lost");
        check("CI_SYNTHETIC_GOODS".equals(prefs.getString("password_colleague", "")), "Goods access preference was lost");
        check(prefs.getInt("upgradeOriginalUid", -1) == android.os.Process.myUid(), "Application UID changed");
        JSONObject state = new JSONObject(new String(Files.readAllBytes(file("workfashion-state.json").toPath()), StandardCharsets.UTF_8));
        check("09:30".equals(state.getJSONObject("records").getJSONObject("2026-11-18").getString("start")), "Manual start was lost");
    }

    @Override public void onStart() {
        Bundle result = new Bundle();
        try {
            if ("seed".equals(phase)) {
                seed();
                result.putString("stream", "WFAG_UPGRADE_SEEDED: synthetic state, backup, document and shared access preferences in 3.7.7\n");
            } else if ("verify".equals(phase)) {
                verify();
                result.putString("stream", "WFAG_UPGRADE_RETAINED: actual signed 3.7.7 to 3.7.8 install-r preserved state, manual hours, backup, document, access preferences and application UID\n");
            } else {
                throw new Exception("Expected seed or verify phase");
            }
            finish(Activity.RESULT_OK, result);
        } catch (Throwable error) {
            result.putString("stream", "WFAG_UPGRADE_FAILED: " + error.getClass().getSimpleName() + ": " + error.getMessage() + "\n");
            finish(Activity.RESULT_CANCELED, result);
        }
    }
}
