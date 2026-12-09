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

/** Same-signer harness for an actual standalone install -r in a CI emulator. */
public class UpgradeRetentionInstrumentation extends Instrumentation {
    private String phase;
    private int baselineCode;
    private static final String STATE = "{\"appId\":\"workfashion-personal-time\",\"schemaVersion\":1,\"settings\":{\"name\":\"SYNTHETIC_UPGRADE\",\"company\":\"CI ONLY\",\"trackStart\":\"2026-11-01\",\"start\":\"08:00\",\"end\":\"16:00\",\"workdays\":[1,2,3,4,5],\"dayMinutes\":480,\"weekMinutes\":2400,\"breaksIncluded\":true},\"budgets\":{},\"records\":{\"2026-11-18\":{\"type\":\"work\",\"start\":\"09:30\",\"end\":\"18:00\",\"overnight\":false,\"pause\":30,\"pausePaid\":false,\"note\":\"Synthetic manual hours must survive upgrade\"}},\"trips\":[],\"audit\":[],\"lastBackupAt\":null}";
    private static final byte[] ATTACHMENT = "Synthetic attachment: no real records".getBytes(StandardCharsets.UTF_8);
    private static final String DOCUMENT = "documents/0123456789abcdef0123456789abcdef.txt";
    private static final String PREFERENCES = "wfag_shared_device";

    @Override public void onCreate(Bundle arguments) {
        super.onCreate(arguments);
        phase = arguments == null ? "" : arguments.getString("phase", "");
        baselineCode = arguments == null ? 37 : Integer.parseInt(arguments.getString("baselineCode", "37"));
        start();
    }

    private void check(boolean condition, String message) throws Exception {
        if (!condition) throw new Exception(message);
    }

    private File file(String path) { return new File(getTargetContext().getFilesDir(), path); }

    private byte[] stateBytes() throws Exception {
        JSONObject data = new JSONObject(STATE);
        String cargo = "{\"version\":1,\"shipments\":[{\"id\":\"cargo_old_open\",\"company\":\"Стара пробна роба\",\"goods\":\"Материјал\",\"location\":\"Магацин\",\"notes\":\"\",\"createdAt\":\"2026-11-01T10:00:00.000Z\",\"updatedAt\":\"2026-11-01T10:00:00.000Z\",\"status\":\"pending\",\"dueDate\":\"\",\"packages\":2,\"pickedPackages\":0,\"weightKg\":null,\"warehouseId\":\"\",\"visitIds\":[],\"documents\":[]},{\"id\":\"cargo_old_picked\",\"company\":\"Подигната пробна роба\",\"goods\":\"Материјал\",\"location\":\"Магацин\",\"notes\":\"\",\"createdAt\":\"2026-11-01T10:00:00.000Z\",\"updatedAt\":\"2026-11-02T10:00:00.000Z\",\"pickedAt\":\"2026-11-02T10:00:00.000Z\",\"status\":\"picked_up\",\"dueDate\":\"\",\"packages\":2,\"pickedPackages\":2,\"weightKg\":null,\"warehouseId\":\"\",\"visitIds\":[],\"documents\":[\"0123456789abcdef0123456789abcdef.txt\"]}]}";
        data.put("cargoLog", new JSONObject(cargo));
        return data.toString().getBytes(StandardCharsets.UTF_8);
    }

    private void seed() throws Exception {
        Context context = getTargetContext();
        check("mk.workfashion.personal.standalone".equals(context.getPackageName()), "Wrong target package");
        check(context.getPackageManager().getPackageInfo(context.getPackageName(), 0).versionCode == baselineCode, "Seed must run on the exact old version");
        Files.write(file("workfashion-state.json").toPath(), stateBytes());
        Files.write(file("before-restore.json").toPath(), stateBytes());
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
        check(context.getPackageManager().getPackageInfo(context.getPackageName(), 0).versionCode == 40, "Updated version is not 40");
        byte[] expected = stateBytes();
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
                result.putString("stream", "WFAG_UPGRADE_SEEDED: synthetic state, backup, document and shared access preferences in version code " + baselineCode + "\n");
            } else if ("verify".equals(phase)) {
                verify();
                result.putString("stream", "WFAG_UPGRADE_RETAINED: actual signed install-r from code " + baselineCode + " to 40 preserved state, manual hours, pending and picked goods, backup, document, access preferences and application UID\n");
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
