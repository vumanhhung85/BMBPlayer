package vn.boommusicbox.bmbplayer;

import android.app.Presentation;
import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.hardware.display.DisplayManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.SystemClock;
import android.view.Display;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.webkit.CookieManager;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;

/**
 * 3.8b — chế độ "CÂY CHỌN BÀI 2 MÀN": một máy Android có màn cảm ứng + cổng HDMI ra TV.
 *  - Màn cảm ứng (màn chính của app) vẫn là máy chọn bài MÀN LỚN như chế độ "lon" (không đổi gì).
 *  - Màn HDMI (màn phụ) mở trang TV (https://bmb.id.vn/) bằng Presentation của Android, trình duyệt riêng, tự nhận là "(tv)".
 *  - TV tắt/bật, rút/cắm HDMI, đổi độ phân giải → màn phụ mất rồi có lại: tự dựng lại trang TV, không văng app
 *    (đây đúng là chỗ phần mềm KTV cũ trên cây hay lỗi: cây vẫn chạy mà TV đen).
 *  - TV 4K: xin màn phụ xuất ≤ 1080p (nếu máy cho) để đỡ nặng.
 *  - Canh treo nhẹ: 30 giây hỏi trang một lần, 3 phút không trả lời thì dựng lại.
 * Thử khi chưa có cây: adb shell settings put global overlay_display_devices "1920x1080/240" (màn phụ giả, nổi trên màn hiện tại).
 */
final class CayTv implements DisplayManager.DisplayListener {

    private static final String URL_TV = "https://bmb.id.vn/";
    private static final long WD_MS = 30_000L, WD_STALL_MS = 3 * 60_000L, REPICK_MS = 1500L;

    private final MainActivity act;
    private final Handler ui;
    private final DisplayManager dm;
    private Presentation pres;
    private FrameLayout box;
    private WebView tv;
    private int dispId = -1;
    private boolean on = false, closing = false;
    private long lastPong = 0, goneWindow = 0;
    private int goneCount = 0;
    /** 3.8c: CSS "chế độ nhẹ" tiêm vào trang (không sửa web, chỉ chế độ cây): hiệu ứng chạy 1 lần rồi dừng, bỏ làm mờ nền / đổ bóng hộp.
     *  Dùng .01ms thay vì none để các sự kiện animationend / transitionend vẫn bắn (trang có thể chờ chúng để ẩn lớp phủ).
     *  Trang TV: máy này HDMI báo mật độ 2x (960×540 CSS px) nên sàn 124px của mã QR thành 23% chiều cao thay vì 15% → đặt lại theo vh. */
    private static final String LITE_CSS = "*,*::before,*::after{animation-duration:.01ms!important;animation-delay:0s!important;animation-iteration-count:1!important;"
            + "transition-duration:.01ms!important;transition-delay:0s!important;backdrop-filter:none!important;-webkit-backdrop-filter:none!important;box-shadow:none!important}";
    private static final String TV_CSS = ":root{--gqrS:17.3vh!important}";

    /** Tiêm CSS vào trang vừa tải xong. tv=true: trang TV (thêm chỉnh QR). Chế độ nhẹ tắt (menu nhân viên) thì chỉ chỉnh QR cho trang TV. */
    static void injectCss(WebView w, boolean tv, boolean lite) {
        if (w == null) return;
        String css = (lite ? LITE_CSS : "") + (tv ? TV_CSS : "");
        if (css.isEmpty()) return;
        final String js = "(function(){try{var id='bmb-cay-css',o=document.getElementById(id);if(o)o.remove();var s=document.createElement('style');s.id=id;s.textContent="
                + org.json.JSONObject.quote(css) + ";(document.head||document.documentElement).appendChild(s);}catch(e){}})()";
        try { w.evaluateJavascript(js, null); } catch (Throwable ignored) {}
    }

    String status = "chưa bật";          // hiện trong menu nhân viên
    int lost = 0;                        // số lần màn TV mất (từ lúc mở app)

    CayTv(MainActivity a, Handler ui) {
        this.act = a;
        this.ui = ui;
        this.dm = (DisplayManager) a.getSystemService(Context.DISPLAY_SERVICE);
    }

    boolean isOn() { return on; }

    void start() {
        if (on || dm == null) return;
        on = true;
        try { dm.registerDisplayListener(this, ui); } catch (Throwable ignored) {}
        pick();
        ui.removeCallbacks(wd);
        ui.postDelayed(wd, WD_MS);
    }

    void stop() {
        if (!on) return;
        on = false;
        try { dm.unregisterDisplayListener(this); } catch (Throwable ignored) {}
        ui.removeCallbacks(wd);
        ui.removeCallbacks(pickRun);
        close();
        status = "đã tắt";
    }

    /** Tải lại trang TV (menu nhân viên) */
    void reload() {
        if (tv != null) tv.loadUrl(URL_TV);
        else pick();
    }

    private final Runnable pickRun = this::pick;

