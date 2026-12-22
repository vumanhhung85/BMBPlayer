package vn.boommusicbox.bmbplayer;

import android.Manifest;
import android.app.Activity;
import android.app.AlarmManager;
import android.app.AlertDialog;
import android.app.PendingIntent;
import android.app.UiModeManager;
import android.content.ActivityNotFoundException;
import android.content.BroadcastReceiver;
import android.content.IntentFilter;
import android.media.AudioManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.content.res.Configuration;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.graphics.drawable.GradientDrawable;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.NetworkInfo;
import android.net.NetworkRequest;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.provider.Settings;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebStorage;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.HashMap;
import java.util.Map;
import java.util.ArrayList;
import java.util.Calendar;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * BMBPlayer — vỏ WebView toàn màn hình cho TV / Android box / máy tính bảng trong phòng karaoke.
 *
 *  - Chế độ TV: mở https://bmb.id.vn/ (màn hình phát + QR khách).
 *    Chế độ máy tính bảng: mở .../remote.html (chọn bài + gọi phục vụ, có quét QR bằng camera).
 *  - Phát có tiếng ngay, không cần chạm (setMediaPlaybackRequiresUserGesture(false)).
 *  - Toàn màn hình, giữ màn hình sáng, tự mở khi bật máy, có thể chọn làm màn hình chính.
 *  - Mất mạng / máy chủ lỗi: màn hình "Đang chờ mạng", tự tải lại khi có mạng.
 *  - WebView hỏng (máy yếu hết RAM): tự dựng lại, không văng app.
 *  - Chạy lâu dài (1.9): canh trang treo (30 giây hỏi một lần, 3 phút không trả lời → dựng lại), TV dựng lại
 *    trình hiển thị lúc 4:30–5:00 sáng khi rảnh, dọn bộ nhớ đệm khi quá lớn / máy báo thiếu RAM,
 *    TV tự mở lại khi app văng, máy tính bảng nạp lại trang khi bật lại sau ≥10 phút tắt màn.
 *  - Menu ẩn cho nhân viên: nút MENU trên điều khiển, bấm QUAY LẠI 3 lần, hoặc chạm 5 lần góc trên bên phải.
 *  - 3.4 chế độ MÁY CHỌN BÀI MÀN LỚN ("lon", màn cảm ứng ~15–24 inch đặt cố định trong phòng): mở remote.html?lon=1,
 *    luôn sáng, tự mở khi bật máy; menu ẩn: giữ ngón tay 3 giây ở góc trên phải rồi chạm 5 lần, hỏi mã PIN nhân viên (nếu quầy đã đặt).
 *  - 2.0 chế độ QUẦY (điện thoại tự nhận là quầy): mở quay.html; sau đăng nhập trang giao "khoá máy" cho QuayService —
 *    dịch vụ nền giữ "cái chuông" với máy chủ, đơn mới kêu chuông riêng + nút Tiếp nhận / Đã xong ngay trên thông báo.
 */
public class MainActivity extends Activity {

    static final String PREFS = "bmbplayer";
    static final String K_MODE = "mode";                 // "tv" | "tablet" | "lon" | "quay" | "" (chưa chọn)
    static final String K_KPIN = "kpin";                 // 3.4: "<mã chi nhánh>:<sha256>" mã PIN nhân viên của máy chọn bài màn lớn (quầy đặt, trang gửi xuống)
    static final String K_AUTOSTART = "autostart";
    static final String K_ASK_OVERLAY = "askOverlay";    // số lần đã hỏi quyền tự mở

    private static final String HOST = "bmb.id.vn";
    /** 12/2026: bản BMBPlayer Lite (gói vn.boommusicbox.bmbplayer.lite) — app dự phòng cài cạnh karaBox: chỉ chế độ TV, không Quầy,
     *  không làm màn hình chính, không tự mở khi bật máy, không xin hiện đè; kênh cập nhật riêng. Bản thường: LITE = false, chạy y như cũ. */
    static final boolean LITE = BuildConfig.LITE;
    static final String APP = LITE ? "BMBPlayer Lite" : "BMBPlayer";
    /* 12/2026 Đợt 3 — nâng TV từ Lite lên bản đầy đủ khi chi nhánh chuyển về CHÍNH:
       Lite (trang báo liteChinh) hỏi lúc phòng đóng → tải /app.apk (gói thường, cùng khoá ký) → Android hỏi Cài đặt →
       Lite mở BMBPlayer kèm mã TV (EX_GIAO) rồi tự quên phòng; BMBPlayer 3.8+ nạp trang ?r=<mã TV> (giữ phòng, không gán lại) và hỏi gỡ Lite. */
    static final String FULL_PKG = "vn.boommusicbox.bmbplayer";
    static final String LITE_PKG = "vn.boommusicbox.bmbplayer.lite";
    static final int FULL_GIAO_VC = 41;                  // BMBPlayer 3.8 trở lên mới nhận phòng giao từ Lite
    static final String EX_GIAO = "bmb_giao_r";
    private static final java.util.regex.Pattern TOK_RE = java.util.regex.Pattern.compile("^[A-Za-z0-9_-]{1,40}\\.\\d{1,9}\\.[A-Za-z0-9_-]{22}$");
    private static final String URL_TV = "https://" + HOST + "/";
    private static final String URL_TABLET = "https://" + HOST + "/remote.html";
    private static final String URL_QUAY = "https://" + HOST + "/quay.html";      // 2.0: điện thoại / máy của quầy nhận đơn
    private static final int REQ_NOTIF = 8;
    private static final int MIN_WEBVIEW = 86;           // trang dùng tính năng có từ Chrome/WebView 86
    // 3.0: WebView 64–85 (vd Android 9 gốc = 66, TV không có CH Play nên không cập nhật được) vẫn chạy được nhờ lớp tương thích
    // assets/compat-webview-cu.js chèn vào đầu trang (bù replaceChildren, viết lại CSS inset/clamp/min/max/aspect-ratio/gap flex).
    // Dưới 64 thì cú pháp JS của trang không chạy được → vẫn báo cần cập nhật.
    private static final int COMPAT_MIN = 64;
    private static final String COMPAT_ASSET = "compat-webview-cu.js";
    private static final String K_COMPAT_TOLD = "compat_told";
    private static final int REQ_CAMERA = 7;
    private String versionName() {
        try { return getPackageManager().getPackageInfo(getPackageName(), 0).versionName; }
        catch (Exception e) { return "?"; }
    }

    private final Handler ui = new Handler(Looper.getMainLooper());
    private SharedPreferences prefs;
    private FrameLayout root;
    private WebView web;
    private View offline, chooser;
    private TextView offlineDetail;
    private String mode = "";
    private boolean loadFailed = false;
    private PermissionRequest pendingPermission;
    private ConnectivityManager.NetworkCallback netCallback;
    private BroadcastReceiver volReceiver;
    private int lastVolPct = -1;
    private int backCount = 0, cornerCount = 0;
    private long lastBack = 0, lastCorner = 0;
    private int chooserLeft = 0;
    private AlertDialog openDialog;
    private volatile boolean compat = false;               // 3.0: đang chạy chế độ tương thích WebView cũ
    private volatile String compatJs = null;

    // ---- 2.4 Tự cập nhật: hỏi /api/app/ver (Worker bmbplayer), tải /app.apk (R2) rồi giao cho trình cài đặt Android ----
    private static final String VER_URL = "https://" + HOST + (LITE ? "/api/app/ver?k=lite" : "/api/app/ver");
    private static final String APK_URL = "https://" + HOST + (LITE ? "/lite.apk" : "/app.apk");
    private static final String FULL_VER_URL = "https://" + HOST + "/api/app/ver", FULL_APK_URL = "https://" + HOST + "/app.apk";
    private String giaoUrl = null;                              // bản đầy đủ: lần nạp trang kế tiếp dùng ?r=<mã TV Lite giao>
    private String nangTok = null, nangCn = "";                 // Lite: chi nhánh đã về CHÍNH, mã TV để giao cho bản đầy đủ
    private boolean nangHen = false, nangChoQuyen = false;
    private static final long UPD_FIRST_MS = 90_000L;
    private static final long UPD_EVERY_MS = 6 * 3600_000L;
    private boolean updBusy = false;
    private int updWaitVc = 0;                                  // đang chờ người dùng bật "cài ứng dụng không rõ nguồn"

    // ---- Chạy lâu dài ----
    private static final long WD_PING_MS = 30_000L;            // hỏi trang mỗi 30 giây
    private static final long WD_STALL_MS = 3 * 60_000L;       // 3 phút không trả lời = treo
    private static final long TABLET_WAKE_RELOAD_MS = 10 * 60_000L;
    private static final long CACHE_MAX_BYTES = 150L * 1024 * 1024;
    private static boolean crashHandlerSet = false;
    private boolean resumed = false, selfKill = false;
    private long lastPong = 0, webBornAt = 0, pausedAt = 0, unrespSince = 0, goneWindow = 0;
    private int goneCount = 0;
    // 3.2: trang TV tự ghi dòng "khởi động" vào nhật ký Kết nối — app cho biết máy bật bao lâu, app/trình hiển thị vì sao nạp lại (xem bootInfo)
    private long actBornAt = 0, loadWhyAt = 0;
    private boolean bootLaunch = false;
    /** 3.6: BMBPlayer đang hiện trên cùng (BootReceiver dùng để biết app khác có đè lên không) */
    static volatile boolean inFront = false;
    /** 3.6.1: âm lượng (%) trang đặt lần gần nhất (>0) — để khôi phục nếu app khác (karabox) kéo về 0 lúc khởi động */
    static volatile int lastSetVol = -1;

    static void restoreVol(Context c) {
        int want = lastSetVol;
        if (want <= 0) return;
        AudioManager am = (AudioManager) c.getSystemService(AUDIO_SERVICE);
        if (am == null) return;
        int max = am.getStreamMaxVolume(AudioManager.STREAM_MUSIC);
        if (max <= 0) return;
        int idx = Math.max(1, Math.round(want * max / 100f));
        try { if (am.getStreamVolume(AudioManager.STREAM_MUSIC) != idx) am.setStreamVolume(AudioManager.STREAM_MUSIC, idx, 0); } catch (Exception ignored) {}
    }
    private String loadWhy = "start";

    private final Runnable retry = new Runnable() {
        @Override public void run() {
            if (offline == null || offline.getVisibility() != View.VISIBLE) return;
            if (isOnline()) loadHome(); else ui.postDelayed(this, 5000);
        }
    };

    // ======================================================================
    // Vòng đời
    // ======================================================================
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        prefs = getSharedPreferences(PREFS, MODE_PRIVATE);
        installCrashRestart();
        actBornAt = SystemClock.elapsedRealtime();
        loadWhyAt = System.currentTimeMillis();
        bootLaunch = getIntent() != null && getIntent().getBooleanExtra("boot", false);
        if (bootLaunch) loadWhy = "boot";
        else if (loadWhyAt - prefs.getLong("crashAt", 0) < 60_000L) loadWhy = "crash";   // vừa văng rồi tự mở lại (installCrashRestart)
        Window w = getWindow();
        w.addFlags(WindowManager.LayoutParams.FLAG_FULLSCREEN
                | WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED
                | WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON);
        if (Build.VERSION.SDK_INT >= 28) {
            WindowManager.LayoutParams lp = w.getAttributes();
            lp.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
            w.setAttributes(lp);
        }
        root = new FrameLayout(this);
        root.setBackgroundColor(Color.BLACK);
        setContentView(root);
        hideBars();
        listenNetwork();
        listenVolume();

