package vn.boommusicbox.bmbplayer;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** Bật máy (hoặc vừa cập nhật app) → tự mở BMBPlayer.
 *  Android 4.x–9: luôn mở được. Android 10+: cần quyền "Hiển thị trên ứng dụng khác" (app tự hỏi lần đầu)
 *  hoặc chọn BMBPlayer làm màn hình chính. */
public class BootReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null || intent.getAction() == null) return;
        android.content.SharedPreferences sp = context.getSharedPreferences(MainActivity.PREFS, Context.MODE_PRIVATE);
        if ("quay".equals(sp.getString(MainActivity.K_MODE, ""))) {    // chế độ Quầy: chỉ bật dịch vụ nhận đơn ở nền, không mở màn hình
            QuayService.start(context);
            return;
        }
        if (!sp.getBoolean(MainActivity.K_AUTOSTART, true)) return;
        if ("tablet".equals(sp.getString(MainActivity.K_MODE, ""))) return;   // máy tính bảng: không tự mở, nhân viên mở khi cần (máy màn lớn "lon" thì tự mở như TV)
        Intent open = new Intent(context, MainActivity.class);
        open.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        open.putExtra("boot", true);
        try {
            context.startActivity(open);
            // 3.6: chỉ lúc BẬT MÁY (không phải vừa cập nhật app): app khác (karabox…) khởi động sau hay đè lên → đưa BMBPlayer lên lại ở vài mốc, rồi dừng hẳn
            if (!"android.intent.action.MY_PACKAGE_REPLACED".equals(intent.getAction())
                    && android.os.SystemClock.elapsedRealtime() < 3 * 60 * 1000L) scheduleReFront(context.getApplicationContext());
        } catch (Exception ignored) {
            // Máy chặn mở từ nền: người dùng mở bằng biểu tượng, hoặc chọn BMBPlayer làm màn hình chính
        }
    }

    /** Mốc kiểm tra sau khi bật máy (giây). Sau mốc cuối KHÔNG làm gì nữa để nhân viên mở karabox dùng khi cần. */
    private static final long[] REFRONT_SEC = {5, 15, 30, 45};

    private static void scheduleReFront(final Context app) {
        final android.os.Handler h = new android.os.Handler(android.os.Looper.getMainLooper());
        for (long sec : REFRONT_SEC) {
            h.postDelayed(new Runnable() {
                @Override public void run() {
                    if (MainActivity.inFront) {          // BMBPlayer đang ở trên cùng: chỉ xem âm lượng có bị kéo về 0 không (rất nhẹ, không đụng video)
                        if (volZero(app)) MainActivity.restoreVol(app);
                        return;
                    }
                    Intent i = new Intent(app, MainActivity.class);
                    i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT | Intent.FLAG_ACTIVITY_SINGLE_TOP);
                    try { app.startActivity(i); } catch (Exception ignored) { }
                    // karabox hay kéo âm lượng hệ thống xuống: trả về mức trang đã đặt (75…), sau khi BMB lên hình
                    h.postDelayed(new Runnable() { @Override public void run() { MainActivity.restoreVol(app); } }, 1500);
                }
            }, sec * 1000L);
        }
    }

    private static boolean volZero(Context c) {
        android.media.AudioManager am = (android.media.AudioManager) c.getSystemService(Context.AUDIO_SERVICE);
        return am != null && am.getStreamVolume(android.media.AudioManager.STREAM_MUSIC) == 0;
    }
}