    private Display find() {
        try {
            Display[] ds = dm.getDisplays(DisplayManager.DISPLAY_CATEGORY_PRESENTATION);
            if (ds != null) for (Display d : ds) if (d != null && d.getDisplayId() != Display.DEFAULT_DISPLAY && d.isValid()) return d;
        } catch (Throwable ignored) {}
        return null;
    }

    private void pick() {
        if (!on || pres != null || act.isFinishing()) return;
        Display d = find();
        if (d == null) { status = "CHƯA THẤY màn TV (HDMI)"; return; }
        show(d);
    }

    private void show(Display d) {
        try {
            dispId = d.getDisplayId();
            pres = new Presentation(act, d, android.R.style.Theme_Black_NoTitleBar_Fullscreen) {
                @Override protected void onCreate(Bundle b) {
                    super.onCreate(b);
                    getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON | WindowManager.LayoutParams.FLAG_FULLSCREEN);
                }
            };
            box = new FrameLayout(pres.getContext());
            box.setBackgroundColor(Color.BLACK);
            pres.setContentView(box);
            pres.setCancelable(false);
            pres.setOnDismissListener(x -> onGone());
            String mode = limit1080(pres, d);
            pres.show();
            makeWeb();
            status = "đang xuất ra TV (" + d.getName() + ", " + size(d) + mode + ")";
        } catch (Throwable e) {           // InvalidDisplayException: màn vừa mất
            status = "lỗi mở màn TV: " + e.getClass().getSimpleName();
            Presentation p = pres; pres = null; box = null; destroyWeb();
            if (p != null) { try { p.dismiss(); } catch (Throwable ignored) {} }
            if (on) { ui.removeCallbacks(pickRun); ui.postDelayed(pickRun, 5000); }
        }
    }

    private static String size(Display d) {
        try {
            android.graphics.Point p = new android.graphics.Point();
            d.getRealSize(p);
            return p.x + "×" + p.y;
        } catch (Throwable e) { return "?"; }
    }

    /** TV 4K: xin xuất chế độ ≤1080p cùng tần số quét (nếu máy hỗ trợ). Đang ≤1080p thì không đụng (đổi chế độ HDMI làm TV chớp đen). */
    private static String limit1080(Presentation p, Display d) {
        if (Build.VERSION.SDK_INT < 23) return "";
        try {
            Display.Mode cur = d.getMode();
            if (Math.min(cur.getPhysicalWidth(), cur.getPhysicalHeight()) <= 1080) return "";
            Display.Mode best = null;
            for (Display.Mode m : d.getSupportedModes()) {
                int h = Math.min(m.getPhysicalWidth(), m.getPhysicalHeight());
                if (h > 1080 || h < 720) continue;
                if (best == null) { best = m; continue; }
                int bh = Math.min(best.getPhysicalWidth(), best.getPhysicalHeight());
                float df = Math.abs(m.getRefreshRate() - cur.getRefreshRate()), bdf = Math.abs(best.getRefreshRate() - cur.getRefreshRate());
                if (h > bh || (h == bh && df < bdf)) best = m;
            }
            if (best == null) return ", TV 4K: máy không có chế độ 1080p";
            WindowManager.LayoutParams lp = p.getWindow().getAttributes();
            lp.preferredDisplayModeId = best.getModeId();
            p.getWindow().setAttributes(lp);
            return ", xin 1080p";
        } catch (Throwable e) { return ""; }
    }

    private void makeWeb() {
        if (box == null) return;
        Context c = box.getContext();
        WebView w;
        try { w = new WebView(c); } catch (Throwable e) { status = "máy thiếu Android System WebView"; return; }
        tv = w;
        lastPong = SystemClock.elapsedRealtime();
        w.setBackgroundColor(Color.BLACK);
        w.setKeepScreenOn(true);
        w.setFocusable(false);                       // màn TV không nhận phím / chạm; mọi điều khiển ở màn cảm ứng
        WebSettings s = w.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);                // nhớ phòng đã gán (khoá bmb_r_tv, khác khoá máy chọn bài bmb_r_tb)
        s.setDatabaseEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setLoadWithOverviewMode(true);
        s.setUseWideViewPort(true);
        s.setTextZoom(100);
        s.setSupportZoom(false);
        s.setBuiltInZoomControls(false);
        s.setSupportMultipleWindows(false);
        s.setJavaScriptCanOpenWindowsAutomatically(false);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setCacheMode(WebSettings.LOAD_DEFAULT);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);   // NAS http trong mạng quán (xem shouldInterceptRequest)
        String ua = s.getUserAgentString();
        int i = ua.indexOf(" BMBPlayerApp/");
        if (i >= 0) ua = ua.substring(0, i);
        s.setUserAgentString(ua + " BMBPlayerApp/" + act.verForUa() + " (tv)");
        try {
            CookieManager cm = CookieManager.getInstance();
            cm.setAcceptCookie(true);
            cm.setAcceptThirdPartyCookies(w, true);
        } catch (Throwable ignored) {}
        w.setWebViewClient(new Client());
        w.setWebChromeClient(new WebChromeClient() {
            @Override public Bitmap getDefaultVideoPoster() {
                Bitmap b = Bitmap.createBitmap(1, 1, Bitmap.Config.ARGB_8888);
                b.eraseColor(Color.TRANSPARENT);
                return b;
            }
        });
        w.addJavascriptInterface(act.newBridge(), "BMBNative");          // âm lượng hệ thống, thông số máy (như TV thường)
        box.addView(w, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        w.loadUrl(URL_TV);
    }

    private void destroyWeb() {
        WebView w = tv;
        tv = null;
        if (w == null) return;
        try {
            if (w.getParent() instanceof ViewGroup) ((ViewGroup) w.getParent()).removeView(w);
            w.stopLoading();
            w.setWebChromeClient(null);
            w.destroy();
        } catch (Throwable ignored) {}
    }

    /** Tự đóng (đổi chế độ / thoát app): không tính là mất màn */
    private void close() {
        closing = true;
        Presentation p = pres;
        pres = null;
        destroyWeb();
        box = null;
        if (p != null) { try { p.dismiss(); } catch (Throwable ignored) {} }
        closing = false;
        dispId = -1;
    }

    /** Màn phụ bị hệ thống gỡ (TV tắt / rút HDMI / đổi độ phân giải) → dựng lại khi màn có lại */
    private void onGone() {
        if (closing) return;
        pres = null;
        destroyWeb();
        box = null;
        dispId = -1;
        lost++;
        status = "mất màn TV lúc " + android.text.format.DateFormat.format("HH:mm:ss", System.currentTimeMillis()) + ", đang chờ có lại";
        act.cayRecord("màn TV (HDMI) mất");
        if (on) { ui.removeCallbacks(pickRun); ui.postDelayed(pickRun, REPICK_MS); }
    }

    // DisplayListener
    @Override public void onDisplayAdded(int id) { if (on && pres == null) { ui.removeCallbacks(pickRun); ui.postDelayed(pickRun, REPICK_MS); } }
    @Override public void onDisplayRemoved(int id) { if (id == dispId && pres != null) { try { pres.dismiss(); } catch (Throwable ignored) {} } }
    @Override public void onDisplayChanged(int id) { if (on && pres == null) { ui.removeCallbacks(pickRun); ui.postDelayed(pickRun, REPICK_MS); } }

    /** Canh treo nhẹ: một lệnh JS rỗng mỗi 30 giây */
    private final Runnable wd = new Runnable() {
        @Override public void run() {
            if (!on) return;
            long now = SystemClock.elapsedRealtime();
            if (tv != null) {
                if (now - lastPong > WD_STALL_MS) {
                    act.cayRecord("trang TV không phản hồi, dựng lại");
                    destroyWeb();
                    makeWeb();
                } else {
                    try { tv.evaluateJavascript("1", v -> lastPong = SystemClock.elapsedRealtime()); } catch (Throwable ignored) {}
                }
            } else if (pres == null) pick();
            ui.postDelayed(this, WD_MS);
        }
    };

    private class Client extends WebViewClient {
        @Override
        public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest req) {
            try {
                Uri u = req.getUrl();
                if (u != null && "http".equalsIgnoreCase(u.getScheme()) && !MainActivity.lanHost(u.getHost())) {
                    return new WebResourceResponse("text/plain", "utf-8", 403, "Blocked", null, new java.io.ByteArrayInputStream(new byte[0]));
                }
                if (req.isForMainFrame() && "GET".equalsIgnoreCase(req.getMethod())) {
                    WebResourceResponse r = act.compatFetch(u, req.getRequestHeaders());   // WebView cũ: chèn lớp tương thích như TV thường
                    if (r != null) return r;
                }
            } catch (Throwable ignored) {}
            return null;
        }

        @Override
        public void onPageFinished(WebView view, String url) {
            if (view == tv) injectCss(view, true, act.cayLite());
        }

        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
            return req.isForMainFrame() && !MainActivity.allowed(req.getUrl());   // màn TV chỉ mở trang của hệ thống mình
        }

        @SuppressWarnings("deprecation")
        @Override
        public boolean shouldOverrideUrlLoading(WebView view, String url) {
            return !MainActivity.allowed(Uri.parse(url));
        }

        @Override
        public void onReceivedError(WebView view, WebResourceRequest req, android.webkit.WebResourceError err) {
            if (req.isForMainFrame() && view == tv) ui.postDelayed(() -> { if (view == tv) tv.loadUrl(URL_TV); }, 10_000);   // mất mạng lúc mở: thử lại sau 10 giây
        }

        @Override
        public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
            if (view == tv) {
                long now = SystemClock.elapsedRealtime();
                if (now - goneWindow > 120_000L) { goneWindow = now; goneCount = 0; }
                goneCount++;
                act.cayRecord(detail != null && detail.didCrash() ? "trang TV lỗi trình hiển thị" : "trang TV bị tắt (thiếu RAM)");
                destroyWeb();
                ui.postDelayed(() -> { if (on && tv == null && pres != null) makeWeb(); }, goneCount > 3 ? 30_000 : 800);
            } else {
                try { view.destroy(); } catch (Throwable ignored) {}
            }
            return true;
        }
    }
}