        mode = prefs.getString(K_MODE, "");
        boolean ask = false;
        if (LITE) {                // Lite: TV / box (không cảm ứng) → tự chọn TV như bản đầy đủ; 1.2.1: máy cảm ứng → hỏi một lần TV hay máy chọn bài (không tự đoán)
            mode = liteMode();
            if (mode.isEmpty()) ask = true;
            else prefs.edit().putString(K_MODE, mode).apply();
        } else if (nhanGiao(getIntent())) {
            // Lite vừa giao phòng: máy này là TV, nạp trang với mã TV đã giao
        } else if (mode.isEmpty()) {
            if (looksLikeTv()) {   // lần đầu: TV / box không cảm ứng → tự chọn TV (không ai cầm máy để hỏi)
                mode = "tv";
                prefs.edit().putString(K_MODE, mode).apply();
            } else {               // 2.7: máy cảm ứng (điện thoại, máy tính bảng 7–10 inch…) → hỏi một lần, không tự đoán sai
                ask = true;
            }
        }
        if (ask) {
            showChooser();         // chọn xong chooseMode() sẽ chạy start()
        } else {
            applyScreenPolicy();
            start();
        }
        handleOpenIntent(getIntent());
        ui.postDelayed(updCheck, UPD_FIRST_MS);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        hideBars();
        if (nhanGiao(intent)) { setIntent(intent); if (web != null) loadHome(); else start(); return; }
        if (web == null && !mode.isEmpty()) start();
        setIntent(intent);
        handleOpenIntent(intent);
    }

    @Override
    protected void onResume() {
        super.onResume();
        hideBars();
        applyScreenPolicy();
        if (web != null) web.onResume();
        resumed = true;
        inFront = true;
        updateUiVisible();
        if ("quay".equals(mode)) {
            QuayService.onChange = () -> ui.post(() -> { if (web != null) web.evaluateJavascript("window.bmbQuayTrangThai&&bmbQuayTrangThai()", null); });
            if (QuayService.self == null) QuayService.start(this);
        }
        long now = SystemClock.elapsedRealtime();
        // Máy tính bảng tắt màn lâu rồi bật lại: nạp lại trang cho chắc dữ liệu mới, kết nối mới
        if ("tablet".equals(mode) && pausedAt > 0 && now - pausedAt >= TABLET_WAKE_RELOAD_MS && web != null && chooser == null) loadHome();
        pausedAt = 0;
        lastPong = now;
        ui.removeCallbacks(watchdog);
        ui.postDelayed(watchdog, WD_PING_MS);
        // Lite 1.2: mở lại Lite sau karaBox (app còn chạy nền, trang không nạp lại) mà karaBox để tiếng 0 → kéo về mức trang đặt gần nhất
        if (LITE && "tv".equals(mode) && lastSetVol > 0) { liteVolFix(); ui.removeCallbacks(liteVolRun); ui.postDelayed(liteVolRun, 1500); }
        // Vừa bật "cho phép cài ứng dụng" trong cài đặt rồi quay lại: tải bản mới luôn
        if (updWaitVc > 0 && canInstall()) { int vc = updWaitVc; updWaitVc = 0; downloadAndInstall(vc); }
        if (LITE) {
            if (nangChoQuyen && canInstall()) { nangChoQuyen = false; nangBatDau(); }
            else if (prefs.getBoolean("nang_cai", false) && pkgVc(FULL_PKG) >= FULL_GIAO_VC) ui.postDelayed(this::giaoChoFull, 800);   // vừa cài xong bản đầy đủ
        }
    }

    // ======================================================================
    // 12/2026 Đợt 3: nâng TV từ BMBPlayer Lite lên BMBPlayer bản đầy đủ
    // ======================================================================
    private int pkgVc(String pkg) {
        try {
            android.content.pm.PackageInfo pi = getPackageManager().getPackageInfo(pkg, 0);
            return Build.VERSION.SDK_INT >= 28 ? (int) pi.getLongVersionCode() : pi.versionCode;
        } catch (Exception e) { return -1; }
    }

    /** Bản đầy đủ: Lite mở app kèm mã TV → chế độ TV, lần nạp trang kế tiếp là ?r=<mã> (trang tự nhớ mã như khi gán ở quầy). */
    private boolean nhanGiao(Intent i) {
        if (LITE || i == null) return false;
        String t = i.getStringExtra(EX_GIAO);
        if (t == null) return false;
        i.removeExtra(EX_GIAO);
        if (!TOK_RE.matcher(t).matches()) return false;
        mode = "tv";
        prefs.edit().putString(K_MODE, mode).apply();
        giaoUrl = URL_TV + "?r=" + Uri.encode(t);
        loadWhy = "giao";
        return true;
    }

    /** Bản đầy đủ vừa nhận phòng từ Lite: hỏi gỡ Lite (còn Lite thì hai app có thể tranh nhau phòng). */
    private void hoiGoLite() {
        if (LITE || isFinishing() || pkgVc(LITE_PKG) < 0) return;
        if (openDialog != null && openDialog.isShowing()) { ui.postDelayed(this::hoiGoLite, 60_000); return; }
        confirm("Gỡ BMBPlayer Lite?", "TV này đã chuyển sang BMBPlayer bản đầy đủ và giữ nguyên phòng đã gán. BMBPlayer Lite không cần nữa, gỡ đi để không mở nhầm.", () -> {
            try { startActivity(new Intent(Intent.ACTION_DELETE, Uri.parse("package:" + LITE_PKG)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)); }
            catch (Exception e) { toast("Không mở được hộp gỡ app. Gỡ BMBPlayer Lite trong Cài đặt Android → Ứng dụng."); }
        });
    }

    /** Lite: trang báo chi nhánh đã về CHÍNH. Chờ 15 giây cho chắc, rồi hỏi lúc phòng đóng. */
    private void nangDat(String tok, String cn) {
        nangTok = tok;
        nangCn = cn == null ? "" : cn;
        if (nangHen) return;
        nangHen = true;
        ui.postDelayed(this::nangXet, 15_000);
    }

    private void nangXet() {
        if (nangTok == null || web == null || isFinishing()) { nangHen = false; return; }
        if (System.currentTimeMillis() < prefs.getLong("nang_hoan", 0)) { ui.postDelayed(this::nangXet, 30 * 60_000L); return; }
        web.evaluateJavascript("(function(){try{return String(window.__bmbLiteRoom===false)+','+String(window.__bmbOpen)}catch(e){return '?'}})()", v -> {
            String r = v == null ? "" : v.replace("\"", "");
            if (!r.startsWith("true")) { nangHen = false; nangTok = null; return; }                   // phòng lại là dự phòng: thôi
            if (r.endsWith("true") || (openDialog != null && openDialog.isShowing())) { ui.postDelayed(this::nangXet, 5 * 60_000L); return; }   // phòng đang mở: chờ khách về
            nangHen = false;
            nangHoi(false);
        });
    }

    private void nangHoi(boolean tay) {
        if (nangTok == null) { if (tay) toast("Phòng này vẫn ở chế độ dự phòng."); return; }
        if (openDialog != null && openDialog.isShowing()) return;
        openDialog = new AlertDialog.Builder(this, android.R.style.Theme_Material_Dialog_Alert)
                .setTitle("Chi nhánh đã chuyển sang BMBPlayer bản chính")
                .setMessage((nangCn.isEmpty() ? "Chi nhánh" : nangCn) + " đã dùng BMBPlayer bản đầy đủ (có Quầy). Cài BMBPlayer cho TV này?\n\n"
                        + "Phòng đang gán được giữ nguyên, không phải gán lại. Cài xong BMBPlayer làm màn hình chính và tự mở khi bật TV, BMBPlayer Lite sẽ được gỡ.")
                .setPositiveButton("Cài BMBPlayer", (d, w) -> nangBatDau())
                .setNegativeButton("Để sau", (d, w) -> prefs.edit().putLong("nang_hoan", System.currentTimeMillis() + 6 * 3600_000L).apply())
                .setOnDismissListener(d -> hideBars())
                .create();
        openDialog.show();
        final AlertDialog shown = openDialog;
        ui.postDelayed(() -> { if (shown.isShowing()) { shown.dismiss(); prefs.edit().putLong("nang_hoan", System.currentTimeMillis() + 3600_000L).apply(); } }, 120_000);
    }

    private void nangBatDau() {
        if (nangTok == null) return;
        prefs.edit().putString("nang_tok", nangTok).apply();
        if (pkgVc(FULL_PKG) >= FULL_GIAO_VC) { giaoChoFull(); return; }
        if (!canInstall()) {
            nangChoQuyen = true;
            toast("Bật \"Cho phép từ nguồn này\" cho " + APP + " rồi bấm Quay lại, máy sẽ tự tải BMBPlayer.");
            try { startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + getPackageName())).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)); }
            catch (Exception e) { openSettings(Settings.ACTION_SECURITY_SETTINGS); }
            return;
        }
        toast("Đang kiểm tra BMBPlayer trên máy chủ…");
        new Thread(() -> {
            int vc = 0;
            try {
                java.net.HttpURLConnection c = (java.net.HttpURLConnection) new java.net.URL(FULL_VER_URL + "?_=" + System.currentTimeMillis()).openConnection();
                c.setConnectTimeout(15000); c.setReadTimeout(15000); c.setUseCaches(false);
                if (c.getResponseCode() == 200) vc = new org.json.JSONObject(readAll(c.getInputStream())).optInt("vc", 0);
                c.disconnect();
            } catch (Exception ignored) {}
            final int fvc = vc;
            ui.post(() -> {
                if (fvc < FULL_GIAO_VC) { toast(fvc == 0 ? "Chưa nối được máy chủ. Thử lại sau." : "Máy chủ chưa có BMBPlayer 3.8 trở lên. Báo kỹ thuật phát hành bản mới rồi thử lại."); return; }
                prefs.edit().putBoolean("nang_cai", true).apply();
                taiVaCai(FULL_APK_URL + "?v=" + fvc, FULL_PKG, "BMBPlayer", fvc);
            });
        }).start();
    }

    /** Lite: mở BMBPlayer bản đầy đủ kèm mã TV, rồi quên phòng (mở lại Lite sẽ ra màn kích hoạt, không tranh phòng với bản đầy đủ). */
    private void giaoChoFull() {
        String tok = nangTok != null ? nangTok : prefs.getString("nang_tok", null);
        if (tok == null || !TOK_RE.matcher(tok).matches()) { prefs.edit().remove("nang_cai").apply(); return; }
        try {
            Intent i = new Intent(Intent.ACTION_MAIN).setClassName(FULL_PKG, FULL_PKG + ".MainActivity").putExtra(EX_GIAO, tok)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
            startActivity(i);
        } catch (Exception e) {
            toast("Không mở được BMBPlayer: " + e.getMessage());
            return;
        }
        prefs.edit().remove("nang_cai").remove("nang_tok").apply();
        nangTok = null;
        try { WebStorage.getInstance().deleteAllData(); } catch (Exception ignored) {}
        try { CookieManager.getInstance().removeAllCookies(null); CookieManager.getInstance().flush(); } catch (Exception ignored) {}
        if (Build.VERSION.SDK_INT >= 21) finishAndRemoveTask(); else finish();
    }

    // Màn hình: TV luôn sáng; máy tính bảng (chạy pin) — 3.7:
    //  - phòng KHÔNG phát: không chạm 3 phút thì mờ, 10 phút thì tắt đèn nền
    //  - phòng ĐANG phát bài: không chạm 10 phút thì mờ (vẫn thấy), 30 phút kể từ lần chạm cuối thì tắt (trần, tránh sáng mãi)
    // Trang remote.html báo "đang phát" qua BMBNative.setPlaying(true/false). Bản web cũ không báo → coi như không phát (10 phút).
    private static final long TABLET_DIM_MS = 3 * 60 * 1000L, TABLET_IDLE_MS = 10 * 60 * 1000L, TABLET_PLAY_MAX_MS = 30 * 60 * 1000L, TABLET_TICK_MS = 15 * 1000L;
    private long lastTouchAt = 0;
    private volatile boolean webPlaying = false;
    private boolean tabletDimmed = false;
    private final Runnable tabletIdle = new Runnable() {
        @Override public void run() {
            try {
                long el = SystemClock.elapsedRealtime() - lastTouchAt;
                if (el >= (webPlaying ? TABLET_PLAY_MAX_MS : TABLET_IDLE_MS)) {
                    getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                    if (root != null) root.setKeepScreenOn(false);
                    if (web != null) web.setKeepScreenOn(false);
                    WindowManager.LayoutParams lp = getWindow().getAttributes();
                    lp.screenBrightness = WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_OFF;   // tắt đèn nền; hệ thống ngủ theo thời gian chờ của máy
                    getWindow().setAttributes(lp);
                    return;   // đã tắt: dừng kiểm; chạm lại thì applyScreenPolicy chạy lại
                }
                boolean dim = el >= (webPlaying ? TABLET_IDLE_MS : TABLET_DIM_MS);
                if (dim != tabletDimmed) {
                    tabletDimmed = dim;
                    WindowManager.LayoutParams lp = getWindow().getAttributes();
                    lp.screenBrightness = dim ? 0.08f : WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_NONE;
                    getWindow().setAttributes(lp);
                }
            } catch (Throwable ignored) {}
            ui.postDelayed(this, TABLET_TICK_MS);
        }
    };

    private void applyScreenPolicy() {
        ui.removeCallbacks(tabletIdle);
        boolean tab = "tablet".equals(mode), keepOn = "tv".equals(mode) || "lon".equals(mode) || tab;   // 3.7: máy chọn bài giữ sáng tới khi bộ đếm tabletIdle tự tắt (trước đây theo thời gian chờ hệ thống)
        tabletDimmed = false; lastTouchAt = SystemClock.elapsedRealtime();   // 3.4: màn lớn cố định luôn sáng (trang tự hiện màn chờ)
        Window w = getWindow();
        try {
            WindowManager.LayoutParams lp = w.getAttributes();
            lp.screenBrightness = WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_NONE;
            w.setAttributes(lp);
        } catch (Throwable ignored) {}
        if (!keepOn) w.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        else w.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        if (root != null) root.setKeepScreenOn(keepOn);
        if (web != null) web.setKeepScreenOn(keepOn);
        applyWindowMode();
        if (tab) ui.postDelayed(tabletIdle, TABLET_TICK_MS);
    }

    @Override
    protected void onPause() {
        resumed = false;
        QuayService.uiVisible = false;
        pausedAt = SystemClock.elapsedRealtime();
        ui.removeCallbacks(watchdog);
        ui.removeCallbacks(tabletIdle);
        inFront = false;
        if (web != null) web.onPause();
        super.onPause();
    }

    @Override
    protected void onDestroy() {
        ui.removeCallbacksAndMessages(null);
        if (volReceiver != null) { try { unregisterReceiver(volReceiver); } catch (Exception ignored) {} volReceiver = null; }
        if (netCallback != null) {
            try { ((ConnectivityManager) getSystemService(CONNECTIVITY_SERVICE)).unregisterNetworkCallback(netCallback); } catch (Exception ignored) {}
        }
        destroyWeb();
        super.onDestroy();
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        // Bàn phím hiện/ẩn làm cửa sổ mất rồi lấy lại focus: nếu ẩn thanh hệ thống ngay lúc đó thì
        // kết nối bàn phím với ô nhập bị ngắt (bấm ô tìm lần đầu gõ không ăn). Chờ bàn phím ổn định rồi mới ẩn.
        ui.removeCallbacks(hideBarsRun);
        if (hasFocus) ui.postDelayed(hideBarsRun, 500);
    }

    @Override
    public void onConfigurationChanged(Configuration newConfig) {
        super.onConfigurationChanged(newConfig);
        hideBars();
    }

    // ======================================================================
    // Màn hình chọn chế độ (lần đầu cài) — tự chọn sau 20 giây nếu không ai bấm
    // ======================================================================
    /** Lần đầu cài: TV/box → TV; màn hình rộng (cạnh ngắn ≥ 600dp) → máy tính bảng; điện thoại → Quầy (khách không cài APK) */
    private String guessMode() {
        if (looksLikeTv()) return "tv";
        int sw = getResources().getConfiguration().smallestScreenWidthDp;
        if (screenInches() >= 14) return "lon";    // 3.4: màn từ 14 inch gợi ý "màn lớn" (chỉ làm sáng nút, vẫn để người chọn)
        return sw >= 480 ? "tablet" : "quay";      // chỉ để GỢI Ý nút nào sáng sẵn trên màn chọn (máy 7 inch ~533–600dp trước đây bị đoán nhầm là quầy)
    }

    static String modeName(String m) { return "quay".equals(m) ? "Nhân viên quầy" : "tablet".equals(m) ? "Máy chọn bài" : "lon".equals(m) ? "Máy chọn bài màn lớn" : "TV"; }

    private double screenInches() {
        try {
            android.util.DisplayMetrics dm = new android.util.DisplayMetrics();
            getWindowManager().getDefaultDisplay().getRealMetrics(dm);
            if (dm.xdpi <= 0 || dm.ydpi <= 0) return 0;
            double x = dm.widthPixels / dm.xdpi, y = dm.heightPixels / dm.ydpi;
            return Math.sqrt(x * x + y * y);
        } catch (Throwable e) { return 0; }
    }

    private boolean looksLikeTv() {
        try {
            UiModeManager um = (UiModeManager) getSystemService(UI_MODE_SERVICE);
            if (um != null && um.getCurrentModeType() == Configuration.UI_MODE_TYPE_TELEVISION) return true;
        } catch (Exception ignored) {}
        PackageManager pm = getPackageManager();
        return pm.hasSystemFeature(PackageManager.FEATURE_LEANBACK)
                || !pm.hasSystemFeature(PackageManager.FEATURE_TOUCHSCREEN);
    }

    private void showChooser() {
        if (LITE) { showLiteChooser(); return; }
        final boolean tv = looksLikeTv();
        final String suggest = guessMode();                    // nút được gợi ý (sáng sẵn): không tự chọn thay người dùng
        ScrollView sv = new ScrollView(this);
        sv.setFillViewport(true);
        sv.setBackgroundColor(Color.rgb(16, 10, 34));
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setGravity(Gravity.CENTER);
        box.setPadding(dp(24), dp(24), dp(24), dp(24));
        sv.addView(box, new ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        TextView t = text("BMBPlayer", 30, Color.rgb(255, 210, 26), true);
        TextView s = text("Máy này dùng để làm gì?", 20, Color.WHITE, false);
        s.setPadding(0, dp(6), 0, dp(18));
        Button bTv = bigButton("📺  TV trong phòng\n(phát bài, hiện mã QR cho khách)");
        Button bTab = bigButton("🎤  Máy chọn bài (đặt trong phòng)\n(khách chọn bài + gọi phục vụ)");
        Button bLon = bigButton("🖥  Máy chọn bài MÀN LỚN (cố định trong phòng)\n(màn cảm ứng 15–24 inch: luôn sáng, tự mở khi bật máy)");
        Button bQuay = bigButton("👤  Nhân viên quầy\n(nhận đơn gọi lễ tân, có chuông báo)");
        TextView note = text("Chọn một lần. Đổi lại sau: bấm QUAY LẠI 3 lần liên tiếp (hoặc chạm 5 lần góc trên bên phải), chọn \"Đổi chế độ\".", 13, Color.rgb(140, 130, 170), false);
        note.setPadding(0, dp(18), 0, 0);

        box.addView(t); box.addView(s);
        if (tv) box.addView(bTv);
        box.addView(bTab); box.addView(bLon); box.addView(bQuay); box.addView(note);
        bTv.setOnClickListener(v -> chooseMode("tv"));
        bTab.setOnClickListener(v -> chooseMode("tablet"));
        bLon.setOnClickListener(v -> chooseMode("lon"));
        bQuay.setOnClickListener(v -> chooseMode("quay"));
        chooser = sv;
        root.addView(sv, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        (tv ? bTv : "quay".equals(suggest) ? bQuay : "lon".equals(suggest) ? bLon : bTab).requestFocus();
        chooserLeft = -1;                                      // không đếm ngược, không tự chọn
    }

    /** Lite 1.2.1: máy cảm ứng hỏi một lần: TV phát bài hay máy chọn bài. Đổi lại: menu nhân viên → Đổi chế độ. */
    private void showLiteChooser() {
        ScrollView sv = new ScrollView(this);
        sv.setFillViewport(true);
        sv.setBackgroundColor(Color.rgb(16, 10, 34));
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setGravity(Gravity.CENTER);
        box.setPadding(dp(24), dp(24), dp(24), dp(24));
        sv.addView(box, new ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        TextView t = text("BMBPlayer Lite", 30, Color.rgb(255, 210, 26), true);
        TextView s = text("Máy này dùng để làm gì?", 20, Color.WHITE, false);
        s.setPadding(0, dp(6), 0, dp(18));
        Button bTab = bigButton("🎤  Máy chọn bài (máy tính bảng trong phòng)\n(khách chọn bài, điều khiển TV)");
        Button bTv = bigButton("📺  TV trong phòng\n(phát bài, hiện mã QR cho khách)");
        TextView note = text("Cả hai đều nhập mã kích hoạt 8 số của phòng (file Excel chi nhánh). Chọn nhầm: bấm QUAY LẠI 3 lần liên tiếp, chọn \"Đổi chế độ\".", 13, Color.rgb(140, 130, 170), false);
        note.setPadding(0, dp(18), 0, 0);
        box.addView(t); box.addView(s); box.addView(bTab); box.addView(bTv); box.addView(note);
        bTab.setOnClickListener(v -> chooseMode("tablet"));
        bTv.setOnClickListener(v -> chooseMode("tv"));
        chooser = sv;
        root.addView(sv, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        bTab.requestFocus();
        chooserLeft = -1;
    }

    private void chooseMode(String m) {
        mode = m;
        prefs.edit().putString(K_MODE, m).apply();
        if (LITE) prefs.edit().putString(K_LITE_MODE, m).apply();
        applyScreenPolicy();
        if (chooser != null) { root.removeView(chooser); chooser = null; }
        start();
    }

    // ======================================================================
    // WebView
    // ======================================================================
    private void start() {
        if (web == null && !createWeb()) return;
        applyUserAgent();
        loadHome();
        ui.postDelayed(this::checkWebViewVersion, 1500);
        if (!LITE) ui.postDelayed(this::maybeAskAutostart, 4000);   // Lite: không giành TV khi bật máy
        ui.postDelayed(() -> trimDiskCache(false), 60_000);
    }

    /** Lite 1.2: chế độ đã chọn tay trong menu (K_LITE_MODE) thắng; chưa chọn thì tự đoán (không dùng K_MODE vì Lite 1.1 luôn ghi "tv") */
    private static final String K_LITE_MODE = "lite_mode";
    private String liteMode() {
        String m = prefs.getString(K_LITE_MODE, "");
        if ("tv".equals(m) || "tablet".equals(m)) return m;
        if (looksLikeTv()) return "tv";
        return "";                                             // máy cảm ứng (điện thoại, máy tính bảng, giả lập…): hỏi nhân viên
    }
    private String home() { if (LITE) return "tablet".equals(mode) ? URL_TABLET : URL_TV + "?lite=1"; return "quay".equals(mode) ? URL_QUAY : "tablet".equals(mode) ? URL_TABLET : "lon".equals(mode) ? URL_TABLET + "?lon=1" : URL_TV; }

    private void loadHome() {
        if (web == null) { if (!createWeb()) return; applyUserAgent(); }
        loadFailed = false;
        String u = giaoUrl != null ? giaoUrl : home();
        if (giaoUrl != null) { giaoUrl = null; ui.postDelayed(this::hoiGoLite, 25_000); }
        web.loadUrl(u);
    }

    private boolean createWeb() {
        try {
            web = new WebView(this);
        } catch (Exception e) {
            // Máy đang cập nhật / thiếu "Android System WebView"
            web = null;
            showOffline("Máy chưa sẵn sàng trình hiển thị web (Android System WebView).\nĐang thử lại…");
            ui.postDelayed(() -> { if (web == null && createWeb()) { applyUserAgent(); loadHome(); } }, 10000);
            return false;
        }
        webBornAt = lastPong = SystemClock.elapsedRealtime();
        unrespSince = 0;
        if (Build.VERSION.SDK_INT >= 29) watchRenderer(web);
        web.setBackgroundColor(Color.BLACK);
        web.setKeepScreenOn("tv".equals(mode) || "lon".equals(mode));
        web.setFocusable(true);
        web.setFocusableInTouchMode(true);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);                       // TV nhớ phòng đã gán, máy tính bảng nhớ phòng
        s.setDatabaseEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);       // phát có tiếng không cần chạm
        s.setLoadWithOverviewMode(true);
        s.setUseWideViewPort(true);
        s.setTextZoom(100);                                 // không phóng chữ theo cỡ chữ hệ thống
        s.setSupportZoom(false);
        s.setBuiltInZoomControls(false);
        s.setSupportMultipleWindows(false);
        s.setJavaScriptCanOpenWindowsAutomatically(false);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setCacheMode(WebSettings.LOAD_DEFAULT);
        // 2.9: cho trang https tải video từ NAS của quán qua http://<IP-LAN>. Chỉ http tới địa chỉ mạng nội bộ mới qua được (xem Client.shouldInterceptRequest + lanHost);
        // http ra Internet vẫn bị chặn. Quán không dùng NAS thì không có yêu cầu http nào nên không có gì đổi.
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
        CookieManager cm = CookieManager.getInstance();
        cm.setAcceptCookie(true);
        cm.setAcceptThirdPartyCookies(web, true);           // khung YouTube cần cookie bên thứ ba
        try {
            int wv = webViewMajor();
            compat = wv >= COMPAT_MIN && wv < MIN_WEBVIEW;
            if (compat && compatJs == null) compatJs = readAsset(COMPAT_ASSET);
            if (compatJs == null) compat = false;
        } catch (Exception e) { compat = false; }
        web.setWebViewClient(new Client());
        web.setWebChromeClient(new Chrome());
        web.addJavascriptInterface(new NativeBridge(), "BMBNative");   // trang TV đọc/đặt âm lượng hệ thống
        root.addView(web, 0, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        web.requestFocus();
        return true;
    }

    private void applyUserAgent() {
        if (web == null) return;
        WebSettings s = web.getSettings();
        String ua = s.getUserAgentString();
        int i = ua.indexOf(" BMBPlayerApp/");
        if (i >= 0) ua = ua.substring(0, i);
        // 3.4: máy màn lớn vẫn là "máy tính bảng của phòng" với máy chủ và trang (gán phòng, vé tìm bài) → giữ "(tablet)", thêm " lon"
        // Lite: giữ "BMBPlayerApp/<ver> (tv)" để trang và máy chủ nhận như app TV, thêm " BMBPlayerLite/<ver>" để trang vào màn kích hoạt Lite
        s.setUserAgentString(ua + " BMBPlayerApp/" + versionName() + ("lon".equals(mode) ? " (tablet) lon" : " (" + mode + ")") + (LITE ? " BMBPlayerLite/" + versionName() : ""));
    }

    private void destroyWeb() {
        if (web == null) return;
        try {
            root.removeView(web);
            web.stopLoading();
            web.setWebChromeClient(null);
            web.destroy();
        } catch (Exception ignored) {}
        web = null;
    }

    /** 2.9: địa chỉ mạng nội bộ (NAS của quán): localhost, tên một nhãn (nas), *.local / *.lan, IPv4 10.x / 172.16–31.x / 192.168.x / 169.254.x / 127.x, IPv6 ::1 / fc00::/7 / fe80::/10.
     *  Không tra DNS (so chữ thuần) để không bị lừa bằng tên miền công cộng trỏ về IP riêng. */
    static boolean lanHost(String h) {
        if (h == null || h.isEmpty()) return false;
        h = h.toLowerCase(java.util.Locale.ROOT);
        if (h.startsWith("[") && h.endsWith("]")) h = h.substring(1, h.length() - 1);
        if (h.indexOf(':') >= 0) {                                   // IPv6
            return h.equals("::1") || h.startsWith("fc") || h.startsWith("fd") || h.startsWith("fe8") || h.startsWith("fe9") || h.startsWith("fea") || h.startsWith("feb");
        }
        if (h.equals("localhost") || h.endsWith(".local") || h.endsWith(".lan")) return true;
        if (h.indexOf('.') < 0) return true;                         // tên một nhãn như "nas"
        String[] p = h.split("\\.", -1);
        if (p.length != 4) return false;
        int[] v = new int[4];
        for (int i = 0; i < 4; i++) {
            if (p[i].isEmpty() || p[i].length() > 3) return false;
            for (int k = 0; k < p[i].length(); k++) if (p[i].charAt(k) < '0' || p[i].charAt(k) > '9') return false;
            v[i] = Integer.parseInt(p[i]);
            if (v[i] > 255) return false;
        }
        int a = v[0], b = v[1];
        return a == 10 || a == 127 || (a == 192 && b == 168) || (a == 172 && b >= 16 && b <= 31) || (a == 169 && b == 254);
    }

    private static boolean allowed(Uri u) {
        if (u == null) return false;
        String h = u.getHost();
        return "https".equals(u.getScheme()) && h != null && (h.equals("bmb.id.vn") || h.endsWith(".bmb.id.vn") || h.equals("vmh.io.vn") || h.endsWith(".vmh.io.vn") || h.equals("boommusicbox.vn") || h.endsWith(".boommusicbox.vn"));
    }

    /** Nút "Kết nối Telegram" ở quầy (quay.html) là liên kết t.me/<bot>?start=<mã> mở tab mới: WebView không tự mở được → mở bằng app Telegram (hoặc trình duyệt nếu chưa cài).
     *  Chỉ nhận đúng liên kết Telegram, chỉ khi đang ở trang quầy/quản trị của hệ thống mình, và phải do người dùng bấm. */
    private void openTelegram(Uri u, boolean gesture) {
        try {
            if (u == null || !gesture || !adminPageNow()) return;
            String sc = u.getScheme(), h = u.getHost();
            boolean ok = ("https".equals(sc) && h != null && (h.equals("t.me") || h.equals("telegram.me")))
                    || ("tg".equals(sc));
            if (!ok) return;
            Intent i = new Intent(Intent.ACTION_VIEW, u).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            try { startActivity(i); } catch (Exception e) { toast("Không mở được Telegram. Hãy cài Telegram rồi thử lại."); }
        } catch (Exception ignored) {}
    }

    private String readAsset(String name) {
        InputStream in = null;
        try {
            in = getAssets().open(name);
            ByteArrayOutputStream bo = new ByteArrayOutputStream();
            byte[] buf = new byte[8192]; int n;
            while ((n = in.read(buf)) > 0) bo.write(buf, 0, n);
            return new String(bo.toByteArray(), "UTF-8");
        } catch (Exception e) {
            return null;
        } finally {
            try { if (in != null) in.close(); } catch (Exception ignored) {}
        }
    }

    /** 3.0 (WebView cũ): tải trang HTML của bmb.id.vn bằng HttpURLConnection, chèn &lt;script&gt; tương thích ngay sau &lt;head&gt;.
     *  Chạy ở luồng nền (shouldInterceptRequest). Không phải HTML / lỗi → trả null để WebView tự tải như thường. */
    private WebResourceResponse fetchWithCompat(String url, Map<String, String> reqHeaders) {
        HttpURLConnection c = null;
        try {
            c = (HttpURLConnection) new URL(url).openConnection();
            c.setInstanceFollowRedirects(true);
            c.setConnectTimeout(15_000);
            c.setReadTimeout(20_000);
            if (reqHeaders != null) for (Map.Entry<String, String> e : reqHeaders.entrySet()) {
                String k = e.getKey();
                if (k == null || e.getValue() == null) continue;
                String kl = k.toLowerCase(Locale.ROOT);
                if (kl.equals("accept-encoding") || kl.equals("cookie") || kl.equals("range")
                        || kl.equals("if-none-match") || kl.equals("if-modified-since")) continue;   // luôn lấy bản đầy đủ (200) để chèn được
                c.setRequestProperty(k, e.getValue());
            }
            CookieManager cm = CookieManager.getInstance();
            String ck = cm.getCookie(url);
            if (ck != null && !ck.isEmpty()) c.setRequestProperty("Cookie", ck);
            int code = c.getResponseCode();
            Map<String, List<String>> hf = c.getHeaderFields();
            if (hf != null) {
                for (Map.Entry<String, List<String>> e : hf.entrySet()) {
                    if (e.getKey() == null || !"set-cookie".equalsIgnoreCase(e.getKey()) || e.getValue() == null) continue;
                    for (String v : e.getValue()) cm.setCookie(url, v);
                }
            }
            String ct = c.getContentType();
            if (code != 200 || ct == null || !ct.toLowerCase(Locale.ROOT).contains("text/html")) return null;
            String cs = "UTF-8";
            Matcher mc = Pattern.compile("charset=([\\w-]+)", Pattern.CASE_INSENSITIVE).matcher(ct);
            if (mc.find()) cs = mc.group(1);
            InputStream in = c.getInputStream();
            ByteArrayOutputStream bo = new ByteArrayOutputStream();
            byte[] buf = new byte[16384]; int n;
            while ((n = in.read(buf)) > 0) bo.write(buf, 0, n);
            in.close();
            String html = new String(bo.toByteArray(), cs);
            String tag = "<script>/*bmb-compat*/" + compatJs + "\n</script>";
            Matcher mh = Pattern.compile("<head[^>]*>", Pattern.CASE_INSENSITIVE).matcher(html);
            html = mh.find() ? html.substring(0, mh.end()) + tag + html.substring(mh.end()) : tag + html;
            Map<String, String> out = new HashMap<>();
            if (hf != null) for (Map.Entry<String, List<String>> e : hf.entrySet()) {
                String k = e.getKey();
                if (k == null || e.getValue() == null || e.getValue().isEmpty()) continue;
                String kl = k.toLowerCase(Locale.ROOT);
                if (kl.equals("content-length") || kl.equals("content-encoding") || kl.equals("transfer-encoding")
                        || kl.equals("set-cookie") || kl.equals("content-type") || kl.equals("connection")) continue;
                out.put(k, e.getValue().get(e.getValue().size() - 1));
            }
            String reason = c.getResponseMessage();
            if (reason == null || reason.trim().isEmpty()) reason = "OK";
            return new WebResourceResponse("text/html", "UTF-8", code, reason, out, new ByteArrayInputStream(html.getBytes("UTF-8")));
        } catch (Exception e) {
            return null;
        } finally {
            try { if (c != null) c.disconnect(); } catch (Exception ignored) {}
        }
    }

    /** 3.1: BMBPlayer có đăng ký làm "màn hình chính" qua activity-alias HomeAlias; app tự bật/tắt được, không cần màn hình cài đặt của hệ thống (Redmi không có). */
    private static final String HOME_ALIAS = "vn.boommusicbox.bmbplayer.HomeAlias";

    private boolean homeAliasOn() {
        try {
            int st = getPackageManager().getComponentEnabledSetting(new ComponentName(getPackageName(), HOME_ALIAS));
            return st == PackageManager.COMPONENT_ENABLED_STATE_DEFAULT || st == PackageManager.COMPONENT_ENABLED_STATE_ENABLED;
        } catch (Exception e) { return true; }
    }

    private void setHomeAlias(boolean on) {
        try {
            getPackageManager().setComponentEnabledSetting(new ComponentName(getPackageName(), HOME_ALIAS),
                    on ? PackageManager.COMPONENT_ENABLED_STATE_ENABLED : PackageManager.COMPONENT_ENABLED_STATE_DISABLED,
                    PackageManager.DONT_KILL_APP);
        } catch (Exception ignored) {}
    }

    /** Gói của một launcher khác (không phải BMBPlayer, không phải hộp chọn/ngoại lệ của hệ thống); null nếu máy không có. */
    private String otherHome() {
        try {
            List<ResolveInfo> homes = getPackageManager().queryIntentActivities(new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME), 0);
            if (homes != null) for (ResolveInfo ri : homes) {
                if (ri.activityInfo == null) continue;
                String pk = ri.activityInfo.packageName;
                if (getPackageName().equals(pk) || "android".equals(pk) || "com.android.settings".equals(pk) || pk.contains("fallbackhome")) continue;
                return pk;
            }
        } catch (Exception ignored) {}
        return null;
    }

    /** 3.1: bỏ BMBPlayer khỏi danh sách màn hình chính (để launcher của TV, vd Cao Thiên Phát, tự lên khi bật máy). Từ chối nếu máy không còn launcher nào khác (tránh kẹt màn đen). */
    private void releaseHome() {
        final String other = otherHome();
        if (other == null) {
            toast("Máy không có launcher nào khác nên giữ nguyên, tránh kẹt màn đen khi bật máy.");
            return;
        }
        setHomeAlias(false);
        try { getPackageManager().clearPackagePreferredActivities(getPackageName()); } catch (Exception ignored) {}
        toast("Đã bỏ BMBPlayer khỏi màn hình chính. Nếu máy hỏi chọn launcher, chọn launcher của TV → Luôn luôn.");
        try {
            Intent i = new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME).setPackage(other).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(i);
        } catch (Exception e) {
            try {
                Intent i = getPackageManager().getLaunchIntentForPackage(other);
                if (i != null) startActivity(i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            } catch (Exception ignored) {}
        }
    }

    private boolean canResolve(Intent i) {
        // Có ít nhất một ứng dụng thật nhận Intent này (bỏ qua bảng chọn của hệ thống "android" — chính là màn "No apps can perform this action")
        try {
            List<ResolveInfo> l = getPackageManager().queryIntentActivities(i, 0);
            if (l != null) for (ResolveInfo ri : l) if (ri.activityInfo != null && ri.activityInfo.enabled && !"android".equals(ri.activityInfo.packageName)) return true;
        } catch (Exception ignored) {}
        return false;
    }

    private class Client extends WebViewClient {
        /** 2.9: http chỉ được tới mạng nội bộ (NAS của quán). http ra ngoài → 403 rỗng, như trước khi có NAS. */
        @Override
        public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest req) {
            try {
                Uri u = req.getUrl();
                if (u != null && "http".equalsIgnoreCase(u.getScheme()) && !lanHost(u.getHost())) {
                    return new WebResourceResponse("text/plain", "utf-8", 403, "Blocked", null, new java.io.ByteArrayInputStream(new byte[0]));
                }
                // 3.0: WebView cũ → tự tải trang chính của hệ thống mình và chèn lớp tương thích vào đầu <head>
                if (compat && req.isForMainFrame() && "GET".equalsIgnoreCase(req.getMethod()) && allowed(u)) {
                    WebResourceResponse r = fetchWithCompat(u.toString(), req.getRequestHeaders());
                    if (r != null) return r;
                }
            } catch (Exception ignored) {}
            return null;
        }

        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
            if (!req.isForMainFrame()) return false;
            if (allowed(req.getUrl())) return false;
            openTelegram(req.getUrl(), req.hasGesture());   // chỉ liên kết Telegram (nút Kết nối Telegram ở quầy) mới được mở ra ngoài
            return true;                                    // còn lại vẫn chặn (vd bấm logo YouTube)
        }

        @SuppressWarnings("deprecation")
        @Override
        public boolean shouldOverrideUrlLoading(WebView view, String url) {
            Uri u = Uri.parse(url);
            if (allowed(u)) return false;
            openTelegram(u, true);
            return true;
        }

        @Override
        public void onPageStarted(WebView view, String url, Bitmap favicon) {
            loadFailed = false;
        }

        @Override
        public void onPageFinished(WebView view, String url) {
            if (!loadFailed) hideOffline();
            updateUiVisible();
        }

        @Override
        public void onReceivedError(WebView view, WebResourceRequest req, WebResourceError err) {
            if (Build.VERSION.SDK_INT >= 23 && req.isForMainFrame()) {
                failed("Lỗi mạng: " + err.getDescription());
            }
        }

        @SuppressWarnings("deprecation")
        @Override
        public void onReceivedError(WebView view, int code, String description, String failingUrl) {
            if (Build.VERSION.SDK_INT < 23) failed("Lỗi mạng: " + description);
        }

        @Override
        public void onReceivedHttpError(WebView view, WebResourceRequest req, WebResourceResponse resp) {
            if (req.isForMainFrame() && resp.getStatusCode() >= 400) failed("Máy chủ trả lỗi " + resp.getStatusCode());
        }

        @Override
        public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
            // Trình hiển thị bị hệ thống tắt (thường do thiếu RAM): dựng lại, không để app văng
            if (view == web) {
                long now = SystemClock.elapsedRealtime();
                if (now - goneWindow > 120_000L) { goneWindow = now; goneCount = 0; }
                goneCount++;
                if (!selfKill) record("n_gone", detail != null && detail.didCrash() ? "trình hiển thị lỗi" : "trình hiển thị bị tắt (thiếu RAM)");
                if (!selfKill && detail != null && detail.didCrash()) loadWhy = "rcrash";   // 3.2: lỗi của trình hiển thị (khác với bị tắt vì thiếu RAM)
                selfKill = false;
                destroyWeb();
                boolean storm = goneCount > 3;                       // hỏng liên tục: nghỉ 30 giây, tránh vòng lặp
                if (storm) showOffline("Trình hiển thị lỗi nhiều lần, thử lại sau 30 giây…");
                ui.postDelayed(() -> { if (web == null && createWeb()) { applyUserAgent(); loadHome(); } }, storm ? 30_000 : 800);
            }
            return true;
        }
    }

    private class Chrome extends WebChromeClient {
        @Override
        public void onPermissionRequest(final PermissionRequest request) {
            // Chỉ cho trang của mình dùng camera (quét mã QR trên TV để gán máy tính bảng)
            boolean wantsCamera = false;
            for (String r : request.getResources()) if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(r)) wantsCamera = true;
            if (!wantsCamera || !allowed(request.getOrigin())) { request.deny(); return; }
            if (Build.VERSION.SDK_INT >= 23 && checkSelfPermission(Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
                if (pendingPermission != null) pendingPermission.deny();
                pendingPermission = request;
                requestPermissions(new String[]{Manifest.permission.CAMERA}, REQ_CAMERA);
                return;
            }
            request.grant(new String[]{PermissionRequest.RESOURCE_VIDEO_CAPTURE});
        }

        @Override
        public Bitmap getDefaultVideoPoster() {
            // Bỏ biểu tượng "play" xám mặc định của WebView trước khi video chạy
            Bitmap b = Bitmap.createBitmap(1, 1, Bitmap.Config.ARGB_8888);
            b.eraseColor(Color.TRANSPARENT);
            return b;
        }
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        if (requestCode == REQ_NOTIF) { QuayService.fireChange(); return; }
        if (requestCode != REQ_CAMERA || pendingPermission == null) return;
        boolean ok = grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED;
        if (ok) pendingPermission.grant(new String[]{PermissionRequest.RESOURCE_VIDEO_CAPTURE});
        else pendingPermission.deny();
        pendingPermission = null;
    }

    // ======================================================================
    // Mất mạng / lỗi tải trang
    // ======================================================================
    private void failed(String why) {
        loadFailed = true;
        showOffline(why);
        ui.removeCallbacks(retry);
        ui.postDelayed(retry, 5000);
    }

    private void showOffline(String detail) {
        if (offline == null) {
            LinearLayout box = new LinearLayout(this);
            box.setOrientation(LinearLayout.VERTICAL);
            box.setGravity(Gravity.CENTER);
            box.setBackgroundColor(Color.rgb(16, 10, 34));
            box.setPadding(dp(24), dp(24), dp(24), dp(24));
            box.addView(text(APP, 28, Color.rgb(255, 210, 26), true));
            TextView m = text("Đang chờ mạng…\nMáy sẽ tự mở lại khi có Internet.", 20, Color.WHITE, false);
            m.setPadding(0, dp(12), 0, dp(10));
            box.addView(m);
            offlineDetail = text("", 14, Color.rgb(170, 160, 200), false);
            box.addView(offlineDetail);
            Button b = bigButton("Thử lại ngay");
            b.setOnClickListener(v -> loadHome());
            LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
            lp.topMargin = dp(18);
            box.addView(b, lp);
            offline = box;
            root.addView(box, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        }
        offlineDetail.setText(detail == null ? "" : detail);
        offline.setVisibility(View.VISIBLE);
        offline.bringToFront();
    }

    private void hideOffline() {
        ui.removeCallbacks(retry);
        if (offline != null) offline.setVisibility(View.GONE);
        if (web != null) web.requestFocus();
    }

    @SuppressWarnings("deprecation")
    private boolean isOnline() {
        try {
            ConnectivityManager cm = (ConnectivityManager) getSystemService(CONNECTIVITY_SERVICE);
            if (Build.VERSION.SDK_INT >= 23) {
                Network n = cm.getActiveNetwork();
                if (n == null) return false;
                NetworkCapabilities c = cm.getNetworkCapabilities(n);
                return c != null && c.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET);
            }
            NetworkInfo ni = cm.getActiveNetworkInfo();
            return ni != null && ni.isConnected();
        } catch (Exception e) {
            return true;
        }
    }

    private void listenNetwork() {
        try {
            ConnectivityManager cm = (ConnectivityManager) getSystemService(CONNECTIVITY_SERVICE);
            netCallback = new ConnectivityManager.NetworkCallback() {
                @Override public void onAvailable(Network network) {
                    ui.postDelayed(() -> {
                        if (offline != null && offline.getVisibility() == View.VISIBLE) loadHome();
                    }, 1500);
                }
            };
            cm.registerNetworkCallback(new NetworkRequest.Builder().addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET).build(), netCallback);
        } catch (Exception ignored) {
            netCallback = null;
        }
    }

    // ======================================================================
    // Phím / chạm mở menu ẩn
    // ======================================================================
    @Override
    public boolean dispatchKeyEvent(KeyEvent e) {
        if ("tablet".equals(mode) && e.getAction() == KeyEvent.ACTION_DOWN) applyScreenPolicy();
        if (chooser != null && e.getAction() == KeyEvent.ACTION_DOWN) chooserLeft = -1;   // có người bấm: thôi tự chọn
        int k = e.getKeyCode();
        if (k == KeyEvent.KEYCODE_MENU || k == KeyEvent.KEYCODE_SETTINGS) {
            if (e.getAction() == KeyEvent.ACTION_UP) showMenu();
            return true;
        }
        if (k == KeyEvent.KEYCODE_BACK) {
            if (e.getAction() == KeyEvent.ACTION_UP && !e.isCanceled()) onBackKey();
            return true;                                    // không bao giờ thoát app bằng nút Quay lại
        }
        return super.dispatchKeyEvent(e);
    }

    private void onBackKey() {
        if ("lon".equals(mode) && chooser == null) return;   // 3.4: máy màn lớn để khách bấm cả buổi — vuốt mép / Quay lại không làm gì, không mở menu
        long now = System.currentTimeMillis();
        if (now - lastBack > 2500) backCount = 0;
        lastBack = now;
        backCount++;
        if (backCount >= 3) { backCount = 0; showMenu(); return; }
        if (backCount == 1 && !"tv".equals(mode) && web != null && web.canGoBack() && chooser == null) { web.goBack(); return; }
        if (backCount == 2) Toast.makeText(this, "Bấm Quay lại thêm 1 lần để mở menu " + APP, Toast.LENGTH_SHORT).show();
    }

    @Override
    public boolean dispatchTouchEvent(MotionEvent ev) {
        if ("tablet".equals(mode) && ev.getActionMasked() == MotionEvent.ACTION_DOWN) applyScreenPolicy();
        if ("lon".equals(mode) && chooser == null) { lonCorner(ev); return super.dispatchTouchEvent(ev); }
        if (ev.getActionMasked() == MotionEvent.ACTION_DOWN) {
            if (chooser != null) chooserLeft = -1;
            int corner = dp(72);
            if (ev.getX() > root.getWidth() - corner && ev.getY() < corner) {
                long now = System.currentTimeMillis();
                if (now - lastCorner > 3000) cornerCount = 0;
                lastCorner = now;
                if (++cornerCount >= 5) { cornerCount = 0; showMenu(); }
            }
        }
        return super.dispatchTouchEvent(ev);
    }

    /** 3.4 máy màn lớn: khách chạm liên tục vào góc (ảnh bìa bài hát) không được mở nhầm menu.
     *  Cách mở: GIỮ ngón tay ≥3 giây ở góc trên bên phải, thả ra → trong 10 giây chạm thêm 5 lần vào góc đó → hỏi mã PIN. */
    private long lonDownAt = 0, lonArmedUntil = 0;
    private void lonCorner(MotionEvent ev) {
        int a = ev.getActionMasked(), corner = dp(90);
        boolean in = root != null && ev.getX() > root.getWidth() - corner && ev.getY() < corner;
        long now = SystemClock.elapsedRealtime();
        if (a == MotionEvent.ACTION_DOWN) {
            if (!in) { lonDownAt = 0; return; }
            if (now < lonArmedUntil) {
                if (++cornerCount >= 5) { cornerCount = 0; lonArmedUntil = 0; showMenu(); }
                lonDownAt = 0;
            } else lonDownAt = now;
        } else if (a == MotionEvent.ACTION_UP) {
            if (lonDownAt > 0 && in && now - lonDownAt >= 3000) {
                lonArmedUntil = now + 10_000; cornerCount = 0;
                toast("Chạm thêm 5 lần vào góc này để mở menu nhân viên");
            }
            lonDownAt = 0;
        } else if (a == MotionEvent.ACTION_CANCEL || ev.getPointerCount() > 1) lonDownAt = 0;
    }

    /** 3.4: mã PIN nhân viên. Quầy đặt theo chi nhánh; trang (remote.html) nhận "<chi nhánh>:<sha256>" trong tin phòng và gửi xuống qua BMBNative.setKioskPin.
     *  Lưu trong máy nên mất mạng vẫn kiểm được (để còn vào Cài đặt Wi-Fi). Chưa đặt mã → mở menu như cũ. */
    private int pinWrong = 0;
    private long pinLockUntil = 0;
    static String sha256Hex(String t) {
        try {
            byte[] h = java.security.MessageDigest.getInstance("SHA-256").digest(t.getBytes("UTF-8"));
            StringBuilder b = new StringBuilder();
            for (byte x : h) b.append(String.format("%02x", x & 0xff));
            return b.toString();
        } catch (Exception e) { return ""; }
    }
    private void showMenu() {
        String kp = "lon".equals(mode) ? prefs.getString(K_KPIN, "") : "";
        int c = kp.lastIndexOf(':');
        if (c <= 0) { showMenuNow(); return; }
        if (openDialog != null && openDialog.isShowing()) return;
        final String cn = kp.substring(0, c), want = kp.substring(c + 1);
        long now = SystemClock.elapsedRealtime();
        if (now < pinLockUntil) { toast("Nhập sai nhiều lần. Thử lại sau " + ((pinLockUntil - now) / 1000 + 1) + " giây."); return; }
        final android.widget.EditText in = new android.widget.EditText(this);
        in.setInputType(android.text.InputType.TYPE_CLASS_NUMBER | android.text.InputType.TYPE_NUMBER_VARIATION_PASSWORD);
        in.setHint("Mã PIN nhân viên");
        in.setTextSize(24);
        in.setGravity(Gravity.CENTER);
        in.setShowSoftInputOnFocus(false);   // 3.5.1: máy màn lớn không có bàn phím cứng, bàn phím hệ thống cũng hay không hiện → dùng bàn phím số ngay trong hộp (bàn phím cứng, nếu có, vẫn gõ được)
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setPadding(dp(20), dp(4), dp(20), dp(4));
        box.addView(in);
        String[][] keys = {{"1", "2", "3"}, {"4", "5", "6"}, {"7", "8", "9"}, {"⌫", "0", "Xoá"}};
        for (String[] row : keys) {
            LinearLayout r = new LinearLayout(this);
            r.setOrientation(LinearLayout.HORIZONTAL);
            for (String k : row) {
                Button b = new Button(this);
                b.setText(k);
                b.setTextSize(26);
                b.setAllCaps(false);
                b.setOnClickListener(v -> {
                    android.text.Editable e = in.getText();
                    if ("⌫".equals(k)) { if (e.length() > 0) e.delete(e.length() - 1, e.length()); }
                    else if ("Xoá".equals(k)) e.clear();
                    else if (e.length() < 8) e.append(k);
                });
                r.addView(b, new LinearLayout.LayoutParams(0, dp(64), 1f));
            }
            box.addView(r, new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT));
        }
        ScrollView sv = new ScrollView(this);
        sv.addView(box);
        openDialog = new AlertDialog.Builder(this, android.R.style.Theme_Material_Dialog_Alert)
                .setTitle("Menu nhân viên")
                .setMessage("Nhập mã PIN (mặc định 2024; quản lý đổi ở quầy: Cài đặt → Chi nhánh).")
                .setView(sv)
                .setPositiveButton("Mở", (d, w) -> {
                    String pin = in.getText().toString().trim();
                    if (!pin.isEmpty() && want.equalsIgnoreCase(sha256Hex("bmbk|" + cn + "|" + pin))) { pinWrong = 0; ui.post(this::showMenuNow); }
                    else if (++pinWrong >= 5) { pinWrong = 0; pinLockUntil = SystemClock.elapsedRealtime() + 60_000; toast("Sai mã PIN 5 lần. Khoá 1 phút."); }
                    else toast("Sai mã PIN");
                })
                .setNegativeButton("Đóng", null)
                .create();
        openDialog.setOnDismissListener(d -> hideBars());
        openDialog.show();
        in.requestFocus();
    }

    // ======================================================================
    // Menu nhân viên
    // ======================================================================
    private void showMenuNow() {
        if (openDialog != null && openDialog.isShowing()) return;
        final List<String> labels = new ArrayList<>();
        final List<Runnable> acts = new ArrayList<>();
        if (LITE) { liteMenu(labels, acts); showMenuList(labels, acts); return; }
        labels.add("⟳  Tải lại trang"); acts.add(this::loadHome);
        labels.add("⬆  Kiểm tra bản cập nhật"); acts.add(() -> checkUpdate(true));
        labels.add("⇄  Đổi chế độ (đang: " + modeName(mode) + ")"); acts.add(this::showModeMenu);
        labels.add("▦  Mở ứng dụng khác…"); acts.add(this::showApps);
        labels.add("📶  Cài đặt Wi-Fi"); acts.add(() -> openSettings(Settings.ACTION_WIFI_SETTINGS));
        labels.add("⚙  Cài đặt Android"); acts.add(() -> openSettings(Settings.ACTION_SETTINGS));
        if (canResolve(new Intent(Settings.ACTION_HOME_SETTINGS))) {
            labels.add("⌂  Chọn ứng dụng màn hình chính (Home)"); acts.add(() -> openSettings(Settings.ACTION_HOME_SETTINGS));
        }
        if (homeAliasOn()) {
            labels.add("↩  Không làm màn hình chính (để launcher của TV)");
            acts.add(() -> confirm("Bỏ BMBPlayer khỏi màn hình chính?", "Khi bật máy sẽ lên launcher của TV (vd Cao Thiên Phát) thay vì BMBPlayer. Muốn bật lại: menu này → \"Làm BMBPlayer thành màn hình chính\".", this::releaseHome));
        } else {
            labels.add("⌂  Làm BMBPlayer thành màn hình chính");
            acts.add(() -> { setHomeAlias(true); toast("Đã bật: BMBPlayer có thể làm màn hình chính"); });
        }
        if (Build.VERSION.SDK_INT >= 23 && !Settings.canDrawOverlays(this)) {
            labels.add("▶  Cho phép tự mở khi bật máy"); acts.add(this::openOverlaySettings);
        }
        final boolean auto = prefs.getBoolean(K_AUTOSTART, true);
        labels.add(auto ? "☑  Tự mở khi bật máy: BẬT (bấm để tắt)" : "☐  Tự mở khi bật máy: TẮT (bấm để bật)");
        acts.add(() -> { prefs.edit().putBoolean(K_AUTOSTART, !auto).apply(); toast(auto ? "Đã tắt tự mở khi bật máy" : "Đã bật tự mở khi bật máy"); });
        labels.add("🧹  Dọn bộ nhớ đệm (giữ phòng đã gán)"); acts.add(() -> trimDiskCache(true));
        labels.add("ℹ  Tự phục hồi: " + statsLine()); acts.add(() -> {});
        labels.add("🗑  Xoá dữ liệu trang (gán lại phòng)");
        acts.add(() -> confirm("Xoá dữ liệu trang?", "Máy sẽ quên phòng đã gán, phải gán lại ở quầy (tab TV & phòng).", this::clearData));
        labels.add("✕  Thoát BMBPlayer"); acts.add(() -> { if (Build.VERSION.SDK_INT >= 21) finishAndRemoveTask(); else finish(); });

        showMenuList(labels, acts);
    }

    /** Lite: menu gọn cho nhân viên chi nhánh. Không có đổi chế độ, màn hình chính, tự mở khi bật máy (Lite không giành TV của karaBox). */
    private void liteMenu(List<String> labels, List<Runnable> acts) {
        if (nangTok != null) { labels.add("⬆  Cài BMBPlayer bản đầy đủ (chi nhánh đã lên Chính)"); acts.add(() -> nangHoi(true)); }
        final boolean tb = "tablet".equals(mode);
        if (!tb) {
            labels.add("🔄  Lượt khách mới (đổi mã QR, khách cũ ra)");
            acts.add(() -> confirm("Sang lượt khách mới?", "Mã QR trên TV đổi, điện thoại của khách trước bị ngắt, hàng chờ bài bị xoá. Dùng khi khách cũ đã về.", this::liteLuotMoi));
        }
        labels.add("⟳  Tải lại trang"); acts.add(this::loadHome);
        labels.add("↩  Về karaBox / mở ứng dụng khác…"); acts.add(this::showApps);
        labels.add("⬆  Kiểm tra bản cập nhật"); acts.add(() -> checkUpdate(true));
        labels.add("📶  Cài đặt Wi-Fi"); acts.add(() -> openSettings(Settings.ACTION_WIFI_SETTINGS));
        labels.add("⚙  Cài đặt Android"); acts.add(() -> openSettings(Settings.ACTION_SETTINGS));
        labels.add("🧹  Dọn bộ nhớ đệm (giữ mã kích hoạt)"); acts.add(() -> trimDiskCache(true));
        labels.add("🗑  Xoá kích hoạt (nhập lại mã 8 số)");
        acts.add(() -> confirm(tb ? "Xoá kích hoạt của máy tính bảng này?" : "Xoá kích hoạt của TV này?", (tb ? "Máy" : "TV") + " sẽ quên phòng, phải nhập lại mã kích hoạt 8 số của phòng (trong file Excel chi nhánh được gửi).", this::clearData));
        labels.add("⇄  Đổi chế độ (đang: " + (tb ? "Máy chọn bài" : "TV") + ")");
        acts.add(() -> confirm("Chuyển sang " + (tb ? "TV" : "máy chọn bài") + "?", tb ? "Dùng khi máy này thật ra là TV (đoán nhầm). Sau đó nhập mã 8 số của phòng trên màn TV." : "Dùng khi máy này là máy tính bảng cầm tay để chọn bài (đoán nhầm là TV). Sau đó nhập mã 8 số của phòng.", () -> {
            prefs.edit().putString(K_LITE_MODE, tb ? "tv" : "tablet").apply();
            mode = liteMode(); prefs.edit().putString(K_MODE, mode).apply();
            recreate();
        }));
        labels.add(tb ? "✕  Thoát (về karaBox)" : "✕  Thoát (trả TV về karaBox)"); acts.add(() -> { if (Build.VERSION.SDK_INT >= 21) finishAndRemoveTask(); else finish(); });
    }

    private void liteLuotMoi() {
        if (web == null) { toast("Trang chưa sẵn sàng."); return; }
        web.evaluateJavascript("(function(){try{return String(window.bmbLuotMoi?bmbLuotMoi():0)}catch(e){return '0'}})()", v -> {
            String r = v == null ? "" : v.replace("\"", "");
            if ("1".equals(r)) toast("Đã sang lượt khách mới. Khách quét lại mã QR trên TV.");
            else if ("-1".equals(r)) toast("TV đang mất kết nối máy chủ. Thử lại khi có mạng.");
            else toast("TV chưa kích hoạt phòng nào (hoặc phòng không ở chế độ dự phòng).");
        });
    }

    private void showMenuList(final List<String> labels, final List<Runnable> acts) {
        AlertDialog.Builder b = new AlertDialog.Builder(this, android.R.style.Theme_Material_Dialog_Alert);
        b.setTitle(APP + " " + versionName() + " · " + modeName(mode) + " · WebView " + webViewMajor() + (compat ? " (chế độ tương thích)" : ""));
        b.setItems(labels.toArray(new String[0]), (d, which) -> acts.get(which).run());
        b.setNegativeButton("Đóng", null);
        openDialog = b.create();
        openDialog.setOnDismissListener(d -> hideBars());
        openDialog.show();
    }

    /** Chuông đơn trong app không kêu khi trang QUẦY đang hiện trên màn hình (trang đã tự kêu); đang xem Bảo trì / Đặt phòng thì vẫn kêu */
    private void updateUiVisible() {
        String u = web != null ? web.getUrl() : null;
        QuayService.uiVisible = "quay".equals(mode) && resumed && (u == null || u.contains("/quay.html"));
    }

    /** 2.1 — quản lý chi nhánh: mở admin.html (Bảo trì / Đặt phòng) đã đăng nhập sẵn bằng vé 1 lần do Worker cấp.
     *  kind: baotri | datphong | suco (ma = mã sự cố) */
    private void moAdmin(final String kind, final String ma) {
        if (!"quay".equals(mode)) return;
        final String dk = prefs.getString(QuayService.K_DK, ""), api = prefs.getString(QuayService.K_API, QuayService.DEFAULT_API);
        if (dk == null || dk.isEmpty()) { toast("Đăng nhập màn quầy trước đã."); return; }
        new Thread(() -> {
            String url = null, err = null;
            try {
                org.json.JSONObject r = QuayService.postJson(api, new org.json.JSONObject().put("action", "app.veAdmin").put("dk", dk));
                if (r.optBoolean("ok") && r.optString("ve").length() > 10) {
                    String q = "datphong".equals(kind) ? "?tab=dat-phong" : ("suco".equals(kind) && ma != null && !ma.isEmpty() ? "?ticket=" + Uri.encode(ma) : "");
                    url = r.optString("url", "https://boommusicbox.vn/admin.html") + q + "#ve=" + r.optString("ve");
                } else err = r.optString("msg", "Không mở được Bảo trì / Đặt phòng.");
            } catch (Exception e) { err = "Không kết nối được máy chủ."; }
            final String fu = url, fe = err;
            ui.post(() -> {
                if (fu != null) { if (web == null && createWeb()) applyUserAgent(); if (web != null) web.loadUrl(fu); }
                else toast(fe);
            });
        }).start();
    }

    /** Bấm thông báo sự cố / đặt phòng → mở đúng chỗ */
    private void handleOpenIntent(Intent i) {
        if (i == null || !i.hasExtra("mo")) return;
        String kind = i.getStringExtra("mo"), ma = i.getStringExtra("ma");
        i.removeExtra("mo");
        ui.postDelayed(() -> moAdmin(kind, ma), web == null ? 1200 : 0);
    }

    private void showModeMenu() {
        final String[] keys = {"tv", "tablet", "lon", "quay"};
        final String[] names = {"📺  TV trong phòng (phát bài, hiện QR khách)", "🎤  Máy chọn bài (đặt trong phòng: chọn bài + gọi phục vụ)", "🖥  Máy chọn bài MÀN LỚN (cố định trong phòng, luôn sáng, tự mở)", "👤  Nhân viên quầy (nhận đơn gọi lễ tân, có chuông báo)"};
        new AlertDialog.Builder(this, android.R.style.Theme_Material_Dialog_Alert)
                .setTitle("Máy này dùng làm gì? (đang: " + modeName(mode) + ")")
                .setItems(names, (d, w) -> { if (!keys[w].equals(mode)) setMode(keys[w]); })
                .setNegativeButton("Đóng", null)
                .setOnDismissListener(d -> hideBars())
                .show();
    }

    private void setMode(String m) {
        if ("quay".equals(mode) && !"quay".equals(m)) QuayService.logout(this);   // thôi làm quầy: gỡ máy khỏi danh sách nhận đơn
        mode = m;
        prefs.edit().putString(K_MODE, mode).apply();
        updateUiVisible();
        applyScreenPolicy(); applyUserAgent(); loadHome();
        toast("Đã chuyển sang chế độ " + modeName(mode));
    }

    /** Quầy là điện thoại của nhân viên: hiện thanh trạng thái (xem thông báo), không mở khi máy đang khoá */
    private void applyWindowMode() {
        Window w = getWindow();
        int f = WindowManager.LayoutParams.FLAG_FULLSCREEN | WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED | WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON;
        if ("quay".equals(mode)) {
            w.clearFlags(f);
            View d = w.getDecorView();
            if (d.getSystemUiVisibility() != 0) d.setSystemUiVisibility(0);
        } else w.addFlags(f);
    }

    private void confirm(String title, String msg, final Runnable yes) {
        new AlertDialog.Builder(this, android.R.style.Theme_Material_Dialog_Alert)
                .setTitle(title).setMessage(msg)
                .setPositiveButton("Đồng ý", (d, w) -> yes.run())
                .setNegativeButton("Huỷ", null)
                .setOnDismissListener(d -> hideBars())
                .show();
    }

    private void clearData() {
        try { WebStorage.getInstance().deleteAllData(); } catch (Exception ignored) {}
        try { CookieManager.getInstance().removeAllCookies(null); CookieManager.getInstance().flush(); } catch (Exception ignored) {}
        if (web != null) { web.clearCache(true); web.clearHistory(); }
        toast("Đã xoá dữ liệu trang");
        loadHome();
    }

    private void showApps() {
        PackageManager pm = getPackageManager();
        Set<String> seen = new HashSet<>();
        final List<Intent> launch = new ArrayList<>();
        final List<String> names = new ArrayList<>();
        String[] cats = {Intent.CATEGORY_LAUNCHER, Intent.CATEGORY_LEANBACK_LAUNCHER};
        List<String[]> rows = new ArrayList<>();
        for (String cat : cats) {
            Intent q = new Intent(Intent.ACTION_MAIN).addCategory(cat);
            List<ResolveInfo> list;
            try { list = pm.queryIntentActivities(q, 0); } catch (Exception e) { continue; }
            for (ResolveInfo ri : list) {
                String pkg = ri.activityInfo.packageName;
                if (pkg.equals(getPackageName()) || !seen.add(pkg)) continue;
                rows.add(new String[]{String.valueOf(ri.loadLabel(pm)), pkg, ri.activityInfo.name, cat});
            }
        }
        Collections.sort(rows, (a, c) -> a[0].toLowerCase(Locale.ROOT).compareTo(c[0].toLowerCase(Locale.ROOT)));
        for (String[] r : rows) {
            names.add(r[0]);
            Intent i = new Intent(Intent.ACTION_MAIN).addCategory(r[3]);
            i.setClassName(r[1], r[2]);
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            launch.add(i);
        }
        if (names.isEmpty()) { toast("Không tìm thấy ứng dụng nào khác"); return; }
        new AlertDialog.Builder(this, android.R.style.Theme_Material_Dialog_Alert)
                .setTitle("Mở ứng dụng khác")
                .setItems(names.toArray(new String[0]), (d, w) -> {
                    try { startActivity(launch.get(w)); } catch (Exception e) { toast("Không mở được ứng dụng này"); }
                })
                .setNegativeButton("Đóng", null)
                .setOnDismissListener(d -> hideBars())
                .show();
    }

    private void openSettings(String action) {
        try {
            startActivity(new Intent(action).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        } catch (ActivityNotFoundException e) {
            try { startActivity(new Intent(Settings.ACTION_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)); }
            catch (Exception e2) { toast("Máy này không mở được trang cài đặt"); }
        } catch (Exception e) {
            toast("Máy này không mở được trang cài đặt");
        }
    }

    // ======================================================================
    // Tự mở khi bật máy (Android 10+ cần quyền "Hiển thị trên ứng dụng khác")
    // ======================================================================
    private boolean isDefaultHome() {
        try {
            ResolveInfo ri = getPackageManager().resolveActivity(new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME), PackageManager.MATCH_DEFAULT_ONLY);
            return ri != null && ri.activityInfo != null && getPackageName().equals(ri.activityInfo.packageName);
        } catch (Exception e) {
            return false;
        }
    }

    private void maybeAskAutostart() {
        if (LITE || Build.VERSION.SDK_INT < 29 || isFinishing()) return;
        if (!"tv".equals(mode) && !"lon".equals(mode)) return;      // máy tính bảng / quầy không cần tự mở màn hình (quầy: dịch vụ nền tự bật); 3.4: màn lớn cố định thì cần
        if (!prefs.getBoolean(K_AUTOSTART, true) || Settings.canDrawOverlays(this) || isDefaultHome()) return;
        int asked = prefs.getInt(K_ASK_OVERLAY, 0);
        if (asked >= 3 || (openDialog != null && openDialog.isShowing())) return;
        prefs.edit().putInt(K_ASK_OVERLAY, asked + 1).apply();
        openDialog = new AlertDialog.Builder(this, android.R.style.Theme_Material_Dialog_Alert)
                .setTitle("Tự mở BMBPlayer khi bật máy?")
                .setMessage("Android đời mới chỉ cho tự mở khi bật máy nếu BMBPlayer được phép \"Hiển thị trên ứng dụng khác\".\n\n"
                        + "Bấm \"Cho phép\" → bật công tắc của BMBPlayer → bấm Quay lại.")
                .setPositiveButton("Cho phép", (d, w) -> { prefs.edit().putInt(K_ASK_OVERLAY, 9).apply(); openOverlaySettings(); })
                .setNegativeButton("Để sau", (d, w) -> prefs.edit().putInt(K_ASK_OVERLAY, 9).apply())
                .setOnDismissListener(d -> hideBars())
                .create();
        openDialog.show();
        final AlertDialog shown = openDialog;
        ui.postDelayed(() -> { if (shown.isShowing()) shown.dismiss(); }, 30000);   // TV không ai bấm: tự đóng, lần sau hỏi lại
    }

    private void openOverlaySettings() {
        if (Build.VERSION.SDK_INT < 23) return;
        try {
            startActivity(new Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:" + getPackageName())).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        } catch (Exception e) {
            try {
                startActivity(new Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            } catch (Exception e2) {
                try {
                    startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + getPackageName())).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
                } catch (Exception e3) {
                    toast("Máy này không có mục cấp quyền. Hãy chọn BMBPlayer làm màn hình chính (Home).");
                }
            }
        }
    }

    // ======================================================================
    // WebView quá cũ → hướng dẫn cập nhật
    // ======================================================================
    private int webViewMajor() {
        try {
            Matcher m = Pattern.compile("Chrome/(\\d+)").matcher(WebSettings.getDefaultUserAgent(this));
            if (m.find()) return Integer.parseInt(m.group(1));
        } catch (Exception ignored) {}
        return 0;
    }

    private void checkWebViewVersion() {
        final int v = webViewMajor();
        if (v == 0 || v >= MIN_WEBVIEW || isFinishing()) return;
        if (compat) {                                        // 3.0: chạy được nhờ lớp tương thích, không làm phiền (báo một lần)
            if (!prefs.getBoolean(K_COMPAT_TOLD, false)) {
                prefs.edit().putBoolean(K_COMPAT_TOLD, true).apply();
                toast("WebView bản " + v + ": BMBPlayer chạy chế độ tương thích");
            }
            return;
        }
        String pkg = "com.google.android.webview";
        if (Build.VERSION.SDK_INT >= 26) {
            try { android.content.pm.PackageInfo pi = WebView.getCurrentWebViewPackage(); if (pi != null) pkg = pi.packageName; } catch (Exception ignored) {}
        } else if (Build.VERSION.SDK_INT >= 24) {
            pkg = "com.android.chrome";                     // Android 7–9: Chrome đảm nhận WebView
        }
        final String target = pkg;
        final String appName = "com.android.chrome".equals(target) ? "Google Chrome" : "Android System WebView";
        // 3.0: TV không có CH Play → không có nút mở CH Play (trước đây bấm vào thì hiện "No apps can perform this action")
        if (!canResolve(new Intent(Intent.ACTION_VIEW, Uri.parse("market://details?id=" + target)))) {
            new AlertDialog.Builder(this, android.R.style.Theme_Material_Dialog_Alert)
                    .setTitle("Cần cập nhật trình hiển thị web")
                    .setMessage("Máy đang dùng WebView bản " + v + " (quá cũ, cần từ " + COMPAT_MIN + " trở lên) và không có CH Play.\n\n"
                            + "Cần cài bản \"" + appName + "\" mới bằng file APK, rồi mở lại BMBPlayer.")
                    .setPositiveButton("Đã hiểu", null)
                    .setOnDismissListener(d -> hideBars())
                    .show();
            return;
        }
        new AlertDialog.Builder(this, android.R.style.Theme_Material_Dialog_Alert)
                .setTitle("Cần cập nhật trình hiển thị web")
                .setMessage("Máy đang dùng WebView bản " + v + ", BMBPlayer cần bản " + MIN_WEBVIEW + " trở lên.\n\n"
                        + "Vào CH Play cập nhật \"" + appName + "\", rồi mở lại BMBPlayer.")
                .setPositiveButton("Mở CH Play", (d, w) -> {
                    try { startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse("market://details?id=" + target)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)); }
                    catch (Exception e) {
                        try { startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse("https://play.google.com/store/apps/details?id=" + target)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)); }
                        catch (Exception e2) { toast("Máy không có CH Play — cần cài bản WebView mới bằng file APK."); }
                    }
                })
                .setNegativeButton("Để sau", null)
                .setOnDismissListener(d -> hideBars())
                .show();
    }

    // ======================================================================
    // Chạy lâu dài: canh treo, dựng lại hằng đêm, dọn bộ nhớ, tự mở lại khi văng
    // ======================================================================
    /** Hỏi trang: còn trả lời không, TV đang rảnh không (không bài nào đang hát). */
    private static final String PROBE = "(function(){try{return (typeof cur==='number'&&cur<0&&!(typeof player!=='undefined'&&player&&player.getPlayerState&&player.getPlayerState()===1))?'idle':'busy'}catch(e){return 'busy'}})()";

    private final Runnable watchdog = new Runnable() {
        @Override public void run() {
            ui.removeCallbacks(this);
            ui.postDelayed(this, WD_PING_MS);
            if (!resumed || web == null || chooser != null) return;
            long now = SystemClock.elapsedRealtime();
            if (offline != null && offline.getVisibility() == View.VISIBLE) { lastPong = now; return; }   // đang chờ mạng: việc của màn hình chờ
            if (now - lastPong > WD_STALL_MS) {
                lastPong = now;
                record("n_hang", "trang không phản hồi");
                restartRenderer();
                return;
            }
            final WebView w = web;
            try {
                w.evaluateJavascript(PROBE, v -> {
                    if (w != web) return;
                    lastPong = SystemClock.elapsedRealtime();
                    maybeNightly(v);
                });
            } catch (Throwable ignored) {}
        }
    };

    /** TV: 4:30–5:00 sáng, trình hiển thị đã chạy ≥20 giờ và đang rảnh → dựng lại cho sạch bộ nhớ (trang tự nhớ phòng). */
    private void maybeNightly(String probe) {
        if (!"tv".equals(mode) || !"\"idle\"".equals(probe)) return;
        Calendar c = Calendar.getInstance();
        if (c.get(Calendar.HOUR_OF_DAY) != 4 || c.get(Calendar.MINUTE) < 30) return;
        if (SystemClock.elapsedRealtime() - webBornAt < 20 * 3600_000L) return;
        record("n_night", "làm mới hằng đêm");
        trimDiskCache(false);
        restartRenderer();
    }

    /** Dựng lại trình hiển thị: Android 10+ tắt hẳn tiến trình hiển thị (giải phóng hết RAM), máy cũ thì tạo WebView mới. */
    private void restartRenderer() {
        if (web == null) return;
        if (Build.VERSION.SDK_INT >= 29) {
            try {
                android.webkit.WebViewRenderProcess p = web.getWebViewRenderProcess();
                if (p != null) { selfKill = true; if (p.terminate()) return; selfKill = false; }   // onRenderProcessGone dựng lại
            } catch (Throwable ignored) { selfKill = false; }
        }
        destroyWeb();
        ui.postDelayed(() -> { if (web == null && createWeb()) { applyUserAgent(); loadHome(); } }, 800);
    }

    /** Android 10+: trang không phản hồi thao tác liên tục 30 giây → tắt tiến trình hiển thị để dựng lại. */
    private void watchRenderer(WebView w) {
        try {
            w.setWebViewRenderProcessClient(new android.webkit.WebViewRenderProcessClient() {
                @Override
                public void onRenderProcessUnresponsive(WebView v, android.webkit.WebViewRenderProcess r) {
                    if (v != web) return;
                    long now = SystemClock.elapsedRealtime();
                    if (unrespSince == 0) { unrespSince = now; return; }
                    if (now - unrespSince < 30_000L || r == null) return;
                    unrespSince = 0;
                    record("n_hang", "trang đứng khi bấm");
                    selfKill = true;
                    try { if (!r.terminate()) { selfKill = false; restartRenderer(); } } catch (Throwable t) { selfKill = false; restartRenderer(); }
                }

                @Override
                public void onRenderProcessResponsive(WebView v, android.webkit.WebViewRenderProcess r) {
                    unrespSince = 0;
                }
            });
        } catch (Throwable ignored) {}
    }

    /** Bộ nhớ đệm web (ảnh, file trang) quá lớn → xoá. Không đụng dữ liệu trang (phòng đã gán, đăng nhập). */
    private void trimDiskCache(final boolean manual) {
        final File dir = getCacheDir();
        new Thread(() -> {
            final long before = dirSize(dir, 0);
            if (!manual && before < CACHE_MAX_BYTES) return;
            ui.post(() -> {
                try { if (web != null) web.clearCache(true); } catch (Throwable ignored) {}
                if (manual) {
                    new Thread(() -> {
                        long after = dirSize(dir, 0);
                        long freed = Math.max(0, before - after) / (1024 * 1024);
                        ui.post(() -> { toast("Đã dọn bộ nhớ đệm (" + freed + " MB). Phòng đã gán vẫn giữ."); loadHome(); });
                    }).start();
                } else record("n_cache", "dọn bộ nhớ đệm " + (before / (1024 * 1024)) + " MB");
            });
        }).start();
    }

    private static long dirSize(File f, int depth) {
        if (f == null || depth > 12) return 0;
        if (f.isFile()) return f.length();
        File[] kids = f.listFiles();
        if (kids == null) return 0;
        long n = 0;
        for (File k : kids) n += dirSize(k, depth + 1);
        return n;
    }

    @Override
    public void onTrimMemory(int level) {
        super.onTrimMemory(level);
        // Máy báo sắp hết RAM khi đang chạy: bỏ bộ đệm trong RAM của WebView (không đụng ổ, không đụng dữ liệu trang)
        if (level == TRIM_MEMORY_RUNNING_CRITICAL && web != null) { try { web.clearCache(false); } catch (Throwable ignored) {} }
    }

    @Override
    public void onLowMemory() {
        super.onLowMemory();
        if (web != null) { try { web.clearCache(false); } catch (Throwable ignored) {} }
    }

    /** App văng (lỗi Java): TV tự mở lại sau 3 giây, tối đa 3 lần / 10 phút để không lặp vô hạn. */
    private void installCrashRestart() {
        if (crashHandlerSet) return;
        crashHandlerSet = true;
        final Context app = getApplicationContext();
        final Thread.UncaughtExceptionHandler prev = Thread.getDefaultUncaughtExceptionHandler();
        Thread.setDefaultUncaughtExceptionHandler((t, e) -> {
            boolean restart = false;
            try {
                SharedPreferences sp = app.getSharedPreferences(PREFS, MODE_PRIVATE);
                long now = System.currentTimeMillis();
                int n = now - sp.getLong("crashAt", 0) < 10 * 60_000L ? sp.getInt("crashN", 0) + 1 : 1;
                sp.edit().putLong("crashAt", now).putInt("crashN", n)
                        .putInt("n_crash", sp.getInt("n_crash", 0) + 1)
                        .putLong("t_last", now).putString("w_last", "app văng").commit();
                String md = sp.getString(K_MODE, "");
                if (("tv".equals(md) || "lon".equals(md)) && sp.getBoolean(K_AUTOSTART, true) && n <= 3) {
                    Intent i = new Intent(app, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK);
                    int fl = PendingIntent.FLAG_ONE_SHOT | (Build.VERSION.SDK_INT >= 23 ? PendingIntent.FLAG_IMMUTABLE : 0);
                    PendingIntent pi = PendingIntent.getActivity(app, 42, i, fl);
                    AlarmManager am = (AlarmManager) app.getSystemService(Context.ALARM_SERVICE);
                    if (am != null) { am.set(AlarmManager.ELAPSED_REALTIME, SystemClock.elapsedRealtime() + 3000, pi); restart = true; }
                }
            } catch (Throwable ignored) {}
            if (restart || prev == null) {                     // tự mở lại: thoát êm, không hiện hộp "ứng dụng đã dừng" che TV
                android.os.Process.killProcess(android.os.Process.myPid());
                System.exit(10);
            } else prev.uncaughtException(t, e);
        });
    }

    private void record(String key, String what) {
        if ("n_gone".equals(key) || "n_hang".equals(key) || "n_night".equals(key)) { loadWhy = key.substring(2); loadWhyAt = System.currentTimeMillis(); }   // sắp dựng lại trình hiển thị: trang mới mở sẽ biết vì sao
        try {
            prefs.edit().putInt(key, prefs.getInt(key, 0) + 1)
                    .putLong("t_last", System.currentTimeMillis()).putString("w_last", what).apply();
        } catch (Throwable ignored) {}
    }

    /** 3.2: số đo cho dòng "khởi động" của trang TV. Chỉ đọc, không đổi gì trên máy.
     *  up = máy đã chạy bao lâu từ lúc bật nguồn (ms) · pup = tiến trình app · aup = màn hình app · wup = trình hiển thị hiện tại
     *  lw/lwt = vì sao trình hiển thị được nạp lần gần nhất (start | boot | crash | gone | hang | night) và lúc nào
     *  upd = lúc cài/cập nhật app gần nhất · ex* = lý do Android ghi lần app bị đóng trước đó (Android 11+) · ram/ramf/low = RAM máy */
    private String bootInfo() {
        org.json.JSONObject o = new org.json.JSONObject();
        try {
            long now = SystemClock.elapsedRealtime();
            o.put("up", now);
            if (Build.VERSION.SDK_INT >= 24) o.put("pup", now - android.os.Process.getStartElapsedRealtime());
            o.put("aup", now - actBornAt);
            o.put("wup", webBornAt > 0 ? now - webBornAt : -1);
            o.put("boot", bootLaunch ? 1 : 0);
            o.put("lw", loadWhy);
            o.put("lwt", loadWhyAt);
            o.put("sdk", Build.VERSION.SDK_INT);
            o.put("ng", prefs.getInt("n_gone", 0)); o.put("nh", prefs.getInt("n_hang", 0)); o.put("nc", prefs.getInt("n_crash", 0)); o.put("nn", prefs.getInt("n_night", 0));
            try { o.put("upd", getPackageManager().getPackageInfo(getPackageName(), 0).lastUpdateTime); } catch (Throwable ignored) {}
            android.app.ActivityManager am = (android.app.ActivityManager) getSystemService(ACTIVITY_SERVICE);
            if (am != null) {
                try {
                    android.app.ActivityManager.MemoryInfo mi = new android.app.ActivityManager.MemoryInfo();
                    am.getMemoryInfo(mi);
                    o.put("ram", mi.totalMem / 1048576L); o.put("ramf", mi.availMem / 1048576L); o.put("low", mi.lowMemory ? 1 : 0);
                } catch (Throwable ignored) {}
                if (Build.VERSION.SDK_INT >= 30) {
                    try {
                        java.util.List<android.app.ApplicationExitInfo> ls = am.getHistoricalProcessExitReasons(getPackageName(), 0, 1);
                        if (ls != null && !ls.isEmpty()) {
                            android.app.ApplicationExitInfo e = ls.get(0);
                            o.put("ex", e.getReason()); o.put("ext", e.getTimestamp());
                            String d = e.getDescription(); if (d != null) o.put("exd", d.length() > 60 ? d.substring(0, 60) : d);
                        }
                    } catch (Throwable ignored) {}
                }
            }
        } catch (Throwable ignored) {}
        return o.toString();
    }

    /** 3.3 — chẩn đoán khi hát: thông tin máy cho tab Kết nối (trang TV gửi kèm dòng "khởi động" và số đo từng bài).
     *  mf/md = hãng/model · an = bản Android · sdk · wv/wvp = bản và gói WebView · ram/ramf = RAM tổng/trống (MB) · low = máy báo thiếu RAM
     *  st = bộ nhớ trong còn trống (MB) · th = mức nóng máy (Android 10+: 0 bình thường, 1 nhẹ, 2 vừa, 3 nặng, 4 nghiêm trọng, 5 khẩn, 6 sắp tắt) */
    private String devInfo() {
        org.json.JSONObject o = new org.json.JSONObject();
        try {
            o.put("mf", Build.MANUFACTURER); o.put("md", Build.MODEL); o.put("an", Build.VERSION.RELEASE); o.put("sdk", Build.VERSION.SDK_INT);
            if (Build.VERSION.SDK_INT >= 26) {
                try { android.content.pm.PackageInfo pi = WebView.getCurrentWebViewPackage(); if (pi != null) { o.put("wv", pi.versionName); o.put("wvp", pi.packageName); } } catch (Throwable ignored) {}
            }
            android.app.ActivityManager am = (android.app.ActivityManager) getSystemService(ACTIVITY_SERVICE);
            if (am != null) {
                try {
                    android.app.ActivityManager.MemoryInfo mi = new android.app.ActivityManager.MemoryInfo();
                    am.getMemoryInfo(mi);
                    o.put("ram", mi.totalMem / 1048576L); o.put("ramf", mi.availMem / 1048576L); o.put("low", mi.lowMemory ? 1 : 0);
                } catch (Throwable ignored) {}
            }
            try { android.os.StatFs sf = new android.os.StatFs(getFilesDir().getAbsolutePath()); o.put("st", sf.getAvailableBytes() / 1048576L); } catch (Throwable ignored) {}
            if (Build.VERSION.SDK_INT >= 29) {
                try { android.os.PowerManager pm = (android.os.PowerManager) getSystemService(POWER_SERVICE); if (pm != null) o.put("th", pm.getCurrentThermalStatus()); } catch (Throwable ignored) {}
            }
            // 3.7.1: phần cố định của máy (tính MỘT lần rồi nhớ, không tốn gì thêm) — chỉ lấy nếu máy cho, không cố
            org.json.JSONObject f = staticInfo();
            java.util.Iterator<String> it = f.keys();
            while (it.hasNext()) { String k = it.next(); o.put(k, f.get(k)); }
        } catch (Throwable ignored) {}
        return o.toString();
    }

    private org.json.JSONObject staticInfoCache;

    /** 3.7.1 — thông tin cố định để quản lý danh sách TV/MTB (không có dữ liệu cá nhân). Mọi mục đều lấy nếu máy cho, thiếu thì bỏ qua.
     *  aid = ANDROID_ID (đổi khi khôi phục cài đặt gốc) · ser = số serial (chỉ Android ≤ 8 mới đọc được, đời mới app thường không đọc được)
     *  br/hw/abi/cpu = nhãn hiệu / chip / kiến trúc / số nhân · sc = màn hình "rộng x cao @dpi" · sp = bản vá bảo mật · fw = bản phần mềm máy
     *  hd = bộ giải mã video bằng PHẦN CỨNG (bit: 1 H.264, 2 H.265, 4 VP9, 8 AV1) · stt = bộ nhớ trong tổng (MB) · av = mã bản app · fi = lúc cài app lần đầu */
    @SuppressWarnings("deprecation")
    private synchronized org.json.JSONObject staticInfo() {
        if (staticInfoCache != null) return staticInfoCache;
        org.json.JSONObject o = new org.json.JSONObject();
        try {
            try { String a = android.provider.Settings.Secure.getString(getContentResolver(), android.provider.Settings.Secure.ANDROID_ID); if (a != null && !a.isEmpty()) o.put("aid", a); } catch (Throwable ignored) {}
            if (Build.VERSION.SDK_INT <= 25) {
                try { String sr = Build.SERIAL; if (sr != null && !sr.isEmpty() && !"unknown".equalsIgnoreCase(sr)) o.put("ser", sr); } catch (Throwable ignored) {}
            }
            o.put("br", Build.BRAND); o.put("hw", Build.HARDWARE);
            try { if (Build.SUPPORTED_ABIS != null && Build.SUPPORTED_ABIS.length > 0) o.put("abi", Build.SUPPORTED_ABIS[0]); } catch (Throwable ignored) {}
            o.put("cpu", Runtime.getRuntime().availableProcessors());
            try { android.util.DisplayMetrics dm = getResources().getDisplayMetrics(); o.put("sc", dm.widthPixels + "x" + dm.heightPixels + "@" + dm.densityDpi); } catch (Throwable ignored) {}
            if (Build.VERSION.SDK_INT >= 23 && Build.VERSION.SECURITY_PATCH != null) o.put("sp", Build.VERSION.SECURITY_PATCH);
            if (Build.DISPLAY != null) o.put("fw", Build.DISPLAY);
            try { android.os.StatFs sf = new android.os.StatFs(android.os.Environment.getDataDirectory().getAbsolutePath()); o.put("stt", sf.getTotalBytes() / 1048576L); } catch (Throwable ignored) {}
            try { android.content.pm.PackageInfo pi = getPackageManager().getPackageInfo(getPackageName(), 0); o.put("av", pi.versionCode); o.put("fi", pi.firstInstallTime); } catch (Throwable ignored) {}
            if (Build.VERSION.SDK_INT >= 21) {
                try {
                    int hd = 0;
                    for (android.media.MediaCodecInfo ci : new android.media.MediaCodecList(android.media.MediaCodecList.REGULAR_CODECS).getCodecInfos()) {
                        if (ci.isEncoder()) continue;
                        boolean hard = Build.VERSION.SDK_INT >= 29 ? ci.isHardwareAccelerated()
                                : !(ci.getName().startsWith("OMX.google.") || ci.getName().startsWith("c2.android."));
                        if (!hard) continue;
                        for (String ty : ci.getSupportedTypes()) {
                            if ("video/avc".equalsIgnoreCase(ty)) hd |= 1;
                            else if ("video/hevc".equalsIgnoreCase(ty)) hd |= 2;
                            else if ("video/x-vnd.on2.vp9".equalsIgnoreCase(ty)) hd |= 4;
                            else if ("video/av01".equalsIgnoreCase(ty)) hd |= 8;
                        }
                    }
                    o.put("hd", hd);
                } catch (Throwable ignored) {}
            }
        } catch (Throwable ignored) {}
        staticInfoCache = o;
        return o;
    }

    /** 3.3 — mạng thật của máy (trình duyệt trong app không đọc được): t = e dây LAN / w wifi / m di động / o khác / n không mạng,
     *  r = sóng wifi (dBm), ls = tốc độ liên kết wifi (Mb/s), f = tần số wifi (MHz). Không đọc tên wifi (cần quyền vị trí). */
    @SuppressWarnings("deprecation")
    private String netInfo() {
        org.json.JSONObject o = new org.json.JSONObject();
        try {
            ConnectivityManager cm = (ConnectivityManager) getSystemService(CONNECTIVITY_SERVICE);
            String t = "n";
            if (cm != null) {
                if (Build.VERSION.SDK_INT >= 23) {
                    Network nw = cm.getActiveNetwork();
                    NetworkCapabilities nc = nw == null ? null : cm.getNetworkCapabilities(nw);
                    if (nc != null) {
                        if (nc.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET)) t = "e";
                        else if (nc.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)) t = "w";
                        else if (nc.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR)) t = "m";
                        else t = "o";
                    }
                } else {
                    NetworkInfo ni = cm.getActiveNetworkInfo();
                    if (ni != null && ni.isConnected()) {
                        int ty = ni.getType();
                        t = ty == ConnectivityManager.TYPE_ETHERNET ? "e" : ty == ConnectivityManager.TYPE_WIFI ? "w" : ty == ConnectivityManager.TYPE_MOBILE ? "m" : "o";
                    }
                }
            }
            o.put("t", t);
            if ("w".equals(t)) {
                try {
                    android.net.wifi.WifiManager wm = (android.net.wifi.WifiManager) getApplicationContext().getSystemService(WIFI_SERVICE);
                    android.net.wifi.WifiInfo wi = wm == null ? null : wm.getConnectionInfo();
                    if (wi != null) {
                        int r = wi.getRssi(); if (r > -127 && r < 0) o.put("r", r);
                        int ls = wi.getLinkSpeed(); if (ls > 0) o.put("ls", ls);
                        if (Build.VERSION.SDK_INT >= 21) { int f = wi.getFrequency(); if (f > 0) o.put("f", f); }
                    }
                } catch (Throwable ignored) {}
            }
        } catch (Throwable ignored) {}
        return o.toString();
    }

    private String statsLine() {
        int g = prefs.getInt("n_gone", 0), h = prefs.getInt("n_hang", 0), c = prefs.getInt("n_crash", 0),
            n = prefs.getInt("n_night", 0), k = prefs.getInt("n_cache", 0);
        long t = prefs.getLong("t_last", 0);
        String last = t == 0 ? "chưa lần nào" : prefs.getString("w_last", "") + " lúc "
                + new java.text.SimpleDateFormat("dd/MM HH:mm", Locale.ROOT).format(new java.util.Date(t));
        return "treo " + h + " · hiển thị " + g + " · văng " + c + " · đêm " + n + " · dọn " + k + " (cuối: " + last + ")";
    }

    // ======================================================================
    // Tiện ích giao diện
    // ======================================================================
    // ======================================================================
    // Âm lượng hệ thống dùng chung: remote / quầy / nút trên điều khiển TV
    // ======================================================================
    private int volPct() {
        AudioManager am = (AudioManager) getSystemService(AUDIO_SERVICE);
        if (am == null) return -1;
        int max = am.getStreamMaxVolume(AudioManager.STREAM_MUSIC);
        if (max <= 0) return -1;
        return Math.round(am.getStreamVolume(AudioManager.STREAM_MUSIC) * 100f / max);
    }

    /** Chỉ trang admin.html của hệ thống mình mới được dùng vân tay (cầu nối này lộ cho mọi trang trong WebView) */
    private boolean adminPageNow() {
        try {
            String u = web != null ? web.getUrl() : null;
            Uri uri = u == null ? null : Uri.parse(u);
            return uri != null && allowed(uri) && uri.getPath() != null && (uri.getPath().contains("/admin") || uri.getPath().endsWith("/quay.html"));
        } catch (Exception e) { return false; }
    }

    private void bioReply(String id, boolean ok, String payload) {
        if (web == null) return;
        String js = "window.bmbBioDone&&window.bmbBioDone(" + org.json.JSONObject.quote(id == null ? "" : id) + "," + ok + "," + org.json.JSONObject.quote(payload == null ? "" : payload) + ")";
        web.evaluateJavascript(js, null);
    }

    /** Gọi từ trang web (window.BMBNative). Chỉ cho đọc/đặt âm lượng, không gì khác. */
    private class NativeBridge {
        /** 2.9: trang hỏi "app này có cho phát video http của NAS quán trong trang https không?". Bản cũ không có hàm này → trang bỏ qua NAS http. */
        @JavascriptInterface
        public boolean mixedOk() { return true; }

        /** 3.7: trang máy chọn bài báo phòng đang phát bài (true) hay không (false) — để giữ sáng màn tối đa 30 phút thay vì 10. */
        @JavascriptInterface
        public void setPlaying(boolean on) { webPlaying = on; }

        /** 3.4: trang máy chọn bài gửi mã PIN nhân viên (đã băm) của chi nhánh: "<chi nhánh>:<sha256 64 ký tự>", rỗng = quầy chưa đặt / đã xoá. */
        @JavascriptInterface
        public void setKioskPin(String kp) {
            String v = kp == null ? "" : kp.trim();
            if (!v.isEmpty() && !v.matches("[A-Za-z0-9_.-]{1,40}:[0-9a-f]{64}")) return;
            if (!v.equals(prefs.getString(K_KPIN, ""))) prefs.edit().putString(K_KPIN, v).apply();
        }

        /** 3.5: nút ⚙ trên màn máy chọn bài màn lớn → hộp nhập mã PIN nhân viên rồi menu (cùng đường với chạm góc 5 lần). Mã mặc định 2024 do Worker gửi xuống. */
        @JavascriptInterface
        public void openMenu() { ui.post(MainActivity.this::showMenu); }

        @JavascriptInterface
        public String bootInfo() { return MainActivity.this.bootInfo(); }   // 3.2: xem MainActivity.bootInfo

        @JavascriptInterface
        public String devInfo() { return MainActivity.this.devInfo(); }     // 3.3: máy gì, Android mấy, WebView bản nào, RAM / bộ nhớ trống, nóng máy

        @JavascriptInterface
        public String netInfo() { return MainActivity.this.netInfo(); }     // 3.3: mạng thật (dây / wifi, sóng, tốc độ liên kết)

        @JavascriptInterface
        public int getVolume() { return volPct(); }

        @JavascriptInterface
        public void setVolume(int pct) {
            if (pct > 0) lastSetVol = Math.min(100, pct);
            AudioManager am = (AudioManager) getSystemService(AUDIO_SERVICE);
            if (am == null) return;
            int max = am.getStreamMaxVolume(AudioManager.STREAM_MUSIC);
            if (max <= 0) return;
            int idx = Math.round(Math.max(0, Math.min(100, pct)) * max / 100f);
            if (pct > 0 && idx == 0) idx = 1;                       // kéo lên một chút thì phải có tiếng
            try { am.setStreamVolume(AudioManager.STREAM_MUSIC, idx, 0); } catch (Exception ignored) {}
        }

        // ---- 2.2 vân tay cho trang admin.html (WebView không có WebAuthn) ----
        @JavascriptInterface
        public boolean bioAvailable() { return BioHelper.available(MainActivity.this); }

        @JavascriptInterface
        public boolean bioHas() { return BioHelper.has(prefs); }

        @JavascriptInterface
        public void bioClear() { BioHelper.clear(prefs); }

        /** Lưu mật khẩu sau khi quét vân tay. Kết quả trả về window.bmbBioDone(id, ok, payload). */
        @JavascriptInterface
        public void bioSave(final String id, final String secret) {
            ui.post(() -> {
                if (!adminPageNow() || secret == null || secret.length() > 200) { bioReply(id, false, "denied"); return; }
                BioHelper.save(MainActivity.this, prefs, secret, (ok, payload) -> ui.post(() -> bioReply(id, ok, payload)));
            });
        }

        /** Quét vân tay rồi trả mật khẩu đã nhớ cho trang admin. */
        @JavascriptInterface
        public void bioUnlock(final String id) {
            ui.post(() -> {
                if (!adminPageNow()) { bioReply(id, false, "denied"); return; }
                BioHelper.unlock(MainActivity.this, prefs, (ok, payload) -> ui.post(() -> bioReply(id, ok, payload)));
            });
        }

        // ---- 2.0 chế độ Quầy (chỉ dùng khi máy đang ở chế độ Quầy) ----
        @JavascriptInterface
        public String quayInfo() { return QuayService.info(MainActivity.this).toString(); }

        /** Trang quầy vừa đăng nhập: nhận khoá máy (dk) do Worker cấp, bật dịch vụ nền nhận đơn */
        @JavascriptInterface
        public void liteChinh(String tok, String cn) {          // 12/2026 Đợt 3: trang Lite báo chi nhánh đã về CHÍNH
            if (!LITE || tok == null || !TOK_RE.matcher(tok).matches()) return;
            final String c = cn == null ? "" : (cn.length() > 60 ? cn.substring(0, 60) : cn);
            ui.post(() -> nangDat(tok, c));
        }

        @JavascriptInterface
        public void quayBat(String dk, String api, String branch, String user) {
            if (LITE) return;                                  // Lite không có dịch vụ Quầy
            if (!"quay".equals(mode) || dk == null || !dk.startsWith("dk.") || dk.length() > 600) return;
            String a = api != null && api.startsWith("https://") ? api : QuayService.DEFAULT_API;
            boolean doi = !dk.equals(prefs.getString(QuayService.K_DK, ""));
            prefs.edit().putString(QuayService.K_DK, dk).putString(QuayService.K_API, a)
                    .putString(QuayService.K_BRANCH, branch == null ? "" : branch).putString(QuayService.K_USER, user == null ? "" : user).apply();
            ui.post(() -> {
                askNotifPermission();
                QuayService s = QuayService.self;
                if (s == null) QuayService.start(MainActivity.this);
                else if (doi) s.reconnect();
                askBatteryOnce();
            });
        }

        /** Bấm Đăng xuất trên trang quầy: máy thôi nhận đơn */
        @JavascriptInterface
        public void quayTat() { ui.post(() -> QuayService.logout(MainActivity.this)); }

        @JavascriptInterface
        public void quayThu() { ui.post(() -> { askNotifPermission(); QuayService.test(MainActivity.this); }); }

        @JavascriptInterface
        public void quayCaiDat(String kind) { ui.post(() -> { if ("pin".equals(kind)) openBatterySettings(); else openNotifSettings(); }); }

        /** Quản lý chi nhánh bấm 🛠️ Bảo trì / 📋 Đặt phòng trên trang quầy */
        @JavascriptInterface
        public void quayMoAdmin(String kind) { ui.post(() -> moAdmin("datphong".equals(kind) ? "datphong" : "baotri", "")); }
    }

    private void askNotifPermission() {
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission("android.permission.POST_NOTIFICATIONS") != PackageManager.PERMISSION_GRANTED) {
            try { requestPermissions(new String[]{"android.permission.POST_NOTIFICATIONS"}, REQ_NOTIF); } catch (Exception ignored) {}
        }
    }

    /** Hỏi bỏ tối ưu pin một lần (Android hay tắt dịch vụ nền của app bị tối ưu pin); lần sau bấm nút trong bảng 🔔 */
    private void askBatteryOnce() {
        if (Build.VERSION.SDK_INT < 23 || QuayService.batteryOk(this) || prefs.getBoolean("q_ask_pin", false)) return;
        prefs.edit().putBoolean("q_ask_pin", true).apply();
        ui.postDelayed(this::openBatterySettings, 1500);
    }

    @android.annotation.SuppressLint("BatteryLife")
    private void openBatterySettings() {
        if (Build.VERSION.SDK_INT < 23) return;
        try {
            startActivity(new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:" + getPackageName())).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        } catch (Exception e) { openSettings(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS); }
    }

    private void openNotifSettings() {
        try {
            Intent i = Build.VERSION.SDK_INT >= 26
                    ? new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, getPackageName())
                    : new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + getPackageName()));
            startActivity(i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        } catch (Exception e) { openSettings(Settings.ACTION_SETTINGS); }
    }

    private final Runnable liteVolRun = this::liteVolFix;
    /** Lite 1.2: chỉ khi tiếng đang 0 (bị app khác kéo tắt); khách tự vặn nhỏ mà chưa về 0 thì giữ nguyên */
    private void liteVolFix() {
        if (!inFront) return;
        AudioManager am = (AudioManager) getSystemService(AUDIO_SERVICE);
        if (am == null) return;
        // karaBox có thể bật "tắt tiếng" (mute) thay vì kéo về 0: gỡ mute trước
        try { if (Build.VERSION.SDK_INT >= 23 && am.isStreamMute(AudioManager.STREAM_MUSIC)) am.adjustStreamVolume(AudioManager.STREAM_MUSIC, AudioManager.ADJUST_UNMUTE, 0); } catch (Exception ignored) {}
        try { if (am.getStreamVolume(AudioManager.STREAM_MUSIC) == 0) restoreVol(this); } catch (Exception ignored) {}
    }

    private final Runnable volPush = () -> {
        int v = volPct();
        if (v < 0 || v == lastVolPct || web == null) return;
        lastVolPct = v;
        web.evaluateJavascript("window.bmbSysVol&&window.bmbSysVol(" + v + ")", null);
    };

    private void listenVolume() {
        lastVolPct = volPct();
        volReceiver = new BroadcastReceiver() {
            @Override
            public void onReceive(Context c, Intent i) {
                int type = i.getIntExtra("android.media.EXTRA_VOLUME_STREAM_TYPE", AudioManager.STREAM_MUSIC);
                if (type != AudioManager.STREAM_MUSIC) return;
                ui.removeCallbacks(volPush);
                ui.postDelayed(volPush, 120);                          // gộp các lần đổi liên tiếp khi giữ nút
            }
        };
        IntentFilter f = new IntentFilter("android.media.VOLUME_CHANGED_ACTION");
        try {
            if (Build.VERSION.SDK_INT >= 33) registerReceiver(volReceiver, f, 0x2 /* RECEIVER_EXPORTED: phát từ hệ thống */);
            else registerReceiver(volReceiver, f);
        } catch (Exception e) { volReceiver = null; }
    }

    private final Runnable hideBarsRun = this::hideBars;

    @SuppressWarnings("deprecation")
    private void hideBars() {
        if ("quay".equals(mode)) return;                     // quầy: giữ thanh trạng thái để thấy thông báo
        View d = getWindow().getDecorView();
        int want = View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                | View.SYSTEM_UI_FLAG_FULLSCREEN
                | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN;
        if (d.getSystemUiVisibility() != want) d.setSystemUiVisibility(want);   // không đặt lại khi đã đúng
    }

    private int dp(int v) {
        return (int) TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v, getResources().getDisplayMetrics());
    }

    private TextView text(String s, int sp, int color, boolean bold) {
        TextView t = new TextView(this);
        t.setText(s);
        t.setTextSize(TypedValue.COMPLEX_UNIT_SP, sp);
        t.setTextColor(color);
        t.setGravity(Gravity.CENTER);
        if (bold) t.setTypeface(t.getTypeface(), android.graphics.Typeface.BOLD);
        return t;
    }

    private Button bigButton(String s) {
        Button b = new Button(this);
        b.setText(s);
        b.setAllCaps(false);
        b.setTextSize(TypedValue.COMPLEX_UNIT_SP, 17);
        b.setTextColor(Color.WHITE);
        b.setPadding(dp(22), dp(14), dp(22), dp(14));
        b.setMinWidth(dp(320));
        b.setFocusable(true);
        final GradientDrawable bg = new GradientDrawable();
        bg.setCornerRadius(dp(14));
        bg.setColor(Color.rgb(48, 30, 90));
        bg.setStroke(dp(2), Color.rgb(90, 70, 140));
        b.setBackground(bg);
        b.setOnFocusChangeListener((v, has) -> {                // điều khiển TV: ô đang chọn sáng viền vàng
            bg.setColor(has ? Color.rgb(124, 58, 237) : Color.rgb(48, 30, 90));
            bg.setStroke(dp(has ? 3 : 2), has ? Color.rgb(255, 210, 26) : Color.rgb(90, 70, 140));
        });
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lp.topMargin = dp(10);
        b.setLayoutParams(lp);
        return b;
    }


    // ======================================================================
    // 2.4 Tự cập nhật: hỏi /api/app/ver → có bản mới → hỏi trên màn hình → tải → trình cài đặt Android
    // (Android vẫn bắt người dùng bấm "Cài đặt"; lần đầu cần bật "cho phép từ nguồn này")
    // ======================================================================
    private final Runnable updCheck = new Runnable() {
        @Override public void run() {
            ui.removeCallbacks(this);
            ui.postDelayed(this, UPD_EVERY_MS);
            checkUpdate(false);
        }
    };

    private int versionCode() {
        try { return getPackageManager().getPackageInfo(getPackageName(), 0).versionCode; }
        catch (Exception e) { return 0; }
    }

    private boolean canInstall() {
        return Build.VERSION.SDK_INT < 26 || getPackageManager().canRequestPackageInstalls();
    }

    private static String readAll(java.io.InputStream in) throws java.io.IOException {
        java.io.ByteArrayOutputStream o = new java.io.ByteArrayOutputStream();
        byte[] b = new byte[8192];
        int n;
        while ((n = in.read(b)) > 0) o.write(b, 0, n);
        return o.toString("UTF-8");
    }

    private void checkUpdate(final boolean manual) {
        if (updBusy) { if (manual) toast("Đang kiểm tra / tải bản mới…"); return; }
        updBusy = true;
        if (manual) toast("Đang kiểm tra bản mới…");
        new Thread(() -> {
            int vc = 0;
            String vn = "";
            try {
                java.net.HttpURLConnection c = (java.net.HttpURLConnection) new java.net.URL(VER_URL + (VER_URL.indexOf('?') >= 0 ? "&_=" : "?_=") + System.currentTimeMillis()).openConnection();
                c.setConnectTimeout(15000);
                c.setReadTimeout(15000);
                c.setUseCaches(false);
                if (c.getResponseCode() == 200) {
                    org.json.JSONObject j = new org.json.JSONObject(readAll(c.getInputStream()));
                    vc = j.optInt("vc", 0);
                    vn = j.optString("vn", "");
                }
                c.disconnect();
            } catch (Exception ignored) {}
            final int fvc = vc;
            final String fvn = vn;
            ui.post(() -> {
                updBusy = false;
                if (fvc <= versionCode()) {
                    if (manual) toast(fvc == 0 ? "Chưa có bản mới được phát hành (hoặc mạng lỗi)" : "Đang dùng bản mới nhất (" + versionName() + ")");
                    return;
                }
                if (!manual && prefs.getInt("upd_skip_vc", 0) == fvc && prefs.getLong("upd_skip_until", 0) > System.currentTimeMillis()) return;
                askUpdate(fvc, fvn, manual);
            });
        }).start();
    }

    /** Trang TV / máy tính bảng ghi window.__bmbOpen = true/false (phòng đang mở hay đóng). Chưa có thì '?'. */
    private static final String PROBE_OPEN = "(function(){try{return typeof window.__bmbOpen==='boolean'?String(window.__bmbOpen):'?'}catch(e){return '?'}})()";

    /** TV / máy tính bảng trong phòng: chỉ hỏi khi PHÒNG ĐANG ĐÓNG (không để khách thấy hộp cài đặt của Android).
     *  Trang chưa báo được tình trạng phòng thì chỉ hỏi trong 9:00–12:00 (giờ nhân viên vào mở quán). Điện thoại / máy quầy hỏi ngay. */
    private void askUpdate(final int vc, final String vn, final boolean manual) {
        if (!manual && ("tv".equals(mode) || "tablet".equals(mode) || "lon".equals(mode))) {
            if (web == null) { ui.postDelayed(() -> askUpdate(vc, vn, false), 10 * 60_000L); return; }
            web.evaluateJavascript(PROBE_OPEN, v -> {
                String s = v == null ? "" : v;
                int h = java.util.Calendar.getInstance().get(java.util.Calendar.HOUR_OF_DAY);
                boolean closed = s.contains("false");
                boolean unknownQuiet = s.contains("?") && h >= 9 && h < 12;
                if (closed || unknownQuiet) showUpdateDialog(vc, vn, false);
                else ui.postDelayed(() -> askUpdate(vc, vn, false), 10 * 60_000L);
            });
            return;
        }
        showUpdateDialog(vc, vn, manual);
    }

    private void showUpdateDialog(final int vc, final String vn, final boolean manual) {
        if (openDialog != null && openDialog.isShowing()) { if (!manual) ui.postDelayed(() -> askUpdate(vc, vn, false), 5 * 60_000L); return; }
        openDialog = new AlertDialog.Builder(this, android.R.style.Theme_Material_Dialog_Alert)
                .setTitle("Có bản " + APP + " mới " + vn)
                .setMessage("Đang dùng bản " + versionName() + ". Cập nhật mất khoảng 1 phút, " + (LITE ? "cài xong mở lại " + APP + " bằng biểu tượng (Lite không tự mở)." : "sau đó " + APP + " tự mở lại.") + "\n\nBấm \"Cập nhật ngay\", rồi bấm \"Cài đặt\" trên hộp của Android.")
                .setPositiveButton("Cập nhật ngay", (d, w) -> startUpdate(vc))
                .setNegativeButton("Để sau", (d, w) -> skipUpdate(vc))
                .setOnDismissListener(d -> hideBars())
                .create();
        openDialog.show();
        final AlertDialog shown = openDialog;
        ui.postDelayed(() -> { if (shown.isShowing()) { shown.dismiss(); skipUpdate(vc); } }, 180_000);   // 3 phút cho nhân viên kịp bấm; không ai bấm: hỏi lại sau
    }

    private void skipUpdate(int vc) {
        long wait = "quay".equals(mode) ? 12 * 3600_000L : 2 * 3600_000L;   // TV / máy tính bảng không ai bấm thì 2 giờ sau hỏi lại
        prefs.edit().putInt("upd_skip_vc", vc).putLong("upd_skip_until", System.currentTimeMillis() + wait).apply();
    }

    private void startUpdate(int vc) {
        if (!canInstall()) {
            updWaitVc = vc;
            toast("Bật \"Cho phép từ nguồn này\" cho " + APP + " rồi bấm Quay lại — máy sẽ tự tải bản mới.");
            try {
                startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + getPackageName())).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            } catch (Exception e) {
                openSettings(Settings.ACTION_SECURITY_SETTINGS);
            }
            return;
        }
        downloadAndInstall(vc);
    }

    private void downloadAndInstall(final int vc) { taiVaCai(APK_URL + "?v=" + vc, getPackageName(), APP, vc); }

    /** Tải APK rồi giao cho trình cài đặt Android. pkg = gói sẽ cài (Lite dùng để cài BMBPlayer bản đầy đủ, gói khác nhưng cùng khoá ký). */
    private void taiVaCai(final String url, final String pkg, final String ten, final int vc) {
        if (updBusy) return;
        updBusy = true;
        toast("Đang tải " + ten + " bản mới…");
        new Thread(() -> {
            String err = null;
            android.content.pm.PackageInstaller.Session s = null;
            java.net.HttpURLConnection c = null;
            try {
                c = (java.net.HttpURLConnection) new java.net.URL(url).openConnection();
                c.setConnectTimeout(20000);
                c.setReadTimeout(60000);
                c.setUseCaches(false);
                if (c.getResponseCode() != 200) throw new Exception("máy chủ trả " + c.getResponseCode());
                long len = c.getContentLength();
                android.content.pm.PackageInstaller pi = getPackageManager().getPackageInstaller();
                android.content.pm.PackageInstaller.SessionParams p = new android.content.pm.PackageInstaller.SessionParams(android.content.pm.PackageInstaller.SessionParams.MODE_FULL_INSTALL);
                p.setAppPackageName(pkg);
                if (len > 0) p.setSize(len);
                int id = pi.createSession(p);
                s = pi.openSession(id);
                java.io.InputStream in = c.getInputStream();
                java.io.OutputStream out = s.openWrite("bmbplayer.apk", 0, len > 0 ? len : -1);
                try {
                    byte[] buf = new byte[65536];
                    int n;
                    while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
                    s.fsync(out);
                } finally {
                    try { out.close(); } catch (Exception ignored) {}
                    try { in.close(); } catch (Exception ignored) {}
                }
                Intent cb = new Intent(this, InstallReceiver.class);
                int fl = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 31 ? 0x02000000 /* FLAG_MUTABLE: hệ thống gắn kết quả vào */ : 0);
                PendingIntent pend = PendingIntent.getBroadcast(this, id, cb, fl);
                s.commit(pend.getIntentSender());
                s.close();
                s = null;
                prefs.edit().putString("upd_msg", "Đã tải bản " + vc + ", chờ bấm Cài đặt").apply();
            } catch (Exception e) {
                err = e.getMessage();
                if (s != null) { try { s.abandon(); } catch (Exception ignored) {} }
            } finally {
                if (c != null) { try { c.disconnect(); } catch (Exception ignored) {} }
            }
            final String fe = err;
            ui.post(() -> { updBusy = false; if (fe != null) { toast("Tải bản mới lỗi: " + fe); prefs.edit().putString("upd_msg", "Tải bản mới lỗi: " + fe).apply(); } });
        }).start();
    }

    private void toast(String s) {
        Toast.makeText(this, s, Toast.LENGTH_LONG).show();
    }
}
