/* ============================================================
   BMBPlayer — Worker "bmbplayer" (một Worker cho cả hệ thống, deploy MỘT lần bằng wrangler)
   BMBPlayer = chọn bài hát + gọi lễ tân (trước đây là 2 app BMBPlayer và BMB Order)
   ============================================================
   TRANG (Worker static assets, https://bmb.id.vn):
     index.html  — TV: phát bài; chưa gán phòng thì hiện mã 6 số + QR để quầy gán; phòng mở thì hiện
                   QR khách ở góc trái (QR này mở remote.html: chọn bài + gọi lễ tân). Mỗi lượt mở là QR mới.
     remote.html — Khách / máy tính bảng trong phòng: tab Chọn bài + tab Gọi lễ tân.
     quay.html   — Quầy: hàng đợi đơn, mở/đóng phòng, lịch sử, menu, tài khoản, và tab TV & phòng
                   (gán TV, xem/đổi QR khách, gỡ máy tính bảng, admin thêm/xoá phòng, in thẻ đánh giá).
     kho.html, nhac.html — kho karaoke và nhạc TV (Worker kho-karaoke / nhac-playlist riêng, không đổi).

   ĐƯỜNG DẪN CỦA WORKER:
     POST /api               — API quầy + gọi lễ tân (body JSON {action,...}), giữ đúng tên action cũ của Order.
     GET  /ws                — WebSocket kênh phòng (TV / máy tính bảng / điện thoại khách).
     GET  /quay/ws           — WebSocket "cái chuông" của màn quầy (mỗi chi nhánh một QuayHub): có đơn / đổi trạng thái
                               / mở-đóng phòng thì quầy tải lại ngay. Phiên quầy gửi qua Sec-WebSocket-Protocol 'tok.<phiên>'.
     POST /api/tv/pair/*     — TV (hoặc máy tính bảng, kind:'tb') chưa gán phòng xin mã 6 số, chờ quầy gán.
                               Máy tính bảng gán xong nhận thêm quyền thiết bị (dv) của chi nhánh.
     POST /api/tablet/claim  — máy tính bảng ĐÃ có quyền thiết bị quét QR trên TV để vào/đổi phòng (cùng chi nhánh).
     POST /api/tokcheck      — TV / máy tính bảng hỏi mã còn dùng được không.
     /nhac/ws, /api/nhac/*   — kênh tức thì của nhac.html (nghe nhạc trên TV).
     GET  /api/lib/src       — TV hỏi bài có trong thư viện video lưu sẵn không (R2 "taivideo-files", binding LIB; cần vé TV).
     GET  /lib/<thư mục>/<mã>.mp4 — phát file thư viện (link ký riêng 6 giờ, hỗ trợ tua). Bật theo chi nhánh ở quay.html → Cài đặt.

   DỮ LIỆU: D1 `bmb_data` dùng chung với app quản lý BMB (chi_nhanh, tai_khoan, nhat_ky, luu_luong_truy_cap)
   + bảng riêng order_phong, order_mon_mau, order_menu, order_don, order_chan_tb, order_gioi_han
   (giữ nguyên tên bảng cũ để không phải chuyển dữ liệu). Kênh phòng + mã TV/QR nằm trong Durable Object.

   PHÂN QUYỀN (vai_tro trong tai_khoan):
     admin   — mọi chi nhánh (chọn chi nhánh trên quay.html, gửi kèm branchId); thêm/xoá phòng
     manager — chi nhánh của mình: xử lý đơn, sửa menu, tài khoản QUẦY, gỡ máy tính bảng
     quay    — chi nhánh của mình: xử lý đơn, mở/đóng phòng, gán TV, đổi QR khách, chặn thiết bị;
               sửa menu chỉ khi order_sua_menu = 1
     kythuat / kythuat_mang — không vào được quầy

   KHÁCH GỌI PHỤC VỤ: không còn QR dán bàn / mã 4 số. Khách quét QR trên TV (chỉ đúng lượt đang mở);
   máy tính bảng dùng mã máy tính bảng (theo phòng qua mọi lượt; phòng đóng vẫn gửi được nhưng bị đánh dấu nghi ngờ).
   Nguồn đơn (QR / TABLET) lấy theo loại mã, không tin client.

   PHIÊN QUẦY: token riêng (ký bằng SESSION_SECRET), mỗi request đọc lại tai_khoan: khoá / đổi vai trò /
   đổi mật khẩu có hiệu lực ngay. MẬT KHẨU: chuẩn BMB (PBKDF2 của SHA256(username::matkhau::boom)).

   NGÀY KINH DOANH: 06:00 → 06:00 sáng hôm sau (GIO_CHOT_NGAY).

   CẤU HÌNH (xem README-BMBPlayer.md):
     Secret : SESSION_SECRET (GIỐNG HỆT bmb-order-worker cũ → phiên quầy đang mở không bị đá ra),
              SECRET (chuỗi ngẫu nhiên dài, ký mã TV/QR), GUEST_SECRET (GIỐNG HỆT kho-karaoke),
              APP_PASS (mật khẩu nhac.html) · tuỳ chọn: LEGACY_SECRET, NHAC_PASS
     Biến   : ALLOWED_ORIGINS (mặc định https://bmb.id.vn), NET_CHECK (off|warn|on), TB_NET (on|off)
     Binding: D1 DB → bmb_data ; Durable Object ROOM → Room, REG → Registry, NHAC → NhacRoom, QHUB → QuayHub
   THÔNG BÁO ĐẨY (Web Push, 10/2026): mỗi máy bật trong quay.html (nút 🔔) → đơn mới hiện thông báo có nút Tiếp nhận,
     đã xác nhận → nút Đã xong (sw-quay.js gọi action push.act, có chữ ký). Máy đang mở trang quầy thì không đẩy trùng.
     Bảng order_push_sub + order_meta (khoá VAPID — đừng xoá) tự tạo. Biến PUSH_LETAN=0 tắt đẩy (chuông WebSocket vẫn chạy). NHAC_PHUT (mặc định 3; 0 = tắt): đơn MỚI quá hạn chưa tiếp nhận thì đẩy thêm 1 thông báo nhắc.
   TELEGRAM: yêu cầu gọi lễ tân (mới / xác nhận / đã phục vụ / huỷ) báo cho quản lý + nhân viên quầy chi nhánh (xem tgDon: có nút Tiếp nhận / Đã xong / Huỷ / Đã nhập POS ngay trên Telegram). CHƯA CÓ: nhắc lại khi quá hạn (SLA); học IP chi nhánh
   ============================================================ */
import { DurableObject, WorkerEntrypoint } from 'cloudflare:workers';

const enc = new TextEncoder();
const ID_RE = /^[A-Za-z0-9_-]{1,40}$/;                                  // mã phòng = order_phong.id của Order (vd P1A2B3C4D5E6)
const TOKEN_RE = /^([A-Za-z0-9_-]{1,40})\.(\d{1,6})\.([\w-]{22})$/;
const ACTIONS = new Set(['add', 'play', 'next', 'replay', 'mute', 'vol', 'prio', 'up', 'remove', 'hello', 'seek', 'mix', 'karaoke']);   // mix = phát một mix Nghe nhạc (Worker dựng lệnh), karaoke = thoát Nghe nhạc, hát hàng chờ
const MAX_MSG = 4096, MAX_STATE = 131072, MAX_REMOTES = 2, RATE_PER_SEC = 15;
const SVC_ACTIVE_MS = 2 * 3600 * 1000, SVC_DONE_MS = 15 * 1000;     // yêu cầu gọi lễ tân trên TV: đang xử lý hiện tối đa 2 giờ; xong/huỷ hiện 15 giây
/* 11/2026 — lệnh không bao giờ mất: điện thoại / máy tính bảng gắn mã lệnh (cid) cho lệnh quan trọng. Room giữ lệnh ('pend') tới khi TV báo
   đã nhận ('ack'); TV vắng / mạng TV im thì giữ, TV nối lại là giao ngay. TV bỏ lệnh trùng mã nên gửi lại bao nhiêu lần cũng không thêm bài 2 lần.
   Hạn giữ theo loại lệnh: chọn bài 3 phút; ưu tiên / lên / xoá 1 phút; qua bài / hát lại 30 giây; phát-dừng / tắt tiếng 20 giây (để lâu thành lệnh lạ). */
const CMD_TTL = { add: 180000, mix: 180000, prio: 60000, up: 60000, remove: 60000, next: 30000, replay: 30000, karaoke: 30000, play: 20000, mute: 20000 };
const CID_RE = /^[A-Za-z0-9]{8,16}$/, PEND_MAX = 60, PEND_OK_MS = 10 * 60000;
const TV_SONG_MS = 45000, TV_REAP_MS = 60000;   // TV ping 10 giây/lần (trang cũ 25 giây): im > 45 giây = coi là mất (báo điện thoại); im > 60 giây = đóng socket ma

/* ---------- Mã ---------- */
const b64uB = u8 => btoa(String.fromCharCode(...u8)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
async function hmac(secret, text){
  const k = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return b64uB(new Uint8Array(await crypto.subtle.sign('HMAC', k, enc.encode(text)))).slice(0, 22);
}
/* Vé khách cho kho-karaoke: <mã phòng>.<hết hạn ms>.<chữ ký> — Worker kho kiểm bằng cùng GUEST_SECRET */
async function guestTicket(env, id){
  if(!env.GUEST_SECRET) return '';
  const payload = id + '.' + (Date.now() + 8 * 3600 * 1000);
  return payload + '.' + await hmac(env.GUEST_SECRET, 'guest|' + payload);
}
const same = (a, b) => { a = String(a); b = String(b); let d = a.length ^ b.length; for(let i = 0; i < Math.max(a.length, b.length); i++) d |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0); return d === 0; };
async function mkToken(env, id, kind, gen){ return id + '.' + gen + '.' + await hmac(env.SECRET, id + '|' + kind + '|' + gen); }
function parseToken(t){ const m = TOKEN_RE.exec(String(t || '')); return m ? { id: m[1], gen: +m[2], sig: m[3] } : null; }
/* Quyền thiết bị của máy tính bảng: dv.<chi nhánh (base64url)>.<đời>.<ngẫu nhiên>.<chữ ký>
   Quầy cấp khi gán máy tính bảng bằng mã 6 số. Có quyền này máy mới tự quét QR trên TV để vào/đổi phòng (cùng chi nhánh).
   Quản lý bấm "Thu hồi mọi máy tính bảng" → tăng đời của chi nhánh → mọi quyền cũ hết hiệu lực. */
const DV_RE = /^dv\.([A-Za-z0-9_-]{1,80})\.(\d{1,6})\.([A-Za-z0-9_-]{10})\.([\w-]{22})$/;
const b64uS = t => b64uB(enc.encode(String(t)));
const unb64uS = t => { try{ const b = atob(String(t).replace(/-/g, '+').replace(/_/g, '/')); return new TextDecoder().decode(Uint8Array.from(b, c => c.charCodeAt(0))); }catch(e){ return ''; } };
async function devGen(env, branch, bump){ const r = await callR(regStub(env), '/dev/gen', { branch: String(branch || ''), bump: !!bump }); return +(r.data && r.data.gen) || 0; }
async function mkDev(env, branch){
  const gen = await devGen(env, branch), rnd = b64uB(crypto.getRandomValues(new Uint8Array(8))).slice(0, 10);
  return 'dv.' + b64uS(branch) + '.' + gen + '.' + rnd + '.' + await hmac(env.SECRET, 'dev|' + branch + '|' + gen + '|' + rnd);
}
async function devOk(env, t){                         // trả mã chi nhánh nếu quyền thiết bị còn hiệu lực
  const m = DV_RE.exec(String(t || '')); if(!m) return '';
  const branch = unb64uS(m[1]), gen = +m[2];
  if(!branch || !same(m[4], await hmac(env.SECRET, 'dev|' + branch + '|' + gen + '|' + m[3]))) return '';
  return gen === await devGen(env, branch) ? branch : '';
}

/* ---------- Tiện ích ---------- */
const origins = env => String(env.ALLOWED_ORIGINS || 'https://bmb.id.vn').split(',').map(s => s.trim()).filter(Boolean);
function cors(req, env){
  const o = req.headers.get('Origin');
  const h = { 'Vary': 'Origin', 'Access-Control-Allow-Headers': 'content-type, x-pass, x-session', 'Access-Control-Allow-Methods': 'GET, POST, PUT, OPTIONS' };
  if(o && origins(env).includes(o)) h['Access-Control-Allow-Origin'] = o;
  return h;
}
const jres = (data, status, extra) => new Response(JSON.stringify(data), { status: status || 200, headers: Object.assign({ 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }, extra || {}) });
function netKey(ip){                                   // IPv6: so theo 4 nhóm đầu (cùng /64), IPv4: cả địa chỉ
  ip = String(ip || '');
  return ip.includes(':') ? ip.split(':').slice(0, 4).join(':') : ip;
}



// ---------------- Ngưỡng giới hạn ----------------
const MAX_BODY_BYTES = 8 * 1024;
const MAX_ITEMS = 20;
const MAX_QTY = 50;
const MAX_NOTE = 200;
const MO_MAX_DON_CHO = 4;
const MO_GIAN_CACH_MS = 5 * 1000;
const DONG_MAX_DON_CHO = 1;
const DONG_GIAN_CACH_MS = 60 * 1000;
const MAX_DON_10_PHUT = 12;
const MAX_DON_CHO_CHI_NHANH = 100;

const LOGIN_KHOA_MS = 15 * 60 * 1000;   // giống BMB: 5 lần sai / 15 phút theo username
const LOGIN_MAX_SAI_USER = 5;
const LOGIN_MAX_SAI_IP = 30;            // thêm lớp theo IP (nhiều nhân viên chung mạng quán)
const MA4_WINDOW_MS = 10 * 60 * 1000;
const MA4_MAX_IP = 30;
const FEED_MAX_DON = 400;
const MAX_PHONG_MOI_LAN = 50;
const CHAN_TB_MS = 24 * 3600 * 1000;

const VAI_TRO_ORDER = ['admin', 'manager', 'quay'];

// Nhóm món — thứ tự này cũng là thứ tự hiện cho khách. 'dv' = dịch vụ/báo sự cố (bật/tắt, không số lượng)
const NHOM = ['bia', 'nuoc', 'an', 'khac', 'dv'];
const loaiTheoNhom = nhom => nhom === 'dv' ? 'SV' : 'DR';
const nhomHopLe = v => NHOM.includes(v) ? v : '';
// Icon là emoji chọn từ thư viện — chặn ký tự HTML phòng khi bị gửi bậy
// Icon món: emoji, hoặc 'img:<10 hex>' = ảnh trong R2 (khóa mon/<10 hex>, xem khối "Ảnh món" phía dưới)
const iconChu = v => (/^img:[0-9a-f]{10}$/.test(String(v || '')) ? '' : String(v || ''));
const iconHopLe = v => { const x = s(v, 16); return /[<>&"'`]/.test(x) ? '' : x; };
const tenHopLe = (v, max = 60) => s(v, max).replace(/[\u0000-\u001F\u007F]/g, '').replace(/\s+/g, ' ');
// Sắp món: theo nhóm, rồi theo thứ tự chi nhánh tự xếp
const sapMon = (a, b) => (NHOM.indexOf(a.nhom) - NHOM.indexOf(b.nhom)) || (a.thu_tu - b.thu_tu) || (a.id - b.id);
const maNgauNhien = (tienTo, dai) => {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  return tienTo + [...crypto.getRandomValues(new Uint8Array(dai))].map(x => A[x % A.length]).join('');
};
const PBKDF2_ITER = 100000;
const SESSION_TTL_SEC = 12 * 3600;

// ---------------- Trả lời ----------------
function ok(data) { return json({ ok: true, ...data }); }
function fail(error, status = 400, msg, extra) { return json({ ok: false, error, ...(msg ? { msg } : {}), ...(extra || {}) }, status); }
function failSession() { return json({ ok: false, error: 'unauthorized', msg: 'HET_PHIEN' }, 401); }
function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json; charset=utf-8' } });
}
function withCors(res, origin, env) {
  const h = new Headers(res.headers);
  if (origin && origins(env).includes(origin)) {
    h.set('Access-Control-Allow-Origin', origin);
    h.set('Access-Control-Allow-Methods', 'POST, OPTIONS');
    h.set('Access-Control-Allow-Headers', 'Content-Type');
    h.set('Access-Control-Max-Age', '86400');
    h.append('Vary', 'Origin');
  }
  h.set('Cache-Control', 'no-store');
  h.set('X-Content-Type-Options', 'nosniff');
  return new Response(res.body, { status: res.status, headers: h });
}

function s(v, max = 100) { return typeof v === 'string' ? v.trim().slice(0, max) : ''; }
function cleanNote(v) { return typeof v === 'string' ? v.replace(/[\u0000-\u001F\u007F]/g, ' ').trim().slice(0, MAX_NOTE) : ''; }
function maMoi() { return crypto.randomUUID().replace(/-/g, '').slice(0, 6).toUpperCase(); }
const ghiNhatKy = (env, loai, nd) =>
  env.DB.prepare('INSERT INTO nhat_ky (luc, loai, noi_dung) VALUES (?,?,?)').bind(Date.now(), loai, String(nd).slice(0, 800));

// ============================================================
// Mật khẩu — ĐÚNG chuẩn bmb-quanly-worker
// ============================================================
const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
const unhex = h => new Uint8Array((h.match(/../g) || []).map(x => parseInt(x, 16)));
async function sha256Hex(str) { return hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(str))); }
async function hmacHex(secret, msg) {
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(msg)));
}
function timingSafeEqual(a, b) {
  a = String(a); b = String(b);
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
async function pbkdf2(dauVao, salt) {
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(dauVao), 'PBKDF2', false, ['deriveBits']);
  return hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: PBKDF2_ITER }, k, 256));
}
async function bamMatKhau(dauVao) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return hex(salt) + ':' + await pbkdf2(dauVao, salt);
}
// Chuỗi đầu vào chuẩn BMB từ mật khẩu thường
const dauVaoBMB = (username, matKhau) => sha256Hex(username + '::' + matKhau + '::boom');
// Lấy đầu vào từ body: ưu tiên `hash` 64 hex có sẵn, không thì tự tính từ mật khẩu thường
async function dauVaoTuBody(username, body, tenField) {
  const h = s(body.hash, 80).toLowerCase();
  if (/^[0-9a-f]{64}$/.test(h)) return h;
  const p = typeof body[tenField] === 'string' ? body[tenField] : '';
  if (!p || p.length > 256) return '';
  return dauVaoBMB(username, p);
}
/** → 'ok' | 'ok_can_nang_cap' | 'can_legacy' | 'sai'. daLuu rỗng vẫn chạy PBKDF2 giả để không lộ username. */
async function kiemTraMatKhau(env, dauVao, daLuu) {
  daLuu = String(daLuu || '');
  if (daLuu.startsWith('legacy_sha256$')) {
    if (!env.LEGACY_SECRET) return 'can_legacy';
    const cu = await sha256Hex(dauVao + env.LEGACY_SECRET);
    return timingSafeEqual(cu, daLuu.slice(14)) ? 'ok_can_nang_cap' : 'sai';
  }
  const [saltHex, h] = daLuu.split(':');
  if (!saltHex || !h) { await pbkdf2(dauVao || 'x', new Uint8Array(16)); return 'sai'; }
  return timingSafeEqual(await pbkdf2(dauVao, unhex(saltHex)), h) ? 'ok' : 'sai';
}

// ============================================================
// Phiên Order
// ============================================================
function b64u(str) { return btoa(unescape(encodeURIComponent(str))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
function unb64u(str) {
  str = str.replace(/-/g, '+').replace(/_/g, '/');
  while (str.length % 4) str += '=';
  return decodeURIComponent(escape(atob(str)));
}
// "Vân tay" mật khẩu trong token: HMAC của mat_khau_hash (không để lộ chính hash). Đổi mật khẩu → vân tay đổi → phiên cũ chết.
async function vanTay(env, matKhauHash) { return (await hmacHex(env.SESSION_SECRET, 'vt|' + matKhauHash)).slice(0, 24); }
async function makeToken(env, payload) {
  const body = b64u(JSON.stringify(payload));
  return body + '.' + (await hmacHex(env.SESSION_SECRET, body)).slice(0, 40);
}
async function verifyToken(env, token) {
  if (!token || typeof token !== 'string' || token.length > 1000) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  if (!timingSafeEqual(parts[1], (await hmacHex(env.SESSION_SECRET, parts[0])).slice(0, 40))) return null;
  try {
    const p = JSON.parse(unb64u(parts[0]));
    if (!p.exp || Date.now() / 1000 > p.exp || typeof p.u !== 'string' || typeof p.vt !== 'string') return null;
    return p;
  } catch (e) { return null; }
}

/** Đọc phiên + nạp lại quyền từ tai_khoan. Trả null nếu phiên hết hạn/tài khoản bị khoá/đổi mật khẩu/đổi vai trò. */
async function getSession(env, body) {
  if (!env.SESSION_SECRET) throw new Error('missing_SESSION_SECRET_binding');
  const p = await verifyToken(env, body.session);
  if (!p) return null;
  const tk = await env.DB.prepare(
    'SELECT username, vai_tro, chi_nhanh_id, hoat_dong, mat_khau_hash, order_sua_menu, sieu_admin FROM tai_khoan WHERE username = ?'
  ).bind(p.u).first();
  if (!tk || !tk.hoat_dong || !VAI_TRO_ORDER.includes(tk.vai_tro)) return null;
  if (!timingSafeEqual(await vanTay(env, tk.mat_khau_hash), p.vt)) return null;

  let b = tk.chi_nhanh_id || '';
  if (tk.vai_tro === 'admin') {
    // admin không gắn cố định chi nhánh — lấy theo chi nhánh đang chọn trên quay.html
    b = s(body.branchId, 40);
    if (b && !(await env.DB.prepare('SELECT 1 FROM chi_nhanh WHERE id = ?').bind(b).first())) b = '';
  }
  const quanLy = tk.vai_tro === 'admin' || tk.vai_tro === 'manager';
  return { u: tk.username, r: tk.vai_tro, b, quanLy, suaMenu: quanLy || tk.order_sua_menu === 1, vt: p.vt, cap: tk.vai_tro === 'admin' ? (Number(tk.sieu_admin) || 0) : 0 };
}

/* ---------- Chủ hệ thống (sieu_admin = 2, 21/12/2026) ----------
   Tài khoản do người làm kỹ thuật giữ, chỉ đặt bằng D1, ẩn khỏi admin của BMB. Phần hệ thống (Kết nối, kho, Nghe nhạc, thư viện/NAS, phát hành APK)
   và tin Telegram hệ thống chỉ dành cho cấp này. NGỦ cho tới khi D1 có ít nhất 1 tài khoản admin hoạt động có sieu_admin = 2:
   chưa có thì mọi thứ chạy như cũ (admin thấy hết, tin gửi mọi admin, APK = sieu_admin 1). */
let chtCo = { v: false, at: 0 };
async function coChuHT(env) {
  if (Date.now() - chtCo.at < 60000) return chtCo.v;
  const r = await env.DB.prepare(`SELECT 1 FROM tai_khoan WHERE vai_tro = 'admin' AND hoat_dong = 1 AND sieu_admin >= 2 LIMIT 1`).first().catch(() => null);
  chtCo = { v: !!r, at: Date.now() };
  return chtCo.v;
}
const laChuHTCap = async (env, cap) => (await coChuHT(env)) ? cap >= 2 : cap >= 1;
// Nhóm tin/chức năng admin BMB có thể được MỞ sau này (chỉ chủ hệ thống bật). Mặc định tắt. Lưu kn_cfg khoá 'admin_bmb'.
const NHOM_ADMIN_BMB = ['rotphong', 'lite', 'baihat'];   // 22/12/2026: thêm công tắc mở thẻ BMBPlayer Lite và Bài hát / Tìm hụt cho admin BMB (mặc định tắt)
async function adminBmbCfg(env) {
  const r = await env.DB.prepare(`SELECT gia_tri FROM kn_cfg WHERE khoa = 'admin_bmb'`).first().catch(() => null);
  let j = {}; try { j = JSON.parse((r && r.gia_tri) || '{}'); } catch (e) {}
  const o = {}; for (const k of NHOM_ADMIN_BMB) o[k] = j[k] === 1 || j[k] === true ? 1 : 0;
  return o;
}
// action → nhóm. 'he' = chỉ chủ hệ thống; nhóm khác = chủ hệ thống, hoặc admin BMB khi chủ hệ thống đã bật nhóm đó.
const ACTION_HE_THONG = {
  'admin.knTongQuan': 'rotphong', 'admin.knNhatKy': 'rotphong', 'admin.knChanDoan': 'rotphong', 'admin.knMay': 'rotphong', 'admin.knXuHuong': 'rotphong',
  'admin.knIp': 'he', 'admin.knIpLs': 'he', 'admin.knCl': 'he', 'admin.knNguon': 'he', 'admin.knCanhBao': 'he', 'admin.knCanhBaoLuu': 'he', 'admin.knCanhBaoThu': 'he',
  'admin.knLoiXem': 'he', 'admin.knTgMa': 'he', 'admin.baoCaoThu': 'he', 'admin.webCbThu': 'he', 'admin.baiChon': 'baihat', 'admin.timHut': 'baihat',
  // BMBPlayer Lite: admin BMB (khi bật công tắc) xem phòng/mã, tạo mã cho phòng mới, lượt mới, gỡ TV; đổi chế độ chi nhánh, ngưỡng lượt khách, đổi mã = chỉ chủ hệ thống
  'admin.lite': 'lite', 'admin.liteCn': 'lite', 'admin.liteMa': 'lite', 'admin.liteLuot': 'lite', 'admin.liteGoTv': 'lite', 'admin.liteCheDo': 'he', 'admin.liteCfg': 'he',
  'admin.ngheGet': 'he', 'admin.ngheSet': 'he', 'admin.libGet': 'he', 'admin.libSet': 'he', 'admin.nasTt': 'he',
  'admin.nhomTinGet': 'he', 'admin.nhomTinSet': 'he',
  'admin.tongQuan': 'he'                                               // 26/12/2026: Tổng quan BMBPlayer (quantri.html)
};
/** null = cho qua; ngược lại là Response lỗi. Chỉ chặn khi phiên là admin (quyền admin vẫn do từng hàm kiểm). */
async function chanHeThong(env, body, nhom) {
  const ss = await getSession(env, body).catch(() => null);
  if (!ss || ss.r !== 'admin') return null;
  if (!(await coChuHT(env)) || ss.cap >= 2) return null;
  if (nhom !== 'he' && (await adminBmbCfg(env))[nhom]) return null;
  return fail('forbidden', 403, 'Mục này chỉ dành cho tài khoản hệ thống.');
}
async function nhomTinGet(env, body) {
  const ss = await getSession(env, body);
  if (!ss) return failSession();
  return ok({ cfg: await adminBmbCfg(env), cap: ss.cap });
}
async function nhomTinSet(env, body) {
  const ss = await getSession(env, body);
  if (!ss) return failSession();
  if (ss.cap < 2) return fail('forbidden', 403, 'Chỉ tài khoản hệ thống.');
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS kn_cfg (khoa TEXT PRIMARY KEY, gia_tri TEXT NOT NULL DEFAULT '')`).run();
  const cu = await adminBmbCfg(env), moi = {};
  for (const k of NHOM_ADMIN_BMB) moi[k] = body[k] === undefined ? cu[k] : (body[k] ? 1 : 0);
  await env.DB.prepare(`INSERT INTO kn_cfg (khoa, gia_tri) VALUES ('admin_bmb', ?) ON CONFLICT(khoa) DO UPDATE SET gia_tri = excluded.gia_tri`).bind(JSON.stringify(moi)).run();
  return ok({ cfg: moi });
}
/** Gói chung: kiểm phiên + chi nhánh + quyền. Trả [phiên, null] hoặc [null, Response lỗi]. */
async function canPhien(env, body, yeuCau = '') {
  const ss = await getSession(env, body);
  if (!ss) return [null, failSession()];
  if (!ss.b) return [null, fail('chua_chon_chi_nhanh', 400, 'Chọn chi nhánh trước.')];
  if (yeuCau === 'quanLy' && !ss.quanLy) return [null, fail('forbidden', 403, 'Chỉ quản lý chi nhánh mới làm được việc này.')];
  if (yeuCau === 'admin' && ss.r !== 'admin') return [null, fail('forbidden', 403, 'Chỉ admin mới thêm/xoá phòng được.')];
  if (yeuCau === 'suaMenu' && !ss.suaMenu) return [null, fail('forbidden', 403, 'Tài khoản chưa được cấp quyền sửa menu.')];
  return [ss, null];
}

// Sắp tên phòng theo số tự nhiên: P1, P2, … P9, P10 (không phải P1, P10, P11, P2 kiểu so chữ)
const SAP_PHONG = new Intl.Collator('vi', { numeric: true, sensitivity: 'base' });
const sapPhong = (a, b) => SAP_PHONG.compare(a.ten_phong, b.ten_phong);

// ---------- Ngày kinh doanh (xem giải thích đầu file) ----------
const GIO_CHOT_NGAY = 6;
const VN_MS = 7 * 3600 * 1000;
// 'YYYY-MM-DD' của ngày kinh doanh đang diễn ra
const ngayKinhDoanh = (ms = Date.now()) => new Date(ms + VN_MS - GIO_CHOT_NGAY * 3600 * 1000).toISOString().slice(0, 10);
// Mốc bắt đầu (epoch ms) của 1 ngày kinh doanh = 06:00 giờ VN ngày đó
const mocNgay = ngay => Date.parse(ngay + 'T00:00:00Z') - VN_MS + GIO_CHOT_NGAY * 3600 * 1000;

// Định dạng 1 đơn trả về cho quay.html — dùng chung cho hàng đợi và lịch sử
const donRaClient = o => ({
  id: o.id, roomName: o.ten_phong, items: JSON.parse(o.items), note: o.ghi_chu,
  time: o.tao_luc, source: o.nguon, status: o.trang_thai,
  nghiNgo: !!o.nghi_ngo, lyDo: o.ly_do_nghi_ngo, pos: !!o.da_nhap_pos,
  devId: o.dev_id || '', nguoiXuLy: o.nguoi_xu_ly || '',
  nhanSau: o.nhan_luc ? Math.round((o.nhan_luc - o.tao_luc) / 1000) : null
});

// ============================================================
// Bộ đếm giới hạn tốc độ (order_gioi_han)
// ============================================================
function rlTangStmt(env, khoa, windowMs) {
  const now = Date.now();
  return env.DB.prepare(
    `INSERT INTO order_gioi_han (khoa, dem, het_han) VALUES (?1, 1, ?2)
     ON CONFLICT(khoa) DO UPDATE SET
       dem = CASE WHEN het_han <= ?3 THEN 1 ELSE dem + 1 END,
       het_han = CASE WHEN het_han <= ?3 THEN ?2 ELSE het_han END
     RETURNING dem, het_han`
  ).bind(khoa, now + windowMs, now);
}
async function rlTang(env, khoa, windowMs) {
  const { results } = await rlTangStmt(env, khoa, windowMs).all();
  return results[0] || { dem: 1, het_han: Date.now() + windowMs };
}
// Dọn rác ~2% số lần: khoá giới hạn hết hạn + lệnh chặn thiết bị đã hết 24h
async function rlDonRac(env) {
  if (Math.random() < 0.02) {
    const now = Date.now();
    await env.DB.batch([
      env.DB.prepare('DELETE FROM order_gioi_han WHERE het_han < ?').bind(now),
      env.DB.prepare('DELETE FROM order_chan_tb WHERE den_luc < ?').bind(now)
    ]);
  }
}

// ============================================================
// Router
// ============================================================
/* Chỉ mục cho các câu hỏi chạy nhiều nhất (quầy hỏi đơn 45 giây/lần mỗi màn, khách gửi yêu cầu). Không có chỉ mục thì mỗi lần hỏi
   D1 đọc LẠI CẢ BẢNG order_don (càng lâu càng nhiều đơn → chậm + tốn lượt đọc). Tạo một lần mỗi isolate, có rồi thì bỏ qua. */
let idxXong = false;
async function bangChiMuc(env) {
  if (idxXong) return; idxXong = true;
  try {
    await env.DB.batch([
      env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_order_don_cn_tao ON order_don (chi_nhanh_id, tao_luc)'),
      env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_order_don_phong_tao ON order_don (phong_id, tao_luc)'),
      env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_order_phong_cn ON order_phong (chi_nhanh_id)')
    ]);
  } catch (e) { console.error('bangChiMuc:', e); }
}
async function handleApi(request, env, ctx) {
    await bangChiMuc(env);
    const origin = request.headers.get('Origin');
    const originOk = !origin || origins(env).includes(origin);

    if (request.method === 'OPTIONS') {
      if (!originOk) return withCors(new Response(null, { status: 403 }), null, env);
      return withCors(new Response(null, { status: 204 }), origin, env);
    }
    if (!originOk) return withCors(fail('origin_not_allowed', 403), null, env);
    if (request.method !== 'POST') return withCors(fail('method_not_allowed', 405), origin, env);

    if (Number(request.headers.get('Content-Length') || 0) > MAX_BODY_BYTES) return withCors(fail('body_too_large', 413), origin, env);
    let body;
    try {
      const raw = await request.text();
      if (raw.length > MAX_BODY_BYTES) return withCors(fail('body_too_large', 413), origin, env);
      body = JSON.parse(raw);
    } catch (e) {
      return withCors(fail('bad_json', 400), origin, env);
    }
    if (!body || typeof body !== 'object' || Array.isArray(body)) return withCors(fail('bad_json', 400), origin, env);

    const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
    const action = typeof body.action === 'string' ? body.action.slice(0, 40) : '';
    let res;
    try {
      const nhomHT = action === 'admin.liteMa' && body.doi ? 'he' : ACTION_HE_THONG[action];   // đổi mã 1 phòng: chỉ chủ hệ thống; tạo mã cho phòng chưa có: theo công tắc Lite
      const chanHT = nhomHT ? await chanHeThong(env, body, nhomHT) : null;
      if (chanHT) res = chanHT; else switch (action) {
        case 'menu.get':                 res = await menuGet(env, body); break;
        case 'don.tao':                  res = await donTao(env, body, ctx); break;   // khách / máy tính bảng: mã kênh phòng (body.r, body.role)
        case 'don.trangThai':            res = await donTrangThai(env, body); break;
        case 'don.cuaPhong':             res = await donCuaPhong(env, body); break;
        case 'auth.dangNhap':
        case 'auth.login':               res = await authDangNhap(env, body, ip); break;
        case 'quay.feed':                res = await quayFeed(env, body); break;
        case 'quay.don':                 res = await quayDon(env, body, ctx); break;
        case 'quay.phong':               res = await quayPhong(env, body, ctx); break;
        case 'quay.luotMoi':             res = await quayLuotMoi(env, body); break;       // 22/12: chi nhánh Lite — nhân viên quầy bấm "Lượt khách mới" cho một phòng
        case 'quay.hg':                  res = await quayHg(env, body); break;
        case 'quay.baoLag':              res = await quayBaoLag(env, body); break;
        case 'quay.loiTrang':            res = await quayLoiTrang(env, body); break;
        case 'quay.hgSet':               res = await quayHgSet(env, body); break;
        case 'quay.hgDs':                res = await quayHgDs(env, body); break;           // admin: bật/tắt nhắc giờ hát của mọi chi nhánh
        case 'quay.tv':                  res = await quayTv(env, body); break;
        case 'quay.nhatKy':              res = await quayNhatKy(env, body); break;
        case 'admin.knTongQuan':         res = await adminKnTongQuan(env, body); break;
        case 'admin.knNhatKy':           res = await adminKnNhatKy(env, body); break;
        case 'admin.tongQuan':           res = await adminTongQuan(env, body); break;     // 26/12: trang quản trị chung quantri.html
        case 'admin.knIp':               res = await adminKnIp(env, body); break;
        case 'admin.knIpLs':             res = await adminKnIpLs(env, body); break;
        case 'admin.knMay':              res = await adminKnMay(env, body); break;
        case 'admin.knCl':               res = await adminKnCl(env, body); break;
        case 'admin.knChanDoan':         res = await adminKnChanDoan(env, body); break;
        case 'admin.baiChon':            res = await adminBaiChon(env, body); break;
        case 'admin.knXuHuong':          res = await adminKnXuHuong(env, body); break;
        case 'admin.knCanhBao':          res = await adminKnCanhBao(env, body); break;
        case 'admin.knCanhBaoLuu':       res = await adminKnCanhBaoLuu(env, body); break;
        case 'admin.knLoiXem':           res = await adminKnLoiXem(env, body); break;
        case 'admin.knCanhBaoThu':       res = await adminKnCanhBaoThu(env, body); break;
        case 'admin.baoCaoThu':          res = await adminBaoCaoThu(env, body); break;
        case 'admin.webCbThu':           res = await adminWebCbThu(env, body); break;
        case 'admin.knTgMa':             res = await adminKnTgMa(env, body); break;
        case 'quay.ganTv':               res = await quayGanTv(env, body, ip); break;
        case 'quay.tvCheck':             res = await quayTvCheck(env, body, ip); break;
        case 'quay.doiQr':               res = await quayDoiQr(env, body); break;
        case 'quay.goMtb':               res = await quayGoMtb(env, body); break;
        case 'quay.taiLaiMtb':           res = await quayTaiLaiMtb(env, body); break;     // 12/2026: tải lại trang máy chọn bài của một phòng
        case 'quay.kpin':                res = await quayKpin(env, body); break;          // 12/2026: mã PIN menu nhân viên của máy chọn bài màn lớn (theo chi nhánh)
        case 'quay.thuHoiMtb':           res = await quayThuHoiMtb(env, body); break;
        case 'quay.goTv':                res = await quayGoTv(env, body); break;
        case 'quay.pos':                 res = await quayPos(env, body, ctx); break;
        case 'quay.chan':                res = await quayChan(env, body); break;
        case 'quay.lichSu':              res = await quayLichSu(env, body); break;
        case 'admin.menuList':           res = await adminMenuList(env, body); break;
        case 'admin.menuHetHang':        res = await adminMenuHetHang(env, body); break;
        case 'admin.menuThemMau':        res = await adminMenuThemMau(env, body); break;
        case 'admin.menuSave':           res = await adminMenuSave(env, body); break;
        case 'admin.menuAn':             res = await adminMenuAn(env, body); break;
        case 'admin.menuXoa':            res = await adminMenuXoa(env, body); break;
        case 'admin.menuThuTu':          res = await adminMenuThuTu(env, body); break;
        case 'admin.mauList':            res = await adminMauList(env, body); break;
        case 'admin.mauSave':            res = await adminMauSave(env, body); break;
        case 'admin.mauAn':              res = await adminMauAn(env, body); break;
        case 'admin.seekGet':            res = await adminSeekGet(env, body); break;
        case 'admin.seekSet':            res = await adminSeekSet(env, body); break;
        case 'admin.decoGet':            res = await adminDecoGet(env, body); break;
        case 'admin.decoSet':            res = await adminDecoSet(env, body); break;
        case 'admin.scoreGet':           res = await adminScoreGet(env, body); break;
        case 'admin.scoreSet':           res = await adminScoreSet(env, body); break;
        case 'kho.hetluot':              res = await khoHetLuotGhi(env, body); break;          // máy khách báo âm thầm: kho hết lượt tìm YouTube hôm nay (chờ cron gửi Telegram)
        case 'lib.ids':                  res = await libIds(env, body); break;             // khách / máy tính bảng: mã các bài đã có file trên R2 (để xếp bản đó lên trước)
        case 'tim.hut':                  res = await timHutGhi(env, body); break;              // khách / máy tính bảng: một lượt tìm hụt (không ghi danh tính)
        case 'admin.timHut':             res = await adminTimHut(env, body); break;
        case 'admin.knNguon':            res = await adminKnNguon(env, body); break;           // thống kê nguồn phát R2/NAS/YouTube theo ngày, tháng, chi nhánh (chỉ đọc lib_dem)
        case 'nghe.list':                res = await ngheKhachList(env, body); break;          // khách / máy tính bảng (mã kênh phòng: body.r, body.role)
        case 'admin.ngheGet':            res = await adminNgheGet(env, body); break;
        case 'admin.ngheSet':            res = await adminNgheSet(env, body); break;
        case 'admin.libGet':             res = await adminLibGet(env, body); break;
        case 'admin.nhomTinGet':         res = await nhomTinGet(env, body); break;
        case 'admin.nhomTinSet':         res = await nhomTinSet(env, body); break;
        case 'admin.libSet':             res = await adminLibSet(env, body); break;
        case 'admin.nasTt':              res = await adminNasTt(env, body); break;
        case 'admin.phongThem':          res = await adminPhongThem(env, body); break;
        case 'admin.lite':               res = await adminLite(env, body); break;              // 12/2026 BMBPlayer Lite: tổng quan chi nhánh dự phòng
        case 'admin.liteCn':             res = await adminLiteCn(env, body); break;            // phòng + mã kích hoạt + tình trạng của 1 chi nhánh
        case 'admin.liteCheDo':          res = await adminLiteCheDo(env, body); break;         // đổi chế độ chi nhánh: chính / dự phòng
        case 'admin.liteMa':             res = await adminLiteMa(env, body); break;            // tạo mã cho phòng chưa có / đổi mã 1 phòng
        case 'admin.liteLuot':           res = await adminLiteLuot(env, body); break;          // lượt khách mới cho 1 phòng
        case 'admin.liteGoTv':           res = await adminLiteGoTv(env, body); break;          // gỡ TV đã kích hoạt khỏi phòng
        case 'admin.liteCfg':            res = await adminLiteCfg(env, body); break;           // ngưỡng lượt khách / vé điện thoại / số máy
        case 'admin.phongXoa':           res = await adminPhongXoa(env, body); break;
        case 'admin.taiKhoan.danhSach':  res = await tkDanhSach(env, body); break;
        case 'admin.taiKhoan.tao':       res = await tkTao(env, body); break;
        case 'admin.taiKhoan.khoa':      res = await tkKhoa(env, body); break;
        case 'admin.taiKhoan.datLaiMk':  res = await tkDatLaiMk(env, body); break;
        case 'admin.taiKhoan.quyenMenu': res = await tkQuyenMenu(env, body); break;
        case 'push.key':                 res = await pushKey(env); break;                 // khoá công khai VAPID (không cần đăng nhập)
        case 'push.subscribe':           res = await pushDangKy(env, body, request); break;
        case 'push.unsubscribe':         res = await pushHuyDangKy(env, body); break;
        case 'push.test':                res = await pushThu(env, body); break;
        case 'push.act':                 res = await pushBam(env, body, ctx); break;     // nút Tiếp nhận / Đã xong ngay trên thông báo (service worker / app gọi, có chữ ký)
        case 'app.dangKy':               res = await appDangKy(env, body, request); break;   // app BMBPlayer chế độ Quầy: xin khoá máy (cần phiên quầy)
        case 'app.sync':                 res = await appSync(env, body); break;              // dịch vụ nền của app: đơn đang mở + nút có chữ ký
        case 'app.huy':                  res = await appHuy(env, body); break;               // đăng xuất / tắt nhận trên app
        case 'app.veAdmin':              res = await appVeAdmin(env, body); break;           // quản lý: mở admin.html (Bảo trì / Đặt phòng) không đăng nhập lại
        case 'tg.trangThai':             res = await tgRiengTrangThai(env, body); break;   // Telegram riêng của chính tài khoản đang đăng nhập (quản lý + nhân viên quầy)
        case 'tg.taoMa':                 res = await tgRiengTaoMa(env, body); break;
        case 'tg.tamDung':               res = await tgRiengTamDung(env, body); break;
        case 'tg.ngat':                  res = await tgRiengNgat(env, body); break;
        default:                         res = fail('unknown_action: ' + action, 400);
      }
    } catch (e) {
      console.error('BMB order error [' + action + ']:', e);
      res = fail('server_error', 500);
    }
    return withCors(res, origin, env);
}

// ============================================================
// Khách (index.html)
// ============================================================
async function menuGet(env, body) {
  const branchId = s(body.branchId, 40);
  if (!branchId) return fail('missing_branchId');
  const { results } = await env.DB.prepare(
    `SELECT id, code, label, loai, icon, nhom, thu_tu FROM order_menu WHERE chi_nhanh_id = ? AND an = 0 AND het_hang = 0`
  ).bind(branchId).all();
  return ok({ items: results.sort(sapMon).map(m => ({ code: m.code, label: m.label, type: m.loai, icon: m.icon, nhom: m.nhom })) });
}

async function donTao(env, body, ctx) {
  const rawItems = Array.isArray(body.items) ? body.items : [];
  if (!rawItems.length) return fail('empty_items');
  if (rawItems.length > MAX_ITEMS) return fail('too_many_items', 400, 'Đơn có quá nhiều món.');

  const [kenh, loiKenh] = await kenhKhach(env, body);
  if (loiKenh) return loiKenh;
  const phong = await env.DB.prepare('SELECT * FROM order_phong WHERE id = ?').bind(kenh.id).first();
  if (!phong) return fail('room_not_found');
  if (await liteLa(env, phong.chi_nhanh_id)) return fail('lite', 403, 'Chi nhánh này chưa nhận gọi phục vụ qua app. Quý khách vui lòng gọi nhân viên.');

  const now = Date.now();
  const dongPhong = !phong.dang_mo;

  // Thiết bị đang bị chặn → từ chối ngay, trước mọi truy vấn khác
  const devId = s(body.dev, 128);
  if (devId) {
    const chan = await env.DB.prepare(
      'SELECT 1 FROM order_chan_tb WHERE dev_id = ? AND chi_nhanh_id = ? AND den_luc > ?'
    ).bind(devId, phong.chi_nhanh_id, now).first();
    if (chan) return fail('device_blocked', 403, 'Thiết bị này đang bị chặn tạm thời.');
  }

  const [menuRs, phongRs, cnRs] = await env.DB.batch([
    env.DB.prepare('SELECT code, label, loai, icon, het_hang FROM order_menu WHERE chi_nhanh_id = ? AND an = 0').bind(phong.chi_nhanh_id),
    env.DB.prepare(
      `SELECT
         COALESCE(SUM(CASE WHEN trang_thai = 'MOI' THEN 1 ELSE 0 END), 0) AS moi,
         COALESCE(SUM(CASE WHEN tao_luc > ?2 THEN 1 ELSE 0 END), 0) AS gan,
         COALESCE(MAX(tao_luc), 0) AS cuoi
       FROM order_don WHERE phong_id = ?1 AND tao_luc > ?3`
    ).bind(phong.id, now - 10 * 60 * 1000, now - 3600 * 1000),
    env.DB.prepare(
      `SELECT COUNT(*) AS n FROM order_don WHERE chi_nhanh_id = ? AND trang_thai = 'MOI' AND tao_luc > ?`
    ).bind(phong.chi_nhanh_id, now - 6 * 3600 * 1000)
  ]);

  const st = phongRs.results[0] || { moi: 0, gan: 0, cuoi: 0 };
  const maxCho = dongPhong ? DONG_MAX_DON_CHO : MO_MAX_DON_CHO;
  const giaCach = dongPhong ? DONG_GIAN_CACH_MS : MO_GIAN_CACH_MS;
  if (st.moi >= maxCho || (st.cuoi && now - st.cuoi < giaCach) || st.gan >= MAX_DON_10_PHUT) {
    return fail('gui_qua_nhanh', 429, 'Yêu cầu trước đang được xử lý. Vui lòng đợi một chút rồi gửi tiếp.');
  }
  if ((cnRs.results[0] || { n: 0 }).n >= MAX_DON_CHO_CHI_NHANH) {
    return fail('qua_tai', 429, 'Quầy đang rất bận. Vui lòng gọi trực tiếp nhân viên.');
  }

  // Dựng lại món từ menu trong DB — không tin label/type client gửi
  const menuMap = new Map(menuRs.results.map(m => [m.code, m]));
  const gop = new Map();
  for (const it of rawItems) {
    if (!it || typeof it !== 'object') return fail('bad_item');
    const code = s(it.code, 40);
    const m = menuMap.get(code);
    if (!m) return fail('bad_item', 400, 'Có món không còn trong menu. Menu đã được cập nhật, vui lòng chọn lại.');
    if (m.het_hang) return fail('het_hang', 409, m.label + ' vừa hết hàng. Menu đã được cập nhật, vui lòng chọn món khác.');
    const qty = (it.qty === undefined || it.qty === null) ? 1 : Math.floor(Number(it.qty));
    if (!Number.isFinite(qty) || qty < 1) return fail('bad_item');
    const cu = gop.get(code);
    if (cu) cu.qty += qty;
    else gop.set(code, { code: m.code, label: m.label, type: m.loai, icon: m.icon, qty });
  }
  const items = [...gop.values()];
  for (const it of items) {
    if (it.type === 'SV') it.qty = 1;
    else if (it.qty > MAX_QTY) return fail('bad_qty', 400, 'Số lượng mỗi món tối đa ' + MAX_QTY + '.');
  }

  const lyDo = dongPhong ? 'Phòng đang ở trạng thái đóng lúc khách gửi yêu cầu' : '';
  const nguon = kenh.role === 'tablet' ? 'TABLET' : 'QR';     // lấy theo loại mã, không tin client
  const ghiChu = cleanNote(body.note);

  let id;
  for (let lan = 0; lan < 3; lan++) {
    id = maMoi();
    try {
      await env.DB.prepare(
        `INSERT INTO order_don (id, chi_nhanh_id, phong_id, ten_phong, items, ghi_chu, nguon, nghi_ngo, ly_do_nghi_ngo, trang_thai, tao_luc, cap_nhat_luc, dev_id)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`
      ).bind(id, phong.chi_nhanh_id, phong.id, phong.ten_phong, JSON.stringify(items), ghiChu, nguon, dongPhong ? 1 : 0, lyDo, 'MOI', now, now, devId).run();
      break;
    } catch (e) {
      if (lan === 2 || !/UNIQUE|constraint/i.test(String(e && e.message || e))) throw e;
    }
  }
  await baoLeTan(env, phong.id, { id, st: 'MOI', items, at: now });     // TV của phòng hiện "Đã gửi"
  chayNen(ctx, tgDon(env, id));       // Telegram quản lý + nhân viên quầy (kèm nút Tiếp nhận / Huỷ)
  chayNen(ctx, baoQuayDon(env, id));  // quầy cùng chi nhánh: chuông WebSocket (hàng đợi tự tải lại) + thông báo đẩy có nút Tiếp nhận
  return ok({ orderId: id });
}

async function donTrangThai(env, body) {
  const orderId = s(body.orderId, 40);
  if (!orderId) return fail('missing_orderId');
  const row = await env.DB.prepare('SELECT trang_thai FROM order_don WHERE id = ?').bind(orderId).first();
  if (!row) return fail('not_found');
  return ok({ status: row.trang_thai });
}

// Khách xem lại các đơn đã gọi của phòng mình (mã kênh phòng — QR trên TV của lượt đang mở, hoặc mã máy tính bảng).
// Chỉ trả món + trạng thái + giờ — KHÔNG trả cờ nghi ngờ/lý do/thiết bị/người xử lý.
async function donCuaPhong(env, body) {
  const [kenh, loiKenh] = await kenhKhach(env, body);
  if (loiKenh) return loiKenh;
  const phong = await env.DB.prepare('SELECT id, dang_mo, mo_luc FROM order_phong WHERE id = ?').bind(kenh.id).first();
  if (!phong) return fail('not_found');
  const now = Date.now();
  // "Phiên" = từ lúc phòng được mở; phòng chưa mở/đã đóng thì xem 6 giờ gần nhất. Tối đa 12 giờ.
  const tu = Math.max(now - 12 * 3600000, (phong.dang_mo && phong.mo_luc) ? phong.mo_luc : now - 6 * 3600000);
  const { results } = await env.DB.prepare(
    'SELECT id, items, ghi_chu, trang_thai, tao_luc FROM order_don WHERE phong_id = ? AND tao_luc >= ? ORDER BY tao_luc DESC LIMIT 30'
  ).bind(phong.id, tu).all();
  return ok({
    orders: results.map(o => {
      let items = [];
      try { items = JSON.parse(o.items).map(i => ({ label: i.label, type: i.type, icon: i.icon || '', qty: i.qty })); } catch (e) {}
      return { orderId: o.id, status: o.trang_thai, at: o.tao_luc, note: o.ghi_chu, items };
    })
  });
}

// ============================================================
// Đăng nhập quầy — bảng tai_khoan của BMB
// ============================================================
async function authDangNhap(env, body, ip) {
  const username = s(body.username || body.user, 40).toLowerCase();
  if (!username) return fail('missing_username_or_password', 400, 'Nhập đủ tài khoản và mật khẩu.');
  const dauVao = await dauVaoTuBody(username, body, typeof body.password === 'string' ? 'password' : 'pass');
  if (!dauVao) return fail('missing_username_or_password', 400, 'Nhập đủ tài khoản và mật khẩu.');

  const now = Date.now();
  const kIp = 'login:ip:' + ip;
  const rIp = await env.DB.prepare('SELECT dem, het_han FROM order_gioi_han WHERE khoa = ? AND het_han > ?').bind(kIp, now).first();
  if (rIp && rIp.dem >= LOGIN_MAX_SAI_IP) {
    const phut = Math.max(1, Math.ceil((rIp.het_han - now) / 60000));
    return fail('thu_qua_nhieu', 429, 'Đăng nhập sai quá nhiều lần từ mạng này. Thử lại sau khoảng ' + phut + ' phút.');
  }

  const tk = await env.DB.prepare(
    `SELECT t.*, COALESCE(NULLIF(c.ten_ngan,''), c.ten, '') AS ten_cn
     FROM tai_khoan t LEFT JOIN chi_nhanh c ON c.id = t.chi_nhanh_id WHERE t.username = ?`
  ).bind(username).first();

  // Khoá CHUNG với app quản lý BMB: đếm BAD_LOGIN kể từ lần đăng nhập đúng gần nhất
  const tu = Math.max(now - LOGIN_KHOA_MS, (tk && tk.dang_nhap_cuoi) || 0);
  const sai = await env.DB.prepare(
    `SELECT COUNT(*) AS n FROM nhat_ky WHERE loai = 'BAD_LOGIN' AND noi_dung = ? AND luc > ?`
  ).bind(username, tu).first();
  if (sai.n >= LOGIN_MAX_SAI_USER) return fail('thu_qua_nhieu', 429, 'Tài khoản tạm khoá 15 phút do nhập sai nhiều lần.');

  const kq = await kiemTraMatKhau(env, dauVao, (tk && tk.hoat_dong) ? tk.mat_khau_hash : '');
  if (kq === 'can_legacy') {
    return fail('mat_khau_cu', 401, 'Tài khoản này cần đăng nhập app quản lý BMB một lần để hệ thống nâng cấp mật khẩu, sau đó dùng được ở quầy.');
  }
  if (kq === 'sai') {
    await env.DB.batch([ghiNhatKy(env, 'BAD_LOGIN', username), rlTangStmt(env, kIp, LOGIN_KHOA_MS)]);
    await rlDonRac(env);
    return fail('sai_tai_khoan_hoac_mat_khau', 401, 'Sai tài khoản hoặc mật khẩu.');
  }
  if (!VAI_TRO_ORDER.includes(tk.vai_tro)) return fail('khong_co_quyen', 403, 'Tài khoản kỹ thuật không dùng màn hình quầy.');
  if (tk.vai_tro !== 'admin' && !tk.chi_nhanh_id) return fail('chua_gan_chi_nhanh', 403, 'Tài khoản chưa được gán chi nhánh. Nhờ admin gán trong app quản lý.');

  let matKhauHash = tk.mat_khau_hash;
  const lenh = [
    env.DB.prepare('UPDATE tai_khoan SET dang_nhap_cuoi = ? WHERE username = ?').bind(now, username),
    env.DB.prepare('INSERT INTO luu_luong_truy_cap (luc, username, vai_tro, chi_nhanh_id, ung_dung) VALUES (?,?,?,?,?)')
      .bind(now, username, tk.vai_tro, tk.chi_nhanh_id || '', 'order'),
    ghiNhatKy(env, 'LOGIN', username + ' (Order)')
  ];
  if (kq === 'ok_can_nang_cap') {
    matKhauHash = await bamMatKhau(dauVao);
    lenh.push(env.DB.prepare('UPDATE tai_khoan SET mat_khau_hash = ? WHERE username = ?').bind(matKhauHash, username));
  }
  await env.DB.batch(lenh);

  const exp = Math.floor(now / 1000) + SESSION_TTL_SEC;
  const token = await makeToken(env, { u: username, vt: await vanTay(env, matKhauHash), exp });
  const quanLy = tk.vai_tro === 'admin' || tk.vai_tro === 'manager';

  let branches = [];
  if (tk.vai_tro === 'admin') {
    branches = (await env.DB.prepare(
      `SELECT id, COALESCE(NULLIF(ten_ngan,''), ten) AS ten FROM chi_nhanh WHERE trang_thai = 'hoat_dong' ORDER BY thu_tu, id`
    ).all()).results;
  }
  const lm = await liteMap(env).catch(() => ({}));
  branches = branches.map(b => Object.assign({}, b, { lite: lm[b.id] ? 1 : 0 }));
  return ok({
    session: token, tok: token,
    username, hoTen: tk.ho_ten || '', vaiTro: tk.vai_tro,
    quanLy, suaMenu: quanLy || tk.order_sua_menu === 1,
    sieuAdmin: tk.vai_tro === 'admin' && await laChuHTCap(env, Number(tk.sieu_admin) || 0),   // chỉ chủ hệ thống mới thấy mục Phát hành APK và phần hệ thống
    chuHT: tk.vai_tro === 'admin' && (!(await coChuHT(env)) || Number(tk.sieu_admin) >= 2),   // thấy phần hệ thống (Kết nối, Nghe nhạc, thư viện/NAS)
    nhomMo: tk.vai_tro === 'admin' ? await adminBmbCfg(env) : {},
    branchId: tk.chi_nhanh_id || '', branchName: tk.ten_cn || '', branchLite: lm[tk.chi_nhanh_id] ? 1 : 0,
    branches, expiresAt: exp * 1000
  });
}

// ============================================================
// Quầy
// ============================================================
async function quayFeed(env, body) {
  const [ss, loi] = await canPhien(env, body);
  if (loi) return loi;
  const now = Date.now();
  const [phongRs, donRs] = await env.DB.batch([
    env.DB.prepare('SELECT id, ten_phong, dang_mo, mo_luc FROM order_phong WHERE chi_nhanh_id = ? ORDER BY ten_phong ASC').bind(ss.b),
    env.DB.prepare('SELECT * FROM order_don WHERE chi_nhanh_id = ? AND tao_luc >= ? ORDER BY tao_luc DESC LIMIT ?').bind(ss.b, mocNgay(ngayKinhDoanh()), FEED_MAX_DON)
  ]);
  const lm = await liteMap(env).catch(() => ({})), lite = !!lm[ss.b];   // 22/12: chi nhánh dự phòng (Lite): phòng luôn mở, không nhắc giờ, không gọi món
  const hgBat = !lite && await hgOn(env, ss.b), hgMap = {};
  if (hgBat) {                                  // nhắc giờ hát: đọc bản chép trong D1 (1 truy vấn cho cả chi nhánh, không gọi từng phòng)
    try {
      await hgBang(env);
      const hr = await env.DB.prepare('SELECT phong_id, het, phut FROM phong_hg WHERE phong_id IN (SELECT id FROM order_phong WHERE chi_nhanh_id = ?)').bind(ss.b).all();
      for (const h of hr.results || []) hgMap[h.phong_id] = { end: h.het, min: h.phut };
    } catch (e) { console.error('quayFeed hg', e && e.name); }
  }
  const rooms = phongRs.results.sort(sapPhong).map(r => ({
    roomId: r.id, roomName: r.ten_phong, open: lite || !!r.dang_mo,
    hours: (!lite && r.dang_mo && r.mo_luc) ? Math.floor((now - r.mo_luc) / 3600000) : 0,
    hg: r.dang_mo && hgMap[r.id] ? hgMap[r.id] : undefined
  }));
  const orders = lite ? [] : donRs.results.reverse().map(donRaClient);
  return ok({ rooms, orders, ips: [], ngay: ngayKinhDoanh(), hgOn: hgBat, now, lite, liteCn: Object.keys(lm) });
}

// ---------- quay.lichSu: {ngay:'YYYY-MM-DD'} — toàn bộ đơn của 1 ngày kinh doanh (06:00 → 06:00) ----------
const LICH_SU_MAX = 1000;
async function quayLichSu(env, body) {
  const [ss, loi] = await canPhien(env, body);
  if (loi) return loi;
  const homNay = ngayKinhDoanh();
  const ngay = s(body.ngay, 10) || homNay;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ngay) || isNaN(Date.parse(ngay + 'T00:00:00Z'))) return fail('bad_ngay', 400, 'Ngày không hợp lệ.');
  if (ngay > homNay) return fail('ngay_tuong_lai', 400, 'Chưa tới ngày này.');
  const tu = mocNgay(ngay);
  const { results } = await env.DB.prepare(
    'SELECT * FROM order_don WHERE chi_nhanh_id = ? AND tao_luc >= ? AND tao_luc < ? ORDER BY tao_luc ASC LIMIT ?'
  ).bind(ss.b, tu, tu + 24 * 3600 * 1000, LICH_SU_MAX).all();
  return ok({ ngay, homNay, orders: results.map(donRaClient), duGioiHan: results.length === LICH_SU_MAX });
}

// Lấy đơn và bắt buộc thuộc đúng chi nhánh đang thao tác (admin cũng phải đang chọn đúng chi nhánh đó)
async function donCuaChiNhanh(env, ss, orderId, cot) {
  const don = await env.DB.prepare('SELECT ' + cot + ' FROM order_don WHERE id = ?').bind(orderId).first();
  if (!don) return [null, fail('not_found')];
  if (don.chi_nhanh_id !== ss.b) return [null, fail('forbidden', 403)];
  return [don, null];
}

// Đổi trạng thái 1 đơn — dùng chung cho quầy (quay.don) và nút trên Telegram. cn = chi nhánh người thao tác. Trả {ok} hoặc {ok:false, error, msg, status}.
async function doiTrangThai(env, ctx, orderId, act, cn, user) {
  const don = await env.DB.prepare('SELECT chi_nhanh_id, trang_thai, dev_id, phong_id, ten_phong, items, ghi_chu, tao_luc FROM order_don WHERE id = ?').bind(orderId).first();
  if (!don) return { ok: false, error: 'not_found', status: 400 };
  if (don.chi_nhanh_id !== cn) return { ok: false, error: 'forbidden', status: 403 };

  const now = Date.now();
  let sql, params;
  if (act === 'nhan') {
    if (don.dev_id) {
      const chan = await env.DB.prepare(
        'SELECT 1 FROM order_chan_tb WHERE dev_id = ? AND chi_nhanh_id = ? AND den_luc > ?'
      ).bind(don.dev_id, don.chi_nhanh_id, now).first();
      if (chan) return { ok: false, error: 'device_blocked', status: 403, msg: 'Thiết bị gửi đơn này đang bị chặn — hãy huỷ đơn.' };
    }
    sql = `UPDATE order_don SET trang_thai='NHAN', cap_nhat_luc=?, nhan_luc=?, nguoi_xu_ly=? WHERE id=? AND trang_thai='MOI'`;
    params = [now, now, user, orderId];
  } else if (act === 'xong') {
    sql = `UPDATE order_don SET trang_thai='XONG', cap_nhat_luc=?, xong_luc=? WHERE id=? AND trang_thai='NHAN'`;
    params = [now, now, orderId];
  } else {
    sql = `UPDATE order_don SET trang_thai='HUY', cap_nhat_luc=?, nguoi_xu_ly=? WHERE id=? AND trang_thai IN ('MOI','NHAN')`;
    params = [now, user, orderId];
  }
  const r = await env.DB.prepare(sql).bind(...params).run();
  if (!r.meta.changes) return { ok: false, error: 'khong_doi_duoc_trang_thai', status: 400, msg: 'Đơn đã được người khác xử lý. Màn hình sẽ tự cập nhật.' };
  let items = []; try { items = JSON.parse(don.items); } catch (e) {}
  const stMoi = act === 'nhan' ? 'NHAN' : act === 'xong' ? 'XONG' : 'HUY';
  await baoLeTan(env, don.phong_id, { id: orderId, st: stMoi, items, at: don.tao_luc });   // TV hiện "Đã xác nhận / Đã phục vụ / Đã huỷ"
  return { ok: true, st: stMoi };
}

async function quayDon(env, body, ctx) {
  const [ss, loi] = await canPhien(env, body);
  if (loi) return loi;
  const orderId = s(body.orderId, 40);
  const act = s(body.act, 10);
  if (!orderId || !['nhan', 'huy', 'xong'].includes(act)) return fail('missing_or_bad_params');
  const r = await doiTrangThai(env, ctx, orderId, act, ss.b, ss.u);
  if (!r.ok) return fail(r.error, r.status || 400, r.msg);
  chayNen(ctx, tgDon(env, orderId, { nguoi: ss.u }));       // Telegram: sửa tin nhắn của đơn (cùng nội dung như khi bấm nút trên Telegram)
  chayNen(ctx, baoQuayDon(env, orderId, { nguoi: ss.u }));   // quầy khác + thông báo đẩy đổi theo trạng thái mới
  return ok({});
}

async function quayPhong(env, body, ctx) {
  const [ss, loi] = await canPhien(env, body);
  if (loi) return loi;
  const roomId = s(body.roomId, 60);
  if (!roomId) return fail('missing_roomId');
  if (await liteLa(env, ss.b)) return fail('lite', 409, 'Chi nhánh đang chạy BMBPlayer Lite (dự phòng): phòng luôn mở, không cần mở/đóng ở Quầy. Muốn đổi lượt khách, bấm "Lượt khách mới" ở phòng đó.');
  const open = !!body.open;
  const hgMin = open ? hgPhut(body.hg) : 0;           // nhắc giờ hát: số phút khách dặn lúc mở phòng (0 / không gửi = không nhắc)
  const r = await env.DB.prepare(
    'UPDATE order_phong SET dang_mo = ?, mo_luc = ? WHERE id = ? AND chi_nhanh_id = ?'
  ).bind(open ? 1 : 0, open ? Date.now() : null, roomId, ss.b).run();
  if (!r.meta.changes) return fail('not_found');
  await baoKenhPhong(env, roomId);
  if (hgMin > 0 && await hgOn(env, ss.b)) {           // sau khi Room đã áp lượt mở mới (lượt mới xoá nhắc giờ cũ)
    try { await call(roomStub(env, roomId), '/hg', { id: roomId, min: hgMin, nguon: 'quay' }); }
    catch (e) { console.error('quayPhong hg:', e && e.name); }
  }
  chayNen(ctx, pokeQuay(env, ss.b, 'phong'));       // màn quầy khác của chi nhánh cập nhật lưới phòng ngay
  return ok({});
}

async function danhDauPos(env, orderId) {
  await env.DB.prepare('UPDATE order_don SET da_nhap_pos = 1 WHERE id = ?').bind(orderId).run();
}
async function quayPos(env, body, ctx) {
  const [ss, loi] = await canPhien(env, body);
  if (loi) return loi;
  const orderId = s(body.orderId, 40);
  if (!orderId) return fail('missing_orderId');
  const [, loi2] = await donCuaChiNhanh(env, ss, orderId, 'chi_nhanh_id');
  if (loi2) return loi2;
  await danhDauPos(env, orderId);
  chayNen(ctx, tgDon(env, orderId));       // tin nhắn Telegram đổi thành "Đã nhập POS", mất nút
  chayNen(ctx, baoQuayDon(env, orderId, { push: false }));   // chỉ báo các màn quầy tải lại, không đẩy thông báo
  return ok({});
}

async function quayChan(env, body) {
  const [ss, loi] = await canPhien(env, body);
  if (loi) return loi;
  const orderId = s(body.orderId, 40);
  if (!orderId) return fail('missing_orderId');
  const [don, loi2] = await donCuaChiNhanh(env, ss, orderId, 'chi_nhanh_id, dev_id');
  if (loi2) return loi2;
  if (!don.dev_id) return fail('no_device_id', 400, 'Đơn này không có mã thiết bị, không chặn được.');
  await env.DB.prepare(
    'INSERT OR REPLACE INTO order_chan_tb (dev_id, chi_nhanh_id, den_luc, ly_do, chan_boi) VALUES (?,?,?,?,?)'
  ).bind(don.dev_id, don.chi_nhanh_id, Date.now() + CHAN_TB_MS, cleanNote(body.lyDo), ss.u).run();
  return ok({});
}

// ============================================================
// Menu
// ============================================================
// Menu của chi nhánh — mọi tài khoản quầy xem được (để bật/tắt còn hàng)
async function adminMenuList(env, body) {
  const [ss, loi] = await canPhien(env, body);
  if (loi) return loi;
  const { results } = await env.DB.prepare(
    'SELECT id, code, label, loai, icon, nhom, thu_tu, an, het_hang, mau_id FROM order_menu WHERE chi_nhanh_id = ?'
  ).bind(ss.b).all();
  return ok({
    items: results.sort(sapMon).map(r => ({
      id: r.id, code: r.code, label: r.label, type: r.loai, icon: r.icon, nhom: r.nhom,
      an: !!r.an, hetHang: !!r.het_hang, mauId: r.mau_id
    })),
    suaMenu: ss.suaMenu, laAdmin: ss.r === 'admin'
  });
}

// Lấy 1 dòng menu, bắt buộc thuộc chi nhánh đang thao tác
async function monCuaChiNhanh(env, ss, id) {
  const n = Math.floor(Number(id));
  if (!Number.isFinite(n) || n < 1) return [null, fail('missing_id')];
  const m = await env.DB.prepare('SELECT * FROM order_menu WHERE id = ? AND chi_nhanh_id = ?').bind(n, ss.b).first();
  if (!m) return [null, fail('not_found')];
  return [m, null];
}

// Còn hàng / hết hàng — nhân viên quầy nào cũng bấm được (họ là người biết hàng hết)
async function adminMenuHetHang(env, body) {
  const [ss, loi] = await canPhien(env, body);
  if (loi) return loi;
  const [m, loi2] = await monCuaChiNhanh(env, ss, body.id);
  if (loi2) return loi2;
  const het = body.het ? 1 : 0;
  await env.DB.batch([
    env.DB.prepare('UPDATE order_menu SET het_hang = ? WHERE id = ?').bind(het, m.id),
    ghiNhatKy(env, het ? 'ORDER_HET_HANG' : 'ORDER_CON_HANG', ss.u + ' @' + ss.b + ': ' + m.label)
  ]);
  return ok({});
}

// Chọn món từ menu mẫu về chi nhánh {mauIds:[...]} — món đã có thì bỏ qua
async function adminMenuThemMau(env, body) {
  const [ss, loi] = await canPhien(env, body, 'suaMenu');
  if (loi) return loi;
  const ids = [...new Set((Array.isArray(body.mauIds) ? body.mauIds : []).map(x => Math.floor(Number(x))).filter(x => x > 0))].slice(0, 200);
  if (!ids.length) return fail('missing_mauIds', 400, 'Chưa chọn món nào.');
  const [mauRs, coRs, maxRs] = await env.DB.batch([
    env.DB.prepare(`SELECT id, ma, ten, nhom, icon, thu_tu FROM order_mon_mau WHERE an = 0 AND id IN (${ids.map(() => '?').join(',')})`).bind(...ids),
    env.DB.prepare('SELECT mau_id, code FROM order_menu WHERE chi_nhanh_id = ?').bind(ss.b),
    env.DB.prepare('SELECT COALESCE(MAX(thu_tu), 0) AS m FROM order_menu WHERE chi_nhanh_id = ?').bind(ss.b)
  ]);
  const daCoMau = new Set(coRs.results.map(r => r.mau_id));
  const daCoMa = new Set(coRs.results.map(r => r.code));
  let tt = maxRs.results[0].m || 0;
  const lenh = [];
  for (const m of mauRs.results.sort((a, b) => a.thu_tu - b.thu_tu || a.id - b.id)) {
    if (daCoMau.has(m.id) || daCoMa.has(m.ma)) continue;
    lenh.push(env.DB.prepare(
      'INSERT INTO order_menu (chi_nhanh_id, mau_id, code, label, loai, icon, nhom, thu_tu, an, het_hang) VALUES (?,?,?,?,?,?,?,?,0,0)'
    ).bind(ss.b, m.id, m.ma, m.ten, loaiTheoNhom(m.nhom), m.icon, m.nhom, ++tt));
  }
  if (lenh.length) await env.DB.batch(lenh);
  return ok({ them: lenh.length, boQua: ids.length - lenh.length });
}

// Tạo / sửa MÓN RIÊNG của chi nhánh {id?, label, icon, nhom}. Món thuộc mẫu thì không sửa tên/icon ở đây.
async function adminMenuSave(env, body) {
  const [ss, loi] = await canPhien(env, body, 'suaMenu');
  if (loi) return loi;
  const label = tenHopLe(body.label);
  const icon = iconHopLe(body.icon);
  const nhom = nhomHopLe(body.nhom);
  if (!label) return fail('missing_label', 400, 'Nhập tên món.');
  if (!nhom) return fail('bad_nhom', 400, 'Chọn nhóm món.');

  const trung = await env.DB.prepare(
    'SELECT id FROM order_menu WHERE chi_nhanh_id = ? AND lower(label) = lower(?)'
  ).bind(ss.b, label).first();

  if (body.id) {
    const [m, loi2] = await monCuaChiNhanh(env, ss, body.id);
    if (loi2) return loi2;
    if (m.mau_id) return fail('mon_mau', 400, 'Món này thuộc menu mẫu chung — tên và icon do admin sửa ở menu mẫu.');
    if (trung && trung.id !== m.id) return fail('trung_ten', 400, 'Chi nhánh đã có món trùng tên.');
    await env.DB.prepare('UPDATE order_menu SET label = ?, icon = ?, nhom = ?, loai = ? WHERE id = ?')
      .bind(label, icon, nhom, loaiTheoNhom(nhom), m.id).run();
    return ok({});
  }
  if (trung) return fail('trung_ten', 400, 'Chi nhánh đã có món trùng tên.');
  // Có sẵn trong menu mẫu thì nhắc chọn từ mẫu thay vì tạo trùng
  const coMau = await env.DB.prepare('SELECT ten FROM order_mon_mau WHERE an = 0 AND lower(ten) = lower(?)').bind(label).first();
  if (coMau && !body.vanTao) return fail('co_trong_mau', 409, '"' + coMau.ten + '" đã có trong menu mẫu — hãy chọn từ menu mẫu.');

  const maxRow = await env.DB.prepare('SELECT COALESCE(MAX(thu_tu), 0) AS m FROM order_menu WHERE chi_nhanh_id = ?').bind(ss.b).first();
  for (let lan = 0; lan < 3; lan++) {
    try {
      await env.DB.batch([
        env.DB.prepare(
          'INSERT INTO order_menu (chi_nhanh_id, mau_id, code, label, loai, icon, nhom, thu_tu, an, het_hang) VALUES (?,NULL,?,?,?,?,?,?,0,0)'
        ).bind(ss.b, maNgauNhien('R', 6), label, loaiTheoNhom(nhom), icon, nhom, (maxRow.m || 0) + 1),
        ghiNhatKy(env, 'ORDER_MON_RIENG', ss.u + ' @' + ss.b + ': ' + label)
      ]);
      return ok({});
    } catch (e) {
      if (lan === 2 || !/UNIQUE|constraint/i.test(String(e && e.message || e))) throw e;
    }
  }
}

// Ẩn / hiện món với khách {id, an}
async function adminMenuAn(env, body) {
  const [ss, loi] = await canPhien(env, body, 'suaMenu');
  if (loi) return loi;
  const [m, loi2] = await monCuaChiNhanh(env, ss, body.id);
  if (loi2) return loi2;
  await env.DB.prepare('UPDATE order_menu SET an = ? WHERE id = ?').bind(body.an ? 1 : 0, m.id).run();
  return ok({});
}

// Bỏ món khỏi menu chi nhánh {id}. Đơn cũ không ảnh hưởng (đơn đã lưu sẵn tên món).
async function adminMenuXoa(env, body) {
  const [ss, loi] = await canPhien(env, body, 'suaMenu');
  if (loi) return loi;
  const [m, loi2] = await monCuaChiNhanh(env, ss, body.id);
  if (loi2) return loi2;
  await env.DB.batch([
    env.DB.prepare('DELETE FROM order_menu WHERE id = ?').bind(m.id),
    ghiNhatKy(env, 'ORDER_BO_MON', ss.u + ' @' + ss.b + ': ' + m.label)
  ]);
  return ok({});
}

// Xếp lại thứ tự {ids:[...]} theo đúng thứ tự gửi lên — chỉ nhận id của chi nhánh mình
async function adminMenuThuTu(env, body) {
  const [ss, loi] = await canPhien(env, body, 'suaMenu');
  if (loi) return loi;
  const ids = (Array.isArray(body.ids) ? body.ids : []).map(x => Math.floor(Number(x))).filter(x => x > 0).slice(0, 300);
  if (!ids.length) return fail('missing_ids');
  await env.DB.batch(ids.map((id, i) =>
    env.DB.prepare('UPDATE order_menu SET thu_tu = ? WHERE id = ? AND chi_nhanh_id = ?').bind(i + 1, id, ss.b)
  ));
  return ok({});
}

// ---------- Menu mẫu toàn chuỗi ----------
async function adminMauList(env, body) {
  const [ss, loi] = await canPhien(env, body, 'suaMenu');
  if (loi) return loi;
  const laAdmin = ss.r === 'admin';
  const [mauRs, coRs] = await env.DB.batch([
    env.DB.prepare('SELECT id, ma, ten, nhom, icon, thu_tu, an FROM order_mon_mau' + (laAdmin ? '' : ' WHERE an = 0')),
    env.DB.prepare('SELECT mau_id FROM order_menu WHERE chi_nhanh_id = ? AND mau_id IS NOT NULL').bind(ss.b)
  ]);
  const daChon = new Set(coRs.results.map(r => r.mau_id));
  return ok({
    items: mauRs.results.sort(sapMon).map(m => ({
      id: m.id, ma: m.ma, ten: m.ten, nhom: m.nhom, icon: m.icon, an: !!m.an, daChon: daChon.has(m.id)
    }))
  });
}

// Admin thêm / sửa món mẫu {id?, ten, icon, nhom}. Sửa → đồng bộ tên/icon/nhóm xuống mọi chi nhánh đang dùng.
async function adminMauSave(env, body) {
  const [ss, loi] = await canPhien(env, body);
  if (loi) return loi;
  if (ss.r !== 'admin') return fail('forbidden', 403, 'Chỉ admin sửa được menu mẫu chung.');
  const ten = tenHopLe(body.ten);
  const icon = iconHopLe(body.icon);
  const nhom = nhomHopLe(body.nhom);
  if (!ten) return fail('missing_ten', 400, 'Nhập tên món.');
  if (!nhom) return fail('bad_nhom', 400, 'Chọn nhóm món.');
  const trung = await env.DB.prepare('SELECT id FROM order_mon_mau WHERE lower(ten) = lower(?)').bind(ten).first();
  const now = Date.now();

  if (body.id) {
    const id = Math.floor(Number(body.id));
    const m = await env.DB.prepare('SELECT id FROM order_mon_mau WHERE id = ?').bind(id).first();
    if (!m) return fail('not_found');
    if (trung && trung.id !== id) return fail('trung_ten', 400, 'Menu mẫu đã có món trùng tên.');
    await env.DB.batch([
      env.DB.prepare('UPDATE order_mon_mau SET ten = ?, icon = ?, nhom = ?, cap_nhat_luc = ?, cap_nhat_boi = ? WHERE id = ?')
        .bind(ten, icon, nhom, now, ss.u, id),
      env.DB.prepare('UPDATE order_menu SET label = ?, icon = ?, nhom = ?, loai = ? WHERE mau_id = ?')
        .bind(ten, icon, nhom, loaiTheoNhom(nhom), id),
      ghiNhatKy(env, 'ORDER_SUA_MAU', ss.u + ': ' + ten)
    ]);
    return ok({});
  }
  if (trung) return fail('trung_ten', 400, 'Menu mẫu đã có món trùng tên.');
  const maxRow = await env.DB.prepare('SELECT COALESCE(MAX(thu_tu), 0) AS m FROM order_mon_mau').first();
  for (let lan = 0; lan < 3; lan++) {
    try {
      await env.DB.batch([
        env.DB.prepare('INSERT INTO order_mon_mau (ma, ten, nhom, icon, thu_tu, an, cap_nhat_luc, cap_nhat_boi) VALUES (?,?,?,?,?,0,?,?)')
          .bind(maNgauNhien('M', 6), ten, nhom, icon, (maxRow.m || 0) + 1, now, ss.u),
        ghiNhatKy(env, 'ORDER_THEM_MAU', ss.u + ': ' + ten)
      ]);
      return ok({});
    } catch (e) {
      if (lan === 2 || !/UNIQUE|constraint/i.test(String(e && e.message || e))) throw e;
    }
  }
}

// Admin ngừng / dùng lại 1 món mẫu {id, an}: chỉ ẩn khỏi danh sách để chọn, chi nhánh đã chọn vẫn giữ
async function adminMauAn(env, body) {
  const [ss, loi] = await canPhien(env, body);
  if (loi) return loi;
  if (ss.r !== 'admin') return fail('forbidden', 403, 'Chỉ admin sửa được menu mẫu chung.');
  const r = await env.DB.prepare('UPDATE order_mon_mau SET an = ? WHERE id = ?').bind(body.an ? 1 : 0, Math.floor(Number(body.id))).run();
  if (!r.meta.changes) return fail('not_found');
  return ok({});
}

// ============================================================
// Phòng (CHỈ admin — phòng là cố định). Cột token/ma4 vẫn sinh để giữ đúng cấu trúc bảng cũ, nhưng không còn dùng
// (khách vào bằng QR trên TV). Phòng mới tạo ở trạng thái ĐÓNG — quầy bấm mở khi có khách.
// ============================================================
/* ---------- Công tắc "thanh tua bài" trên điện thoại / máy tính bảng (admin bật/tắt ở quay.html → Cài đặt) ----------
   Lưu ở order_meta khoá 'seek_on' ('1' | '0'); chưa đặt = BẬT. Áp dụng cho mọi phòng. TV + remote nhận cờ `seek` trong tin 'room';
   Worker còn chặn lệnh 'seek' khi đang tắt (không tin vào trang). Bộ nhớ đệm 20 giây trong mỗi isolate. */
let seekCache = { v: true, at: 0 };
async function seekOn(env) {
  if (Date.now() - seekCache.at < 20000) return seekCache.v;
  let v = true;
  try { const r = await env.DB.prepare(`SELECT v FROM order_meta WHERE k = 'seek_on'`).first(); if (r && r.v === '0') v = false; } catch (e) { /* chưa có bảng = mặc định bật */ }
  seekCache = { v, at: Date.now() };
  return v;
}
async function adminSeekGet(env, body) {
  const [, loi] = await canPhien(env, body, 'admin');
  if (loi) return loi;
  seekCache.at = 0;
  return ok({ on: await seekOn(env) });
}
async function adminSeekSet(env, body) {
  const [, loi] = await canPhien(env, body, 'admin');
  if (loi) return loi;
  const on = body.on === true || body.on === 1 || body.on === '1';
  await pushBangSan(env);                                   // tạo order_meta nếu chưa có
  await env.DB.prepare(`INSERT INTO order_meta (k, v) VALUES ('seek_on', ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v`).bind(on ? '1' : '0').run();
  seekCache = { v: on, at: Date.now() };
  return ok({ on });
}
/* ---------- Trang trí tivi theo dịp lễ (admin chọn ở quay.html → Cài đặt) ----------
   Lưu ở order_meta khoá 'deco': 'auto' (mặc định: TV tự chọn theo ngày) | 'off' | khoá chủ đề ép dùng luôn.
   TV hỏi GET /api/deco (công khai, chỉ trả chuỗi này) mỗi 10 phút. Danh sách chủ đề phải khớp THEMES trong index.html. */
const DECO_OK = ['auto', 'off', 'hoa', 'tim', 'halloween', 'noel', 'co', 'tet', 'trungthu', 'namMoi'];
let decoCache = { v: 'auto', at: 0 };
async function decoGet(env) {
  if (Date.now() - decoCache.at < 60000) return decoCache.v;
  let v = 'auto';
  try { const r = await env.DB.prepare(`SELECT v FROM order_meta WHERE k = 'deco'`).first(); if (r && DECO_OK.includes(r.v)) v = r.v; } catch (e) { /* chưa có bảng = tự động */ }
  decoCache = { v, at: Date.now() };
  return v;
}
async function adminDecoGet(env, body) {
  const [, loi] = await canPhien(env, body, 'admin');
  if (loi) return loi;
  decoCache.at = 0;
  return ok({ deco: await decoGet(env) });
}
async function adminDecoSet(env, body) {
  const [, loi] = await canPhien(env, body, 'admin');
  if (loi) return loi;
  const v = String(body.deco || '');
  if (!DECO_OK.includes(v)) return fail('bad_deco', 400, 'Chủ đề không hợp lệ.');
  await pushBangSan(env);
  await env.DB.prepare(`INSERT INTO order_meta (k, v) VALUES ('deco', ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v`).bind(v).run();
  decoCache = { v, at: Date.now() };
  return ok({ deco: v });
}
/* ---------- Điểm vui cuối bài (admin bật/tắt cho TOÀN BỘ chi nhánh ở quay.html → Cài đặt) ----------
   Lưu ở order_meta khoá 'score': 'off' (mặc định) | 'on' (có tiếng trống/vỗ tay) | 'mute' (im lặng). TV nhận cùng GET /api/deco. */
const SCORE_OK = ['off', 'on', 'mute'];
let scoreCache = { v: 'off', at: 0 };
async function scoreGet(env) {
  if (Date.now() - scoreCache.at < 60000) return scoreCache.v;
  let v = 'off';
  try { const r = await env.DB.prepare(`SELECT v FROM order_meta WHERE k = 'score'`).first(); if (r && SCORE_OK.includes(r.v)) v = r.v; } catch (e) { /* chưa có bảng = tắt */ }
  scoreCache = { v, at: Date.now() };
  return v;
}
async function adminScoreGet(env, body) {
  const [, loi] = await canPhien(env, body, 'admin');
  if (loi) return loi;
  scoreCache.at = 0;
  return ok({ score: await scoreGet(env) });
}
async function adminScoreSet(env, body) {
  const [, loi] = await canPhien(env, body, 'admin');
  if (loi) return loi;
  const v = String(body.score || '');
  if (!SCORE_OK.includes(v)) return fail('bad_score', 400, 'Giá trị không hợp lệ.');
  await pushBangSan(env);
  await env.DB.prepare(`INSERT INTO order_meta (k, v) VALUES ('score', ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v`).bind(v).run();
  scoreCache = { v, at: Date.now() };
  return ok({ score: v });
}
/* ---------- 🎧 Nghe nhạc (từ 11/2026) ----------
   Chế độ nghe liền cả mix dài trên TV, TÁCH khỏi hàng chờ karaoke. Khách CHỈ chọn trong danh sách đã duyệt (không tìm tự do trên YouTube):
   Worker tự dựng lệnh phát (mã YouTube lấy từ D1) nên điện thoại không thể gửi mã video lạ lên TV.
   DANH SÁCH MIX do KHO NGHE quản lý (Worker riêng "kho-nghe", D1 riêng, file kho-nghe-worker.js KHÔNG có trên GitHub; quản trị ở kho.html → 🎧 Kho nghe):
   kho tự gom mix từ kênh/playlist, admin duyệt tay, kho kiểm nhúng hằng ngày bằng YouTube API. Worker này chỉ giữ BẢN SAO (bảng nghe_mix):
   ngheDongBo hỏi Kho nghe qua Service Binding KHO_NGHE (+ Secret KHO_NGHE_PASS = APP_PASS của kho-nghe) tối đa mỗi phút một lần;
   Kho nghe lỗi / chưa nối → khách vẫn thấy danh sách của lần đồng bộ cuối. Lượt chọn và lỗi TV báo (100/101/150) được chuyển tiếp sang Kho nghe.
   Cài đặt ở order_meta (quầy → Cài đặt, chỉ admin): 'nghe_on' ('1' mặc định | '0' = ẩn hẳn mục Nghe nhạc), 'nghe_next' ('mix' mặc định = hết mix tự phát mix kế |
   'karaoke' = quay lại hàng chờ karaoke), 'nghe_r2' (mặc định TẮT: BẬT → TV hỏi /api/lib/src?nghe=1 trước mỗi mix video; có file videos/nghe/<mã YouTube>.mp4
   trong bucket thư viện (binding LIB) thì phát file, không có / lỗi thì YouTube nhúng như cũ. Worker này CHỈ ĐỌC bucket).
   'nghe_cn' (từ 06/12/2026): JSON {<mã chi nhánh>: 1|0} — chi nhánh nào có dòng thì theo dòng đó, không có thì theo 'nghe_on' (mặc định toàn chuỗi).
   Dùng ngheBat(cfg, cn) ở mọi chỗ cần biết một phòng/chi nhánh có Nghe nhạc không; ngheCoBat(cfg) = có ít nhất một nơi bật (báo cáo sáng).
   'nghe_groups' (thứ tự nhóm) và 'nghe_sync' (lần đồng bộ cuối) do ngheDongBo ghi. Bảng nghe_chon: lượt chọn theo ngày/chi nhánh/mix (xếp "chọn nhiều lên đầu"). */
const NGHE_NEXT_OK = ['mix', 'karaoke'], NGHE_NHOM_MAC_DINH = ['Nonstop', 'Remix TikTok', 'Chill'];
/* 22/12/2026 — Nghe nhạc GỘP vào ô tìm bài karaoke (anh Hưng chốt): remote đoán khách muốn nghe theo từ khoá, tìm YouTube qua lối thoát kho (?nghe=1, không gắn "karaoke"),
   bài nghe là bài THƯỜNG trong hàng chờ (cờ ng, giữ đúng thứ tự khách chọn, TV không chấm điểm, cho tua); mix Kho nghe khớp từ khoá ghép cuối kết quả (chọn nhiều lên trên).
   Cài đặt (quầy → Cài đặt → Nghe nhạc, chỉ admin), order_meta: 'nghe_tu' (từ chắc chắn là nghe), 'nghe_mo' (từ hai nghĩa: hiện karaoke trước + nút nghe),
   'nghe_kara' (có từ này thì luôn là karaoke), 'nghe_cam' (từ cấm: bài nghe có tên chứa từ này bị ẩn), 'nghe_du' (Kho nghe khớp từ N mix trở lên thì khỏi ra lối thoát; 0 = luôn ra),
   'nghe_tab' ('1' = vẫn hiện tab 🎧 Nghe nhạc riêng; mặc định '0' = ẩn). Danh sách lưu dạng chữ, cách nhau bằng dấu phẩy hoặc xuống dòng. */
const NGHE_TU_MAC_DINH = 'nonstop, tiktok, chill, lofi, vinahouse, edm, mashup, nhạc không lời, playlist', NGHE_MO_MAC_DINH = 'remix',
  NGHE_KARA_MAC_DINH = 'karaoke, beat, tone, song ca, nhạc sống', NGHE_CAM_MAC_DINH = '18+, sex, nhạc ke';
const ngheDs = (t, max) => String(t || '').split(/[,\n;]+/).map(x => x.replace(/\s+/g, ' ').trim().slice(0, 40)).filter(Boolean).slice(0, max || 100);
const ngheDsTxt = v => ngheDs(v, 100).join(', ');
const NGHE_SYNC_MS = 60000;
let ngheSan = false, ngheCfgC = { v: null, at: 0 }, ngheListC = { v: null, at: 0 };
const ngheSync = { at: 0, ver: '', err: '', okAt: 0, n: 0, busy: null, wroteAt: 0 };
async function ngheBang(env) {
  if (ngheSan) return;
  await pushBangSan(env);
  await env.DB.batch([
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS nghe_mix (id INTEGER PRIMARY KEY AUTOINCREMENT, grp TEXT NOT NULL DEFAULT '', kind TEXT NOT NULL DEFAULT 'video',
      yt TEXT NOT NULL, title TEXT NOT NULL DEFAULT '', author TEXT NOT NULL DEFAULT '', thumb TEXT NOT NULL DEFAULT '', dur INTEGER NOT NULL DEFAULT 0,
      hidden INTEGER NOT NULL DEFAULT 0, bad INTEGER NOT NULL DEFAULT 0, bad_why TEXT NOT NULL DEFAULT '', pin INTEGER NOT NULL DEFAULT 0,
      chk INTEGER NOT NULL DEFAULT 0, added INTEGER NOT NULL DEFAULT 0, UNIQUE (kind, yt))`),
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS nghe_chon (ngay TEXT NOT NULL, cn TEXT NOT NULL DEFAULT '', mid INTEGER NOT NULL, n INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (ngay, cn, mid))`)
  ]);
  ngheSan = true;
}
/** Cài đặt Nghe nhạc (đệm 20 giây mỗi isolate; chưa có bảng = mặc định BẬT, tự phát mix kế, R2 TẮT) */
async function ngheCfg(env) {
  if (ngheCfgC.v && Date.now() - ngheCfgC.at < 20000) return ngheCfgC.v;
  const v = { on: true, next: 'mix', groups: NGHE_NHOM_MAC_DINH.slice(), r2: false, cn: {},
    tu: NGHE_TU_MAC_DINH, mo: NGHE_MO_MAC_DINH, kara: NGHE_KARA_MAC_DINH, cam: NGHE_CAM_MAC_DINH, du: 0, tab: false };
  try {
    const { results } = await env.DB.prepare(`SELECT k, v FROM order_meta WHERE k IN ('nghe_on', 'nghe_next', 'nghe_groups', 'nghe_r2', 'nghe_cn', 'nghe_tu', 'nghe_mo', 'nghe_kara', 'nghe_cam', 'nghe_du', 'nghe_tab')`).all();
    for (const r of results || []) {
      if (r.k === 'nghe_on') v.on = r.v !== '0';
      else if (r.k === 'nghe_tu' || r.k === 'nghe_mo' || r.k === 'nghe_kara' || r.k === 'nghe_cam') v[r.k.slice(5)] = String(r.v || '');
      else if (r.k === 'nghe_du') v.du = Math.max(0, Math.min(50, +r.v | 0));
      else if (r.k === 'nghe_tab') v.tab = r.v === '1';
      else if (r.k === 'nghe_cn') { try { const o = JSON.parse(r.v); if (o && typeof o === 'object' && !Array.isArray(o)) for (const k of Object.keys(o)) v.cn[k] = !!+o[k]; } catch (e) { /* hỏng → theo mặc định */ } }
      else if (r.k === 'nghe_r2') v.r2 = r.v === '1';
      else if (r.k === 'nghe_next' && NGHE_NEXT_OK.includes(r.v)) v.next = r.v;
      else if (r.k === 'nghe_groups') { try { const g = JSON.parse(r.v); if (Array.isArray(g)) v.groups = g.map(x => s(x, 30)).filter(Boolean).slice(0, 30); } catch (e) { /* hỏng → mặc định */ } }
    }
  } catch (e) { /* chưa có bảng */ }
  ngheCfgC = { v, at: Date.now() };
  return v;
}
/** Chi nhánh cn có Nghe nhạc không: có cài riêng thì theo cài riêng, không thì theo mặc định toàn chuỗi */
const ngheBat = (cfg, cn) => (cn && Object.prototype.hasOwnProperty.call(cfg.cn, cn)) ? cfg.cn[cn] : cfg.on;
const ngheCoBat = cfg => cfg.on || Object.keys(cfg.cn).some(k => cfg.cn[k]);
const ngheMeta = (env, k, v) => env.DB.prepare(`INSERT INTO order_meta (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v`).bind(k, v);
const ngheXoaDem = () => { ngheCfgC.at = 0; ngheListC.at = 0; };
/* ---- Kho nghe (Service Binding KHO_NGHE) ---- */
const ngheKho = env => (env.KHO_NGHE && typeof env.KHO_NGHE.fetch === 'function' && env.KHO_NGHE_PASS) ? env.KHO_NGHE : null;
async function ngheGoi(env, path, body) {
  const k = ngheKho(env);
  if (!k) throw new Error('chua_noi');
  const r = await k.fetch('https://kho-nghe.internal' + path, body ? { method: 'POST', headers: { 'x-pass': String(env.KHO_NGHE_PASS), 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(6000) }
    : { headers: { 'x-pass': String(env.KHO_NGHE_PASS) }, signal: AbortSignal.timeout(6000) });
  const tx = await r.text();
  let d = {}; try { d = JSON.parse(tx); } catch (e) { /* không phải JSON */ }
  if (!r.ok) throw new Error(r.status === 401 ? 'sai mật khẩu (KHO_NGHE_PASS khác APP_PASS của kho-nghe)' : (d.error || ('lỗi ' + r.status + (/1042/.test(tx) ? ' (error 1042: cần Service Binding)' : ''))));
  return d;
}
const NGHE_MIRROR_COLS = `json_extract(value,'$.grp'), json_extract(value,'$.kind'), json_extract(value,'$.yt'), json_extract(value,'$.title'), json_extract(value,'$.channel'),
  json_extract(value,'$.thumb'), json_extract(value,'$.dur'), json_extract(value,'$.pin'), json_extract(value,'$.at')`;
/** Đồng bộ bản sao danh sách mix từ Kho nghe (tối đa mỗi phút một lần mỗi isolate, force = ngay). Danh sách không đổi (cùng ver) → không ghi D1.
    Lỗi → giữ nguyên bản sao cũ (khách vẫn nghe được). Trả trạng thái đồng bộ. */
async function ngheDongBo(env, force) {
  if (!ngheKho(env) || !env.DB) return ngheSyncTt(env);
  const now = Date.now();
  if (!force && now - ngheSync.at < NGHE_SYNC_MS) return ngheSyncTt(env);
  if (ngheSync.busy) { await ngheSync.busy.catch(() => {}); return ngheSyncTt(env); }
  ngheSync.at = now;
  ngheSync.busy = (async () => {
    try {
      const d = await ngheGoi(env, '/api/nghe/list');
      if (!d || !Array.isArray(d.items) || !Array.isArray(d.groups)) throw new Error('Kho nghe trả dữ liệu lạ');
      await ngheBang(env);
      if (!ngheSync.ver) { const r = await env.DB.prepare(`SELECT v FROM order_meta WHERE k = 'nghe_sync'`).first().catch(() => null); try { ngheSync.ver = (JSON.parse((r && r.v) || '{}').ver) || ''; } catch (e) { /* bỏ qua */ } }
      const items = d.items.filter(m => m && (m.kind === 'playlist' ? /^[\w-]{10,64}$/ : /^[\w-]{11}$/).test(String(m.yt || ''))).slice(0, 2000)
        .map(m => ({ kind: m.kind === 'playlist' ? 'playlist' : 'video', yt: String(m.yt), grp: s(m.grp, 30) || 'Nonstop', title: s(m.title, 200) || 'Mix', channel: s(m.channel, 80),
          thumb: s(m.thumb, 300), dur: Math.max(0, +m.dur | 0), pin: m.pin ? 1 : 0, at: +m.at || now }));
      const groups = d.groups.map(x => s(x, 30)).filter(Boolean).slice(0, 30);
      const doi = d.ver !== ngheSync.ver || !d.ver;
      if (doi) {
        const J = JSON.stringify(items);
        await env.DB.batch([
          env.DB.prepare(`INSERT INTO nghe_mix (grp, kind, yt, title, author, thumb, dur, pin, added, chk) SELECT ${NGHE_MIRROR_COLS}, ?2 FROM json_each(?1) WHERE true
            ON CONFLICT(kind, yt) DO UPDATE SET grp = excluded.grp, title = excluded.title, author = excluded.author,
              thumb = CASE WHEN excluded.thumb <> '' THEN excluded.thumb ELSE nghe_mix.thumb END, dur = CASE WHEN excluded.dur > 0 THEN excluded.dur ELSE nghe_mix.dur END,
              pin = excluded.pin, added = excluded.added, hidden = 0, bad = 0, bad_why = '', chk = excluded.chk`).bind(J, now),
          env.DB.prepare(`DELETE FROM nghe_mix WHERE (kind || ':' || yt) NOT IN (SELECT json_extract(value,'$.kind') || ':' || json_extract(value,'$.yt') FROM json_each(?1))`).bind(J),
          env.DB.prepare(`DELETE FROM nghe_chon WHERE mid NOT IN (SELECT id FROM nghe_mix)`),
          ngheMeta(env, 'nghe_groups', JSON.stringify(groups)),
          ngheMeta(env, 'nghe_sync', JSON.stringify({ at: now, ver: d.ver || '', n: items.length, err: '' }))
        ]);
        ngheSync.wroteAt = now; ngheXoaDem();
      } else if (now - ngheSync.wroteAt > 10 * 60000 || ngheSync.err) {
        await ngheMeta(env, 'nghe_sync', JSON.stringify({ at: now, ver: d.ver || '', n: items.length, err: '' })).run().catch(() => {});
        ngheSync.wroteAt = now;
      }
      Object.assign(ngheSync, { ver: d.ver || '', err: '', okAt: now, n: items.length });
    } catch (e) {
      ngheSync.err = String((e && e.message) || e).slice(0, 200);
      console.error('ngheDongBo', ngheSync.err);
    } finally { ngheSync.busy = null; }
  })();
  await ngheSync.busy;
  return ngheSyncTt(env);
}
function ngheSyncTt(env) {
  return { noi: !!ngheKho(env), coBinding: !!(env.KHO_NGHE && typeof env.KHO_NGHE.fetch === 'function'), coPass: !!env.KHO_NGHE_PASS,
    okAt: ngheSync.okAt, err: ngheSync.err, n: ngheSync.n };
}
/** Báo sang Kho nghe (không chờ, lỗi thì bỏ qua): lượt chọn / lỗi TV */
function ngheBaoKho(env, path, body, ctx) {
  if (!ngheKho(env)) return;
  const pr = ngheGoi(env, path, body).catch(err => console.error('ngheBaoKho', path, err && err.message));
  try { if (ctx && ctx.waitUntil) ctx.waitUntil(pr); } catch (e) { /* không có ctx */ }
}
/** Toàn bộ mix (bản sao) kèm lượt chọn 60 ngày gần nhất, đã xếp: ghim → chọn nhiều → mới duyệt (đệm 30 giây; hết đệm thì đồng bộ với Kho nghe nếu đã quá 1 phút) */
async function ngheTatCa(env) {
  if (ngheListC.v && Date.now() - ngheListC.at < 30000) return ngheListC.v;
  await ngheDongBo(env, false).catch(() => {});
  if (ngheListC.v && Date.now() - ngheListC.at < 30000) return ngheListC.v;
  await ngheBang(env);
  const tu = ngayKinhDoanh(Date.now() - 60 * 86400000);
  const [mx, ch] = await env.DB.batch([
    env.DB.prepare('SELECT id, grp, kind, yt, title, author, thumb, dur, hidden, bad, bad_why, pin, chk, added FROM nghe_mix'),
    env.DB.prepare('SELECT mid, SUM(n) AS n FROM nghe_chon WHERE ngay >= ? GROUP BY mid').bind(tu)
  ]);
  const dem = new Map((ch.results || []).map(r => [r.mid, r.n | 0]));
  const l = (mx.results || []).map(r => Object.assign({}, r, { n: dem.get(r.id) || 0 }))
    .sort((a, b) => b.pin - a.pin || b.n - a.n || b.added - a.added || b.id - a.id);
  ngheListC = { v: l, at: Date.now() };
  return l;
}
const ngheHienDuoc = m => !m.hidden && !m.bad;
/** Thứ tự nhóm: theo Kho nghe, nhóm có mix mà chưa khai báo thì xếp cuối */
function ngheNhom(cfg, mixes) {
  const g = cfg.groups.slice();
  for (const m of mixes) if (m.grp && !g.includes(m.grp)) g.push(m.grp);
  return g;
}
/** Danh sách cho điện thoại / máy tính bảng của khách (cần mã vào phòng). Rỗng hoặc tắt → remote ẩn mục Nghe nhạc. */
async function ngheKhachList(env, body) {
  const [kk, loi] = await kenhKhach(env, body);
  if (loi) return loi;
  const cfg0 = await ngheCfg(env);
  if (!ngheBat(cfg0, kk.branch)) return ok({ on: false, tim: false, next: cfg0.next, groups: [], items: [] });
  const items = (await ngheTatCa(env)).filter(ngheHienDuoc), cfg = await ngheCfg(env);
  const co = new Set(items.map(m => m.grp));
  /* tim = có tìm nhạc nghe trong ô tìm bài (bật Nghe nhạc ở chi nhánh là có, kể cả Kho nghe chưa có mix); on = có tab 🎧 riêng (admin bật 'nghe_tab' và có mix) */
  return ok({ on: items.length > 0 && cfg.tab, tim: true, tu: ngheDs(cfg.tu), mo: ngheDs(cfg.mo), kara: ngheDs(cfg.kara), cam: ngheDs(cfg.cam), du: cfg.du,
    next: cfg.next, groups: ngheNhom(cfg, items).filter(g => co.has(g)),
    items: items.map(m => ({ id: m.id, g: m.grp, k: m.kind, y: m.kind === 'video' ? m.yt : '', t: m.title, a: m.author, th: m.thumb, d: m.dur, n: m.n, p: m.pin })) });
}
/** Room gọi khi điện thoại gửi lệnh 'mix': kiểm tra bật/tắt + mix còn dùng được, ghi lượt chọn, dựng lệnh phát cho TV (kèm các mix kế tiếp cùng nhóm để TV tự nối) */
async function ngheLenh(env, mid, cn, ctx) {
  const cfg = await ngheCfg(env);
  if (!ngheBat(cfg, cn)) return null;
  const all = (await ngheTatCa(env)).filter(ngheHienDuoc), i = all.findIndex(m => m.id === mid);
  if (i < 0) return null;
  const m = all[i], cung = all.filter(x => x.grp === m.grp), j = cung.findIndex(x => x.id === mid), r2 = !!cfg.r2 && !!env.LIB;
  const list = [];
  for (let k = 1; k < cung.length && list.length < 20; k++) { const x = cung[(j + k) % cung.length]; list.push({ mid: x.id, kind: x.kind, yt: x.yt, title: x.title.slice(0, 120), r2: r2 && x.kind === 'video' }); }
  const pr = env.DB.prepare(`INSERT INTO nghe_chon (ngay, cn, mid, n) VALUES (?,?,?,1) ON CONFLICT(ngay, cn, mid) DO UPDATE SET n = n + 1`)
    .bind(ngayKinhDoanh(), String(cn || '').slice(0, 40), mid).run().catch(err => console.error('ngheChon', err));
  try { ctx.waitUntil(pr); } catch (e) { /* không có ctx */ }
  ngheBaoKho(env, '/api/nghe/pick', { kind: m.kind, yt: m.yt }, ctx);
  return { mid: m.id, kind: m.kind, yt: m.yt, title: m.title.slice(0, 120), dur: m.dur | 0, nx: cfg.next, r2: r2 && m.kind === 'video', list };
}
/** 22/12/2026: khách chọn mix Kho nghe (video) như bài thường trong ô tìm (lệnh 'add' kèm mid): ghi lượt chọn + báo Kho nghe. Mã video phải đúng mix đó. */
async function ngheChonGhi(env, mid, yt, cn, ctx) {
  const all = await ngheTatCa(env), m = all.find(x => x.id === mid);
  if (!m || m.kind !== 'video' || m.yt !== yt || !ngheHienDuoc(m)) return;
  await env.DB.prepare(`INSERT INTO nghe_chon (ngay, cn, mid, n) VALUES (?,?,?,1) ON CONFLICT(ngay, cn, mid) DO UPDATE SET n = n + 1`).bind(ngayKinhDoanh(), String(cn || '').slice(0, 40), mid).run();
  ngheListC.at = 0;
  ngheBaoKho(env, '/api/nghe/pick', { kind: m.kind, yt: m.yt }, ctx);
}
/** TV báo: mix phát lỗi (mã YouTube 100/101/150) hoặc độ dài thật của mix. Lỗi: ẩn ngay ở bản sao + báo Kho nghe (kho giữ cờ tới khi admin bấm ↺). */
async function ngheTvBao(env, m, ctx) {
  const mid = +m.mid | 0;
  if (mid <= 0 || !env.DB) return;
  await ngheBang(env);
  if (m.type === 'mixbad') {
    const code = +m.code | 0;
    if (![100, 101, 150].includes(code)) return;
    const row = await env.DB.prepare('SELECT kind, yt FROM nghe_mix WHERE id = ?').bind(mid).first();
    if (!row) return;
    await env.DB.prepare('UPDATE nghe_mix SET bad = 1, bad_why = ?, chk = ? WHERE id = ?').bind(code === 100 ? 'bị xoá / riêng tư (TV báo)' : 'chủ video tắt nhúng (TV báo)', Date.now(), mid).run();
    ngheBaoKho(env, '/api/nghe/tvbad', { kind: row.kind, yt: row.yt, code }, ctx);
  } else if (m.type === 'mixdur') {
    const d = Math.round(+m.dur);
    if (!(d >= 60 && d <= 172800)) return;
    await env.DB.prepare(`UPDATE nghe_mix SET dur = ? WHERE id = ? AND dur = 0`).bind(d, mid).run();     // chỉ khi kho chưa có độ dài (playlist)
  } else return;
  ngheListC.at = 0;
}
async function ngheAdmin(env, body) {
  const [ss, loi] = await canPhien(env, body, 'admin');
  if (loi) return [null, loi];
  await ngheBang(env);
  return [ss, null];
}
/** Quầy → Cài đặt: công tắc + bản sao danh sách (chỉ xem) + trạng thái đồng bộ. Quản lý danh sách ở kho.html → 🎧 Kho nghe. */
async function adminNgheGet(env, body) {
  const [, loi] = await ngheAdmin(env, body);
  if (loi) return loi;
  const tt = await ngheDongBo(env, body.sync === true);
  ngheXoaDem();
  const cfg = await ngheCfg(env), mixes = await ngheTatCa(env);
  let co = null;                       // mã YouTube đã có file trong thư viện (videos/nghe/<mã>.mp4); null = không đọc được / chưa gắn thư viện
  if (env.LIB) {
    try {
      const pre = libKey(env, 'nghe/'); co = new Set(); let cursor;
      for (let i = 0; i < 5; i++) {
        const r = await env.LIB.list({ prefix: pre, limit: 1000, cursor });
        for (const o of r.objects || []) { const mm = /^([\w-]{11})\.mp4$/i.exec(o.key.slice(pre.length)); if (mm) co.add(mm[1]); }
        if (!r.truncated) break; cursor = r.cursor;
      }
    } catch (e) { co = null; }
  }
  let sync = null; try { sync = JSON.parse(((await env.DB.prepare(`SELECT v FROM order_meta WHERE k = 'nghe_sync'`).first()) || {}).v || 'null'); } catch (e) { sync = null; }
  return ok({ on: cfg.on, cn: cfg.cn, next: cfg.next, r2: cfg.r2, lib: !!env.LIB, kho: Object.assign(tt, { last: sync }), groups: ngheNhom(cfg, mixes),
    tu: cfg.tu, mo: cfg.mo, kara: cfg.kara, cam: cfg.cam, du: cfg.du, tab: cfg.tab,
    mixes: mixes.map(m => ({ id: m.id, grp: m.grp, kind: m.kind, yt: m.yt, title: m.title, author: m.author, thumb: m.thumb,
      dur: m.dur, bad: !!m.bad, why: m.bad_why, pin: !!m.pin, n: m.n, file: co ? (m.kind === 'video' && co.has(m.yt)) : null })) });
}
async function adminNgheSet(env, body) {
  const [, loi] = await ngheAdmin(env, body);
  if (loi) return loi;
  const st = [], bat = x => x === true || x === 1 || x === '1';
  if (body.all !== undefined) {                       // "Bật/Tắt cho tất cả": đặt mặc định toàn chuỗi + xoá mọi cài riêng của chi nhánh
    st.push(ngheMeta(env, 'nghe_on', bat(body.all) ? '1' : '0'), ngheMeta(env, 'nghe_cn', '{}'));
  } else if (body.on !== undefined) st.push(ngheMeta(env, 'nghe_on', bat(body.on) ? '1' : '0'));
  if (body.all === undefined && body.cn && typeof body.cn === 'object' && !Array.isArray(body.cn)) {
    // body.cn = {<mã chi nhánh>: '1' bật | '0' tắt | '' theo mặc định}; chỉ đổi các chi nhánh có trong body, giữ nguyên chi nhánh khác
    ngheCfgC.at = 0;
    const m = Object.assign({}, (await ngheCfg(env)).cn), ks = Object.keys(body.cn);
    if (ks.length > 500) return fail('bad_cn', 400, 'Quá nhiều chi nhánh.');
    for (const k of ks) {
      if (!/^[\w.-]{1,40}$/.test(k)) return fail('bad_cn', 400, 'Mã chi nhánh không hợp lệ.');
      const x = body.cn[k];
      if (x === '' || x === null) delete m[k];
      else m[k] = bat(x);
    }
    const o = {}; for (const k of Object.keys(m)) o[k] = m[k] ? 1 : 0;
    st.push(ngheMeta(env, 'nghe_cn', JSON.stringify(o)));
  }
  if (body.next !== undefined) {
    if (!NGHE_NEXT_OK.includes(body.next)) return fail('bad_next', 400, 'Giá trị không hợp lệ.');
    st.push(ngheMeta(env, 'nghe_next', body.next));
  }
  if (body.r2 !== undefined) st.push(ngheMeta(env, 'nghe_r2', body.r2 === true || body.r2 === 1 || body.r2 === '1' ? '1' : '0'));
  for (const k of ['tu', 'mo', 'kara', 'cam']) if (body[k] !== undefined) {               // danh sách từ khoá: chữ, cách nhau dấu phẩy / xuống dòng
    if (typeof body[k] !== 'string' || body[k].length > 4000) return fail('bad_' + k, 400, 'Danh sách quá dài.');
    st.push(ngheMeta(env, 'nghe_' + k, ngheDsTxt(body[k])));
  }
  if (body.du !== undefined) st.push(ngheMeta(env, 'nghe_du', String(Math.max(0, Math.min(50, +body.du | 0)))));
  if (body.tab !== undefined) st.push(ngheMeta(env, 'nghe_tab', bat(body.tab) ? '1' : '0'));
  if (st.length) await env.DB.batch(st);
  ngheXoaDem();
  const cfg = await ngheCfg(env);
  return ok({ on: cfg.on, cn: cfg.cn, next: cfg.next, r2: cfg.r2, tu: cfg.tu, mo: cfg.mo, kara: cfg.kara, cam: cfg.cam, du: cfg.du, tab: cfg.tab });
}
/* ---------- Nhắc giờ hát (từ 10/2026) ----------
   Khách dặn trước "hát 2 tiếng": quầy chọn số phút ngay lúc mở phòng (hoặc khách tự đặt ở remote.html). Phòng KHÔNG tự đóng — TV chỉ nhắc, khách hát tiếp thì đồng hồ đếm tăng "+n phút".
   Công tắc theo chi nhánh (quản lý/admin bật ở quầy): order_meta khoá 'hg' = JSON {<mã chi nhánh>: {on:1}}; chưa đặt = TẮT (chạy y như trước, remote/TV không hiện gì).
   Giờ kết thúc (hg = {end, min, nguon, sent}) lưu trong Durable Object Room (nguồn chính cho TV/remote: TV rớt mạng rồi nối lại vẫn đúng giờ) và chép sang bảng D1 phong_hg
   để quầy đọc rẻ (quay.feed không gọi Room từng phòng). end = lúc đặt + số phút + 1 phút ngầm (đồng hồ hiện đủ "còn N phút" lúc đầu). Tính theo PHÚT, không theo giây.
   Hết giờ: báo quầy (rung chuông quầy + chip) và Telegram quản lý/quầy chi nhánh (TG_HETGIO="0" tắt). Cộng thêm: remote gửi {type:'hg', add:15|30|60}. */
const HG_MAX_PHUT = 720, HG_GRACE_MS = 60000, HG_ADD_DEDUP_MS = 5000;
let hgCache = { v: null, at: 0 }, hgSan = false;
async function hgCfg(env) {
  if (hgCache.v && Date.now() - hgCache.at < 20000) return hgCache.v;
  let v = {};
  try { const r = await env.DB.prepare(`SELECT v FROM order_meta WHERE k = 'hg'`).first(); if (r && r.v) v = JSON.parse(r.v); } catch (e) { /* chưa có bảng / hỏng → tắt */ }
  if (!v || typeof v !== 'object' || Array.isArray(v)) v = {};
  hgCache = { v, at: Date.now() };
  return v;
}
async function hgOn(env, cn) { const c = await hgCfg(env); return !!(cn && c[cn] && c[cn].on); }
async function hgBang(env) {
  if (hgSan) return;
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS phong_hg (phong_id TEXT PRIMARY KEY, het INTEGER NOT NULL, phut INTEGER NOT NULL, nguon TEXT NOT NULL DEFAULT \'\')').run();
  hgSan = true;
}
const hgPhut = v => { const n = Math.round(+v); return Number.isFinite(n) ? Math.max(0, Math.min(HG_MAX_PHUT, n)) : 0; };
/* quay.hgSet — quản lý bật/tắt cho CHÍNH chi nhánh của mình ({on}). Admin thêm (06/12/2026, chọn theo từng chi nhánh):
   {cn: {<mã chi nhánh>: true|false}} đổi nhiều chi nhánh một lần; {all: true|false} = Bật/Tắt cho tất cả chi nhánh đang có.
   Không có "mặc định toàn chuỗi": chi nhánh chưa chỉnh (kể cả chi nhánh mở sau) luôn TẮT. Tắt giữa chừng: Room từ chối đặt giờ mới (hgDat), TV/remote ẩn nhắc khi nhận tin 'room' kế tiếp (hgOn = false) — y như nút một chi nhánh trước đây. */
const hgLaBat = x => x === true || x === 1 || x === '1';
async function hgCnDs(env) {
  const { results } = await env.DB.prepare('SELECT id FROM chi_nhanh').all();
  return (results || []).map(r => String(r.id));
}
async function quayHgSet(env, body) {
  const [ss, loi] = await canPhien(env, body, 'quanLy');
  if (loi) return loi;
  const ad = ss.r === 'admin';
  hgCache.at = 0;
  const cfg = await hgCfg(env);
  if (body.all !== undefined || body.cn !== undefined) {
    if (!ad) return fail('forbidden', 403, 'Chỉ admin mới bật/tắt cho nhiều chi nhánh.');
    const co = new Set(await hgCnDs(env));
    if (body.all !== undefined) { const on = hgLaBat(body.all) ? 1 : 0; for (const k of co) cfg[k] = { on }; }
    else {
      if (!body.cn || typeof body.cn !== 'object' || Array.isArray(body.cn)) return fail('bad_cn', 400, 'Dữ liệu không hợp lệ.');
      const ks = Object.keys(body.cn);
      for (const k of ks) if (!co.has(k)) return fail('bad_cn', 400, 'Không có chi nhánh ' + k.slice(0, 40) + '.');
      for (const k of ks) cfg[k] = { on: hgLaBat(body.cn[k]) ? 1 : 0 };
    }
  } else cfg[ss.b] = { on: hgLaBat(body.on) ? 1 : 0 };
  await pushBangSan(env);
  await env.DB.prepare(`INSERT INTO order_meta (k, v) VALUES ('hg', ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v`).bind(JSON.stringify(cfg)).run();
  hgCache = { v: cfg, at: Date.now() };
  return ok({ on: !!(cfg[ss.b] && cfg[ss.b].on), cn: ad ? hgDsBat(cfg) : undefined });
}
const hgDsBat = cfg => { const o = {}; for (const k of Object.keys(cfg)) if (cfg[k] && cfg[k].on) o[k] = true; return o; };
// quay.hgDs — admin xem chi nhánh nào đang bật nhắc giờ hát ({cn: {<mã>: true}}, chi nhánh không có = tắt)
async function quayHgDs(env, body) {
  const [ss, loi] = await canPhien(env, body, 'quanLy');
  if (loi) return loi;
  if (ss.r !== 'admin') return fail('forbidden', 403, 'Chỉ admin.');
  hgCache.at = 0;
  return ok({ cn: hgDsBat(await hgCfg(env)) });
}
// quay.baoLag {roomId} — nhân viên quầy báo "phòng này đang lag": ghi mốc (phòng, giờ, ai báo) vào nhật ký Kết nối + xin TV gửi ngay số đo lúc đó (11/2026)
async function quayBaoLag(env, body) {
  const [ss, loi] = await canPhien(env, body);
  if (loi) return loi;
  const [p, loi2] = await phongCuaChiNhanh(env, ss, s(body.roomId, 60));
  if (loi2) return loi2;
  const loai = BAO_LOI.includes(body.loai) ? body.loai : 'lag', ghiChu = String(body.ghiChu || '').replace(/[<>&"]/g, '').slice(0, 80);
  const r = await call(roomStub(env, p.id), '/lag', { id: p.id, by: ss.u, loai, ghiChu });
  return ok({ tv: r.tv || 0, lap: r.lap ? 1 : 0 });
}
/* 12/2026: loại lỗi nhân viên quầy chọn khi bấm "Báo lỗi" (nút cũ "Báo lag" = loại 'lag'). Sau này mở cho máy tính bảng phòng thì thêm công tắc, không đổi danh sách. */
const BAO_LOI = ['lag', 'tieng', 'lech', 'den', 'dung', 'sai', 'kara', 'khac'];
// quay.loiTrang {l:[…]} — 12/2026: trang quầy tự báo lỗi JavaScript (xem quay.html, bắt lỗi trang). Mỗi phiên tối đa 1 lần / 30 giây.
async function quayLoiTrang(env, body) {
  const [ss, loi] = await canPhien(env, body);
  if (loi) return loi;
  const l = jeLoc(body.l); if (!l.length || !env.DB) return ok({});
  await knBang(env);
  await env.DB.prepare(`INSERT INTO kn_sk (t, cn, phong_id, phong, ev, role, ip, ua, dg) VALUES (?,?,?,?,?,?,?,?,?)`)
    .bind(Date.now(), ss.b || '', '', '', 'jsloi', 'quay', '', uaGon(String(body.ua || '').slice(0, 300)) || null, JSON.stringify({ pg: 'quay', by: String(ss.u || '').replace(/[^\w.@-]/g, '').slice(0, 40) || undefined, l })).run();
  return ok({});
}
// quay.hg {roomId, min | add} — nhân viên đặt / thêm / tắt nhắc giờ cho phòng đang mở (min = 0 → tắt; tính từ bây giờ)
async function quayHg(env, body) {
  const [ss, loi] = await canPhien(env, body);
  if (loi) return loi;
  const [p, loi2] = await phongCuaChiNhanh(env, ss, s(body.roomId, 60));
  if (loi2) return loi2;
  if (!(await hgOn(env, ss.b))) return fail('hg_tat', 400, 'Chi nhánh chưa bật nhắc giờ hát.');
  const r = await call(roomStub(env, p.id), '/hg', { id: p.id, min: body.min, add: body.add, nguon: 'quay' });
  if (!r.ok) return fail(r.error || 'loi', 400, r.error === 'dong' ? 'Phòng chưa mở.' : 'Không đặt được nhắc giờ.');
  return ok({ hg: r.hg || null });
}
// Telegram: phòng hết giờ đặt → quản lý + nhân viên quầy đúng chi nhánh vào hỏi khách có hát tiếp không (cùng người nhận với tin đơn gọi lễ tân)
async function tgHetGio(env, c, hg) {
  try {
    if (String(env.TG_HETGIO || '1') === '0' || !env.DB || !c.branch) return;
    const rs = await env.DB.batch([
      env.DB.prepare(`SELECT gia_tri FROM cai_dat WHERE khoa = 'tg_bot_token'`),
      env.DB.prepare(`SELECT tg_chat_id FROM tai_khoan WHERE chi_nhanh_id = ? AND vai_tro IN ('manager', 'quay') AND hoat_dong = 1 AND tg_chat_id <> '' AND tg_tam_dung = 0`).bind(c.branch)
    ]);
    const token = String((rs[0].results[0] || {}).gia_tri || '').trim();
    const chats = [...new Set(rs[1].results.map(r => String(r.tg_chat_id).trim()).filter(Boolean))];
    if (!token || !chats.length) return;
    const gio = hg.min % 60 === 0 ? (hg.min / 60) + ' giờ' : hg.min + ' phút';
    const text = '⏰ <b>Phòng ' + escHtml(c.name) + (c.bname ? ' · ' + escHtml(c.bname) : '') + ' đã hết giờ đặt</b>\nKhách đặt hát ' + gio + (hg.nguon === 'khach' ? ' (khách tự đặt trên điện thoại)' : '') +
      '.\nTV đã báo khách, phòng vẫn mở và khách đang hát tiếp. Mời nhân viên vào hỏi khách có hát thêm không.\n🕒 ' + hhmmVn(Date.now());
    await Promise.allSettled(chats.map(chat => tgGoi(token, 'sendMessage', { chat_id: chat, text, parse_mode: 'HTML', disable_web_page_preview: true })));
  } catch (e) { console.error('tgHetGio:', e && e.name); }
}

/* ---------- Thư viện video lưu sẵn: phát file của mình trước, không có thì YouTube nhúng (từ 10/2026) ----------
   File do app Tải Video tải về bucket R2 "taivideo-files" (binding LIB, CHỈ ĐỌC ở Worker này): videos/<thư mục>/<mã YouTube>.mp4,
   thư mục theo kho: vn (kho Việt), en (kho quốc tế), '.' = thẳng trong videos/ (bài dán tay không đặt thư mục con) — biến LIB_DIRS. Sau này mỗi quán có thể có NAS cùng cấu trúc <địa chỉ NAS>/<thư mục>/<mã>.mp4.
   Mỗi chi nhánh một công tắc (admin bật ở quay.html → Cài đặt): BẬT → TV hỏi /api/lib/src trước mỗi bài; có file thì phát NAS của quán
   (nếu đã khai báo) → R2, không có hoặc lỗi thì phát YouTube như cũ. TẮT = y như trước, TV không hỏi gì thêm.
   Lưu ở order_meta khoá 'lib' (JSON {<mã chi nhánh>: {on:1, nas:'https://…'}}). Chưa lưu lần nào thì dùng LIB_DEFAULT (CN03 Tây Hòa bật để chạy thử).
   Vé của TV (lib.t trong tin 'room'): <chi nhánh b64u>.<hết hạn>.<chữ ký> — chỉ dùng hỏi /api/lib/src; link phát /lib/… ký riêng từng file, hết hạn sau 6 giờ. */
const LIB_DEFAULT = { CN03: { on: 1, nas: '' } };
const LIB_TICKET_MS = 7 * 86400000, LIB_URL_MS = 6 * 3600000;
const LIB_NAS_RE = /^https?:\/\/[A-Za-z0-9.-]{1,120}(:\d{1,5})?(\/[A-Za-z0-9._~%-]{1,80}){0,6}\/?$/;
const LIB_REL_RE = /^(?:[a-z0-9_-]{1,20}\/)?[\w-]{11}\.mp4$/i;           // <thư mục>/<mã>.mp4, hoặc <mã>.mp4 nằm thẳng trong videos/ (bài dán tay không đặt thư mục con)
const LIB_SRC = ['nas', 'r2', 'yt', 'loi', 'nasloi', 'r2hd', 'nashd'];   // 24/12/2026: r2hd / nashd = phần trong r2 / nas mở bằng bản 1080p (r2 − r2hd = bản 720p)        // nas/r2 = phát từ thư viện; yt = bài chưa có trong thư viện; loi = có file nhưng lỗi → YouTube; nasloi = NAS lỗi → R2
let libCache = { v: null, at: 0 };
async function libCfg(env) {
  if (libCache.v && Date.now() - libCache.at < 30000) return libCache.v;
  let v = null;
  try { const r = await env.DB.prepare(`SELECT v FROM order_meta WHERE k = 'lib'`).first(); if (r && r.v) v = JSON.parse(r.v); } catch (e) { /* chưa có bảng / hỏng → mặc định */ }
  if (!v || typeof v !== 'object' || Array.isArray(v)) v = JSON.parse(JSON.stringify(LIB_DEFAULT));
  libCache = { v, at: Date.now() };
  return v;
}
function libCn(cfg, cn) {
  const c = (cfg && cn && cfg[cn]) || {};
  return { on: !!c.on, nas: typeof c.nas === 'string' && LIB_NAS_RE.test(c.nas) ? c.nas.replace(/\/+$/, '') : '' };
}
const libDirs = env => String(env.LIB_DIRS || 'vn,en,.').split(',').map(x => x.trim().toLowerCase()).filter(x => x === '.' || /^[a-z0-9_-]{1,20}$/.test(x)).slice(0, 6);   // '.' = thẳng trong thư mục gốc
const libPrefix = env => String(env.LIB_PREFIX == null ? 'videos' : env.LIB_PREFIX).replace(/^\/+|\/+$/g, '');
const libKey = (env, rel) => (libPrefix(env) ? libPrefix(env) + '/' : '') + rel;
async function libTicket(env, cn) {
  const exp = Date.now() + LIB_TICKET_MS, b = b64uS(cn);
  return b + '.' + exp + '.' + await hmac(env.SECRET, 'lib|' + cn + '|' + exp);
}
async function libTicketOk(env, t) {
  const m = /^([A-Za-z0-9_-]{1,80})\.(\d{13})\.([\w-]{22})$/.exec(String(t || ''));
  if (!m || !env.SECRET || +m[2] < Date.now()) return '';
  const cn = unb64uS(m[1]);
  return cn && same(m[3], await hmac(env.SECRET, 'lib|' + cn + '|' + m[2])) ? cn : '';
}
/* Phần 'lib' trong tin 'room' gửi TV: luôn kèm vé (để TV tự hỏi lại cài đặt mỗi 10 phút qua /api/deco), on/nas theo chi nhánh */
async function libTv(env, cn) {
  if (!env.LIB || !env.SECRET || !cn) return { on: false };
  const c = libCn(await libCfg(env), cn);
  return { on: c.on, nas: c.nas, t: await libTicket(env, cn) };
}
/* GET /api/lib/src?id=<mã YouTube>&t=<vé TV>&q=<giới hạn độ nét của TV> → {rel, url (link R2 đã ký), nas (link NAS nếu chi nhánh có)} hoặc {rel:''}
   11/2026 — bản 1080p (thư mục LIB_HD, mặc định "1080", do Tải Video nâng cấp; bản 720p ở vn/en vẫn giữ):
   · q = 'max' hoặc ≥ 1080 (box mạnh, admin không giới hạn) → ưu tiên 1080/, kèm alt = bản 720p (nếu có) để TV lùi về khi bản 1080p mở chậm / đứng hình / NAS chưa có.
   · q khác (box yếu RAM ≤ 2GB, admin "Tối đa 720p", mạng chậm) hoặc TV bản cũ không gửi q → KHÔNG đụng 1080/, y như trước.
   Hỏi R2 các thư mục CÙNG LÚC (không nối đuôi) → thêm thư mục 1080 không làm TV chờ lâu hơn; kết quả có/không của từng thư mục nhớ trong Worker LIB_MEMO_MS
   để nhiều TV / lần hỏi trước bài kế không hỏi R2 lặp lại. */
const LIB_MEMO_MS = 10 * 60000, LIB_MEMO_MAX = 4000;
const libMemoW = new Map();                                   // mã|thư mục → { at, size } (size 0 = không có)
const libHd = env => { const d = String(env.LIB_HD == null ? '1080' : env.LIB_HD).trim().toLowerCase(); return /^[a-z0-9_-]{1,20}$/.test(d) ? d : ''; };
const libHdOk = q => q === 'max' || (+q >= 1080);
async function libHead(env, d, id) {
  const rel = (d === '.' ? '' : d + '/') + id + '.mp4', k = d + '|' + id, now = Date.now(), m = libMemoW.get(k);
  if (m && now - m.at < LIB_MEMO_MS) return { rel, size: m.size };
  let size = 0;
  try { const h = await env.LIB.head(libKey(env, rel)); size = h ? (h.size || 1) : 0; }
  catch (e) { return { rel, size: 0, err: 1 }; }                    // R2 lỗi: không nhớ, lần sau hỏi lại
  if (libMemoW.size >= LIB_MEMO_MAX) { for (const key of libMemoW.keys()) { libMemoW.delete(key); if (libMemoW.size < LIB_MEMO_MAX * 0.8) break; } }
  libMemoW.set(k, { at: now, size });
  return { rel, size };
}
async function libLink(env, u, rel, nas) {
  const exp = Date.now() + LIB_URL_MS, sig = await hmac(env.SECRET, 'libf|' + rel + '|' + exp);
  return { rel, url: u.origin + '/lib/' + rel + '?e=' + exp + '&s=' + sig, nas: nas ? nas + '/' + rel : '' };
}
/* 28/12/2026 — TẢI KHẨN khi YouTube chặn mạng quán (chỉ chi nhánh đang bật thư viện):
   · TV báo bài bị chặn (tin 'khan') → gửi ngay bài đó sang Tải Video tải 720p về R2.
   · Chi nhánh có từ CHAN_BAI bài KHÁC NHAU bị chặn trong CHAN_MS gần nhất = đang bị chặn → gửi luôn các bài đang xếp hàng và bài mới chọn.
   Hết CHAN_MS không còn đủ lỗi thì tự về bình thường. Tải Video tự bỏ qua bài đã có trên R2, đang tải, đã loại, hoặc quá trần trong ngày. */
const CHAN_MS = 30 * 60000, CHAN_BAI = 3, KHAN_NHO_MS = 10 * 60000;
let chanSan = false;
async function chanBang(env) {
  if (chanSan) return;
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS yt_chan (cn TEXT NOT NULL, id TEXT NOT NULL, t INTEGER NOT NULL, PRIMARY KEY (cn, id))').run();
  chanSan = true;
}
async function chanGhi(env, cn, id, now) {
  await env.DB.batch([
    env.DB.prepare('INSERT INTO yt_chan (cn, id, t) VALUES (?,?,?) ON CONFLICT(cn, id) DO UPDATE SET t = excluded.t').bind(cn, id, now),
    env.DB.prepare('DELETE FROM yt_chan WHERE cn = ? AND t < ?').bind(cn, now - 86400000)
  ]);
}
async function chanDang(env, cn, now) {
  const r = await env.DB.prepare('SELECT COUNT(*) AS n FROM yt_chan WHERE cn = ? AND t >= ?').bind(cn, now - CHAN_MS).first();
  return ((r && r.n) || 0) >= CHAN_BAI;
}
async function khanGui(env, ds) {
  const en = new Set();
  if (env.KHO_EN_DB) {
    try {
      const r = await env.KHO_EN_DB.prepare('SELECT id FROM videos WHERE id IN (SELECT value FROM json_each(?))').bind(JSON.stringify(ds.map(x => x.id))).all();
      for (const x of (r.results || [])) en.add(x.id);
    } catch (e) { console.error('khanGui kho_en', e && e.message); }        // không tra được thì để thư mục vn, TV vẫn tìm thấy
  }
  const r = await env.TAIVIDEO.fetch('https://taivideo/khan', { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ items: ds.map(x => ({ vid: x.id, title: x.title, kho: en.has(x.id) ? 'en' : 'vn' })) }) });
  if (!r.ok) throw new Error('tải khẩn HTTP ' + r.status);
}
async function libSrc(env, u) {
  const cn = await libTicketOk(env, u.searchParams.get('t'));
  if (!cn) return [403, { rel: '', error: 'ticket' }];
  if (!env.LIB) return [200, { rel: '', error: 'no_lib' }];
  const nghe = u.searchParams.get('nghe') === '1';          // mix Nghe nhạc: chỉ tìm videos/nghe/<mã>.mp4, theo công tắc riêng 'nghe_r2' (mặc định TẮT), không phụ thuộc công tắc thư viện của chi nhánh
  const c = libCn(await libCfg(env), cn);
  if (nghe) { const g = await ngheCfg(env); if (!ngheBat(g, cn) || !g.r2) return [200, { rel: '', off: true }]; }
  else if (!c.on) return [200, { rel: '', off: true }];
  const id = u.searchParams.get('id') || '';
  if (!/^[\w-]{11}$/.test(id)) return [400, { rel: '', error: 'id' }];
  const hd = !nghe && libHdOk(u.searchParams.get('q')) ? libHd(env) : '';
  const base = nghe ? ['nghe'] : libDirs(env).filter(d => d !== hd);
  const nas = !nghe && c.nas ? c.nas : '';
  const [h1, ...hs] = await Promise.all([hd ? libHead(env, hd, id) : null, ...base.map(d => libHead(env, d, id))]);
  const b = hs.find(x => x.size) || null;                    // bản thường (720p): thư mục đầu tiên có file, theo thứ tự LIB_DIRS
  if (h1 && h1.size) {
    const r = await libLink(env, u, h1.rel, nas);
    return [200, Object.assign(r, { size: h1.size, hd: 1, alt: b ? Object.assign(await libLink(env, u, b.rel, nas), { size: b.size }) : null })];
  }
  if (b) return [200, Object.assign(await libLink(env, u, b.rel, nas), { size: b.size })];
  return [200, { rel: '' }];
}
/* action 'lib.ids' (26/12/2026): remote xếp bản ĐÃ CÓ TRÊN R2 lên trước các bản khác của cùng bài. Trả {ids: 'mã11kýtựmã11kýtự…'}.
   Chỉ khách trong phòng / máy tính bảng, chi nhánh đang BẬT thư viện; chi nhánh tắt → chuỗi rỗng, remote xếp y như cũ.
   Đọc sổ r2f của Tải Video (không liệt kê bucket; bài đã vào thùng rác không còn trong sổ). Chỉ tính bản thường (LIB_DIRS, TV nào cũng phát được),
   không tính thư mục 1080; file phải đúng tên mà /api/lib/src đi tìm. Nhớ 10 phút trong Worker. */
const LIB_IDS_MS = 10 * 60000;
let libIdsMemo = { at: 0, v: null };
async function libIds(env, body) {
  const [kk, loi] = await kenhKhach(env, body);
  if (loi) return loi;
  if (!env.LIB || !env.TVDB || !libCn(await libCfg(env), kk.branch).on) return ok({ ids: '' });
  if (libIdsMemo.v === null || Date.now() - libIdsMemo.at >= LIB_IDS_MS) {
    const hd = libHd(env), dirs = libDirs(env).filter(d => d !== hd).map(d => d === '.' ? '' : d), pre = libPrefix(env) ? libPrefix(env) + '/' : '';
    try {
      const r = await env.TVDB.prepare(`SELECT group_concat(vid, '') AS s FROM (SELECT DISTINCT vid FROM r2f
          WHERE sub IN (SELECT value FROM json_each(?1)) AND size > 0 AND length(vid) = 11
            AND key = ?2 || CASE sub WHEN '' THEN '' ELSE sub || '/' END || vid || '.mp4')`).bind(JSON.stringify(dirs), pre).first();
      libIdsMemo = { at: Date.now(), v: (r && r.s) || '' };
    } catch (e) {
      console.error('libIds:', e && e.message);
      if (libIdsMemo.v === null) return fail('r2_loi', 503);           // chưa có gì để trả → remote thử lại sau, KHÔNG coi là "không bài nào có"
    }
  }
  return ok({ ids: libIdsMemo.v });
}
/* GET|HEAD /lib/<thư mục>/<mã>.mp4?e=&s= — phát file R2, hỗ trợ tua (Range → 206) */
async function libServe(req, env, u) {
  const rel = u.pathname.slice(5), m = LIB_REL_RE.exec(rel), exp = +u.searchParams.get('e') || 0, s = u.searchParams.get('s') || '';
  if (!m || !exp || exp < Date.now() || !env.SECRET || !same(s, await hmac(env.SECRET, 'libf|' + rel + '|' + exp)))
    return new Response('Link hết hạn hoặc không hợp lệ', { status: 403, headers: { 'content-type': 'text/plain; charset=utf-8' } });
  if (!env.LIB) return new Response('Chưa gắn thư viện (binding LIB)', { status: 503 });
  const key = libKey(env, rel), hasRange = req.headers.has('range');
  const obj = req.method === 'HEAD' ? await env.LIB.head(key) : await env.LIB.get(key, { range: hasRange ? req.headers : undefined, onlyIf: req.headers });
  if (!obj) return new Response('Không có file', { status: 404 });
  const h = new Headers();
  obj.writeHttpMetadata(h);
  if (!h.get('content-type')) h.set('content-type', 'video/mp4');
  h.set('etag', obj.httpEtag); h.set('accept-ranges', 'bytes'); h.set('cache-control', 'private, max-age=21600');
  if (req.method === 'HEAD') { h.set('content-length', String(obj.size)); return new Response(null, { headers: h }); }
  if (!('body' in obj) || !obj.body) return new Response(null, { status: 304, headers: h });
  if (hasRange && obj.range) {
    let off = obj.range.offset, len = obj.range.length;
    if (obj.range.suffix != null) { len = Math.min(obj.range.suffix, obj.size); off = obj.size - len; }
    if (off == null) off = 0;
    if (len == null) len = obj.size - off;
    h.set('content-range', 'bytes ' + off + '-' + (off + len - 1) + '/' + obj.size); h.set('content-length', String(len));
    return new Response(obj.body, { status: 206, headers: h });
  }
  h.set('content-length', String(obj.size));
  return new Response(obj.body, { headers: h });
}
/* Đếm nguồn phát theo ngày/chi nhánh (TV gửi theo lô, tin 'ls'): biết bao nhiêu bài phát từ thư viện, bao nhiêu còn phải YouTube, bao nhiêu lỗi */
let libBangOk = false;
async function libBang(env) {
  if (libBangOk) return;
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS lib_dem (ngay TEXT NOT NULL, cn TEXT NOT NULL DEFAULT '', src TEXT NOT NULL, n INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (ngay, cn, src))`).run();
  libBangOk = true;
}
async function libDemGhi(env, cn, d) {
  if (!env.DB) return;
  const rows = LIB_SRC.map(k => [k, Math.max(0, Math.min(500, Math.floor(+(d || {})[k] || 0)))]).filter(x => x[1] > 0);
  if (!rows.length) return;
  await libBang(env);
  const ngay = ngayKinhDoanh();
  await env.DB.batch(rows.map(([k, n]) => env.DB.prepare(`INSERT INTO lib_dem (ngay, cn, src, n) VALUES (?,?,?,?) ON CONFLICT(ngay, cn, src) DO UPDATE SET n = n + excluded.n`)
    .bind(ngay, String(cn || '').slice(0, 40), k, n)));
}
async function adminLibGet(env, body) {
  const [, loi] = await canPhien(env, body, 'admin');
  if (loi) return loi;
  libCache.at = 0;
  const cfg = await libCfg(env), ra = {};
  for (const k of Object.keys(cfg)) ra[k] = libCn(cfg, k);
  let dem = [];
  try { await libBang(env); dem = (await env.DB.prepare(`SELECT cn, src, SUM(n) n FROM lib_dem WHERE ngay >= ? GROUP BY cn, src`).bind(ngayKinhDoanh(Date.now() - 6 * 86400000)).all()).results || []; } catch (e) {}
  let nas = {};
  try { nas = await nasTomTat(env, cfg); } catch (e) { console.error('nasTomTat', e); }
  return ok({ cfg: ra, dem, r2: !!env.LIB, dirs: libDirs(env), hd: libHd(env), nas });
}
async function adminLibSet(env, body) {
  const [, loi] = await canPhien(env, body, 'admin');
  if (loi) return loi;
  const cn = String(body.cn || '').slice(0, 40);
  if (!cn || !(await env.DB.prepare('SELECT 1 FROM chi_nhanh WHERE id = ?').bind(cn).first())) return fail('bad_cn', 400, 'Chi nhánh không tồn tại.');
  const nas = String(body.nas || '').trim().replace(/\/+$/, '');
  if (nas && !LIB_NAS_RE.test(nas)) return fail('bad_nas', 400, 'Địa chỉ NAS không hợp lệ. Dạng đúng: https://nas-cn03.bmb.id.vn/karaoke hoặc http://192.168.1.10:8080/karaoke (không có ? hay khoảng trắng).');
  libCache.at = 0;
  const cfg = await libCfg(env);
  cfg[cn] = { on: body.on === true || body.on === 1 || body.on === '1' ? 1 : 0, nas };
  await pushBangSan(env);
  await env.DB.prepare(`INSERT INTO order_meta (k, v) VALUES ('lib', ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v`).bind(JSON.stringify(cfg)).run();
  libCache = { v: cfg, at: Date.now() };
  return ok({ cn, ...libCn(cfg, cn) });
}

/* ---------- Sức khoẻ NAS của quán (quầy: Cài đặt → thư viện + Kết nối → 📀 NAS; Telegram; báo cáo sáng) ----------
   Worker trên Cloudflare KHÔNG gọi được NAS (NAS nằm trong mạng quán) → TV của chi nhánh tự kiểm tra 5 phút/lần (index.html nhCheck) và gửi tin 'nh':
   {ok:1|0, f:1|0 (mở được ảnh _bmb/ping.png), ms, a (bài thử phát từ NAS từ lần báo trước), e (lần NAS lỗi khi phát), off (TV đang tạm bỏ NAS 10 phút),
    na:'app' (TV này không mở được NAS http vì app cũ ≤ 2.8 / trình duyệt)}.
   Bảng: nas_tv (lần báo mới nhất của từng TV, giữ 30 ngày), nas_gio (cộng dồn theo giờ VN, 30 ngày), nas_su (lần đổi trạng thái, 90 ngày),
   nas_cb (trạng thái hiện tại + lần gửi Telegram) — chỉ ghi khi chi nhánh BẬT thư viện và CÓ NAS.
   Trạng thái (nasTinh): trang = chưa có NAS / thư viện tắt · den = không TV nào báo trong 20 phút (quán đóng cửa / TV tắt) — KHÔNG báo đỏ ·
   do = TV có báo nhưng không TV nào mở được NAS ≥ 10 phút · vang = chậm / thiếu ảnh kiểm tra / một số TV lỗi / lỗi phát ≥ 10% / TV app cũ / mới lỗi < 10 phút · xanh = ổn.
   Telegram (cùng công tắc + người nhận với cảnh báo rớt TV): khi chuyển sang đỏ (tối đa 1 tin/60 phút mỗi chi nhánh) và khi hết đỏ. */
const NAS_TUOI = 20 * 60000, NAS_DO_MS = 10 * 60000, NAS_CHAM_MS = 1500, NAS_CB_IM = 60 * 60000;
const NAS_THU_TU = { do: 0, vang: 1, xanh: 2, den: 3, trang: 4 };
let nasSan = false, nasDonLuc = 0;
async function nasBang(env) {
  if (nasSan) return;
  await env.DB.batch([
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS nas_tv (phong_id TEXT PRIMARY KEY, cn TEXT NOT NULL DEFAULT '', phong TEXT NOT NULL DEFAULT '', t INTEGER NOT NULL,
      ok INTEGER, f INTEGER, ms INTEGER, na TEXT, off INTEGER NOT NULL DEFAULT 0, a INTEGER NOT NULL DEFAULT 0, e INTEGER NOT NULL DEFAULT 0,
      loi_tu INTEGER, ok_luc INTEGER, nas TEXT, ua TEXT)`),
    env.DB.prepare('CREATE INDEX IF NOT EXISTS nas_tv_cn ON nas_tv (cn, t)'),
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS nas_gio (cn TEXT NOT NULL, gio TEXT NOT NULL, lan INTEGER NOT NULL DEFAULT 0, hong INTEGER NOT NULL DEFAULT 0,
      ms INTEGER NOT NULL DEFAULT 0, nms INTEGER NOT NULL DEFAULT 0, a INTEGER NOT NULL DEFAULT 0, e INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (cn, gio))`),
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS nas_su (id INTEGER PRIMARY KEY AUTOINCREMENT, t INTEGER NOT NULL, cn TEXT NOT NULL, tt TEXT NOT NULL, ly TEXT)`),
    env.DB.prepare('CREATE INDEX IF NOT EXISTS nas_su_cn ON nas_su (cn, t)'),
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS nas_cb (cn TEXT PRIMARY KEY, tt TEXT NOT NULL DEFAULT '', luc INTEGER NOT NULL DEFAULT 0,
      gui_do INTEGER NOT NULL DEFAULT 0, gui_tt TEXT NOT NULL DEFAULT '')`)
  ]);
  nasSan = true;
}
const nasGio = t => new Date(t + VN_MS).toISOString().slice(0, 13);          // '2026-10-25T14' = giờ Việt Nam
function nasDg(d) {
  d = d && typeof d === 'object' ? d : {};
  const n = (v, mx) => Number.isFinite(+v) ? Math.max(0, Math.min(mx, Math.round(+v))) : 0;
  const chung = { a: n(d.a, 500), e: n(d.e, 500), off: d.off ? 1 : 0 };
  if (d.na === 'app') return { ok: null, f: null, ms: null, na: 'app', ...chung };
  const ok = d.ok === 1 || d.ok === true ? 1 : 0;
  return { ok, f: ok ? (d.f === 0 ? 0 : 1) : null, ms: n(d.ms, 60000), na: null, ...chung };
}
/** Trạng thái NAS của 1 chi nhánh. c = {on, nas}; tvs = các dòng nas_tv của chi nhánh; g1 = {a, e} lượt phát từ NAS / lỗi trong ~1–2 giờ gần nhất. */
function nasTinh(c, tvs, g1, now) {
  if (!c || !c.nas) return { tt: 'trang', ly: 'Chưa nhập địa chỉ NAS' };
  if (!c.on) return { tt: 'trang', ly: 'Thư viện đang tắt ở chi nhánh này' };
  const all = (tvs || []).filter(r => !r.nas || r.nas === c.nas);            // bỏ lần báo về địa chỉ NAS cũ
  const okLuc = Math.max(0, ...all.map(r => r.ok_luc || 0));
  const moi = all.filter(r => now - r.t <= NAS_TUOI);
  const tk = { soTv: moi.length, okLuc };
  if (!moi.length) return { tt: 'den', ly: 'Không TV nào báo trong 20 phút (quán đóng cửa hoặc TV tắt) — chưa biết NAS ra sao', ...tk };
  const thu = moi.filter(r => r.na !== 'app'), app = moi.length - thu.length;
  if (!thu.length) return { tt: 'vang', ly: app + ' TV đang bật nhưng dùng app cũ (≤ 2.8) nên không mở được NAS http → cài APK 2.9', ...tk, app };
  const hong = thu.filter(r => r.ok === 0), tot = thu.filter(r => r.ok === 1);
  const loiTu = hong.length ? Math.min(...hong.map(r => r.loi_tu || r.t)) : 0;
  Object.assign(tk, { hong: hong.length, tot: tot.length, app, loiTu });
  const tenP = l => l.map(r => r.phong || '?').sort((a, b) => SAP_PHONG.compare(a, b)).slice(0, 8).join(', ') + (l.length > 8 ? '…' : '');
  if (!tot.length) {
    if (now - loiTu >= NAS_DO_MS && now - okLuc >= NAS_DO_MS)
      return { tt: 'do', ly: 'Không TV nào mở được NAS (' + hong.length + ' TV đang bật: ' + tenP(hong) + ') — TV đang tự phát R2/YouTube thay', ...tk };
    return { tt: 'vang', ly: hong.length + ' TV không mở được NAS (' + tenP(hong) + ') — đang theo dõi, chuyển đỏ nếu kéo dài 10 phút', ...tk };
  }
  const v = [], tb = Math.round(tot.reduce((s, r) => s + (r.ms || 0), 0) / tot.length);
  tk.ms = tb;
  if (hong.length) v.push(hong.length + '/' + thu.length + ' TV không mở được NAS (' + tenP(hong) + ')');
  if (tb > NAS_CHAM_MS) v.push('NAS trả lời chậm (trung bình ' + tb + ' ms)');
  if (tot.some(r => r.f === 0)) v.push('NAS trả lời nhưng thiếu file _bmb/ping.png (ổ dữ liệu chưa gắn, sai thư mục, hoặc chưa chép file kiểm tra)');
  const A = +(g1 && g1.a) || 0, E = +(g1 && g1.e) || 0;
  if (A >= 5 && E / A >= 0.1) v.push('lỗi khi phát từ NAS ' + Math.round(E * 100 / A) + '% gần đây (' + E + '/' + A + ' bài)');
  const off = thu.filter(r => r.off).length;
  if (off) v.push(off + ' TV đang tạm bỏ qua NAS 10 phút vì lỗi liên tiếp');
  if (app) v.push(app + ' TV dùng app cũ (≤ 2.8) không mở được NAS http');
  if (v.length) return { tt: 'vang', ly: v.join(' · '), ...tk };
  return { tt: 'xanh', ly: 'Ổn — ' + tot.length + ' TV mở được NAS, trung bình ' + tb + ' ms', ...tk };
}
async function nasDoc(env, cn, now) {
  const [tvs, g] = await Promise.all([
    env.DB.prepare('SELECT * FROM nas_tv WHERE cn = ? AND t > ?').bind(cn, now - 7 * 86400000).all(),
    env.DB.prepare('SELECT SUM(a) AS a, SUM(e) AS e FROM nas_gio WHERE cn = ? AND gio >= ?').bind(cn, nasGio(now - 3600000)).first()
  ]);
  return { tvs: tvs.results || [], g1: g || {} };
}
/** Tin 'nh' của 1 TV (gọi từ Room, đã giới hạn ≥ 45 giây/lần mỗi TV). Chi nhánh không bật thư viện / không có NAS → bỏ qua. */
async function nasGhi(env, c, a, raw, now = Date.now()) {
  if (!env.DB || !c || !c.branch || !c.rid) return;
  const cn = c.branch, cfg = libCn(await libCfg(env), cn);
  if (!cfg.on || !cfg.nas) return;
  await nasBang(env);
  const d = nasDg(raw), ua = a && a.ua ? String(a.ua).slice(0, 80) : null;          // a.ua đã được rút gọn (uaGon) lúc TV nối
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO nas_tv (phong_id, cn, phong, t, ok, f, ms, na, off, a, e, loi_tu, ok_luc, nas, ua)
      VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, CASE WHEN ?5 = 0 THEN ?4 END, CASE WHEN ?5 = 1 THEN ?4 END, ?12, ?13)
      ON CONFLICT(phong_id) DO UPDATE SET cn = excluded.cn, phong = excluded.phong, ok = excluded.ok, f = excluded.f, ms = excluded.ms, na = excluded.na,
        off = excluded.off, a = excluded.a, e = excluded.e, nas = excluded.nas, ua = COALESCE(excluded.ua, nas_tv.ua),
        loi_tu = CASE WHEN excluded.ok = 0 THEN (CASE WHEN nas_tv.ok = 0 AND nas_tv.loi_tu IS NOT NULL AND nas_tv.t > ?14 AND nas_tv.nas IS excluded.nas
          THEN nas_tv.loi_tu ELSE excluded.t END) ELSE NULL END,
        ok_luc = CASE WHEN excluded.ok = 1 THEN excluded.t ELSE nas_tv.ok_luc END, t = excluded.t`)
      .bind(c.rid, cn, String(c.name || '').slice(0, 40), now, d.ok, d.f, d.ms, d.na, d.off, d.a, d.e, cfg.nas, ua, now - NAS_TUOI),
    env.DB.prepare(`INSERT INTO nas_gio (cn, gio, lan, hong, ms, nms, a, e) VALUES (?,?,?,?,?,?,?,?)
      ON CONFLICT(cn, gio) DO UPDATE SET lan = lan + excluded.lan, hong = hong + excluded.hong, ms = ms + excluded.ms, nms = nms + excluded.nms,
        a = a + excluded.a, e = e + excluded.e`)
      .bind(cn, nasGio(now), d.na ? 0 : 1, d.ok === 0 ? 1 : 0, d.ok === 1 ? d.ms : 0, d.ok === 1 ? 1 : 0, d.a, d.e)
  ]);
  await nasXet(env, cn, cfg, now);
  if (now - nasDonLuc > 3600000) {
    nasDonLuc = now;
    await env.DB.batch([
      env.DB.prepare('DELETE FROM nas_gio WHERE gio < ?').bind(nasGio(now - 30 * 86400000)),
      env.DB.prepare('DELETE FROM nas_su WHERE t < ?').bind(now - 90 * 86400000),
      env.DB.prepare('DELETE FROM nas_tv WHERE t < ?').bind(now - 30 * 86400000)
    ]).catch(err => console.error('nasDon', err));
  }
}
/** Tính lại trạng thái chi nhánh; đổi trạng thái → ghi nas_su + Telegram (nếu cần). Trả về kết quả nasTinh. */
async function nasXet(env, cn, cfg, now) {
  const { tvs, g1 } = await nasDoc(env, cn, now);
  const k = nasTinh(cfg, tvs, g1, now);
  const cu = await env.DB.prepare('SELECT tt, luc, gui_do, gui_tt FROM nas_cb WHERE cn = ?').bind(cn).first();
  if (cu && cu.tt === k.tt) return k;
  const r = await env.DB.prepare(`INSERT INTO nas_cb (cn, tt, luc) VALUES (?,?,?)
    ON CONFLICT(cn) DO UPDATE SET tt = excluded.tt, luc = excluded.luc WHERE nas_cb.tt <> excluded.tt`).bind(cn, k.tt, now).run();
  if (!r.meta || !r.meta.changes) return k;                         // TV khác vừa ghi cùng trạng thái
  await env.DB.prepare('INSERT INTO nas_su (t, cn, tt, ly) VALUES (?,?,?,?)').bind(now, cn, k.tt, String(k.ly || '').slice(0, 300)).run();
  await nasCanhBao(env, cn, k, cu, now).catch(err => console.error('nasCanhBao', err));
  return k;
}
async function nasCanhBao(env, cn, k, cu, now) {
  if (String(env.TG_KETNOI || '1') === '0') return;
  const cfg = await knCbDoc(env);
  if (!cfg.bat) return;
  let loai = '';
  if (k.tt === 'do') loai = 'do';
  else if (cu && cu.gui_tt === 'do' && (k.tt === 'xanh' || k.tt === 'vang')) loai = 'het';
  if (!loai) return;
  const cl = loai === 'do'
    ? await env.DB.prepare(`UPDATE nas_cb SET gui_do = ?, gui_tt = 'do' WHERE cn = ? AND gui_do < ?`).bind(now, cn, now - NAS_CB_IM).run()
    : await env.DB.prepare(`UPDATE nas_cb SET gui_tt = 'het' WHERE cn = ? AND gui_tt = 'do'`).bind(cn).run();
  if (!cl.meta || !cl.meta.changes) return;                        // vừa báo đỏ trong 60 phút / đã báo hết đỏ
  const [token, chats, tenCn] = await Promise.all([tgToken(env), knCbNguoiNhan(env), knTenCn(env)]);
  if (!token || !chats.length) return;
  const ten = escHtml(tenCn[cn] || cn);
  const text = loai === 'do'
    ? ['📀🔴 <b>NAS quán mất kết nối — ' + ten + '</b>',
       escHtml(k.ly) + (k.loiTu ? ' (từ ' + bcGio(k.loiTu) + ')' : ''),
       'Khách vẫn hát được vì TV tự chuyển sang R2/YouTube. Nhưng nếu quán mất luôn Internet thì sẽ không còn bài nào hát được.',
       '→ Kiểm tra máy NAS: nguồn điện, dây mạng LAN, dịch vụ Caddy, ổ dữ liệu.',
       '🕐 ' + bcGio(now) + ' · chi tiết: Quầy → 🔌 Kết nối → 📀 NAS'].join('\n')
    : '📀🟢 <b>NAS ' + ten + ' đã mở lại được</b> lúc ' + bcGio(now) + (cu && cu.luc ? ' (báo đỏ từ ' + bcGio(cu.luc) + ')' : '')
      + (k.tt === 'vang' ? '\nCòn lưu ý: ' + escHtml(k.ly) : '');
  await Promise.all(chats.map(ch => tgGoi(token, 'sendMessage', { chat_id: ch, text, parse_mode: 'HTML', disable_web_page_preview: true }).catch(() => {})));
}
/** Tóm tắt trạng thái cho các chi nhánh có NAS (dùng ở admin.libGet) */
async function nasTomTat(env, cfg, now = Date.now()) {
  const out = {};
  const cns = Object.keys(cfg).filter(cn => libCn(cfg, cn).nas);
  if (!cns.length || !env.DB) return out;
  await nasBang(env);
  for (const cn of cns) {
    const c = libCn(cfg, cn), { tvs, g1 } = await nasDoc(env, cn, now), k = nasTinh(c, tvs, g1, now);
    out[cn] = { tt: k.tt, ly: k.ly, okLuc: k.okLuc || 0 };
  }
  return out;
}
/** API admin.nasTt {cn?}: không có cn = danh sách mọi chi nhánh có NAS; có cn = chi tiết từng TV, 24 giờ theo giờ, lần đổi trạng thái */
async function adminNasTt(env, body) {
  const [q, loi] = await knPhien(env, body);
  if (loi) return loi;
  await nasBang(env);
  const now = Date.now(), cfg = await libCfg(env), ten = await knTenCn(env);
  const { results: cnTv } = await env.DB.prepare('SELECT DISTINCT cn FROM nas_tv WHERE t > ?').bind(now - 7 * 86400000).all();
  let cns = [...new Set([...Object.keys(cfg).filter(k => libCn(cfg, k).nas), ...(cnTv || []).map(r => r.cn)])].filter(Boolean);
  if (q.cn) cns = [q.cn];
  const ds = [];
  for (const cn of cns) {
    const c = libCn(cfg, cn), { tvs, g1 } = await nasDoc(env, cn, now), k = nasTinh(c, tvs, g1, now);
    const row = Object.assign({ cn, ten: ten[cn] || cn, on: c.on, nas: c.nas }, k);
    if (q.cn) {
      row.tv = tvs.sort((x, y) => SAP_PHONG.compare(x.phong || '', y.phong || '')).map(r => ({ phong: r.phong, t: r.t, ok: r.ok, f: r.f, ms: r.ms, na: r.na,
        off: r.off, a: r.a, e: r.e, loi_tu: r.loi_tu, ok_luc: r.ok_luc, ua: r.ua, cu: now - r.t > NAS_TUOI, nasCu: !!(r.nas && r.nas !== c.nas) }));
      row.gio = (await env.DB.prepare('SELECT gio, lan, hong, ms, nms, a, e FROM nas_gio WHERE cn = ? AND gio >= ? ORDER BY gio').bind(cn, nasGio(now - 23 * 3600000)).all()).results || [];
      row.su = (await env.DB.prepare('SELECT t, tt, ly FROM nas_su WHERE cn = ? ORDER BY t DESC LIMIT 30').bind(cn).all()).results || [];
    }
    ds.push(row);
  }
  ds.sort((x, y) => (NAS_THU_TU[x.tt] - NAS_THU_TU[y.tt]) || SAP_PHONG.compare(x.ten, y.ten));
  return ok({ ds, now, gioNay: nasGio(now) });
}
/** Báo cáo sáng: mục NAS quán 24 giờ qua (chỉ chi nhánh bật thư viện + có NAS) */
async function bcNas(env, now, ten) {
  const o = { mau: 0, viec: [], dong: [] };
  const cfg = await libCfg(env);
  const cns = Object.keys(cfg).filter(cn => { const c = libCn(cfg, cn); return c.on && c.nas; });
  if (!cns.length) return o;
  await nasBang(env);
  const t24 = now - 86400000, tn = cn => ten[cn] || cn;
  const [g, su] = await Promise.all([
    env.DB.prepare('SELECT cn, SUM(lan) lan, SUM(hong) hong, SUM(ms) ms, SUM(nms) nms, SUM(a) a, SUM(e) e FROM nas_gio WHERE gio >= ? GROUP BY cn').bind(nasGio(t24)).all(),
    env.DB.prepare('SELECT cn, t, tt FROM nas_su WHERE t >= ? ORDER BY t LIMIT 5000').bind(t24 - 7 * 86400000).all()
  ]);
  const G = new Map((g.results || []).map(r => [r.cn, r]));
  for (const cn of cns.sort((a, b) => SAP_PHONG.compare(tn(a), tn(b)))) {
    const r = G.get(cn) || {}, ev = (su.results || []).filter(x => x.cn === cn);
    let lanDo = 0, phutDo = 0, dang = '', tu = 0;
    for (const e of ev) {                                         // cộng thời gian ở trạng thái đỏ trong 24 giờ (trạng thái trước mốc 24 giờ lấy từ sự kiện cũ hơn)
      if (dang === 'do') phutDo += Math.max(0, e.t - Math.max(tu, t24));
      if (e.tt === 'do' && e.t >= t24) lanDo++;
      dang = e.tt; tu = e.t;
    }
    if (dang === 'do') phutDo += Math.max(0, now - Math.max(tu, t24));
    phutDo = Math.round(phutDo / 60000);
    const lan = +r.lan || 0, hong = +r.hong || 0, A = +r.a || 0, E = +r.e || 0, tb = r.nms ? Math.round(r.ms / r.nms) : 0;
    let d;
    if (!lan) d = '⚫ không có số liệu (TV không báo — quán đóng cửa cả ngày hoặc TV chưa lên bản mới)';
    else {
      d = (lanDo ? '🔴 mất kết nối ' + lanDo + ' lần, tổng ~' + phutDo + ' phút' : hong ? '🟡' : '🟢') + ' kiểm tra ' + Math.round((lan - hong) * 100 / lan) + '% OK (' + (lan - hong) + '/' + lan + ')'
        + (tb ? ' · TB ' + tb + ' ms' : '') + (A ? ' · phát từ NAS ' + A + ' bài' + (E ? ', lỗi ' + E : '') : '');
    }
    o.dong.push('• ' + escHtml(tn(cn)) + ': ' + d);
    if (lanDo) { o.mau = Math.max(o.mau, 1); o.viec.push([1, 'NAS ' + escHtml(tn(cn)) + ' mất kết nối ' + lanDo + ' lần (~' + phutDo + ' phút) → kiểm tra nguồn, dây LAN, Caddy của máy NAS; xem Quầy → Kết nối → 📀 NAS']); }
    else if (A >= 20 && E / A >= 0.1) { o.mau = Math.max(o.mau, 1); o.viec.push([1, 'NAS ' + escHtml(tn(cn)) + ' lỗi khi phát ' + Math.round(E * 100 / A) + '% (' + E + '/' + A + ' bài) → xem Kết nối → 📀 NAS']); }
  }
  return o;
}
async function adminPhongThem(env, body) {
  const [ss, loi] = await canPhien(env, body, 'admin');
  if (loi) return loi;
  // Lọc trùng KHÔNG phân biệt hoa/thường ("P1" và "p1" là cùng 1 phòng), giữ cách viết gặp đầu tiên
  const daThay = new Set(), ds = [];
  for (const x of s(body.ten, 2000).split(/[,;\n]+/)) {
    const ten = x.replace(/[\u0000-\u001F\u007F]/g, '').replace(/\s+/g, ' ').trim().slice(0, 20);
    if (ten && !daThay.has(ten.toLowerCase())) { daThay.add(ten.toLowerCase()); ds.push(ten); }
  }
  if (!ds.length) return fail('missing_ten', 400, 'Nhập tên phòng, nhiều phòng cách nhau dấu phẩy.');
  if (ds.length > MAX_PHONG_MOI_LAN) return fail('qua_nhieu', 400, 'Tối đa ' + MAX_PHONG_MOI_LAN + ' phòng mỗi lần.');

  const [dsCu, ma4Rs] = await env.DB.batch([
    env.DB.prepare('SELECT ten_phong FROM order_phong WHERE chi_nhanh_id = ?').bind(ss.b),
    env.DB.prepare('SELECT ma4 FROM order_phong')
  ]);
  const tenCu = new Set(dsCu.results.map(r => r.ten_phong.toLowerCase()));
  const daDung = new Set(ma4Rs.results.map(r => r.ma4));
  const trung = ds.filter(t => tenCu.has(t.toLowerCase()));
  const moi = ds.filter(t => !tenCu.has(t.toLowerCase()));
  if (daDung.size + moi.length > 9000) return fail('het_ma4', 400, 'Sắp hết mã 4 số dự phòng — báo kỹ thuật.');

  const now = Date.now();
  const lenh = [];
  for (const ten of moi) {
    let ma4;
    do {
      ma4 = String(crypto.getRandomValues(new Uint16Array(1))[0] % 10000).padStart(4, '0');
    } while (daDung.has(ma4));
    daDung.add(ma4);
    const id = 'P' + crypto.randomUUID().replace(/-/g, '').slice(0, 11).toUpperCase();
    const token = hex(crypto.getRandomValues(new Uint8Array(16)));
    lenh.push(env.DB.prepare(
      'INSERT INTO order_phong (id, chi_nhanh_id, ten_phong, token, ma4, dang_mo, mo_luc, tao_luc) VALUES (?,?,?,?,?,0,NULL,?)'
    ).bind(id, ss.b, ten, token, ma4, now));
  }
  if (lenh.length) {
    lenh.push(ghiNhatKy(env, 'ORDER_THEM_PHONG', ss.u + ' @' + ss.b + ': ' + moi.join(', ')));
    await env.DB.batch(lenh);
  }
  return ok({ them: moi, trung });
}

async function adminPhongXoa(env, body) {
  const [ss, loi] = await canPhien(env, body, 'admin');
  if (loi) return loi;
  const roomId = s(body.roomId, 60);
  if (!roomId) return fail('missing_roomId');
  const phong = await env.DB.prepare('SELECT ten_phong FROM order_phong WHERE id = ? AND chi_nhanh_id = ?').bind(roomId, ss.b).first();
  if (!phong) return fail('not_found');
  const coDon = await env.DB.prepare('SELECT 1 FROM order_don WHERE phong_id = ? LIMIT 1').bind(roomId).first();
  if (coDon) return fail('phong_co_don', 400, 'Phòng đã có đơn lịch sử nên không xoá được (giữ để đối soát).');
  await env.DB.batch([
    env.DB.prepare('DELETE FROM order_phong WHERE id = ?').bind(roomId),
    ghiNhatKy(env, 'ORDER_XOA_PHONG', ss.u + ' @' + ss.b + ': ' + phong.ten_phong)
  ]);
  await baoKenhPhong(env, roomId);
  return ok({});
}

// ============================================================
// Tài khoản QUẦY (quản lý) — ghi thẳng vào tai_khoan của BMB
// ============================================================
// Chỉ đụng được tài khoản vai trò 'quay' thuộc đúng chi nhánh đang thao tác
async function tkQuayCuaChiNhanh(env, ss, username) {
  if (!username) return [null, fail('missing_username')];
  const tk = await env.DB.prepare('SELECT username, vai_tro, chi_nhanh_id FROM tai_khoan WHERE username = ?').bind(username).first();
  if (!tk) return [null, fail('not_found')];
  if (tk.vai_tro !== 'quay' || tk.chi_nhanh_id !== ss.b) {
    return [null, fail('forbidden', 403, 'Chỉ quản lý được tài khoản QUẦY của chi nhánh này. Tài khoản khác sửa ở app quản lý BMB.')];
  }
  return [tk, null];
}

async function tkDanhSach(env, body) {
  const [ss, loi] = await canPhien(env, body, 'quanLy');
  if (loi) return loi;
  const { results } = await env.DB.prepare(
    `SELECT username, ho_ten, hoat_dong, order_sua_menu, dang_nhap_cuoi FROM tai_khoan
     WHERE chi_nhanh_id = ? AND vai_tro = 'quay' ORDER BY username ASC`
  ).bind(ss.b).all();
  return ok({
    accounts: results.map(r => ({
      username: r.username, hoTen: r.ho_ten || '', hoatDong: !!r.hoat_dong,
      suaMenu: r.order_sua_menu === 1, dangNhapCuoi: r.dang_nhap_cuoi || null
    }))
  });
}

async function tkTao(env, body) {
  const [ss, loi] = await canPhien(env, body, 'quanLy');
  if (loi) return loi;
  const username = s(body.username, 40).toLowerCase();
  if (!/^[a-z0-9_.]{3,40}$/.test(username)) return fail('bad_username', 400, 'Tên đăng nhập 3–40 ký tự, chỉ chữ thường không dấu, số, dấu chấm, gạch dưới.');
  const matKhau = typeof body.matKhau === 'string' ? body.matKhau : '';
  if (matKhau.length < 6 || matKhau.length > 60) return fail('bad_password', 400, 'Mật khẩu từ 6 đến 60 ký tự.');
  if (await env.DB.prepare('SELECT 1 FROM tai_khoan WHERE username = ?').bind(username).first()) {
    return fail('username_exists', 400, 'Tên đăng nhập đã có trong hệ thống BMB, chọn tên khác.');
  }
  const matKhauHash = await bamMatKhau(await dauVaoBMB(username, matKhau));
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO tai_khoan (username, mat_khau_hash, ho_ten, vai_tro, chi_nhanh_id, hoat_dong, sieu_admin, doi_mk_bat, order_sua_menu, tao_luc)
       VALUES (?,?,?,'quay',?,1,0,0,?,?)`
    ).bind(username, matKhauHash, s(body.hoTen, 60), ss.b, body.suaMenu ? 1 : 0, Date.now()),
    ghiNhatKy(env, 'ORDER_TAO_TK', ss.u + ' tạo ' + username + ' @' + ss.b)
  ]);
  return ok({});
}

async function tkKhoa(env, body) {
  const [ss, loi] = await canPhien(env, body, 'quanLy');
  if (loi) return loi;
  const [tk, loi2] = await tkQuayCuaChiNhanh(env, ss, s(body.username, 40).toLowerCase());
  if (loi2) return loi2;
  const khoa = !!body.khoa;
  const lenh = [
    env.DB.prepare('UPDATE tai_khoan SET hoat_dong = ? WHERE username = ?').bind(khoa ? 0 : 1, tk.username),
    ghiNhatKy(env, khoa ? 'ORDER_KHOA_TK' : 'ORDER_MO_TK', ss.u + ' → ' + tk.username)
  ];
  if (khoa) {
    lenh.push(env.DB.prepare('DELETE FROM phien_dang_nhap WHERE username = ?').bind(tk.username));
    lenh.push(...await lenhGoMayTk(env, tk.username));   // khoá rồi mở lại: máy cũ (vd máy bị mất) KHÔNG sống lại
  }
  await env.DB.batch(lenh);
  return ok({});
}

/** Gỡ mọi máy app Quầy (khoá máy dk) + mọi máy nhận thông báo đẩy của 1 tài khoản.
 *  Dùng khi đặt lại mật khẩu / khoá tài khoản (mất máy, nghỉ việc). Máy hợp lệ đăng nhập lại là tự gắn lại. */
async function lenhGoMayTk(env, username) {
  await Promise.all([appBangSan(env), pushBangSan(env)]);
  return [
    env.DB.prepare('DELETE FROM order_app_may WHERE username = ?').bind(username),
    env.DB.prepare('DELETE FROM order_push_sub WHERE username = ?').bind(username)
  ];
}

async function tkDatLaiMk(env, body) {
  const [ss, loi] = await canPhien(env, body, 'quanLy');
  if (loi) return loi;
  const [tk, loi2] = await tkQuayCuaChiNhanh(env, ss, s(body.username, 40).toLowerCase());
  if (loi2) return loi2;
  const matKhau = typeof body.matKhau === 'string' ? body.matKhau : '';
  if (matKhau.length < 6 || matKhau.length > 60) return fail('bad_password', 400, 'Mật khẩu từ 6 đến 60 ký tự.');
  const matKhauHash = await bamMatKhau(await dauVaoBMB(tk.username, matKhau));
  await env.DB.batch([
    env.DB.prepare('UPDATE tai_khoan SET mat_khau_hash = ? WHERE username = ?').bind(matKhauHash, tk.username),
    env.DB.prepare('DELETE FROM phien_dang_nhap WHERE username = ?').bind(tk.username),
    ...await lenhGoMayTk(env, tk.username),                 // máy app Quầy + máy nhận thông báo cũ cũng bị gỡ
    ghiNhatKy(env, 'ORDER_DAT_LAI_MK', ss.u + ' → ' + tk.username)
  ]);
  return ok({});
}

async function tkQuyenMenu(env, body) {
  const [ss, loi] = await canPhien(env, body, 'quanLy');
  if (loi) return loi;
  const [tk, loi2] = await tkQuayCuaChiNhanh(env, ss, s(body.username, 40).toLowerCase());
  if (loi2) return loi2;
  await env.DB.prepare('UPDATE tai_khoan SET order_sua_menu = ? WHERE username = ?').bind(body.bat ? 1 : 0, tk.username).run();
  return ok({});
}

// ============================================================
// Telegram: báo yêu cầu gọi lễ tân cho quản lý + nhân viên quầy của đúng chi nhánh
// ============================================================
// Dùng chung bot và tài khoản đã kết nối của app quản lý BMB (bmb-quanly-worker):
//   token bot  = cai_dat.tg_bot_token (D1 bmb_data, không phải secret của Worker này)
//   người nhận = tai_khoan của chi nhánh: vai trò manager / quay, đang hoạt động, đã kết nối (tg_chat_id) và không tạm dừng (tg_tam_dung = 0)
// Gửi khi: có yêu cầu mới · lễ tân xác nhận · đã phục vụ · đã huỷ. Không có giờ im lặng ban đêm (quán mở tới 6 giờ sáng, quầy luôn có người).
// Tắt cả tính năng: đặt biến TG_LETAN = "0". Lỗi Telegram không bao giờ làm hỏng việc gửi/xử lý yêu cầu.
const TG_TIEUDE = { MOI: '🛎️ <b>Yêu cầu gọi lễ tân mới</b>', NHAN: '✅ <b>Lễ tân đã xác nhận</b>', XONG: '🎉 <b>Đã phục vụ</b>', HUY: '⚠️ <b>Yêu cầu đã huỷ</b>' };
const escHtml = t => String(t == null ? '' : t).replace(/[&<>]/g, c => c === '&' ? '&amp;' : c === '<' ? '&lt;' : '&gt;');
const hhmmVn = ms => { const d = new Date(ms + VN_MS); return String(d.getUTCHours()).padStart(2, '0') + ':' + String(d.getUTCMinutes()).padStart(2, '0'); };
// Chạy nền (không bắt khách chờ Telegram); không có ctx (thử nghiệm) thì cứ để chạy
function chayNen(ctx, p) { if (ctx && ctx.waitUntil) ctx.waitUntil(p); }

// ---- Nút bấm ngay trên Telegram (cùng một bộ xử lý với quầy: đổi ở đâu thì tin nhắn + quầy + TV cập nhật theo) ----
//   Mỗi yêu cầu = 1 tin nhắn / người nhận; đổi trạng thái thì SỬA tin nhắn đó (không đẻ thêm tin), nút đổi theo trạng thái.
//   Nút gửi callback_data "od:<việc>:<mã đơn>" (n tiếp nhận · x đã xong · h hỏi huỷ · H xác nhận huỷ · b quay lại · p đã nhập POS).
//   Bot dùng chung với app quản lý BMB nên webhook của bot nằm ở bmb-quanly-worker: Worker đó chuyển callback "od:" sang /api/tg/relay (xem README).
let tgBangXong = false;
async function tgBangSan(env) {
  if (tgBangXong) return;
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS order_tg_msg (don_id TEXT NOT NULL, chat_id TEXT NOT NULL, message_id INTEGER NOT NULL, PRIMARY KEY (don_id, chat_id))').run();
  tgBangXong = true;
}
async function tgGoi(token, method, payload) {
  const r = await fetch('https://api.telegram.org/bot' + token + '/' + method, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload), signal: AbortSignal.timeout(5000)
  });
  return r.json().catch(() => ({}));      // chỉ đọc kết quả, không ghi log nội dung (tránh lộ chat/token)
}
const tgToken = async env => String(((await env.DB.prepare(`SELECT gia_tri FROM cai_dat WHERE khoa = 'tg_bot_token'`).first()) || {}).gia_tri || '').trim();
const coNuoc = items => (items || []).some(i => i && i.type === 'DR');

function tgBanPhim(don, items) {
  const id = don.id, hang = [];
  if (don.trang_thai === 'MOI') hang.push([{ text: '✅ Tiếp nhận', callback_data: 'od:n:' + id }, { text: '✖ Huỷ', callback_data: 'od:h:' + id }]);
  else if (don.trang_thai === 'NHAN') hang.push([{ text: '🎉 Đã xong', callback_data: 'od:x:' + id }, { text: '✖ Huỷ', callback_data: 'od:h:' + id }]);
  if ((don.trang_thai === 'NHAN' || don.trang_thai === 'XONG') && coNuoc(items) && !don.da_nhap_pos) hang.push([{ text: '🧾 Đã nhập POS', callback_data: 'od:p:' + id }]);
  return { inline_keyboard: hang };
}
const tgBanPhimHoiHuy = id => ({ inline_keyboard: [[{ text: '⚠️ Xác nhận huỷ đơn', callback_data: 'od:H:' + id }, { text: 'Không', callback_data: 'od:b:' + id }]] });

function tgNoiDung(don, items, nguoi, nguoiLam) {
  const mon = items.map(i => '• ' + (iconChu(i.icon) ? escHtml(iconChu(i.icon)) + ' ' : '') + escHtml(i.label) + (i.type === 'DR' && i.qty > 1 ? ' ×' + (+i.qty | 0) : '')).join('\n');
  const dong = [TG_TIEUDE[don.trang_thai] || TG_TIEUDE.MOI, 'Phòng: <b>' + escHtml(don.ten_phong) + '</b> · #' + escHtml(String(don.id).slice(-6).toUpperCase()), mon];
  if (don.ghi_chu) dong.push('Ghi chú: “' + escHtml(String(don.ghi_chu).slice(0, 200)) + '”');
  if (don.trang_thai === 'MOI') {
    dong.push('Gửi từ: ' + (don.nguon === 'TABLET' ? 'máy tính bảng' : 'điện thoại khách'));
    if (don.nghi_ngo) dong.push('⚠️ Phòng đang ở trạng thái đóng lúc khách gửi');
  } else {
    const ten = nguoiLam || nguoi;
    if (ten) dong.push((don.trang_thai === 'NHAN' ? 'Xác nhận: ' : don.trang_thai === 'XONG' ? 'Phục vụ: ' : 'Huỷ: ') + escHtml(ten));
  }
  if (coNuoc(items) && (don.trang_thai === 'NHAN' || don.trang_thai === 'XONG')) dong.push(don.da_nhap_pos ? '🧾 Đã nhập POS' : '🧾 Chưa nhập POS');
  dong.push('🕒 ' + hhmmVn(Date.now()));
  return dong.join('\n');
}

// Gửi / sửa tin nhắn của 1 đơn cho quản lý + nhân viên quầy đúng chi nhánh. opt.nguoi = tài khoản vừa bấm (hiện "Xác nhận/Phục vụ/Huỷ: tên")
async function tgDon(env, orderId, opt = {}) {
  try {
    if (String(env.TG_LETAN || '1') === '0' || !env.DB) return;
    const don = await env.DB.prepare('SELECT id, chi_nhanh_id, ten_phong, items, ghi_chu, nguon, nghi_ngo, trang_thai, nguoi_xu_ly, da_nhap_pos FROM order_don WHERE id = ?').bind(orderId).first();
    if (!don || !don.chi_nhanh_id) return;
    await tgBangSan(env);
    const lenh = [
      env.DB.prepare(`SELECT gia_tri FROM cai_dat WHERE khoa = 'tg_bot_token'`),
      env.DB.prepare(
        `SELECT tg_chat_id FROM tai_khoan
         WHERE chi_nhanh_id = ? AND vai_tro IN ('manager', 'quay') AND hoat_dong = 1 AND tg_chat_id <> '' AND tg_tam_dung = 0`
      ).bind(don.chi_nhanh_id),
      env.DB.prepare('SELECT chat_id, message_id FROM order_tg_msg WHERE don_id = ?').bind(orderId),
      env.DB.prepare('SELECT username, ho_ten FROM tai_khoan WHERE username IN (?, ?)').bind(don.nguoi_xu_ly || '', opt.nguoi || '')
    ];
    const rs = await env.DB.batch(lenh);
    const token = String((rs[0].results[0] || {}).gia_tri || '').trim();
    const chats = [...new Set(rs[1].results.map(r => String(r.tg_chat_id).trim()).filter(Boolean))];
    if (!token || !chats.length) return;
    const daGui = new Map(rs[2].results.map(r => [String(r.chat_id), r.message_id]));
    const ten = u => u ? ((rs[3].results.find(r => r.username === u) || {}).ho_ten || u) : '';
    let items = []; try { items = JSON.parse(don.items); } catch (e) {}
    const text = tgNoiDung(don, items, ten(don.nguoi_xu_ly), ten(opt.nguoi));
    const reply_markup = tgBanPhim(don, items);

    await Promise.allSettled(chats.map(async chat => {
      const cu = daGui.get(chat);
      if (cu) {
        const r = await tgGoi(token, 'editMessageText', { chat_id: chat, message_id: cu, text, parse_mode: 'HTML', disable_web_page_preview: true, reply_markup });
        if (r.ok || /not modified/i.test(String(r.description || ''))) return;
      }
      const r = await tgGoi(token, 'sendMessage', { chat_id: chat, text, parse_mode: 'HTML', disable_web_page_preview: true, reply_markup });
      if (r.ok && r.result && r.result.message_id)
        await env.DB.prepare('INSERT OR REPLACE INTO order_tg_msg (don_id, chat_id, message_id) VALUES (?,?,?)').bind(orderId, chat, r.result.message_id).run();
    }));
    // dọn bản ghi cũ (đơn quá 3 ngày) để bảng không phình — chỉ làm khi có đơn mới
    if (don.trang_thai === 'MOI') await env.DB.prepare('DELETE FROM order_tg_msg WHERE don_id IN (SELECT id FROM order_don WHERE tao_luc < ?)').bind(Date.now() - 3 * 24 * 3600 * 1000).run();
  } catch (e) { console.error('tgDon:', e && e.name); }   // không ghi e.message: có thể chứa địa chỉ có token
}

// Bấm nút trên Telegram: cq = callback_query do Telegram gửi. Chỉ tài khoản quản lý/quầy ĐÚNG chi nhánh của đơn, bấm trong chat riêng với bot.
async function tgCallback(env, ctx, cq) {
  let token = '';
  const tra = (text, hienHop) => tgGoi(token, 'answerCallbackQuery', { callback_query_id: cq.id, text, show_alert: !!hienHop });
  try {
    if (String(env.TG_LETAN || '1') === '0' || !env.DB || !cq || !cq.id) return;
    token = await tgToken(env); if (!token) return;
    const m = /^od:([nxhHbp]):([A-Za-z0-9]{4,12})$/.exec(String(cq.data || ''));
    if (!m) return await tra('Nút không hợp lệ.');
    const chat = cq.message && cq.message.chat, tu = cq.from;
    if (!chat || !tu || chat.type !== 'private' || String(chat.id) !== String(tu.id)) return await tra('Chỉ bấm được trong tin nhắn riêng với bot.', true);
    const tk = await env.DB.prepare(
      `SELECT username, chi_nhanh_id FROM tai_khoan WHERE tg_chat_id = ? AND hoat_dong = 1 AND vai_tro IN ('manager', 'quay') LIMIT 1`
    ).bind(String(chat.id)).first();
    if (!tk) return await tra('Tài khoản Telegram này chưa được cấp quyền xử lý đơn.', true);
    const [, viec, id] = m;
    const don = await env.DB.prepare('SELECT id, chi_nhanh_id, trang_thai, items, da_nhap_pos FROM order_don WHERE id = ?').bind(id).first();
    if (!don || don.chi_nhanh_id !== tk.chi_nhanh_id) return await tra('Không có đơn này ở chi nhánh của bạn.', true);
    let items = []; try { items = JSON.parse(don.items); } catch (e) {}
    const phim = markup => tgGoi(token, 'editMessageReplyMarkup', { chat_id: chat.id, message_id: cq.message.message_id, reply_markup: markup });

    if (viec === 'h') { await phim(tgBanPhimHoiHuy(id)); return await tra('Bấm "Xác nhận huỷ đơn" để huỷ.'); }
    if (viec === 'b') { await phim(tgBanPhim(don, items)); return await tra('Đã giữ nguyên đơn.'); }

    let nguoiLam = '';       // chỉ ghi tên người bấm khi bấm đó thật sự đổi được trạng thái
    if (viec === 'p') {
      await danhDauPos(env, id);
      await tra('Đã ghi nhận nhập POS ✓');
    } else {
      const act = viec === 'n' ? 'nhan' : viec === 'x' ? 'xong' : 'huy';
      const r = await doiTrangThai(env, ctx, id, act, tk.chi_nhanh_id, tk.username);
      if (r.ok) nguoiLam = tk.username;
      await tra(r.ok ? (act === 'nhan' ? 'Đã tiếp nhận ✓' : act === 'xong' ? 'Đã xong ✓' : 'Đã huỷ đơn') : (r.msg || 'Không làm được.'), !r.ok);
    }
    await tgDon(env, id, { nguoi: nguoiLam });      // sửa tin nhắn (cho mọi người nhận) theo trạng thái mới — kể cả khi đơn đã bị người khác xử lý, để nút cũ biến mất
    if (viec === 'p' || nguoiLam) await baoQuayDon(env, id, { nguoi: nguoiLam, push: !!nguoiLam });   // màn quầy tải lại; đổi trạng thái thì đẩy thông báo
  } catch (e) { console.error('tgCallback:', e && e.name); }
}

// ============================================================
// Kênh phòng ↔ API quầy / gọi lễ tân
// ============================================================
// Khách (QR trên TV, chỉ lượt đang mở) hoặc máy tính bảng (mã máy tính bảng) → phòng nào, vai trò gì
async function kenhKhach(env, body) {
  const r = s(body.r, 120), role = body.role === 'tablet' ? 'tablet' : 'remote';
  const t = parseToken(r);
  if (!t) return [null, fail('missing_token', 400, 'Chưa vào phòng. Vui lòng quét mã QR trên TV của phòng.')];
  const k = await call(roomStub(env, t.id), '/check', { r, role });
  if (!k.valid) return [null, fail('het_luot', 403, role === 'tablet'
    ? 'Máy tính bảng này đã được gỡ khỏi phòng. Nhờ nhân viên gán lại.'
    : 'Mã QR này đã hết lượt. Vui lòng quét mã QR mới trên TV.')];
  if (role === 'remote' && !k.open) return [null, fail('phong_dong', 409, 'Phòng chưa mở. Vui lòng nhờ nhân viên.')];
  return [{ id: t.id, role, branch: k.branch || '' }, null];
}
// Báo kênh phòng đọc lại D1 (mở/đóng/xoá phòng) — lỗi thì bỏ qua, phòng tự đọc lại khi có máy nối vào
async function baoKenhPhong(env, roomId) {
  try { await call(roomStub(env, roomId), '/sync', { id: roomId }); }
  catch (e) { console.error('baoKenhPhong:', e); }
}
// Báo TV của phòng trạng thái yêu cầu gọi lễ tân (MOI đã gửi · NHAN đã xác nhận · XONG đã phục vụ · HUY đã huỷ) — lỗi thì bỏ qua, đơn vẫn đã lưu
async function baoLeTan(env, phongId, don) {
  try { await call(roomStub(env, phongId), '/svc', { id: phongId, don }); }
  catch (e) { console.error('baoLeTan:', e); }
}
async function phongCuaChiNhanh(env, ss, roomId) {
  if (!roomId) return [null, fail('missing_roomId')];
  const p = await env.DB.prepare('SELECT id, ten_phong, chi_nhanh_id FROM order_phong WHERE id = ?').bind(roomId).first();
  if (!p || p.chi_nhanh_id !== ss.b) return [null, fail('not_found', 404, 'Không có phòng này ở chi nhánh đang chọn.')];
  return [p, null];
}

// ---------- quay.nhatKy: nhật ký kết nối của các phòng (mỗi phòng giữ 60 sự kiện gần nhất) — tìm nguyên nhân phòng/máy bị out ----------
async function quayNhatKy(env, body) {
  const [ss, loi] = await canPhien(env, body, 'quanLy');
  if (loi) return loi;
  const { results } = await env.DB.prepare('SELECT id, ten_phong FROM order_phong WHERE chi_nhanh_id = ?').bind(ss.b).all();
  const ds = await Promise.all((results || []).map(async r => {
    try { const x = await call(roomStub(env, r.id), '/nhatky', { id: r.id }); return (x.nk || []).map(e => Object.assign({ p: r.ten_phong }, e)); } catch (e) { return []; }
  }));
  const all = [].concat(...ds).sort((a, b) => b.t - a.t).slice(0, 300);
  return ok({ log: all, now: Date.now() });
}
// ============================================================
// THEO DÕI KẾT NỐI dài ngày (tab 🔌 Kết nối — chỉ admin)
// Mỗi sự kiện nối / rớt / server cắt / từ chối / mở-đóng phòng của mọi phòng được ghi thêm vào D1 (ngoài 60 dòng trong phòng).
// Thời gian lưu — "theo dõi lâu" cho thiết bị của quán, "theo dõi nhanh" cho điện thoại khách:
//   • kn_sk  (chi tiết từng sự kiện): TV / máy tính bảng / mở-đóng phòng 30 ngày; điện thoại khách 7 ngày
//   • kn_ngay, kn_ip_ngay (tổng hợp theo ngày kinh doanh), kn_ip (IP chi nhánh đã dùng): 180 ngày
//   • kn_may (TV / máy tính bảng của từng phòng: app, IP, nhà mạng, lần nối/rớt cuối): giữ luôn, mỗi phòng 2 dòng
// "Rớt" = máy tự mất kết nối (dut) hoặc server phát hiện máy im lặng quá lâu rồi cắt (cat mã 4007).
// ============================================================
const KN_GIU_TB = 30, KN_GIU_DT = 7, KN_GIU_TH = 180;
const KN_CL = [0, 1080, 720, 480, 360];          // giới hạn chất lượng video trên TV (0 = để YouTube tự chọn)
let knSan = false, knDonLuc = 0;
async function knBang(env) {
  if (knSan) return;
  await env.DB.batch([
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS kn_sk (id INTEGER PRIMARY KEY AUTOINCREMENT, t INTEGER NOT NULL, cn TEXT NOT NULL DEFAULT '',
      phong_id TEXT NOT NULL DEFAULT '', phong TEXT NOT NULL DEFAULT '', ev TEXT NOT NULL, role TEXT NOT NULL DEFAULT '', code INTEGER,
      why TEXT, ip TEXT NOT NULL DEFAULT '', isp TEXT, asn INTEGER, colo TEXT, dev TEXT, ua TEXT, tuoi INTEGER, im INTEGER, n INTEGER, dg TEXT)`),
    env.DB.prepare('CREATE INDEX IF NOT EXISTS kn_sk_t ON kn_sk (t)'),
    env.DB.prepare('CREATE INDEX IF NOT EXISTS kn_sk_cn ON kn_sk (cn, t)'),
    env.DB.prepare('CREATE INDEX IF NOT EXISTS kn_sk_ph ON kn_sk (phong_id, t)'),
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS kn_ngay (ngay TEXT NOT NULL, cn TEXT NOT NULL, phong_id TEXT NOT NULL, role TEXT NOT NULL,
      phong TEXT NOT NULL DEFAULT '', noi INTEGER NOT NULL DEFAULT 0, rot INTEGER NOT NULL DEFAULT 0, cat INTEGER NOT NULL DEFAULT 0,
      tuchoi INTEGER NOT NULL DEFAULT 0, loi INTEGER NOT NULL DEFAULT 0, mo INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (ngay, phong_id, role))`),
    env.DB.prepare('CREATE INDEX IF NOT EXISTS kn_ngay_cn ON kn_ngay (cn, ngay)'),
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS kn_ip (cn TEXT NOT NULL, ip TEXT NOT NULL, isp TEXT, asn INTEGER, colo TEXT, dau INTEGER NOT NULL,
      cuoi INTEGER NOT NULL, noi INTEGER NOT NULL DEFAULT 0, rot INTEGER NOT NULL DEFAULT 0, vai TEXT NOT NULL DEFAULT '', PRIMARY KEY (cn, ip))`),
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS kn_ip_ngay (ngay TEXT NOT NULL, cn TEXT NOT NULL, ip TEXT NOT NULL, noi INTEGER NOT NULL DEFAULT 0,
      rot INTEGER NOT NULL DEFAULT 0, tv INTEGER NOT NULL DEFAULT 0, tb INTEGER NOT NULL DEFAULT 0, dt INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (ngay, cn, ip))`),
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS kn_may (phong_id TEXT NOT NULL, role TEXT NOT NULL, cn TEXT NOT NULL DEFAULT '', phong TEXT NOT NULL DEFAULT '',
      ip TEXT, isp TEXT, ua TEXT, lan_noi INTEGER, lan_rot INTEGER, tuoi_rot INTEGER, noi INTEGER NOT NULL DEFAULT 0, rot INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (phong_id, role))`),
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS kn_cfg (khoa TEXT PRIMARY KEY, gia_tri TEXT NOT NULL DEFAULT '')`),
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS kn_canhbao (cn TEXT PRIMARY KEY, luc INTEGER NOT NULL DEFAULT 0, so INTEGER NOT NULL DEFAULT 0)`),
    // Đếm lượt chọn bài (KHÔNG bao giờ dọn): mỗi dòng = 1 bản video (id) / 1 chi nhánh / 1 ngày kinh doanh. Dùng để chọn ra top bài hay được hát nhất.
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS bai_chon (ngay TEXT NOT NULL, cn TEXT NOT NULL DEFAULT '', id TEXT NOT NULL, n INTEGER NOT NULL DEFAULT 0, ten TEXT,
      PRIMARY KEY (ngay, cn, id))`),
    env.DB.prepare('CREATE INDEX IF NOT EXISTS bai_chon_id ON bai_chon (id)'),
    /* 12/2026: lượt tìm hụt — khách gõ mà ra 0–2 bài hoặc tìm xong không chọn bài nào. KHÔNG có danh tính khách (không IP, không mã máy): chỉ chi nhánh, phòng, chữ gõ, số kết quả, có chọn bài không. Giữ 90 ngày. */
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS tim_hut (id INTEGER PRIMARY KEY AUTOINCREMENT, t INTEGER NOT NULL, cn TEXT NOT NULL DEFAULT '', phong_id TEXT NOT NULL DEFAULT '', phong TEXT NOT NULL DEFAULT '',
      q TEXT NOT NULL, qn TEXT NOT NULL DEFAULT '', n INTEGER NOT NULL DEFAULT 0, chon INTEGER NOT NULL DEFAULT 0)`),
    env.DB.prepare('CREATE INDEX IF NOT EXISTS tim_hut_t ON tim_hut (t)'),
    /* 30/12/2026: đếm MỌI lượt tìm theo ngày × chi nhánh (chỉ là số cộng dồn, không có chữ gõ) → mẫu số đúng cho "% ra 0 bài" và "% có chọn bài".
       lan = tổng lượt, ra0 = ra 0 bài, it = ra 1–2 bài, chon = khách có chọn bài. Rất nhỏ (1 dòng / chi nhánh / ngày) nên giữ luôn. */
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS tim_ngay (ngay TEXT NOT NULL, cn TEXT NOT NULL DEFAULT '', lan INTEGER NOT NULL DEFAULT 0, ra0 INTEGER NOT NULL DEFAULT 0,
      it INTEGER NOT NULL DEFAULT 0, chon INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (ngay, cn))`),
    /* 12/2026: chất lượng phát theo ngày × TV (cộng dồn từ tin 'pq'), giữ 180 ngày như kn_ngay → xem TV nào xấu dần mà không phụ thuộc 30 ngày chi tiết.
       n = số bài (cả bài êm chỉ đếm), bao = số bài có báo riêng, xau = bài có vấn đề, bn/bms = đứng hình, st/stn = tổng / số lần đo thời gian mở bài,
       err = lỗi trình phát, fb = phải đổi nguồn, mu = ms tắt tiếng, lk = ms trình duyệt chặn tiếng / chờ chạm, q7/q10/qt = bài 720p / 1080p+ / dưới 720p */
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS kn_phat_ngay (ngay TEXT NOT NULL, cn TEXT NOT NULL DEFAULT '', phong_id TEXT NOT NULL, phong TEXT NOT NULL DEFAULT '',
      n INTEGER NOT NULL DEFAULT 0, bao INTEGER NOT NULL DEFAULT 0, xau INTEGER NOT NULL DEFAULT 0, bn INTEGER NOT NULL DEFAULT 0, bms INTEGER NOT NULL DEFAULT 0,
      st INTEGER NOT NULL DEFAULT 0, stn INTEGER NOT NULL DEFAULT 0, err INTEGER NOT NULL DEFAULT 0, fb INTEGER NOT NULL DEFAULT 0, mu INTEGER NOT NULL DEFAULT 0,
      lk INTEGER NOT NULL DEFAULT 0, q7 INTEGER NOT NULL DEFAULT 0, q10 INTEGER NOT NULL DEFAULT 0, qt INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (ngay, phong_id))`),
    env.DB.prepare('CREATE INDEX IF NOT EXISTS kn_phat_ngay_cn ON kn_phat_ngay (cn, ngay)')
  ]);
  await env.DB.prepare('ALTER TABLE kn_sk ADD COLUMN dg TEXT').run().catch(() => {});      // bảng tạo từ bản đầu chưa có cột dg (báo cáo từ phía máy)
  knSan = true;
}
/* User-Agent → chuỗi ngắn dễ đọc: "App 2.7 · TV" / "Android 13 · SM-A515F · Chrome 129" / "iPhone iOS 17.5 · Safari" */
function uaGon(ua) {
  ua = String(ua || '');
  if (!ua) return '';
  const app = /BMBPlayerApp\/([\d.]+)\s*\((\w+)\)/.exec(ua);
  if (app) return 'App ' + app[1] + ' · ' + (app[2] === 'tv' ? 'TV' : app[2] === 'tablet' ? 'MTB' : app[2]);
  let os = '', may = '';
  let m = /Android ([\d.]+)(?:;\s*([^;)]+))?/.exec(ua);
  if (m) { os = 'Android ' + m[1]; may = (m[2] || '').replace(/Build\/.*/, '').trim(); if (/^(K|wv)$/.test(may)) may = ''; }
  else if ((m = /(iPhone|iPad)[^)]*OS ([\d_]+)/.exec(ua))) os = m[1] + ' iOS ' + m[2].replace(/_/g, '.');
  else if (/Windows/.test(ua)) os = 'Windows';
  else if (/Mac OS X/.test(ua)) os = 'Mac';
  else if (/Linux/.test(ua)) os = 'Linux';
  const b = /(Edg|SamsungBrowser|CriOS|Chrome|Firefox|FxiOS)\/(\d+)/.exec(ua);
  let br = b ? { Edg: 'Edge', CriOS: 'Chrome', FxiOS: 'Firefox', SamsungBrowser: 'Samsung' }[b[1]] || b[1] : (/Safari/.test(ua) ? 'Safari' : '');
  if (b) br += ' ' + b[2];
  if (/; wv\)/.test(ua)) br = 'WebView' + (b ? ' ' + b[2] : '');
  return [os, may, br].filter(Boolean).join(' · ').slice(0, 80);
}
const knRot = e => e.ev === 'dut' || (e.ev === 'cat' && e.code === 4007);
/** Ghi 1 sự kiện của phòng vào D1 (gọi từ Room.ghi, nằm trong hàng đợi của phòng). Lỗi D1 không làm hỏng kết nối. */
async function knGhi(env, c, e) {
  if (!env.DB) return;
  await knBang(env);
  const ngay = ngayKinhDoanh(e.t), cn = c.branch || '', pid = c.rid || '', ph = c.name || '';
  if (e.ev === 'tai' || e.ev === 'phat' || e.ev === 'lag' || e.ev === 'lagtv' || e.ev === 'kd' || e.ev === 'lenh' || e.ev === 'jsloi') {                 // báo cáo từ phía máy (nối lại / chất lượng phát 1 bài): chỉ lưu chi tiết, không cộng vào số đếm
    await env.DB.prepare(`INSERT INTO kn_sk (t, cn, phong_id, phong, ev, role, ip, isp, dev, ua, dg) VALUES (?,?,?,?,?,?,?,?,?,?,?)`)
      .bind(e.t, cn, pid, ph, e.ev, e.role || '', String(e.ip || ''), e.isp || null, e.dev || null, e.ua || null, JSON.stringify(e.dg || {})).run();
    if (e.ev === 'phat' && pid) await knPhatNgay(env, ngay, cn, pid, ph, e.dg || {}).catch(err => console.error('knPhatNgay', err));   // 12/2026: tổng hợp chất lượng phát theo ngày (giữ 180 ngày)
    return;
  }
  const role = e.role || 'phong', rot = knRot(e) ? 1 : 0, ip = String(e.ip || '');
  const vai = e.role === 'tv' ? 'tv' : e.role === 'tablet' ? 'tb' : e.role === 'remote' ? 'dt' : '';
  const st = [
    env.DB.prepare(`INSERT INTO kn_sk (t, cn, phong_id, phong, ev, role, code, why, ip, isp, asn, colo, dev, ua, tuoi, im, n, dg)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).bind(e.t, cn, pid, ph, e.ev, e.role || '', e.code ?? null, e.why ? String(e.why).slice(0, 60) : null,
      ip, e.isp || null, e.asn || null, e.colo || null, e.dev || null, e.ua || null, e.tuoi ?? null, e.im ?? null, e.n ?? null, e.dg ? JSON.stringify(e.dg) : null),
    env.DB.prepare(`INSERT INTO kn_ngay (ngay, cn, phong_id, role, phong, noi, rot, cat, tuchoi, loi, mo) VALUES (?,?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(ngay, phong_id, role) DO UPDATE SET phong = excluded.phong, cn = excluded.cn, noi = noi + excluded.noi, rot = rot + excluded.rot,
      cat = cat + excluded.cat, tuchoi = tuchoi + excluded.tuchoi, loi = loi + excluded.loi, mo = mo + excluded.mo`)
      .bind(ngay, cn, pid, role, ph, e.ev === 'noi' ? 1 : 0, rot, e.ev === 'cat' && !rot ? 1 : 0, e.ev === 'tuchoi' ? 1 : 0, e.ev === 'loi' ? 1 : 0, e.ev === 'mo' ? 1 : 0)
  ];
  if (ip && cn && (e.ev === 'noi' || rot)) {
    st.push(env.DB.prepare(`INSERT INTO kn_ip (cn, ip, isp, asn, colo, dau, cuoi, noi, rot, vai) VALUES (?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(cn, ip) DO UPDATE SET isp = COALESCE(excluded.isp, isp), asn = COALESCE(excluded.asn, asn), colo = COALESCE(excluded.colo, colo),
      cuoi = MAX(cuoi, excluded.cuoi), noi = noi + excluded.noi, rot = rot + excluded.rot,
      vai = CASE WHEN excluded.vai = '' OR instr(vai, excluded.vai) > 0 THEN vai ELSE vai || ',' || excluded.vai END`)
      .bind(cn, ip, e.isp || null, e.asn || null, e.colo || null, e.t, e.t, e.ev === 'noi' ? 1 : 0, rot, vai));
    st.push(env.DB.prepare(`INSERT INTO kn_ip_ngay (ngay, cn, ip, noi, rot, tv, tb, dt) VALUES (?,?,?,?,?,?,?,?)
      ON CONFLICT(ngay, cn, ip) DO UPDATE SET noi = noi + excluded.noi, rot = rot + excluded.rot, tv = tv + excluded.tv, tb = tb + excluded.tb, dt = dt + excluded.dt`)
      .bind(ngay, cn, ip, e.ev === 'noi' ? 1 : 0, rot, e.ev === 'noi' && vai === 'tv' ? 1 : 0, e.ev === 'noi' && vai === 'tb' ? 1 : 0, e.ev === 'noi' && vai === 'dt' ? 1 : 0));
  }
  if (pid && (e.role === 'tv' || e.role === 'tablet') && (e.ev === 'noi' || rot)) {
    st.push(e.ev === 'noi'
      ? env.DB.prepare(`INSERT INTO kn_may (phong_id, role, cn, phong, ip, isp, ua, lan_noi, noi) VALUES (?,?,?,?,?,?,?,?,1)
          ON CONFLICT(phong_id, role) DO UPDATE SET cn = excluded.cn, phong = excluded.phong, ip = excluded.ip, isp = COALESCE(excluded.isp, isp),
          ua = COALESCE(excluded.ua, ua), lan_noi = excluded.lan_noi, noi = noi + 1`).bind(pid, e.role, cn, ph, ip || null, e.isp || null, e.ua || null, e.t)
      : env.DB.prepare(`INSERT INTO kn_may (phong_id, role, cn, phong, lan_rot, tuoi_rot, rot) VALUES (?,?,?,?,?,?,1)
          ON CONFLICT(phong_id, role) DO UPDATE SET lan_rot = excluded.lan_rot, tuoi_rot = excluded.tuoi_rot, rot = rot + 1`)
        .bind(pid, e.role, cn, ph, e.t, e.tuoi ?? null));
  }
  await env.DB.batch(st);
  if (rot && cn && pid && e.role === 'tv') await knCanhBao(env, cn, e.t).catch(err => console.error('knCanhBao', err));
  if (Date.now() - knDonLuc > 3600000) { knDonLuc = Date.now(); await knDon(env).catch(err => console.error('knDon', err)); }
}
/* ---------- Đếm lượt chọn bài ----------
   Gọi từ Room khi lệnh 'add' của điện thoại / máy tính bảng được nhận (phòng đang mở). Cộng 1 vào (ngày kinh doanh, chi nhánh, id bài).
   Tên bài chỉ lưu khi là tên thật (không lưu tên tạm "Bài từ link YouTube"). Bảng bai_chon không nằm trong knDon nên giữ vĩnh viễn. */
const BAI_TEN_TAM = new Set(['Bài từ link YouTube', 'Bài không tên']);
async function baiChonGhi(env, cn, id, ten) {
  if (!env.DB || !/^[\w-]{11}$/.test(id || '')) return;
  await knBang(env);
  const t = String(ten || '').slice(0, 200);
  await env.DB.prepare(`INSERT INTO bai_chon (ngay, cn, id, n, ten) VALUES (?,?,?,1,?)
    ON CONFLICT(ngay, cn, id) DO UPDATE SET n = n + 1, ten = COALESCE(excluded.ten, ten)`)
    .bind(ngayKinhDoanh(), String(cn || '').slice(0, 40), id, t && !BAI_TEN_TAM.has(t) ? t : null).run();
}
/** Dọn dữ liệu quá hạn (tối đa 1 lần/giờ mỗi bản Worker, mỗi lần xoá có giới hạn để không nghẽn D1) */
async function knDon(env) {
  const now = Date.now(), ngTH = ngayKinhDoanh(now - KN_GIU_TH * 86400000);
  await env.DB.batch([
    env.DB.prepare('DELETE FROM kn_sk WHERE id IN (SELECT id FROM kn_sk WHERE t < ? LIMIT 20000)').bind(now - KN_GIU_TB * 86400000),
    env.DB.prepare(`DELETE FROM kn_sk WHERE id IN (SELECT id FROM kn_sk WHERE t < ? AND role = 'remote' LIMIT 20000)`).bind(now - KN_GIU_DT * 86400000),
    env.DB.prepare('DELETE FROM kn_ngay WHERE ngay < ?').bind(ngTH),
    env.DB.prepare('DELETE FROM kn_ip_ngay WHERE ngay < ?').bind(ngTH),
    env.DB.prepare('DELETE FROM kn_phat_ngay WHERE ngay < ?').bind(ngTH),
    env.DB.prepare('DELETE FROM kn_ip WHERE cuoi < ?').bind(now - KN_GIU_TH * 86400000),
    env.DB.prepare('DELETE FROM tim_hut WHERE id IN (SELECT id FROM tim_hut WHERE t < ? LIMIT 20000)').bind(now - 90 * 86400000)
  ]);
}
/* ---------- API tab Kết nối (chỉ admin; cn = '' là xem tất cả chi nhánh) ---------- */
async function knPhien(env, body) {
  const ss = await getSession(env, Object.assign({}, body, { branchId: '' }));
  if (!ss) return [null, failSession()];
  if (ss.r !== 'admin') return [null, fail('forbidden', 403, 'Chỉ admin xem được tab Kết nối.')];
  await knBang(env);
  const so = +body.ngay, ngay = so === 15 || so === 30 ? so : so === 1 ? 1 : 7;
  const tu = Date.now() - ngay * 86400000;
  return [{ ss, cn: s(body.cn, 40), ngay, tu, tuNgay: ngayKinhDoanh(tu) }, null];
}
const knCn = (q, cot) => q.cn ? [` AND ${cot} = ?`, [q.cn]] : ['', []];
async function knTenCn(env) {
  const { results } = await env.DB.prepare(`SELECT id, COALESCE(NULLIF(ten_ngan,''), ten, id) AS ten FROM chi_nhanh`).all();
  const m = {}; for (const r of results || []) m[r.id] = r.ten; return m;
}
async function adminKnTongQuan(env, body) {
  const [q, loi] = await knPhien(env, body);
  if (loi) return loi;
  const [w, b] = knCn(q, 'cn'), RT = `(ev = 'dut' OR (ev = 'cat' AND code = 4007))`;
  const [theoCn, theoNgay, topPhong, dongLoat, nhaMang, ten, taiRows, taiTop, dauDl, phatRs] = await Promise.all([
    env.DB.prepare(`SELECT cn, role, SUM(noi) AS noi, SUM(rot) AS rot, SUM(cat) AS cat, SUM(tuchoi) AS tuchoi, SUM(mo) AS mo
      FROM kn_ngay WHERE ngay >= ?${w} GROUP BY cn, role`).bind(q.tuNgay, ...b).all(),
    env.DB.prepare(`SELECT ngay, role, SUM(noi) AS noi, SUM(rot) AS rot FROM kn_ngay WHERE ngay >= ?${w} GROUP BY ngay, role ORDER BY ngay`).bind(q.tuNgay, ...b).all(),
    env.DB.prepare(`SELECT cn, phong_id, MAX(phong) AS phong, role, SUM(rot) AS rot, SUM(noi) AS noi FROM kn_ngay
      WHERE ngay >= ? AND role IN ('tv','tablet')${w} GROUP BY phong_id, role HAVING SUM(rot) > 0 ORDER BY SUM(rot) DESC LIMIT 15`).bind(q.tuNgay, ...b).all(),
    env.DB.prepare(`SELECT cn, t / 10000 AS w, MIN(t) AS t, COUNT(*) AS so, COUNT(DISTINCT phong_id) AS so_phong,
      GROUP_CONCAT(DISTINCT phong) AS phong, GROUP_CONCAT(DISTINCT role) AS vai, GROUP_CONCAT(DISTINCT isp) AS isp, GROUP_CONCAT(DISTINCT ip) AS ip
      FROM kn_sk WHERE t >= ? AND role = 'tv' AND ${RT}${w} GROUP BY cn, w HAVING COUNT(DISTINCT phong_id) >= 2 ORDER BY w DESC LIMIT 60`).bind(q.tu, ...b).all(),
    env.DB.prepare(`SELECT cn, COALESCE(isp, '?') AS isp, COUNT(DISTINCT ip) AS so_ip, SUM(ev = 'noi') AS noi, SUM(${RT}) AS rot
      FROM kn_sk WHERE t >= ? AND role IN ('tv','tablet')${w} GROUP BY cn, isp ORDER BY rot DESC LIMIT 60`).bind(q.tu, ...b).all(),
    knTenCn(env),
    env.DB.prepare(`SELECT role, json_extract(dg,'$.down') AS d, json_extract(dg,'$.why') AS w, json_extract(dg,'$.on') AS onl, json_extract(dg,'$.hid') AS h
      FROM kn_sk WHERE ev = 'tai' AND t >= ?${w} ORDER BY t DESC LIMIT 4000`).bind(q.tu, ...b).all(),
    env.DB.prepare(`SELECT cn, phong_id, MAX(phong) AS phong, role, COUNT(*) AS n, MAX(json_extract(dg,'$.down')) AS mx, AVG(json_extract(dg,'$.rtt')) AS rtt, MAX(json_extract(dg,'$.rttMax')) AS rttMax
      FROM kn_sk WHERE ev = 'tai' AND role IN ('tv','tablet') AND t >= ?${w} GROUP BY phong_id, role ORDER BY mx DESC LIMIT 10`).bind(q.tu, ...b).all(),
    env.DB.prepare('SELECT MIN(t) AS t FROM kn_sk').first(),
    env.DB.prepare(`SELECT cn, phong_id, phong, dg FROM kn_sk WHERE ev = 'phat' AND t >= ?${w} ORDER BY t DESC LIMIT 20000`).bind(q.tu, ...b).all()
  ]);
  /* Chất lượng phát nhạc: tổng + từng TV (để thấy "giật mấy bài đầu" có thật không, máy nào nặng nhất) */
  const phatRows = phatRs.results || [], phatTong = knPhatTk(phatRows), theoPh = {};
  for (const r of phatRows) (theoPh[r.phong_id] = theoPh[r.phong_id] || { cn: r.cn, phong_id: r.phong_id, phong: r.phong, rows: [] }).rows.push(r);
  const phatTop = Object.values(theoPh).map(x => Object.assign({ cn: x.cn, phong_id: x.phong_id, phong: x.phong }, knPhatTk(x.rows)))
    .filter(x => x.xau > 0).sort((a, c) => c.xau - a.xau || c.bms - a.bms).slice(0, 12);
  /* Mất kết nối bao lâu + nguyên nhân (máy tự báo): phân loại theo lý do máy ghi nhận lúc mất */
  const mat = {}, nn = { ngu: 0, offline: 0, chet: 0, dut: 0, khac: 0 };
  for (const x of taiRows.results || []) {
    const o = mat[x.role] = mat[x.role] || { ds: [] }; if (x.d != null) o.ds.push(+x.d);
    const w0 = String(x.w || '');
    nn[x.h ? 'ngu' : x.onl === 0 ? 'offline' : w0 === 'silent' ? 'chet' : w0 === 'close:1006' ? 'dut' : 'khac']++;
  }
  const pct = (a, p) => a.length ? a[Math.min(a.length - 1, Math.floor(p * a.length))] : null;
  const matTk = {};
  for (const k of Object.keys(mat)) { const a = mat[k].ds.sort((x, y) => x - y); matTk[k] = { n: a.length, p50: pct(a, .5), p90: pct(a, .9), max: a.length ? a[a.length - 1] : null }; }
  return ok({ ngay: q.ngay, cn: q.cn, ten, theoCn: theoCn.results, theoNgay: theoNgay.results, topPhong: topPhong.results,
    dongLoat: dongLoat.results, nhaMang: nhaMang.results, mat: matTk, matNguyenNhan: nn, matTop: taiTop.results, dauDuLieu: dauDl ? dauDl.t : null, phat: phatTong, phatTop,
    giu: { tb: KN_GIU_TB, dt: KN_GIU_DT, th: KN_GIU_TH }, now: Date.now() });
}
/* ---------- 12/2026: Chẩn đoán khi hát (chỉ admin) — dữ liệu cho các mục sẵn có của tab Kết nối ----------
   lenh = lệnh của khách có tới TV không · js = lỗi trang · bao = quầy báo lỗi theo loại · bai = bài hay có vấn đề · tai = tỉ lệ bài có vấn đề theo số phòng đang mở
   ngay = chất lượng phát theo ngày (180 ngày) · tv = mạng thật và máy của từng TV. Mỗi mục của quầy chỉ xin phần mình cần (phan), có thể lọc 1 phòng (phong). */
const KN_CD_PHAN = ['lenh', 'js', 'bao', 'bai', 'tai', 'ngay', 'tv'];
async function adminKnChanDoan(env, body) {
  const [q, loi] = await knPhien(env, body);
  if (loi) return loi;
  const phan = new Set(Array.isArray(body.phan) ? body.phan.filter(x => KN_CD_PHAN.includes(x)) : KN_CD_PHAN), co = k => phan.has(k);
  const phong = s(body.phong, 40);
  let [w, b] = knCn(q, 'cn'); if (phong) { w += ' AND phong_id = ?'; b = b.concat([phong]); }
  const dai = +body.dai === 180 ? 180 : +body.dai === 90 ? 90 : +body.dai === 7 ? 7 : 30, tuDai = ngayKinhDoanh(Date.now() - dai * 86400000);
  const pj = x => { try { return JSON.parse(x || '{}') || {}; } catch (e) { return {}; } };
  const RONG = Promise.resolve({ results: [] }), Q = (bat, sql, ...v) => bat ? env.DB.prepare(sql).bind(...v).all() : RONG;
  const [lenhR, jsR, lagR, phatR, moR, ngayR, phongR, kdR, ten] = await Promise.all([
    Q(co('lenh'), `SELECT cn, phong_id, phong, role, dg FROM kn_sk WHERE ev = 'lenh' AND t >= ?${w} ORDER BY t DESC LIMIT 20000`, q.tu, ...b),
    Q(co('js'), `SELECT t, cn, phong, role, ua, dg FROM kn_sk WHERE ev = 'jsloi' AND t >= ?${w} ORDER BY t DESC LIMIT 3000`, q.tu, ...b),
    Q(co('bao'), `SELECT t, cn, phong_id, phong, dg FROM kn_sk WHERE ev = 'lag' AND t >= ?${w} ORDER BY t DESC LIMIT 500`, q.tu, ...b),
    Q(co('bai') || co('tai') || co('tv'), `SELECT t, cn, phong_id, phong, dg FROM kn_sk WHERE ev = 'phat' AND t >= ?${w} ORDER BY t DESC LIMIT 20000`, q.tu, ...b),
    Q(co('tai') && !phong, `SELECT t, cn, phong_id, ev FROM kn_sk WHERE ev IN ('mo', 'dong') AND t >= ?${w} ORDER BY t LIMIT 50000`, q.tu - 2 * 86400000, ...b),
    Q(co('ngay'), `SELECT ngay, SUM(n) AS n, SUM(bao) AS bao, SUM(xau) AS xau, SUM(bn) AS bn, SUM(bms) AS bms, SUM(st) AS st, SUM(stn) AS stn, SUM(err) AS err, SUM(fb) AS fb,
      SUM(mu) AS mu, SUM(lk) AS lk, SUM(q7) AS q7, SUM(q10) AS q10, SUM(qt) AS qt FROM kn_phat_ngay WHERE ngay >= ?${w} GROUP BY ngay ORDER BY ngay`, tuDai, ...b),
    Q(co('ngay'), `SELECT cn, phong_id, MAX(phong) AS phong, SUM(n) AS n, SUM(bao) AS bao, SUM(xau) AS xau, SUM(bn) AS bn, SUM(bms) AS bms, SUM(st) AS st, SUM(stn) AS stn,
      SUM(err) AS err, SUM(lk) AS lk, SUM(q10) AS q10, SUM(q7) AS q7, SUM(qt) AS qt FROM kn_phat_ngay WHERE ngay >= ?${w} GROUP BY phong_id ORDER BY SUM(xau) DESC LIMIT 60`, tuDai, ...b),
    Q(co('tv'), `SELECT t, cn, phong_id, phong, ua, dg FROM kn_sk WHERE ev = 'kd' AND t >= ?${w} ORDER BY t DESC LIMIT 2000`, Date.now() - 30 * 86400000, ...b),
    knTenCn(env)
  ]);
  /* 1. Lệnh của khách: tổng theo loại máy + phòng có nhiều lệnh mất / chậm nhất */
  const lenh = { remote: null, tablet: null }, lenhPh = {};
  const cong = (o, g) => { o.n += g.n || 0; o.ok += g.ok || 0; o.re += g.re || 0; o.ex += g.ex || 0; if (g.la != null && g.ok) { o.ls += g.la * g.ok; } if ((g.lx || 0) > o.lx) o.lx = g.lx;
    if (g.p90 != null) o.p90.push(g.p90); if (g.exa) for (const k of Object.keys(g.exa)) o.exa[k] = (o.exa[k] || 0) + (+g.exa[k] || 0); o.bc++; };
  const moi = () => ({ n: 0, ok: 0, re: 0, ex: 0, ls: 0, lx: 0, p90: [], exa: {}, bc: 0 });
  for (const r of lenhR.results || []) {
    const g = pj(r.dg), k = r.role === 'tablet' ? 'tablet' : 'remote';
    cong(lenh[k] = lenh[k] || moi(), g);
    const ph = lenhPh[r.phong_id] = lenhPh[r.phong_id] || Object.assign(moi(), { cn: r.cn, phong_id: r.phong_id, phong: r.phong }); cong(ph, g);
  }
  const gon = o => { if (!o) return null; const a = o.p90.sort((x, y) => x - y); return { n: o.n, ok: o.ok, re: o.re, ex: o.ex, la: o.ok ? Math.round(o.ls / o.ok) : null, lx: o.lx || null,
    p90: a.length ? a[Math.floor(a.length / 2)] : null, exa: o.exa, bc: o.bc }; };
  const lenhPhong = Object.values(lenhPh).map(x => Object.assign({ cn: x.cn, phong_id: x.phong_id, phong: x.phong }, gon(x)));
  const lenhTop = lenhPhong.filter(x => x.ex > 0 || (x.la || 0) > 3000 || x.re > 0).sort((a, c) => c.ex - a.ex || (c.la || 0) - (a.la || 0)).slice(0, 15);
  /* 2. Lỗi trang: gộp theo câu lỗi + file */
  const jsG = {};
  for (const r of jsR.results || []) {
    const g = pj(r.dg);
    for (const e of g.l || []) {
      const k = (e.k || 'e') + '|' + (e.m || '') + '|' + (e.s || '') + '|' + (e.ln || '');
      const o = jsG[k] = jsG[k] || { k: e.k, m: e.m, s: e.s, ln: e.ln, n: 0, may: 0, cuoi: 0, vai: {}, pg: {}, cn: {}, ua: '' };
      o.n += e.n || 1; o.may++; if (r.t > o.cuoi) { o.cuoi = r.t; o.ua = r.ua || o.ua; }
      o.vai[r.role || '?'] = 1; if (g.pg) o.pg[g.pg] = 1; if (r.cn) o.cn[r.cn] = 1;
    }
  }
  const jsloi = Object.values(jsG).map(o => Object.assign(o, { vai: Object.keys(o.vai), pg: Object.keys(o.pg), cn: Object.keys(o.cn) }))
    .sort((a, c) => c.may - a.may || c.cuoi - a.cuoi).slice(0, 40);
  /* 3. Quầy báo lỗi theo loại */
  const baoLoai = {}, baoDs = [];
  const baoPhong = {};
  for (const r of lagR.results || []) { const g = pj(r.dg), l = g.loai || 'lag'; baoLoai[l] = (baoLoai[l] || 0) + 1; if (baoDs.length < 60) baoDs.push({ t: r.t, cn: r.cn, phong_id: r.phong_id, phong: r.phong, loai: l, by: g.by, gc: g.gc, tv: g.tv });
    const bp = baoPhong[r.phong_id] = baoPhong[r.phong_id] || { n: 0, cuoi: 0, loai: '' }; bp.n++; if (r.t > bp.cuoi) { bp.cuoi = r.t; bp.loai = l; } }
  /* 4. Bài hay lỗi (theo mã video) + 5. tỉ lệ bài có vấn đề theo số phòng đang mở cùng lúc ở chi nhánh */
  const bai = {}, phatRows = phatR.results || [];
  for (const r of phatRows) {
    const g = pj(r.dg); r.g = g; if (!g.id) continue;
    const xau = knPhatXau(g) || g.err || g.fb;
    if (!xau) continue;
    const o = bai[g.id] = bai[g.id] || { id: g.id, n: 0, err: {}, fb: 0, bn: 0, bms: 0, cham: 0, phong: {}, cuoi: 0 };
    o.n++; if (g.err) o.err[g.err] = (o.err[g.err] || 0) + 1; if (g.fb) o.fb++; o.bn += g.bn || 0; o.bms += g.bms || 0; if ((g.st || 0) > 6000) o.cham++;
    o.phong[r.phong_id] = 1; if (r.t > o.cuoi) o.cuoi = r.t;
  }
  const baiLoi = Object.values(bai).map(o => Object.assign(o, { soPhong: Object.keys(o.phong).length, phong: undefined }))
    .sort((a, c) => c.soPhong - a.soPhong || c.n - a.n).slice(0, 40);
  if (baiLoi.length) {
    const ids = baiLoi.map(x => x.id), tm = {};
    const rs = await env.DB.prepare(`SELECT id, MAX(ten) AS ten FROM bai_chon WHERE id IN (${ids.map(() => '?').join(',')}) GROUP BY id`).bind(...ids).all().catch(() => ({ results: [] }));
    for (const r of rs.results || []) tm[r.id] = r.ten;
    for (const x of baiLoi) x.ten = tm[x.id] || '';
  }
  // số phòng đang mở ở chi nhánh tại thời điểm t (dựng lại từ sự kiện mở / đóng phòng)
  const mo = {}; for (const r of moR.results || []) (mo[r.cn] = mo[r.cn] || []).push(r);
  const tai = {}, bucket = k => k <= 2 ? '1–2' : k <= 5 ? '3–5' : k <= 10 ? '6–10' : '>10';
  for (const cn of Object.keys(mo)) {
    const evs = mo[cn], rows = phatRows.filter(r => r.cn === cn).sort((a, c) => a.t - c.t), dang = new Set(); let i = 0;
    for (const r of rows) {
      while (i < evs.length && evs[i].t <= r.t) { if (evs[i].ev === 'mo') dang.add(evs[i].phong_id); else dang.delete(evs[i].phong_id); i++; }
      const k = bucket(Math.max(1, dang.size)), o = tai[k] = tai[k] || { bai: 0, xau: 0, bn: 0 };
      o.bai += 1 + (r.g.sk || 0); if (knPhatXau(r.g)) o.xau++; o.bn += r.g.bn || 0;
    }
  }
  /* 6. Mạng và máy từng TV: bản ghi phát mới nhất có mạng thật / lệch giờ / thử YouTube + dòng khởi động mới nhất có thông tin máy */
  const tv = {};
  for (const r of phatRows) {
    const o = tv[r.phong_id] = tv[r.phong_id] || { cn: r.cn, phong_id: r.phong_id, phong: r.phong, t: r.t };
    const g = r.g;
    if (!o.nt && g.nt) { o.nt = g.nt; o.ntT = r.t; }
    if (o.lech == null && g.lech != null) o.lech = g.lech;
    if (o.ytm == null && g.ytm != null) { o.ytm = g.ytm; o.ytx = g.ytx; }
    o.ytf = (o.ytf || 0) + (g.ytf || 0);
    if (o.rf == null && g.rf != null) o.rf = g.rf;
    if (o.th == null && g.th != null) o.th = g.th;
    if (o.mem == null && g.mem) o.mem = g.mem;
  }
  for (const r of kdR.results || []) {
    const o = tv[r.phong_id] = tv[r.phong_id] || { cn: r.cn, phong_id: r.phong_id, phong: r.phong, t: r.t };
    if (o.may) continue;
    const g = pj(r.dg);
    o.may = { mf: g.mf, md: g.md, an: g.an, sdk: g.sdk, wv: g.wv, ram: g.ram, st: g.st, th: g.th, t: r.t, aid: g.aid, ser: g.ser, hw: g.hw, fw: g.fw, sc: g.sc, cpu: g.cpu }; o.ua = r.ua || "";
  }
  return ok({ ngay: q.ngay, cn: q.cn, phong, phan: [...phan], ten, dai, lenh: { remote: gon(lenh.remote), tablet: gon(lenh.tablet) }, lenhTop, lenhPhong: body.moiPhong ? lenhPhong : undefined, jsloi, jsDong: (jsR.results || []).length,
    baoLoai, baoDs, baoPhong, baiLoi: co('bai') ? baiLoi : undefined, tai, theoNgay: co('ngay') ? ngayR.results : undefined, theoPhong: co('ngay') ? phongR.results : undefined,
    tv: Object.values(tv).sort((a, c) => String(a.cn).localeCompare(String(c.cn)) || String(a.phong).localeCompare(String(c.phong), 'vi', { numeric: true })), now: Date.now() });
}
async function adminKnNhatKy(env, body) {
  const [q, loi] = await knPhien(env, body);
  if (loi) return loi;
  let sql = 'SELECT * FROM kn_sk WHERE t >= ?', b = [q.tu];
  if (q.cn) { sql += ' AND cn = ?'; b.push(q.cn); }
  const pid = s(body.phong, 40), role = s(body.role, 10), ev = s(body.ev, 10), ip = s(body.ip, 64), truoc = +body.truoc || 0, quanh = +body.quanh || 0;
  if (pid) { sql += ' AND phong_id = ?'; b.push(pid); }
  if (['tv', 'tablet', 'remote', 'quay'].includes(role)) { sql += ' AND role = ?'; b.push(role); }
  if (ev === 'rot') sql += ` AND (ev = 'dut' OR (ev = 'cat' AND code = 4007))`;
  else if (['noi', 'dut', 'cat', 'tuchoi', 'mo', 'dong', 'loi', 'xoa', 'tai', 'phat', 'hg', 'kd', 'lenh', 'jsloi'].includes(ev)) { sql += ' AND ev = ?'; b.push(ev); }
  else if (ev === 'lag') sql += ` AND ev IN ('lag', 'lagtv')`;         // nhân viên báo lag + số đo TV gửi ngay lúc đó
  else sql += ` AND ev NOT IN ('phat', 'lenh')`;                    // báo cáo từng bài hát / số đo lệnh nhiều → chỉ hiện khi lọc riêng
  if (ip) { sql += ' AND ip = ?'; b.push(ip); }
  if (quanh) { sql += ' AND t BETWEEN ? AND ?'; b.push(quanh - 120000, quanh + 120000); }     // ±2 phút quanh 1 sự cố
  if (truoc) { sql += ' AND t < ?'; b.push(truoc); }
  sql += ' ORDER BY t DESC LIMIT 300';
  const [{ results }, ten] = await Promise.all([env.DB.prepare(sql).bind(...b).all(), knTenCn(env)]);
  return ok({ log: results, ten, het: results.length < 300 });
}
async function adminKnIp(env, body) {
  const [q, loi] = await knPhien(env, body);
  if (loi) return loi;
  const [w, b] = knCn(q, 'n.cn');
  const [{ results }, ten] = await Promise.all([env.DB.prepare(`SELECT n.cn, n.ip, i.isp, i.asn, i.colo, i.dau, i.cuoi, i.vai,
      SUM(n.noi) AS noi, SUM(n.rot) AS rot, SUM(n.tv) AS tv, SUM(n.tb) AS tb, SUM(n.dt) AS dt, COUNT(*) AS so_ngay, MAX(n.ngay) AS ngay_cuoi
    FROM kn_ip_ngay n LEFT JOIN kn_ip i ON i.cn = n.cn AND i.ip = n.ip
    WHERE n.ngay >= ?${w} GROUP BY n.cn, n.ip ORDER BY n.cn, (SUM(n.tv) + SUM(n.tb)) DESC, SUM(n.noi) DESC LIMIT 500`).bind(q.tuNgay, ...b).all(), knTenCn(env)]);
  return ok({ ds: results, ten });
}
async function adminKnIpLs(env, body) {
  const [q, loi] = await knPhien(env, body);
  if (loi) return loi;
  const ip = s(body.ip, 64);
  if (!ip) return fail('missing_ip');
  const [w, b] = knCn(q, 'cn');
  const [ngay, sk, info] = await Promise.all([
    env.DB.prepare(`SELECT ngay, cn, noi, rot, tv, tb, dt FROM kn_ip_ngay WHERE ip = ? AND ngay >= ?${w} ORDER BY ngay DESC`).bind(ip, q.tuNgay, ...b).all(),
    env.DB.prepare(`SELECT * FROM kn_sk WHERE ip = ? AND t >= ?${w} ORDER BY t DESC LIMIT 200`).bind(ip, q.tu, ...b).all(),
    env.DB.prepare(`SELECT * FROM kn_ip WHERE ip = ?${w}`).bind(ip, ...b).all()
  ]);
  return ok({ ip, ngay: ngay.results, log: sk.results, info: info.results, ten: await knTenCn(env) });
}
/* Chất lượng phát nhạc trên TV (TV tự báo, xem index.html → pq): bài "có vấn đề" = đứng hình chờ tải, mở bài > 6 giây, hoặc máy bận (CPU) > 3 giây.
   TV luôn báo 5 bài đầu sau khi bật + mọi bài có vấn đề; bài êm từ bài thứ 6 chỉ đếm (sk) và gửi kèm lần báo sau → tỉ lệ vẫn tính đúng. */
const knPhatXau = g => (g.bn || 0) > 0 || (g.st || 0) > 6000 || (g.ltms || 0) > 3000 || (g.lag || 0) > 0;
/* Lọc các số đo thêm của tin 'pq' / 'lags' từ TV (11/2026): bs mốc đứng hình [[giây từ lúc mở bài, độ dài ×0,1 giây]…], bfm/bfa/bfl/bfn bộ đệm video (giây),
   rt/rtx/rtl ping TV ↔ Cloudflare (TB / cao nhất ms / số ping mất), net/nrtt/dl mạng do trình duyệt báo, lag số lần quầy báo lag trong bài, skq/skp bài êm theo nguồn:độ nét / tổng giây. */
const pqN1 = (v, mx) => Number.isFinite(+v) && v !== '' && v !== null ? Math.max(0, Math.min(mx, Math.round(+v * 10) / 10)) : undefined;
/* 12/2026: làm sạch danh sách lỗi trang gửi từ máy (TV / máy tính bảng / điện thoại qua kênh phòng, quầy qua quay.loiTrang) */
function jeLoc(l) {
  if (!Array.isArray(l)) return [];
  const nu = (v, mx) => Number.isFinite(+v) && v !== '' && v !== null ? Math.max(0, Math.min(mx, Math.round(+v))) : undefined;
  return l.slice(0, 5).map(x => x && typeof x === 'object' ? {
    k: ['e', 'r', 'res'].includes(x.k) ? x.k : 'e',
    m: String(x.m || '').replace(/[<>&"]/g, '').slice(0, 160),
    s: String(x.s || '').replace(/[^\w.-]/g, '').slice(0, 40) || undefined,
    ln: nu(x.ln, 999999), c: nu(x.c, 99999), n: nu(x.n, 9999) || 1
  } : null).filter(x => x && x.m);
}
function pqThem(g) {
  const nu = (v, mx) => Number.isFinite(+v) && v !== '' && v !== null ? Math.max(0, Math.min(mx, Math.round(+v))) : undefined, o = {};
  if (Array.isArray(g.bs) && g.bs.length) {
    const bs = g.bs.slice(0, 10).map(x => Array.isArray(x) ? [nu(x[0], 36000), nu(x[1], 36000)] : null).filter(x => x && x[0] !== undefined && x[1] !== undefined);
    if (bs.length) o.bs = bs;
  }
  o.bfn = nu(g.bfn, 99999); o.bfm = pqN1(g.bfm, 36000); o.bfa = pqN1(g.bfa, 36000); o.bfl = nu(g.bfl, 99999);
  o.rt = nu(g.rt, 60000); o.rtx = nu(g.rtx, 60000); o.rtl = nu(g.rtl, 9999);
  o.net = String(g.net == null ? '' : g.net).replace(/[^\w-]/g, '').slice(0, 8) || undefined; o.nrtt = nu(g.nrtt, 60000); o.dl = pqN1(g.dl, 100000);
  o.lag = nu(g.lag, 99) || undefined; o.skp = nu(g.skp, 400000) || undefined;
  if (g.skq && typeof g.skq === 'object' && !Array.isArray(g.skq)) {
    const q = {}; let i = 0;
    for (const k of Object.keys(g.skq)) { if (i >= 12) break; const n = nu(g.skq[k], 999); if (/^(yt|r2|nas):[a-z0-9]{1,10}$/.test(k) && n) { q[k] = n; i++; } }
    if (i) o.skq = q;
  }
  /* 12/2026 — chẩn đoán khi hát (xem index.html pqEnd): mu/lk = ms tắt tiếng / bị trình duyệt chặn tiếng (chờ chạm) trong bài, vo = âm lượng cuối bài,
     lech = đồng hồ TV lệch so với máy chủ (giây, + là TV chạy nhanh), ytm/ytx/ytf = thử mở youtube.com: lần cuối / chậm nhất (ms) / số lần không tới,
     nt = mạng thật do app Android báo (t: e dây LAN, w wifi, m 4G, o khác · r sóng wifi dBm · ls tốc độ liên kết Mb/s · f tần số MHz),
     rf = RAM còn trống (MB), th = mức nóng máy (0 bình thường … 6 sắp tắt; Android 10+) */
  o.mu = nu(g.mu, 86400000) || undefined; o.lk = nu(g.lk, 86400000) || undefined; o.vo = nu(g.vo, 100);
  if (Number.isFinite(+g.ck) && +g.ck > 0) { const l = Math.round((+g.ck - Date.now()) / 1000); o.lech = Math.max(-31536000, Math.min(31536000, l)); }
  o.ytm = nu(g.ytm, 60000); o.ytx = nu(g.ytx, 60000); o.ytf = nu(g.ytf, 999) || undefined;
  if (g.nt && typeof g.nt === 'object') {
    const n = g.nt, t = ['e', 'w', 'm', 'o', 'n'].includes(n.t) ? n.t : undefined;
    const nt = { t, r: Number.isFinite(+n.r) ? Math.max(-127, Math.min(0, Math.round(+n.r))) : undefined, ls: nu(n.ls, 100000), f: nu(n.f, 99999) };
    if (t) o.nt = nt;
  }
  o.rf = nu(g.rf, 1e6); o.th = nu(g.th, 9);
  return o;
}
async function knPhatNgay(env, ngay, cn, pid, ph, g) {
  const sk = +g.sk || 0, xau = knPhatXau(g) || g.err || g.fb ? 1 : 0, q = String(g.qmx || g.q || '');
  const qs = { hd720: 'q7', hd1080: 'q10', hd1440: 'q10', hd2160: 'q10', highres: 'q10', tiny: 'qt', small: 'qt', medium: 'qt', large: 'qt' }[q] || '';
  let q7 = qs === 'q7' ? 1 : 0, q10 = qs === 'q10' ? 1 : 0, qt = qs === 'qt' ? 1 : 0;
  if (g.skq) for (const k of Object.keys(g.skq)) { const v = +g.skq[k] || 0, x = k.split(':')[1] || ''; if (x === 'hd720') q7 += v; else if (/^(hd1080|hd1440|hd2160|highres)$/.test(x)) q10 += v; else if (/^(tiny|small|medium|large)$/.test(x)) qt += v; }
  await env.DB.prepare(`INSERT INTO kn_phat_ngay (ngay, cn, phong_id, phong, n, bao, xau, bn, bms, st, stn, err, fb, mu, lk, q7, q10, qt) VALUES (?,?,?,?,?,1,?,?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(ngay, phong_id) DO UPDATE SET cn = excluded.cn, phong = excluded.phong, n = n + excluded.n, bao = bao + 1, xau = xau + excluded.xau, bn = bn + excluded.bn,
    bms = bms + excluded.bms, st = st + excluded.st, stn = stn + excluded.stn, err = err + excluded.err, fb = fb + excluded.fb, mu = mu + excluded.mu, lk = lk + excluded.lk,
    q7 = q7 + excluded.q7, q10 = q10 + excluded.q10, qt = qt + excluded.qt`)
    .bind(ngay, cn, pid, ph, 1 + sk, xau, +g.bn || 0, +g.bms || 0, g.st != null ? +g.st : 0, g.st != null ? 1 : 0, g.err ? 1 : 0, g.fb ? 1 : 0, +g.mu || 0, +g.lk || 0, q7, q10, qt).run();
}
function knPhatTk(rows) {
  const o = { n: 0, xau: 0, dau: 0, dauXau: 0, sau: 0, sauXau: 0, bn: 0, bms: 0, st: [], q: {}, lt: 0, man: '', cl: 0 };
  for (const r of rows) {
    let g = {}; try { g = JSON.parse(r.dg || '{}'); } catch (e) {}
    const x = knPhatXau(g) ? 1 : 0, sk = g.sk || 0;
    o.n += 1 + sk; o.xau += x; o.bn += g.bn || 0; o.bms += g.bms || 0; o.lt += g.ltms || 0;
    if ((g.n || 0) <= 3) { o.dau++; o.dauXau += x; } else { o.sau += 1; o.sauXau += x; }
    o.sau += sk;
    if (g.st != null) o.st.push(g.st);
    if (g.q) o.q[g.q] = (o.q[g.q] || 0) + 1;
    if (g.skq) for (const k of Object.keys(g.skq)) { const q = k.split(':')[1]; if (q && q !== 'x') o.q[q] = (o.q[q] || 0) + (+g.skq[k] || 0); }   // 11/2026: bài êm cũng tính vào phân bố độ nét
    if (!o.man && g.vw) { o.man = g.vw + '×' + g.vh + (g.dpr ? '@' + g.dpr + 'x' : '') + (g.hc ? ' · ' + g.hc + ' nhân' : '') + (g.mem ? ' · ' + g.mem + 'GB' : ''); o.cl = g.cl || 0; }
  }
  o.st.sort((a, b) => a - b);
  o.stTv = o.st.length ? o.st[Math.floor(o.st.length / 2)] : null; delete o.st;
  return o;
}
async function adminKnCl(env, body) {
  const [q, loi] = await knPhien(env, body);
  if (loi) return loi;
  const cl = KN_CL.includes(+body.cl) ? +body.cl : 0;
  let ids;
  if (body.all) {
    if (!q.cn) return fail('chua_chon_chi_nhanh', 400, 'Chọn một chi nhánh trước.');
    ids = ((await env.DB.prepare('SELECT id FROM order_phong WHERE chi_nhanh_id = ?').bind(q.cn).all()).results || []).map(r => r.id);
  } else {
    const id = s(body.id, 40);
    const r = id && await env.DB.prepare('SELECT id FROM order_phong WHERE id = ?').bind(id).first();
    if (!r) return fail('khong_co_phong', 404, 'Không tìm thấy phòng.');
    ids = [r.id];
  }
  const kq = await Promise.all(ids.map(id => call(roomStub(env, id), '/cl', { id, cl }).then(() => 1).catch(() => 0)));
  return ok({ cl, so: kq.reduce((a, c) => a + c, 0), tong: ids.length });
}
/** Top bài được chọn nhiều nhất (chỉ admin). ky = số ngày gần nhất (0 = từ lúc bắt đầu đếm), top tối đa 5000. cn rỗng = mọi chi nhánh. */
async function adminBaiChon(env, body) {
  const [q, loi] = await knPhien(env, body);
  if (loi) return loi;
  const ky = [30, 90, 365].includes(+body.ky) ? +body.ky : 0;
  const top = Math.max(1, Math.min(5000, Math.round(+body.top) || 50));
  const tu = ky ? ngayKinhDoanh(Date.now() - (ky - 1) * 86400000) : '0000-00-00';
  const [w, b] = knCn(q, 'cn');
  const [ds, tong, dau] = await Promise.all([
    env.DB.prepare(`SELECT id, MAX(ten) AS ten, SUM(n) AS n, COUNT(DISTINCT cn) AS soCn, MIN(ngay) AS dau, MAX(ngay) AS cuoi
      FROM bai_chon WHERE ngay >= ?${w} GROUP BY id ORDER BY SUM(n) DESC, MAX(ngay) DESC, id LIMIT ?`).bind(tu, ...b, top).all(),
    env.DB.prepare(`SELECT COALESCE(SUM(n), 0) AS luot, COUNT(DISTINCT id) AS bai FROM bai_chon WHERE ngay >= ?${w}`).bind(tu, ...b).first(),
    env.DB.prepare('SELECT MIN(ngay) AS dau FROM bai_chon').first()
  ]);
  const rows = (ds.results || []).map(r => ({ id: r.id, ten: r.ten || '', n: +r.n || 0, soCn: +r.soCn || 0, dau: r.dau, cuoi: r.cuoi }));
  const phu = rows.reduce((a, r) => a + r.n, 0);
  return ok({ ds: rows, luot: +tong.luot || 0, bai: +tong.bai || 0, phu, tuNgay: (dau && dau.dau) || '', ky, top });
}
/* ---------- 26/12/2026: TỔNG QUAN BMBPLAYER (trang quantri.html, chỉ chủ hệ thống) ----------
   Gom số liệu của ba nơi trước đây phải mở riêng: quầy → Kết nối (D1 bmb_data), Tải Video (D1 taivideo-db, binding TVDB, CHỈ ĐỌC) và hai kho (Service Binding).
   Trang hỏi từng phần, lần lượt: may = chi nhánh + thiết bị · nguon = bài phát từ đâu · r2 = video đã tải, độ phủ, cần tải thêm · kho = hai kho + lối thoát YouTube.
   Mỗi phần nhớ sẵn trong kn_cfg (khoá tq:<phần>, TQ_NHO phút) nên mở nhiều lần không quét lại D1; moi:1 = tính lại ngay.
   Bốn khoảng 1/7/30/90 ngày trả về cùng lúc, đổi khoảng trên trang không phải hỏi lại. Mốc ngày = ngày kinh doanh (6h sáng); khoảng 1 = từ 6h sáng hôm qua. */
const TQ_KY = [1, 7, 30, 90], TQ_NHO = { may: 5, nguon: 10, r2: 15, kho: 10 };
const tqMoc = (now = Date.now()) => TQ_KY.map(k => ngayKinhDoanh(now - k * 86400000));
const tqJson = x => { try { return JSON.parse(x || '{}') || {}; } catch (e) { return {}; } };
async function adminTongQuan(env, body) {
  const [, loi] = await knPhien(env, body);
  if (loi) return loi;
  const phan = s(body.phan, 10), tinh = { may: tqMay, nguon: tqNguon, r2: tqR2, kho: tqKho }[phan];
  if (!tinh) return fail('bad_phan', 400, 'Không có phần này.');
  const khoa = 'tq:' + phan, now = Date.now();
  const r = await env.DB.prepare('SELECT gia_tri FROM kn_cfg WHERE khoa = ?').bind(khoa).first().catch(() => null);
  const cu = r ? tqJson(r.gia_tri) : null;
  if (cu && cu.luc && !body.moi && now - cu.luc < TQ_NHO[phan] * 60000) return ok(Object.assign(cu, { now }));
  let v;
  try { v = await tinh(env, now); }
  catch (e) {
    console.error('tongQuan', phan, e && e.message);
    if (cu && cu.luc) return ok(Object.assign(cu, { now, cuVi: 'Chưa đọc được số mới, đang hiện số lần trước.' }));
    return fail('tq_loi', 503, 'Chưa đọc được phần này, thử lại sau ít giây.');
  }
  v.luc = now;
  if (!v.loi) await env.DB.prepare('INSERT INTO kn_cfg (khoa, gia_tri) VALUES (?, ?) ON CONFLICT(khoa) DO UPDATE SET gia_tri = excluded.gia_tri').bind(khoa, JSON.stringify(v)).run().catch(() => {});
  return ok(Object.assign(v, { now }));
}
/* Tổng theo bốn khoảng trong một câu: SUM(CASE WHEN ngay >= mốc THEN cột ELSE 0 END) AS cột_1, cột_7… (mốc là ngày do máy chủ tính, không phải chữ người dùng gõ) */
const tqSum = (cot, moc) => TQ_KY.map((k, i) => `SUM(CASE WHEN ngay >= '${moc[i]}' THEN ${cot} ELSE 0 END) AS ${cot}_${k}`).join(', ');
const tqBon = (r, cot) => TQ_KY.map(k => +(r && r[cot + '_' + k]) || 0);
async function tqMay(env, now) {
  const moc = tqMoc(now);
  await liteBang(env).catch(() => {});
  const co = (sql, ...b) => env.DB.prepare(sql).bind(...b).all().then(r => r.results || []);
  const [cns, phong, cheDo, lite, may, rot, phat, kd] = await Promise.all([
    co(`SELECT id, COALESCE(NULLIF(ten_ngan,''), ten, id) AS ten FROM chi_nhanh WHERE trang_thai = 'hoat_dong' ORDER BY thu_tu, id`),
    co(`SELECT id, chi_nhanh_id AS cn, ten_phong AS ten, dang_mo FROM order_phong`),
    co(`SELECT cn, che_do FROM bmbl_cn`).catch(() => []),
    co(`SELECT phong_id, tv, khach FROM bmbl_tt`).catch(() => []),
    co(`SELECT phong_id, role, cn, phong, isp, ua, lan_noi, lan_rot FROM kn_may WHERE role IN ('tv','tablet')`),
    co(`SELECT cn, phong_id, role, ${tqSum('rot', moc)}, ${tqSum('noi', moc)} FROM kn_ngay WHERE ngay >= ? AND role IN ('tv','tablet') GROUP BY phong_id, role`, moc[3]),
    co(`SELECT cn, phong_id, ${tqSum('n', moc)}, ${tqSum('xau', moc)} FROM kn_phat_ngay WHERE ngay >= ? GROUP BY phong_id`, moc[3]),
    // máy (model, RAM, Android, mạng) nằm trong lần khởi động gần nhất của từng TV, giữ 30 ngày
    co(`SELECT phong_id, MAX(t) AS t, dg FROM kn_sk WHERE ev = 'kd' AND t >= ? AND dg LIKE '%"md":%' GROUP BY phong_id`, now - 30 * 86400000)
  ]);
  const by = (ds, f) => { const m = {}; for (const x of ds) m[f(x)] = x; return m; };
  const P = by(phong, x => x.id), CD = by(cheDo, x => x.cn), L = by(lite, x => x.phong_id), R = by(rot, x => x.phong_id + '|' + x.role), F = by(phat, x => x.phong_id), K = by(kd, x => x.phong_id);
  const tb = [];
  for (const m of may) {
    if (!P[m.phong_id]) continue;                                                   // phòng đã xoá
    const r = R[m.phong_id + '|' + m.role], f = m.role === 'tv' ? F[m.phong_id] : null, g = m.role === 'tv' && K[m.phong_id] ? tqJson(K[m.phong_id].dg) : {}, nt = g.nt || {};
    const la = L[m.phong_id];
    tb.push({ cn: P[m.phong_id].cn, id: m.phong_id, ph: P[m.phong_id].ten, vai: m.role, ua: m.ua || '', isp: m.isp || '', noi: m.lan_noi || 0, rot: m.lan_rot || 0,
      on: (m.lan_noi || 0) > (m.lan_rot || 0) && now - (m.lan_noi || 0) < 14 * 86400000 || (m.role === 'tv' && la && la.tv) ? 1 : 0, mo: P[m.phong_id].dang_mo ? 1 : 0,
      soRot: tqBon(r, 'rot'), soNoi: tqBon(r, 'noi'), bai: tqBon(f, 'n'), xau: tqBon(f, 'xau'),
      may: g.md ? ((g.mf ? g.mf + ' ' : '') + g.md).slice(0, 60) : '', an: g.an || '', ram: +g.ram || 0, ramf: +g.ramf || 0, th: g.th == null ? null : +g.th, st: +g.st || 0,
      net: nt.t || '', song: nt.r == null ? null : +nt.r });
  }
  tb.sort((a, b) => a.cn < b.cn ? -1 : a.cn > b.cn ? 1 : sapPhong({ ten_phong: a.ph }, { ten_phong: b.ph }) || (a.vai < b.vai ? 1 : -1));
  const soP = {}; for (const p of phong) soP[p.cn] = (soP[p.cn] || 0) + 1;
  return { cns: cns.map(c => ({ cn: c.id, ten: c.ten, lite: (CD[c.id] || {}).che_do === 'du_phong' ? 1 : 0, phong: soP[c.id] || 0 })), tb };
}
async function tqNguon(env, now) {
  await libBang(env);
  const moc = tqMoc(now);
  const [cn, ngay, dau] = await Promise.all([
    env.DB.prepare(`SELECT cn, src, ${tqSum('n', moc)} FROM lib_dem WHERE ngay >= ? GROUP BY cn, src`).bind(moc[3]).all(),
    env.DB.prepare(`SELECT ngay, src, SUM(n) AS n FROM lib_dem WHERE ngay >= ? GROUP BY ngay, src ORDER BY ngay`).bind(moc[3]).all(),
    env.DB.prepare('SELECT MIN(ngay) AS d FROM lib_dem').first()
  ]);
  const o0 = () => ({ nas: [0, 0, 0, 0], r2: [0, 0, 0, 0], r2hd: [0, 0, 0, 0], yt: [0, 0, 0, 0], loi: [0, 0, 0, 0] }), C = {}, tong = o0(), N = {};
  for (const r of cn.results || []) { const c = C[r.cn] = C[r.cn] || o0(); if (!(r.src in tong)) continue; tqBon(r, 'n').forEach((v, i) => { c[r.src][i] += v; tong[r.src][i] += v; }); }
  for (const r of ngay.results || []) { const d = N[r.ngay] = N[r.ngay] || { ngay: r.ngay, nas: 0, r2: 0, r2hd: 0, yt: 0 }; if (['nas', 'r2', 'r2hd', 'yt'].includes(r.src)) d[r.src] += +r.n || 0; }
  return { cn: C, tong, ngay: Object.values(N), tuNgay: (dau && dau.d) || '' };
}
/* Độ phủ R2 = phần trăm LƯỢT khách bấm chọn (bảng bai_chon) mà đúng bản đó đã có file trên R2 (sổ r2f của Tải Video).
   Khác bảng "Top N" của Tải Video (đếm file có / file cần). Bài thiếu xếp theo lượt chọn 90 ngày chính là danh sách nên tải thêm. */
async function tqR2(env, now) {
  if (!env.TVDB) return { loi: 'Worker chưa nối tới dữ liệu Tải Video (binding TVDB).' };
  const moc = tqMoc(now), tv = (sql, ...b) => env.TVDB.prepare(sql).bind(...b).all().then(r => r.results || []);
  const chon = (await env.DB.prepare(`SELECT id, MAX(ten) AS ten, ${tqSum('n', moc)} FROM bai_chon WHERE ngay >= ? GROUP BY id`).bind(moc[3]).all()).results || [];
  const dau = await env.DB.prepare('SELECT MIN(ngay) AS d FROM bai_chon').first();
  const coR2 = new Set((await tv(`SELECT DISTINCT vid FROM r2f WHERE vid <> '' AND size > 0`)).map(r => r.vid));
  const mocT = TQ_KY.map(k => now - k * 86400000);
  const kho = (await tv(`SELECT COUNT(*) AS n, COUNT(DISTINCT vid) AS vid, COALESCE(SUM(size),0) AS bytes, SUM(sub = '1080') AS hd, ${mocT.map((t, i) => `SUM(up >= ${t}) AS m${TQ_KY[i]}`).join(', ')} FROM r2f`))[0] || {};
  const [viec, may, cfg, scan] = [await tv('SELECT status, SUM(n) AS n FROM stats WHERE n <> 0 GROUP BY status'), await tv('SELECT name, slots, active, last_seen FROM agents ORDER BY name'),
    await tv('SELECT kho, top, per, last_at, report FROM kho_cfg'), (await tv(`SELECT v FROM r2meta WHERE k = 'scan'`))[0]];
  const phu = TQ_KY.map(() => ({ luot: 0, co: 0, ban: 0, banCo: 0 })), thieu = [];
  for (const r of chon) {
    const n = tqBon(r, 'n'), c = coR2.has(r.id);
    n.forEach((v, i) => { if (!v) return; const p = phu[i]; p.luot += v; p.ban++; if (c) { p.co += v; p.banCo++; } });
    if (!c) thieu.push({ id: r.id, ten: r.ten || '', n });
  }
  thieu.sort((a, b) => b.n[3] - a.n[3] || b.n[2] - a.n[2]);
  const ids = JSON.stringify(thieu.map(x => x.id)), tt = {};
  for (const r of await tv(`SELECT vid FROM kho_bad WHERE vid IN (SELECT value FROM json_each(?))`, ids)) tt[r.vid] = 'hong';
  for (const r of await tv(`SELECT vid, MAX(status <> 'queued') AS chay FROM jobs WHERE status NOT IN ('done','skipped','error','cancelled') AND vid IN (SELECT value FROM json_each(?)) GROUP BY vid`, ids)) tt[r.vid] = r.chay ? 'dang' : 'cho';
  for (const r of await tv(`SELECT vid FROM kho_skip WHERE vid IN (SELECT value FROM json_each(?))`, ids)) tt[r.vid] = 'loai';
  // Độ phủ sẽ lên bao nhiêu: (1) khi hàng chờ tải xong, (2) tải thêm N bản thiếu được chọn nhiều nhất (bỏ bản hỏng và bản anh đã loại)
  const cong = (goc, ds) => goc.map((v, i) => v + ds.reduce((a, x) => a + x.n[i], 0));
  const doi = thieu.filter(x => tt[x.id] === 'cho' || tt[x.id] === 'dang'), duoc = thieu.filter(x => !tt[x.id]);
  const sauCho = { ban: doi.length, co: cong(phu.map(p => p.co), doi) };
  const them = [100, 300, 1000].filter((k, i, a) => duoc.length > (i ? a[i - 1] : 0)).map(k => ({ them: Math.min(k, duoc.length), co: cong(sauCho.co, duoc.slice(0, k)) }));
  const dem = {}; for (const v of viec) dem[v.status] = +v.n || 0;
  const xong = ['done', 'skipped', 'error', 'cancelled'], chay = Object.keys(dem).filter(k => !xong.includes(k) && k !== 'queued').reduce((a, k) => a + dem[k], 0);
  return {
    phu, thieu: thieu.slice(0, 150).map(x => Object.assign(x, { tt: tt[x.id] || '' })), soThieu: thieu.length, sauCho, them, themIds: duoc.slice(0, 1000).map(x => x.id), tuNgay: (dau && dau.d) || '',
    file: { n: +kho.n || 0, vid: +kho.vid || 0, bytes: +kho.bytes || 0, hd: +kho.hd || 0, moi: TQ_KY.map(k => +kho['m' + k] || 0) },
    hang: { cho: dem.queued || 0, chay, loi: dem.error || 0 },
    may: may.map(a => ({ ten: a.name, o: +a.slots || 0, chay: +a.active || 0, luc: +a.last_seen || 0 })),
    top: cfg.map(c => { const r = tqJson(c.report); return { kho: c.kho, luc: +c.last_at || 0, bai: +r.songs || 0, can: +r.files || 0, co: +r.have || 0, thieu: +r.missing || 0, hong: +r.bad || 0, muc: (r.tiers || []).map(t => ({ top: t.top, can: t.files, co: t.have, pct: t.pct })) }; }),
    quet: scan ? +(tqJson(scan.v).end || 0) : 0
  };
}
async function tqKho(env, now) {
  const out = [];
  for (const [k, ten] of [['VI', 'Kho Việt'], ['EN', 'Kho quốc tế']]) {               // lần lượt từng kho, từng câu: không dồn vào D1 của kho
    const x = { k: k.toLowerCase(), ten };
    const w = await webTtKho(env, k);
    if (!w || w.loi) x.webLoi = w ? w.loi : 'chưa nối kho';
    else x.web = { on: !!w.on, nghi: w.pausedUntil || 0, chuoi: w.streak || 0, loai: w.failKind || '', muc: (w.limits || {}).day || 0, ngay: (w.byDay || []).map(d => ({ d: d.day, dung: +d.used || 0, ok: +d.ok || 0, ra: +d.found || 0, chan: +d.blocked || 0, sai: +d.format || 0, trong: +d.empty || 0 })),
      gan: (w.log || []).slice(0, 12).map(l => ({ q: String(l.q || '').slice(0, 80), n: +l.n || 0, ra: +l.found || 0, t: +l.at || 0 })) };
    const s = await tqKhoGoi(env, k, '/api/kho/stats');
    if (s.loi) x.loi = s.loi;
    else x.s = { ban: s.videos || 0, bai: s.songs || 0, nguon: s.channels || 0, nguonBat: s.channelsOn || 0, chon30: s.picks30 || 0, baiMoi7: s.newSongs7 || 0, banMoi7: s.newVersions7 || 0, tim7: s.q7 || 0, hut7: s.miss7 || 0,
      cron: s.last ? s.last.at || 0 : 0, dv: s.unitsToday || 0, dvMax: s.budget || 0, tim: s.searchesToday || 0, timMax: s.searchLimit || 0, khoaHong: (s.keys || []).filter(y => y.set && y.bad).length, khoa: (s.keys || []).filter(y => y.set).length };
    out.push(x);
  }
  return { ds: out };
}
async function tqKhoGoi(env, k, p) {
  const bind = env['KHO_' + k] && typeof env['KHO_' + k].fetch === 'function' ? env['KHO_' + k] : null, pass = String(env['KHO_' + k + '_PASS'] || ''), url = String(env['KHO_' + k + '_URL'] || '').replace(/\/+$/, '');
  if ((!bind && !url) || !pass) return { loi: 'chưa nối kho (thiếu KHO_' + k + '_PASS)' };
  try {
    const init = { headers: { 'x-pass': pass, 'Origin': 'https://bmb.id.vn' }, signal: AbortSignal.timeout(12000) };
    const r = bind ? await bind.fetch('https://kho.internal' + p, init) : await fetch(url + p, init);
    return r.ok ? await r.json() : { loi: 'kho trả mã ' + r.status };
  } catch (e) { return { loi: 'kho đang bận hoặc không gọi được' }; }
}
/* ---------- Lượt tìm hụt (12/2026) ----------
   Máy khách (điện thoại QR / máy tính bảng) gửi 1 dòng khi khách tìm mà kho ra 0–2 bài, hoặc tìm xong không chọn bài nào.
   Chỉ ghi: chi nhánh + phòng (suy ra từ mã kênh phòng), chữ gõ, số bài ra, có chọn bài hay không. KHÔNG ghi IP, mã máy hay bất cứ gì về khách. Giữ 90 ngày. Lỗi ở đây không bao giờ ảnh hưởng việc phát nhạc. */
const timChuan = x => String(x || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
async function timHutGhi(env, body) {
  const [kk, loi] = await kenhKhach(env, body);
  if (loi) return loi;
  const q = s(body.q, 80).trim();
  if (q.length < 3 || /\d{7,}/.test(q)) return ok({});                       // quá ngắn, hoặc trông như số điện thoại → bỏ
  const rl = await rlTang(env, 'timhut|' + kk.id, 60000);
  if (rl.dem > 30) return ok({});                                              // 1 phòng tối đa 30 dòng / phút
  await knBang(env);
  const n = Math.max(0, Math.min(999, Math.round(+body.n) || 0)), cn = String(kk.branch || '').slice(0, 40), chon = body.chon ? 1 : 0;
  if (body.bu) {                                                               // khách chọn bài SAU khi lượt đã gửi là "không chọn" → sửa đúng lượt đó (trong 30 phút)
    const u = await env.DB.prepare('UPDATE tim_hut SET chon = 1 WHERE id = (SELECT id FROM tim_hut WHERE t >= ? AND phong_id = ? AND q = ? AND chon = 0 ORDER BY t DESC LIMIT 1)')
      .bind(Date.now() - 1800000, kk.id, q).run();
    if (u.meta && u.meta.changes) await env.DB.prepare('UPDATE tim_ngay SET chon = chon + 1 WHERE ngay = ? AND cn = ?').bind(ngayKinhDoanh(), cn).run();
    return ok({});
  }
  // máy còn trang cũ (không có v) chỉ gửi lượt hụt → không cộng vào tổng, kẻo tỉ lệ lệch
  if (+body.v >= 2) await env.DB.prepare(`INSERT INTO tim_ngay (ngay, cn, lan, ra0, it, chon) VALUES (?,?,1,?,?,?)
    ON CONFLICT(ngay, cn) DO UPDATE SET lan = lan + 1, ra0 = ra0 + excluded.ra0, it = it + excluded.it, chon = chon + excluded.chon`)
    .bind(ngayKinhDoanh(), cn, n === 0 ? 1 : 0, n === 1 || n === 2 ? 1 : 0, chon).run();
  if (n > 2 && chon) return ok({});                                            // tìm thành công: chỉ cộng số, không lưu chữ khách gõ
  const p = await env.DB.prepare('SELECT ten_phong FROM order_phong WHERE id = ?').bind(kk.id).first();
  await env.DB.prepare('INSERT INTO tim_hut (t, cn, phong_id, phong, q, qn, n, chon) VALUES (?,?,?,?,?,?,?,?)')
    .bind(Date.now(), cn, kk.id, (p && p.ten_phong) || '', q, timChuan(q), n, chon).run();
  return ok({});
}
/* ---------- Hết lượt tìm YouTube (12/2026): khách không thấy gì; admin nhận 1 tin Telegram/ngày (ngày theo giờ Thái Bình Dương, như hạn mức YouTube), ngoài giờ yên lặng ---------- */
const ngayPacific = (t = Date.now()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles' }).format(new Date(t));
async function khoHetLuotGhi(env, body) {
  const [kk, loi] = await kenhKhach(env, body);
  if (loi) return loi;
  await loiBang(env);
  const ten = await knTenCn(env);
  await env.DB.prepare(`INSERT OR IGNORE INTO loi_canhbao (khoa, luc, cho) VALUES (?, 0, ?)`).bind('luot:' + ngayPacific(), String(ten[kk.branch] || kk.branch || '').slice(0, 60)).run();
  return ok({});
}
async function canhBaoHetLuot(env, now = Date.now()) {
  if (String(env.TG_LOIPHAT || '1') === '0') return { gui: 0 };
  await loiBang(env);
  const cfg = await loiCfg(env), gioVn = new Date(now + VN_MS).getUTCHours();
  if (gioVn >= cfg.yenLang[0] || gioVn < cfg.yenLang[1]) return { gui: 0, yen: true };      // đêm: để nguyên (chờ), sáng cron gửi
  const { results } = await env.DB.prepare(`SELECT khoa, cho FROM loi_canhbao WHERE khoa LIKE 'luot:%' AND luc = 0 ORDER BY khoa`).all();
  if (!(results || []).length) return { gui: 0 };
  const hom = 'luot:' + ngayPacific(now), moi = results.filter(r => r.khoa === hom), cu = results.filter(r => r.khoa !== hom);
  const [token, chats] = await Promise.all([tgToken(env), knCbNguoiNhan(env)]);
  if (!token || !chats.length) return { gui: 0 };
  const gio = new Date(now + VN_MS).toISOString().slice(11, 16);
  const tin = '🔎 <b>Kho hết lượt tìm YouTube hôm nay</b>' + (moi[0] && moi[0].cho ? ' (phát hiện đầu tiên ở ' + escHtml(moi[0].cho) + ')' : '') + '\n'
    + 'Khách không thấy thông báo gì; vẫn chọn được bài trong kho và dán link. Hạn mức mở lại khoảng 14h–15h giờ Việt Nam. Xem: Quầy → 🎵 Kho.\n🕐 ' + gio;
  let guiDuoc = 0;
  if (moi.length) for (const c of chats) { const r = await tgGoi(token, 'sendMessage', { chat_id: c, text: tin, parse_mode: 'HTML', disable_web_page_preview: true }).catch(() => null); if (r && r.ok) guiDuoc++; }
  const dong = cu.concat(guiDuoc ? moi : []).map(r => env.DB.prepare(`UPDATE loi_canhbao SET luc = ? WHERE khoa = ?`).bind(now, r.khoa));   // ngày cũ (báo trễ): bỏ qua, chỉ đánh dấu
  if (dong.length) await env.DB.batch(dong);
  return { gui: guiDuoc };
}
/* Lối thoát tìm bài qua trang YouTube (12/2026): nhắn Telegram khi YouTube chặn (403/429) hoặc trả 200 mà không có video (3 lần liên tiếp trở lên).
   Đọc /api/kho/web/status của hai kho. Mỗi loại lỗi 1 tin, nhắc lại sau 3 giờ nếu còn lỗi; hết lỗi thì nhắn "đã ổn". Đêm 23–07 không nhắn, dồn sáng.
   Tắt chung với cảnh báo lỗi phát bằng TG_LOIPHAT="0". */
async function webTtKho(env, k) {                                                  // đọc /api/kho/web/status của một kho (VI | EN): null = chưa cấu hình, {loi} = gọi không được
  const bind = env['KHO_' + k] && typeof env['KHO_' + k].fetch === 'function' ? env['KHO_' + k] : null;
  const url = String(env['KHO_' + k + '_URL'] || '').replace(/\/+$/, ''), pass = String(env['KHO_' + k + '_PASS'] || '');
  if (!url && !bind) return null;
  if (!pass) return { loi: 'thiếu biến KHO_' + k + '_PASS' };
  try {
    const init = { headers: { 'x-pass': pass, 'Origin': 'https://bmb.id.vn' }, signal: AbortSignal.timeout(8000) };
    const r = bind ? await bind.fetch('https://kho.internal/api/kho/web/status', init) : await fetch(url + '/api/kho/web/status', init);
    if (!r.ok) return { loi: 'kho trả mã ' + r.status };
    return await r.json();
  } catch (e) { return { loi: 'không gọi được kho' }; }
}
/* Chỉ gửi cho chủ hệ thống (knCbNguoiNhan nhóm 'he'). Đêm 23–07 vẫn im lặng (anh Hưng chốt 23/12/2026), lỗi còn thì 7h sáng cron gửi. */
async function canhBaoLoiThoatWeb(env, now = Date.now()) {
  if (String(env.TG_LOIPHAT || '1') === '0' || String(env.TG_LOITHOAT || '1') === '0') return { gui: 0 };
  const cfg = await loiCfg(env), gioVn = new Date(now + VN_MS).getUTCHours();
  if (gioVn >= cfg.yenLang[0] || gioVn < cfg.yenLang[1]) return { gui: 0, yen: true };
  await loiBang(env);
  const [token, chats] = await Promise.all([tgToken(env), knCbNguoiNhan(env)]);
  if (!token || !chats.length) return { gui: 0 };
  const { results: dong } = await env.DB.prepare(`SELECT khoa, luc FROM loi_canhbao WHERE khoa LIKE 'web:%'`).all();
  const da = {}; (dong || []).forEach(r => { da[r.khoa] = +r.luc || 0; });
  const gio = new Date(now + VN_MS).toISOString().slice(11, 16), ghi = [], tin = [];
  for (const [k, nhan] of [['VI', 'Kho Việt'], ['EN', 'Kho quốc tế (EN)']]) {
    const w = await webTtKho(env, k);
    if (!w || w.loi) continue;                                                    // kho chưa cấu hình / chậm: bỏ qua lượt này
    const loi = w.streak > 0 ? w.failKind : '';
    const chan = loi === 'blocked' || w.pausedUntil > now, rong = loi === 'format' && w.streak >= 3;
    for (const [kind, bad] of [['blocked', chan], ['format', rong]]) {
      const khoa = 'web:' + k + ':' + kind, truoc = da[khoa] || 0;
      if (bad) {
        if (!truoc || now - truoc >= 3 * 3600000) {
          tin.push(kind === 'blocked'
            ? '🚫 <b>' + nhan + ': YouTube đang chặn đường tìm qua trang web</b> (mã ' + escHtml(w.last || '403/429') + ', ' + (w.streak || 1) + ' lần liên tiếp)'
              + (w.pausedUntil > now ? '\nWorker tự nghỉ tới ' + new Date(w.pausedUntil + VN_MS).toISOString().slice(11, 16) + '.' : '')
              + '\nKhách vẫn tìm bằng kho + API như cũ. Xem: kho.html → Khách tìm → YouTube. Nếu hay lặp lại nên chuyển sang APK đọc bằng mạng quán.'
            : '⚠️ <b>' + nhan + ': đọc trang YouTube trả 200 nhưng không có video</b> (' + w.streak + ' lần liên tiếp)\nCó thể YouTube đã đổi giao diện trang kết quả: cần sửa phần đọc trang (ytWebItems trong kho-worker.js, repo kho-karaoke) rồi push. Khách vẫn hát bằng bài có sẵn trong kho; tìm mới qua YouTube tạm không ra bài.');
          ghi.push([khoa, now]);
        }
      } else if (truoc) { tin.push('✅ <b>' + nhan + ': lối thoát tìm qua trang YouTube đã ổn lại</b>'); ghi.push([khoa, 0]); }
    }
  }
  if (!tin.length) return { gui: 0 };
  let guiDuoc = 0;
  const noi = '🔎 ' + tin.join('\n\n') + '\n🕐 ' + gio;
  for (const c of chats) { const r = await tgGoi(token, 'sendMessage', { chat_id: c, text: noi, parse_mode: 'HTML', disable_web_page_preview: true }).catch(() => null); if (r && r.ok) guiDuoc++; }
  if (guiDuoc) await env.DB.batch(ghi.map(g => env.DB.prepare(`INSERT INTO loi_canhbao (khoa, luc, cho) VALUES (?, ?, '') ON CONFLICT(khoa) DO UPDATE SET luc = excluded.luc`).bind(g[0], g[1])));
  return { gui: guiDuoc };
}
async function adminTimHut(env, body) {
  const [q, loi] = await knPhien(env, body);
  if (loi) return loi;
  const [w, b] = knCn(q, 'cn'), ten = await knTenCn(env);
  if (body.raw) {                                                               // dữ liệu thô để tải CSV (hiện TÊN chi nhánh)
    const { results } = await env.DB.prepare(`SELECT t, cn, phong, q, n, chon FROM tim_hut WHERE t >= ?${w} ORDER BY t DESC LIMIT 5000`).bind(q.tu, ...b).all();
    return ok({ ds: (results || []).map(r => ({ t: r.t, cn: ten[r.cn] || r.cn || '', phong: r.phong, q: r.q, n: r.n, chon: r.chon })) });
  }
  const [tong, ds, theoCn, du, dau] = await Promise.all([
    env.DB.prepare(`SELECT COUNT(*) AS lan, SUM(CASE WHEN n <= 2 THEN 1 ELSE 0 END) AS hut, SUM(CASE WHEN n > 2 AND chon = 0 THEN 1 ELSE 0 END) AS khongChon FROM tim_hut WHERE t >= ?${w}`).bind(q.tu, ...b).first(),
    env.DB.prepare(`SELECT qn, MAX(q) AS q, COUNT(*) AS lan, COUNT(DISTINCT phong_id) AS soPhong, MIN(n) AS nMin, MAX(n) AS nMax, SUM(chon) AS chon, MAX(t) AS cuoi, GROUP_CONCAT(DISTINCT cn) AS cn
      FROM tim_hut WHERE t >= ?${w} AND (n <= 2 OR chon = 0) GROUP BY qn ORDER BY COUNT(*) DESC, MAX(t) DESC LIMIT 300`).bind(q.tu, ...b).all(),
    env.DB.prepare(`SELECT cn, COUNT(*) AS lan, SUM(CASE WHEN n <= 2 THEN 1 ELSE 0 END) AS hut FROM tim_hut WHERE t >= ?${w} GROUP BY cn ORDER BY COUNT(*) DESC`).bind(q.tu, ...b).all(),
    env.DB.prepare(`SELECT COALESCE(SUM(lan),0) AS lan, COALESCE(SUM(ra0),0) AS ra0, COALESCE(SUM(it),0) AS it, COALESCE(SUM(chon),0) AS chon FROM tim_ngay WHERE ngay >= ?${w}`).bind(q.tuNgay, ...b).first(),
    env.DB.prepare('SELECT MIN(ngay) AS d FROM tim_ngay').first()
  ]);
  return ok({
    du: { lan: +du.lan || 0, ra0: +du.ra0 || 0, it: +du.it || 0, chon: +du.chon || 0, tu: (dau && dau.d) || '' },      // MỌI lượt tìm (đủ mẫu số), đếm từ ngày 'tu'
    lan: +tong.lan || 0, hut: +tong.hut || 0, khongChon: +tong.khongChon || 0,
    ds: (ds.results || []).map(r => ({ q: r.q, lan: r.lan, soPhong: r.soPhong, nMin: r.nMin, nMax: r.nMax, chon: r.chon, cuoi: r.cuoi,
      cn: String(r.cn || '').split(',').filter(Boolean).map(c => ten[c] || c) })),
    theoCn: (theoCn.results || []).map(r => ({ cn: ten[r.cn] || r.cn || '—', lan: r.lan, hut: r.hut }))
  });
}
/* Thống kê nguồn phát (chỉ ĐỌC lib_dem, không thêm gì vào TV): theo ngày, theo chi nhánh trong khoảng chọn, theo tháng (toàn bộ lịch sử) */
async function adminKnNguon(env, body) {
  const [q, loi] = await knPhien(env, body);
  if (loi) return loi;
  await libBang(env);
  const [w, b] = knCn(q, 'cn'), ten = await knTenCn(env);
  const [ng, cn, th] = await Promise.all([
    env.DB.prepare(`SELECT ngay, src, SUM(n) AS n FROM lib_dem WHERE ngay >= ?${w} GROUP BY ngay, src ORDER BY ngay DESC`).bind(q.tuNgay, ...b).all(),
    env.DB.prepare(`SELECT cn, src, SUM(n) AS n FROM lib_dem WHERE ngay >= ?${w} GROUP BY cn, src`).bind(q.tuNgay, ...b).all(),
    env.DB.prepare(`SELECT substr(ngay, 1, 7) AS thang, src, SUM(n) AS n FROM lib_dem WHERE 1 = 1${w} GROUP BY thang, src ORDER BY thang DESC LIMIT 60`).bind(...b).all()
  ]);
  const gom = (rs, khoa) => { const m = new Map(); for (const r of rs.results || []) { const k = r[khoa]; if (!m.has(k)) m.set(k, { k, nas: 0, r2: 0, yt: 0, loi: 0, nasloi: 0, r2hd: 0, nashd: 0 }); const o = m.get(k); if (r.src in o) o[r.src] += +r.n || 0; } return [...m.values()]; };
  return ok({
    ngay: gom(ng, 'ngay').map(o => ({ ngay: o.k, nas: o.nas, r2: o.r2, yt: o.yt, loi: o.loi, nasloi: o.nasloi, r2hd: o.r2hd, nashd: o.nashd })),
    cn: gom(cn, 'cn').map(o => ({ cn: ten[o.k] || o.k || '—', nas: o.nas, r2: o.r2, yt: o.yt, loi: o.loi, nasloi: o.nasloi, r2hd: o.r2hd, nashd: o.nashd })),
    thang: gom(th, 'thang').map(o => ({ thang: o.k, nas: o.nas, r2: o.r2, yt: o.yt, loi: o.loi, nasloi: o.nasloi, r2hd: o.r2hd, nashd: o.nashd }))
  });
}
async function adminKnMay(env, body) {
  const [q, loi] = await knPhien(env, body);
  if (loi) return loi;
  if (!q.cn) return fail('chua_chon_chi_nhanh', 400, 'Chọn một chi nhánh để xem thiết bị từng phòng.');
  const [phong, may, rotK, phat, noiRs, lenhRs, ipNgay, ipTen] = await Promise.all([
    env.DB.prepare('SELECT id, ten_phong, dang_mo, mo_luc FROM order_phong WHERE chi_nhanh_id = ?').bind(q.cn).all(),
    env.DB.prepare('SELECT * FROM kn_may WHERE cn = ?').bind(q.cn).all(),
    env.DB.prepare(`SELECT phong_id, role, SUM(rot) AS rot, SUM(noi) AS noi FROM kn_ngay WHERE cn = ? AND ngay >= ? AND role IN ('tv','tablet') GROUP BY phong_id, role`).bind(q.cn, q.tuNgay).all(),
    env.DB.prepare(`SELECT phong_id, dg FROM kn_sk WHERE cn = ? AND ev = 'phat' AND t >= ? ORDER BY t DESC LIMIT 3000`).bind(q.cn, q.tu).all(),
    // 12/2026: đường mạng của quán (quán có 2 nhà mạng + router chia tải → máy bị đổi đường giữa chừng là rớt)
    env.DB.prepare(`SELECT phong_id, role, ip FROM kn_sk WHERE cn = ? AND ev = 'noi' AND role IN ('tv','tablet') AND t >= ? ORDER BY t LIMIT 8000`).bind(q.cn, q.tu).all(),
    env.DB.prepare(`SELECT ip, dg FROM kn_sk WHERE cn = ? AND ev = 'lenh' AND t >= ? ORDER BY t DESC LIMIT 4000`).bind(q.cn, q.tu).all(),
    env.DB.prepare(`SELECT ip, SUM(noi) AS noi, SUM(rot) AS rot, SUM(tv) AS tv, SUM(tb) AS tb FROM kn_ip_ngay WHERE cn = ? AND ngay >= ? GROUP BY ip HAVING SUM(tv) + SUM(tb) > 0`).bind(q.cn, q.tuNgay).all(),
    env.DB.prepare(`SELECT ip, isp FROM kn_ip WHERE cn = ?`).bind(q.cn).all()
  ]);
  const doi = {}, cuoiIp = {};                     // số lần cùng 1 máy nối lại bằng IP quán KHÁC lần trước (= đổi đường mạng)
  for (const e of noiRs.results || []) {
    const k = e.phong_id + '|' + e.role;
    if (cuoiIp[k] && e.ip && cuoiIp[k] !== e.ip) doi[k] = (doi[k] || 0) + 1;
    if (e.ip) cuoiIp[k] = e.ip;
  }
  const tre = {};                                  // độ trễ lệnh (p50) theo đường mạng
  for (const e of lenhRs.results || []) { try { const d = JSON.parse(e.dg || '{}'); if (d.p50 > 0) (tre[e.ip] = tre[e.ip] || []).push(d.p50); } catch (x) {} }
  const tenIsp = {}; for (const r of ipTen.results || []) tenIsp[r.ip] = r.isp || '';
  const giua = a => { if (!a || !a.length) return null; a = a.slice().sort((x, y) => x - y); return a[a.length >> 1]; };
  const duong = (ipNgay.results || []).filter(r => (r.tv || 0) + (r.tb || 0) >= 3).sort((a, b) => b.noi - a.noi)
    .map(r => ({ ip: r.ip, isp: tenIsp[r.ip] || '', noi: r.noi || 0, rot: r.rot || 0, tv: r.tv || 0, tb: r.tb || 0, tre: giua(tre[r.ip]), treN: (tre[r.ip] || []).length }));
  const rows = (phong.results || []).sort(sapPhong);
  const ds = await Promise.all(rows.map(async r => {
    let st = {};
    try { st = await call(roomStub(env, r.id), '/status', { id: r.id, open: !!r.dang_mo, mo: r.mo_luc || 0 }); } catch (e) { st = { err: 1 }; }
    const m = role => (may.results || []).find(x => x.phong_id === r.id && x.role === role) || null;
    const k = role => (rotK.results || []).find(x => x.phong_id === r.id && x.role === role) || { rot: 0, noi: 0 };
    return { id: r.id, ten: r.ten_phong, open: !!r.dang_mo || !!st.open, tvOn: !!st.tv, tbOn: st.tablets || 0, dt: st.remotes || 0, err: !!st.err, cl: st.cl || 0, ph: st.ph || null,
      tv: m('tv'), tb: m('tablet'), tvK: k('tv'), tbK: k('tablet'), tvDoi: doi[r.id + '|tv'] || 0, tbDoi: doi[r.id + '|tablet'] || 0, phat: knPhatTk((phat.results || []).filter(x => x.phong_id === r.id)) };
  }));
  return ok({ ds, duong, now: Date.now() });
}

/* ---------- Cảnh báo Telegram khi NHIỀU PHÒNG CÙNG RỚT (chỉ tab Kết nối của quầy; không đụng app bảo trì) ----------
   Cấu hình lưu ở bảng riêng kn_cfg (khoa 'canhbao'): bat, nguong (số phòng), cuaSo (giây), imLang (phút giữa 2 cảnh báo cùng chi nhánh).
   Người nhận = tài khoản admin đang hoạt động đã kết nối Telegram (tg_chat_id) và không tạm dừng. Token bot dùng chung (cai_dat.tg_bot_token), chỉ ĐỌC.
   Tắt hẳn: đặt biến TG_KETNOI = "0". Lỗi Telegram/D1 không bao giờ ảnh hưởng kết nối phòng. */
const KN_CB_MAC_DINH = { bat: 1, nguong: 3, cuaSo: 30, imLang: 15 };
let knCbCache = null, knCbCacheLuc = 0;
async function knCbDoc(env, ep = false) {
  if (!ep && knCbCache && Date.now() - knCbCacheLuc < 60000) return knCbCache;
  const r = await env.DB.prepare(`SELECT gia_tri FROM kn_cfg WHERE khoa = 'canhbao'`).first();
  let j = {}; try { j = JSON.parse((r && r.gia_tri) || '{}'); } catch (e) {}
  const n = (v, a, b, d) => { v = +v; return Number.isFinite(v) ? Math.min(b, Math.max(a, Math.round(v))) : d; };
  const M = KN_CB_MAC_DINH;
  knCbCache = { bat: j.bat === 0 || j.bat === false ? 0 : 1, nguong: n(j.nguong, 2, 20, M.nguong), cuaSo: n(j.cuaSo, 10, 120, M.cuaSo), imLang: n(j.imLang, 5, 240, M.imLang) };
  knCbCacheLuc = Date.now();
  return knCbCache;
}
async function knCbChatChuHT(env) {
  const { results } = await env.DB.prepare(`SELECT tg_chat_id FROM tai_khoan WHERE vai_tro = 'admin' AND hoat_dong = 1 AND sieu_admin >= 2 AND tg_chat_id <> ''`).all();
  return new Set((results || []).map(r => String(r.tg_chat_id).trim()).filter(Boolean));
}
async function knCbNguoiNhan(env, nhom = 'he') {
  // Chủ hệ thống (sieu_admin >= 2) nhận mọi tin hệ thống. Admin BMB chỉ nhận khi chủ hệ thống đã bật nhóm đó (mặc định tắt).
  // Chưa có chủ hệ thống trong D1 → như cũ (mọi admin).
  const co = await coChuHT(env);
  const mo = co && nhom !== 'he' && (await adminBmbCfg(env))[nhom];
  const loc = !co || mo ? '' : ' AND sieu_admin >= 2';
  const { results } = await env.DB.prepare(
    `SELECT DISTINCT tg_chat_id FROM tai_khoan WHERE vai_tro = 'admin' AND hoat_dong = 1 AND tg_chat_id <> '' AND tg_tam_dung = 0` + loc).all();
  return [...new Set((results || []).map(r => String(r.tg_chat_id).trim()).filter(Boolean))];
}
async function knCanhBao(env, cn, t) {
  if (String(env.TG_KETNOI || '1') === '0') return;
  const cfg = await knCbDoc(env);
  if (!cfg.bat) return;
  const m = await env.DB.prepare(`SELECT COUNT(DISTINCT phong_id) AS n, GROUP_CONCAT(DISTINCT phong) AS ph, GROUP_CONCAT(DISTINCT ip) AS ip, GROUP_CONCAT(DISTINCT isp) AS isp
    FROM kn_sk WHERE cn = ? AND t >= ? AND role = 'tv' AND (ev = 'dut' OR (ev = 'cat' AND code = 4007))`).bind(cn, t - cfg.cuaSo * 1000).first();
  if (!m || m.n < cfg.nguong) return;
  const now = Date.now();
  const cl = await env.DB.prepare(`INSERT INTO kn_canhbao (cn, luc, so) VALUES (?,?,?) ON CONFLICT(cn) DO UPDATE SET luc = excluded.luc, so = excluded.so WHERE luc < ?`)
    .bind(cn, now, m.n, now - cfg.imLang * 60000).run();
  if (!cl.meta || !cl.meta.changes) return;                 // vừa cảnh báo chi nhánh này rồi → im lặng
  const [token, chats, tenCn, chatsHT] = await Promise.all([tgToken(env), knCbNguoiNhan(env, 'rotphong'), knTenCn(env), knCbChatChuHT(env)]);
  if (!token || !chats.length) return;
  const ips = String(m.ip || '').split(',').filter(Boolean), isps = String(m.isp || '').split(',').filter(Boolean);
  const gio = new Date(now + VN_MS).toISOString().slice(11, 16);
  const text = ['🚨 <b>Rớt đồng loạt — ' + escHtml(tenCn[cn] || cn) + '</b>',
    '<b>' + m.n + ' TV</b> mất kết nối trong ' + cfg.cuaSo + ' giây: ' + escHtml(String(m.ph || '').split(',').sort((a, b) => SAP_PHONG.compare(a, b)).join(', ')),
    '{IP}',
    '→ Nhiều phòng cùng lúc thường là <b>router / đường mạng của chi nhánh</b>, không phải từng TV.',
    '🕐 ' + gio + ' · xem chi tiết: Quầy → 🔌 Kết nối → Rớt đồng loạt'].filter(Boolean).join('\n');
  // Chi tiết kỹ thuật (IP, nhà mạng) chỉ gửi chủ hệ thống; admin BMB (khi được mở nhóm này) nhận bản không có dòng đó
  const dongIp = ips.length ? 'IP: ' + escHtml(ips.slice(0, 3).join(', ')) + (isps.length ? ' · ' + escHtml(isps.slice(0, 2).join(', ')) : '') : '';
  const textDay = text.replace('{IP}\n', dongIp ? dongIp + '\n' : ''), textGon = text.replace('{IP}\n', '');
  await Promise.all(chats.map(c => tgGoi(token, 'sendMessage', { chat_id: c, text: chatsHT.has(c) || !chatsHT.size ? textDay : textGon, parse_mode: 'HTML', disable_web_page_preview: true }).catch(() => {})));
}
async function adminKnCanhBao(env, body) {
  const [q, loi] = await knPhien(env, body);
  if (loi) return loi;
  await tgRiengBangSan(env);
  const [cfg, tg, bot, nn, ls, ten] = await Promise.all([
    knCbDoc(env, true),
    env.DB.prepare('SELECT tg_chat_id, tg_ten, tg_tam_dung, tg_ket_noi_luc FROM tai_khoan WHERE username = ?').bind(q.ss.u).first(),
    tgRiengBot(env), knCbNguoiNhan(env),
    env.DB.prepare('SELECT cn, luc, so FROM kn_canhbao ORDER BY luc DESC LIMIT 10').all(),
    knTenCn(env)
  ]);
  return ok({ cfg, coBot: bot.coBot, bot: bot.bot, ketNoi: !!(tg && tg.tg_chat_id && tg.tg_ket_noi_luc), ten: (tg && tg.tg_ten) || '', tamDung: !!(tg && tg.tg_tam_dung),
    soNguoiNhan: nn.length, gan: (ls.results || []).map(r => ({ cn: r.cn, ten: ten[r.cn] || r.cn, luc: r.luc, so: r.so })),
    tatHe: String(env.TG_KETNOI || '1') === '0' });
}
async function adminKnCanhBaoLuu(env, body) {
  const [q, loi] = await knPhien(env, body);
  if (loi) return loi;
  const v = { bat: body.bat ? 1 : 0, nguong: body.nguong, cuaSo: body.cuaSo, imLang: body.imLang };
  await env.DB.prepare(`INSERT INTO kn_cfg (khoa, gia_tri) VALUES ('canhbao', ?) ON CONFLICT(khoa) DO UPDATE SET gia_tri = excluded.gia_tri`).bind(JSON.stringify(v)).run();
  knCbCache = null;
  return adminKnCanhBao(env, body);
}
async function adminKnCanhBaoThu(env, body) {
  const [q, loi] = await knPhien(env, body);
  if (loi) return loi;
  const [token, tg] = await Promise.all([tgToken(env), env.DB.prepare('SELECT tg_chat_id FROM tai_khoan WHERE username = ?').bind(q.ss.u).first()]);
  if (!token) return fail('chua_co_bot', 400, 'Hệ thống chưa cài bot Telegram.');
  if (!tg || !tg.tg_chat_id) return fail('chua_ket_noi', 400, 'Tài khoản admin này chưa kết nối Telegram.');
  const r = await tgGoi(token, 'sendMessage', { chat_id: tg.tg_chat_id, parse_mode: 'HTML',
    text: '✅ <b>Thử cảnh báo kết nối</b>\nNếu thấy tin này là Telegram đã nối đúng. Khi có nhiều phòng cùng rớt, tin sẽ có dạng “🚨 Rớt đồng loạt — tên chi nhánh”.' }).catch(() => null);
  return r && r.ok ? ok({ guiDuoc: true }) : fail('gui_loi', 502, 'Telegram không nhận tin (đã chặn bot hoặc ngắt kết nối?).');
}
/* ---------- Cảnh báo Telegram khi TỈ LỆ LỖI PHÁT tăng bất thường (12/2026) ----------
   Mục đích chính: phát hiện sớm YouTube đổi gì đó (NHIỀU chi nhánh cùng tăng lỗi cùng lúc). Phụ: một chi nhánh tăng vọt.
   Chạy bằng Cron Trigger mỗi 30 phút (wrangler.toml: cron mỗi 30 phút). KHÔNG đụng TV/box: chỉ ĐỌC D1 (kn_sk ev='phat' đã có sẵn), không thêm gì vào đường ghi.
   Tỉ lệ lỗi = số bài báo lỗi trình phát (dg.err > 0) / số bài, trong cửa sổ gần đây (mặc định 120 phút) so với mức nền 7 ngày trước (kn_phat_ngay, không tính hôm nay).
   Chỉ báo khi đủ lượng bài (tránh báo nhầm lúc quán vắng). Không lặp: mỗi chi nhánh / toàn hệ thống có thời gian im lặng riêng (bảng loi_canhbao).
   Giờ yên lặng 23:00–07:00 (giờ VN): không gửi, dồn vào 1 tin buổi sáng; anh chốt 12/12: KHÔNG ngoại lệ, kể cả lỗi rất nặng.
   Cấu hình: kn_cfg khoá 'canhbao_loi' (JSON); tắt hẳn: biến TG_LOIPHAT = "0". Tin ghi TÊN chi nhánh. Lỗi Telegram/D1 không ảnh hưởng gì khác. */
const LOI_MAC_DINH = {
  bat: 1, cuaSo: 120, nenNgay: 7, nenToiThieu: 200, sanNen: 0.02,
  cn: { minBai: 25, minLoi: 5, gap: 3, cong: 0.10, im: 180 },        // chi nhánh: ≥25 bài, ≥5 lỗi, tỉ lệ ≥ 3× nền VÀ cao hơn nền ≥ 10 điểm %
  he: { minCn: 3, minBai: 100, minLoi: 15, gap: 2.5, cong: 0.08, im: 240, nang: { gap: 5, minCn: 5 } },   // hệ thống: ≥3 chi nhánh cùng vượt (hoặc cả hệ thống ≥ 2,5× nền)
  yenLang: [23, 7]
};
async function loiCfg(env) {
  const r = await env.DB.prepare(`SELECT gia_tri FROM kn_cfg WHERE khoa = 'canhbao_loi'`).first().catch(() => null);
  let j = {}; try { j = JSON.parse((r && r.gia_tri) || '{}') || {}; } catch (e) {}
  const M = LOI_MAC_DINH, mix = (a, b) => Object.assign({}, a, b || {});
  return Object.assign({}, M, j, { cn: mix(M.cn, j.cn), he: Object.assign(mix(M.he, j.he), { nang: mix(M.he.nang, (j.he || {}).nang) }) });
}
async function loiBang(env) {
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS loi_canhbao (khoa TEXT PRIMARY KEY, luc INTEGER NOT NULL DEFAULT 0, cho TEXT NOT NULL DEFAULT '')`).run();
}
const loiPt = x => (Math.round(x * 1000) / 10).toString().replace('.', ',') + '%';
/** Đo hiện tại: theo chi nhánh {n, loi, tl, nen, vuot} + toàn hệ thống + mã lỗi YouTube. Không gửi gì. */
async function loiDo(env, cfg, now = Date.now()) {
  const tu = now - cfg.cuaSo * 60000, ngayNay = ngayKinhDoanh(now), tuNen = ngayKinhDoanh(now - cfg.nenNgay * 86400000);
  const [win, ma, nen] = await Promise.all([
    env.DB.prepare(`SELECT cn, SUM(1 + COALESCE(json_extract(dg, '$.sk'), 0)) AS n, SUM(CASE WHEN COALESCE(json_extract(dg, '$.err'), 0) > 0 THEN 1 ELSE 0 END) AS loi
      FROM kn_sk WHERE ev = 'phat' AND t >= ? GROUP BY cn`).bind(tu).all(),
    env.DB.prepare(`SELECT cn, json_extract(dg, '$.err') AS ma, COUNT(*) AS so, COUNT(DISTINCT phong_id) AS ph FROM kn_sk WHERE ev = 'phat' AND t >= ? AND COALESCE(json_extract(dg, '$.err'), 0) > 0 GROUP BY cn, ma`).bind(tu).all(),
    env.DB.prepare(`SELECT cn, SUM(n) AS n, SUM(err) AS loi FROM kn_phat_ngay WHERE ngay >= ? AND ngay < ? GROUP BY cn`).bind(tuNen, ngayNay).all()
  ]);
  const nenCn = {}; let nenN = 0, nenL = 0;
  for (const r of nen.results || []) { nenCn[r.cn] = r; nenN += r.n; nenL += r.loi; }
  const tlHe = nenN >= cfg.nenToiThieu ? nenL / nenN : cfg.sanNen;
  const out = { cn: {}, he: { n: 0, loi: 0, tl: 0, nen: Math.max(cfg.sanNen, tlHe), ma: {} }, nenN };
  for (const r of win.results || []) {
    const b = nenCn[r.cn], nenTl = b && b.n >= cfg.nenToiThieu ? b.loi / b.n : tlHe, o = out.cn[r.cn || ''] = { n: r.n, loi: r.loi, tl: r.n ? r.loi / r.n : 0, nen: Math.max(cfg.sanNen, nenTl), vuot: false, ma: {} };
    const c = cfg.cn; o.vuot = o.n >= c.minBai && o.loi >= c.minLoi && o.tl >= o.nen * c.gap && o.tl - o.nen >= c.cong;
    out.he.n += r.n; out.he.loi += r.loi;
  }
  for (const r of ma.results || []) { const o = out.cn[r.cn || '']; if (o) { o.ma[r.ma] = r.so; if (+r.ma === 101 || +r.ma === 150) o.phChan = Math.max(o.phChan || 0, r.ph); } out.he.ma[r.ma] = (out.he.ma[r.ma] || 0) + r.so; }
  out.he.tl = out.he.n ? out.he.loi / out.he.n : 0;
  return out;
}
const loiMa = m => Object.entries(m).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([k, v]) => 'mã ' + k + ' ×' + v).join(', ');
/** Quyết định: trả { he: {...}|null, cn: [...] } các mục CẦN báo (chưa tính im lặng). */
function loiQuyet(cfg, d) {
  const vuot = Object.entries(d.cn).filter(([, o]) => o.vuot), H = cfg.he;
  let he = null;
  const heVuot = d.he.n >= H.minBai && d.he.loi >= H.minLoi && d.he.tl >= d.he.nen * H.gap && d.he.tl - d.he.nen >= H.cong;
  if (vuot.length >= H.minCn || (heVuot && vuot.length >= 2)) {
    he = { nang: vuot.length >= H.nang.minCn && d.he.tl >= d.he.nen * H.nang.gap, soCn: vuot.length };
  }
  return { he, cn: vuot.map(([id, o]) => id) };
}
async function loiTinHe(env, d, q, ten, gio) {
  const ds = Object.entries(d.cn).filter(([, o]) => o.vuot).sort((a, b) => b[1].tl - a[1].tl).slice(0, 8)
    .map(([id, o]) => '• ' + escHtml(ten[id] || id) + ': ' + loiPt(o.tl) + ' (' + o.loi + '/' + o.n + ' bài)');
  return ['🚨 <b>Lỗi phát tăng ĐỒNG LOẠT — ' + q.soCn + ' chi nhánh</b>' + (q.nang ? ' · <b>RẤT NẶNG</b>' : ''),
    'Cả hệ thống: <b>' + loiPt(d.he.tl) + '</b> bài lỗi (' + d.he.loi + '/' + d.he.n + ' bài trong 2 giờ qua), bình thường ~' + loiPt(d.he.nen) + '.',
    ds.join('\n'),
    d.he.ma && Object.keys(d.he.ma).length ? 'Mã lỗi YouTube: ' + loiMa(d.he.ma) : '',
    '→ Nhiều chi nhánh cùng lúc thường là <b>YouTube đổi gì đó</b> (hoặc video bị chặn nhúng), không phải do từng quán. Nên thử vài bài ở 1–2 phòng.',
    '🕐 ' + gio + ' · xem: Quầy → 🔌 Kết nối → Chất lượng phát'].filter(Boolean).join('\n');
}
/* 28/12/2026: nhiều phòng cùng lỗi 101/150 và chiếm gần hết số lỗi = YouTube chặn địa chỉ mạng của quán («xác nhận bạn không phải robot»), khác hẳn video cấm nhúng lẻ tẻ */
const loiChanMang = o => o.tl >= 0.3 && (o.phChan || 0) >= 3 && ((o.ma[101] || 0) + (o.ma[150] || 0)) >= o.loi * 0.8;
function loiTinCn(o, ten, id, gio) {
  if (loiChanMang(o)) return ['🚫 <b>YouTube đang chặn mạng — ' + escHtml(ten[id] || id) + '</b>',
    loiPt(o.tl) + ' bài lỗi (' + o.loi + '/' + o.n + ' bài trong 2 giờ qua), ' + o.phChan + ' phòng cùng bị. ' + loiMa(o.ma) + '.',
    '→ Nhiều khả năng YouTube đang đòi «xác nhận không phải robot» với địa chỉ mạng của quán, không phải do bài hát.',
    '→ Làm lúc phòng trống: tắt modem khoảng 5 phút rồi bật lại để đổi IP, hoặc chuyển TV sang đường mạng khác. Sau đó thử vài bài YouTube.',
    '🕐 ' + gio + ' · xem: Quầy → 🔌 Kết nối → Chất lượng phát'].join('\n');
  return ['⚠️ <b>Lỗi phát tăng — ' + escHtml(ten[id] || id) + '</b>',
    loiPt(o.tl) + ' bài lỗi (' + o.loi + '/' + o.n + ' bài trong 2 giờ qua), bình thường ~' + loiPt(o.nen) + '.',
    Object.keys(o.ma).length ? 'Mã lỗi YouTube: ' + loiMa(o.ma) : '',
    '→ Chỉ chi nhánh này tăng: kiểm tra mạng quán / vài phòng đang lỗi.',
    '🕐 ' + gio + ' · xem: Quầy → 🔌 Kết nối → Chất lượng phát'].filter(Boolean).join('\n');
}
/** Chạy theo Cron mỗi 30 phút. opt.kho = chỉ đo, không gửi (trả kết quả để xem). */
async function canhBaoLoi(env, opt = {}) {
  if (String(env.TG_LOIPHAT || '1') === '0') return { lyDo: 'tat' };
  const cfg = await loiCfg(env);
  if (!cfg.bat && !opt.kho) return { lyDo: 'tat' };
  const now = opt.now || Date.now(), d = await loiDo(env, cfg, now), q = loiQuyet(cfg, d);
  if (opt.kho) return { cfg, d, q };
  await loiBang(env);
  const gioVn = new Date(now + VN_MS).getUTCHours(), yen = gioVn >= cfg.yenLang[0] || gioVn < cfg.yenLang[1];
  const gio = new Date(now + VN_MS).toISOString().slice(11, 16);
  const ten = await knTenCn(env);
  const { results: dong } = await env.DB.prepare(`SELECT khoa, luc, cho FROM loi_canhbao`).all();
  const cu = {}; for (const r of dong || []) cu[r.khoa] = r;
  const imOk = (khoa, ph) => !cu[khoa] || now - cu[khoa].luc >= ph * 60000;
  const gui = [];                                           // [khoa, text, nang]
  if (q.he && imOk('he', cfg.he.im)) gui.push(['he', await loiTinHe(env, d, q.he, ten, gio), q.he.nang]);
  if (!q.he) for (const id of q.cn) if (imOk('cn:' + id, cfg.cn.im)) gui.push(['cn:' + id, loiTinCn(d.cn[id], ten, id, gio), false]);
  // Đêm: dồn lại (trừ nặng); sáng: gửi 1 tin dồn nếu còn
  const cho = [], truc = [];
  for (const g of gui) (yen ? cho : truc).push(g);
  let tin = truc.map(g => g[1]);
  if (!yen) {
    const dan = (dong || []).filter(r => r.khoa === 'cho' && r.cho);
    if (dan.length) { let c = []; try { c = JSON.parse(dan[0].cho); } catch (e) {} if (c.length) tin = ['🌅 <b>Dồn đêm qua (đã im lặng 23:00–07:00)</b>\n' + c.slice(0, 6).map(x => x.replace(/\n/g, ' ').replace(/<\/?b>/g, '')).join('\n\n')].concat(tin); }
  }
  if (!tin.length && !cho.length && !(dong || []).some(r => r.khoa === 'cho' && r.cho && !yen)) return { gui: 0 };
  const [token, chats] = await Promise.all([tgToken(env), knCbNguoiNhan(env)]);
  let guiDuoc = 0;
  if (token && chats.length) for (const t of tin) for (const c of chats) {
    const r = await tgGoi(token, 'sendMessage', { chat_id: c, text: t, parse_mode: 'HTML', disable_web_page_preview: true }).catch(() => null);
    if (r && r.ok) guiDuoc++;
  }
  const batch = [];
  if (token && chats.length && guiDuoc) for (const g of truc) batch.push(env.DB.prepare(`INSERT INTO loi_canhbao (khoa, luc, cho) VALUES (?, ?, '') ON CONFLICT(khoa) DO UPDATE SET luc = excluded.luc`).bind(g[0], now));
  if (cho.length) {                                          // dồn: ghi nhớ đã "báo" để không lặp, gộp vào danh sách chờ sáng
    let c = []; const o = (dong || []).find(r => r.khoa === 'cho'); try { c = JSON.parse((o && o.cho) || '[]'); } catch (e) {}
    c = c.concat(cho.map(g => g[1])).slice(-12);
    batch.push(env.DB.prepare(`INSERT INTO loi_canhbao (khoa, luc, cho) VALUES ('cho', ?, ?) ON CONFLICT(khoa) DO UPDATE SET luc = excluded.luc, cho = excluded.cho`).bind(now, JSON.stringify(c)));
    for (const g of cho) batch.push(env.DB.prepare(`INSERT INTO loi_canhbao (khoa, luc, cho) VALUES (?, ?, '') ON CONFLICT(khoa) DO UPDATE SET luc = excluded.luc`).bind(g[0], now));
  } else if (!yen && guiDuoc) batch.push(env.DB.prepare(`DELETE FROM loi_canhbao WHERE khoa = 'cho'`));
  if (batch.length) await env.DB.batch(batch);
  return { gui: guiDuoc, cho: cho.length };
}
async function adminKnLoiXem(env, body) {            // admin: xem số đo hiện tại + ngưỡng đang dùng (không gửi tin) → để chỉnh ngưỡng
  const [q, loi] = await knPhien(env, body);
  if (loi) return loi;
  const r = await canhBaoLoi(env, { kho: true }), ten = await knTenCn(env);
  const cn = Object.entries(r.d.cn).map(([id, o]) => ({ cn: id, ten: ten[id] || id, n: o.n, loi: o.loi, tl: o.tl, nen: o.nen, vuot: o.vuot, ma: o.ma })).sort((a, b) => b.tl - a.tl);
  return ok({ cfg: r.cfg, he: r.d.he, cn, baoHe: !!r.q.he });
}
async function adminKnTgMa(env, body) {
  const [q, loi] = await knPhien(env, body);
  if (loi) return loi;
  await tgRiengBangSan(env);
  const b = await tgRiengBot(env);
  if (!b.bot) return fail('chua_co_bot', 400, 'Hệ thống chưa cài bot Telegram.');
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  const ma = [...crypto.getRandomValues(new Uint8Array(20))].map(x => A[x % A.length]).join('');
  const now = Date.now();
  await env.DB.batch([
    env.DB.prepare('DELETE FROM tg_ma_ket_noi WHERE het_han < ?').bind(now),
    env.DB.prepare('INSERT INTO tg_ma_ket_noi (ma, username, het_han) VALUES (?,?,?)').bind(ma, q.ss.u, now + 15 * 60000)
  ]);
  return ok({ link: 'https://t.me/' + b.bot + '?start=' + ma });
}
/* ---------- Xu hướng chất lượng từng phòng theo tuần (tuần = thứ Hai → Chủ nhật, tính theo ngày kinh doanh) ---------- */
const thuHai = ng => { const d = new Date(ng + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)); return d.toISOString().slice(0, 10); };
const congNgay = (ng, n) => { const d = new Date(ng + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
async function adminKnXuHuong(env, body) {
  const [q, loi] = await knPhien(env, body);
  if (loi) return loi;
  const soTuan = [4, 8, 12, 24].includes(+body.tuan) ? +body.tuan : 8, homNay = ngayKinhDoanh();
  const tuanNay = thuHai(homNay), tuan = []; for (let i = soTuan - 1; i >= 0; i--) tuan.push(congNgay(tuanNay, -7 * i));
  const [w, b] = knCn(q, 'cn');
  const [rs, dau, ten] = await Promise.all([
    env.DB.prepare(`SELECT date(ngay, '-6 days', 'weekday 1') AS w, cn, phong_id, MAX(phong) AS phong, role, SUM(noi) AS noi, SUM(rot) AS rot
      FROM kn_ngay WHERE ngay >= ? AND role IN ('tv','tablet')${w} GROUP BY w, phong_id, role`).bind(tuan[0], ...b).all(),
    env.DB.prepare('SELECT MIN(ngay) AS n FROM kn_ngay').first(), knTenCn(env)
  ]);
  const dauNgay = (dau && dau.n) || homNay;
  const soNgay = wk => Math.max(1, Math.round((Date.parse(( congNgay(wk, 6) < homNay ? congNgay(wk, 6) : homNay) + 'T00:00:00Z') - Date.parse((wk > dauNgay ? wk : dauNgay) + 'T00:00:00Z')) / 86400000) + 1);
  const ngayTuan = tuan.map(soNgay), idx = {}; tuan.forEach((x, i) => { idx[x] = i; });
  const phong = {}, tong = tuan.map(() => ({ tv: 0, tablet: 0, noi: 0 }));
  for (const r of rs.results || []) {
    const i = idx[r.w]; if (i == null) continue;
    const k = r.phong_id + '|' + r.role;
    const o = phong[k] = phong[k] || { cn: r.cn, cnTen: ten[r.cn] || r.cn, phong_id: r.phong_id, phong: r.phong, role: r.role, rot: tuan.map(() => 0), noi: tuan.map(() => 0) };
    o.rot[i] = r.rot; o.noi[i] = r.noi; o.phong = r.phong || o.phong;
    tong[i][r.role] += r.rot; tong[i].noi += r.noi;
  }
  const ds = [];
  let on = 0;
  for (const o of Object.values(phong)) {
    const rate = o.rot.map((x, i) => x / ngayTuan[i]), n = rate.length, nay = rate[n - 1];
    const truoc = rate.slice(Math.max(0, n - 4), n - 1).filter((_, i, a) => true);
    const tb = truoc.length ? truoc.reduce((a, c) => a + c, 0) / truoc.length : 0;
    const tongRot = o.rot.reduce((a, c) => a + c, 0);
    if (!tongRot) continue;
    let xu = 'on';
    if (nay >= .5 && o.rot[n - 1] >= 3 && nay >= 2 * tb) xu = 'xau';
    else if (tb >= .5 && nay <= .5 * tb) xu = 'tot';
    else if (tb >= .5 && nay >= .5) xu = 'keo';
    if (xu === 'on') on++;
    ds.push(Object.assign(o, { xu, nay: +nay.toFixed(2), tb: +tb.toFixed(2), tongRot }));
  }
  const ut = { xau: 0, keo: 1, tot: 2, on: 3 };
  ds.sort((a, c) => (a.role === 'tv' ? 0 : 1) - (c.role === 'tv' ? 0 : 1) || ut[a.xu] - ut[c.xu] || c.nay - a.nay || c.tongRot - a.tongRot);
  return ok({ tuan, ngayTuan, tong, ds: ds.slice(0, 80), tongPhong: ds.length, dauNgay, now: Date.now() });
}
// ---------- quay.tv: phòng + TV / máy tính bảng / điện thoại đang nối + QR khách của lượt đang mở ----------
async function quayTv(env, body) {
  const [ss, loi] = await canPhien(env, body);
  if (loi) return loi;
  const [phongRs, cn] = await Promise.all([
    env.DB.prepare('SELECT id, ten_phong, dang_mo, mo_luc FROM order_phong WHERE chi_nhanh_id = ?').bind(ss.b).all(),
    env.DB.prepare('SELECT link_maps FROM chi_nhanh WHERE id = ?').bind(ss.b).first()
  ]);
  const rows = phongRs.results.sort(sapPhong);
  const rooms = await Promise.all(rows.map(async r => {
    // Một phòng lỗi (Durable Object bận/khởi động lại) thì phòng đó hiện như chưa có TV — KHÔNG làm hỏng cả bảng 23+ phòng
    let st = {};
    try { st = await call(roomStub(env, r.id), '/status', { id: r.id, open: !!r.dang_mo, mo: r.mo_luc || 0 }); } catch (e) { console.error('quayTv status', r.id, e); st = { err: 1 }; }
    const x = { roomId: r.id, roomName: r.ten_phong, open: !!r.dang_mo, since: r.mo_luc || 0,
      tv: !!st.tv, tablets: st.tablets || 0, remotes: st.remotes || 0, offNet: st.offNet || 0, ph: st.ph || null, hg: st.hg || null };
    if (st.open) x.tokQr = await mkToken(env, r.id, 'qr', st.genQ);
    if (ss.r === 'admin') x.tokTv = await mkToken(env, r.id, 'tv', st.genT);
    return x;
  }));
  const lm = String((cn && cn.link_maps) || '').trim();
  return ok({ rooms, reviewUrl: /^https?:\/\//i.test(lm) ? lm : '', net: env.NET_CHECK || 'off', hgOn: await hgOn(env, ss.b), now: Date.now() });
}
// ---------- Mạng của chi nhánh ----------
// Chi nhánh có thể có 2 đường mạng (router cân bằng tải) và IP công cộng đổi khi modem tắt, nên KHÔNG so cứng với 1 IP.
// Worker tự học các IP của chi nhánh (TV đã gán nối vào, hoặc nhân viên xác nhận gán), mỗi IP nhớ 45 ngày.
const mangHoc = (env, branch, ip) => branch && ip ? callR(regStub(env), '/net/learn', { branch, ip: netKey(ip) }).catch(() => null) : null;
async function mangCo(env, branch, ip) {
  if (!branch || !ip) return { has: false, known: 0 };
  const r = await callR(regStub(env), '/net/has', { branch, ip: netKey(ip) }).catch(() => null);
  return r && r.data ? r.data : { has: false, known: 0 };
}
// TV chờ gán có cùng mạng chi nhánh không: cùng IP với quầy đang dùng, hoặc IP đã học của chi nhánh
async function tvCungMang(env, ss, code, ip) {
  const pk = await callR(regStub(env), '/tvpair/peek', { code, ip });
  if (pk.status !== 200) return { err: fail('bad_code', pk.status, pk.data.error) };
  const tvIp = String(pk.data.ip || ''), kind = pk.data.kind === 'tb' ? 'tb' : 'tv';
  if ((env.TV_NET || 'on') === 'off' || !tvIp) return { same: true, tvIp, kind };      // tắt kiểm / mã cũ chưa ghi IP: không chặn
  if (tvIp === netKey(ip)) return { same: true, tvIp, kind };
  const m = await mangCo(env, ss.b, tvIp);
  return { same: m.has, tvIp, kind };
}
const MSG_KHAC_MANG = 'TV này đang ở mạng chưa từng thấy của chi nhánh. Có thể do chi nhánh có 2 đường mạng hoặc nhà mạng vừa đổi IP — hoặc đây là TV của chi nhánh khác. Chỉ gán nếu chắc chắn TV đang ở chi nhánh này.';
async function quayTvCheck(env, body, ip) {
  const [ss, loi] = await canPhien(env, body);
  if (loi) return loi;
  const code = String(body.code || '').replace(/\D/g, '');
  if (code.length !== 6) return fail('bad_code', 400, 'Mã trên TV gồm 6 chữ số.');
  const r = await tvCungMang(env, ss, code, ip);
  if (r.err) return r.err;
  return ok({ same: r.same, canForce: true, kind: r.kind });
}
// ---------- quay.ganTv {roomId, code}: gán TV đang hiện mã 6 số vào phòng (TV cũ của phòng bị đẩy về màn gán) ----------
async function quayGanTv(env, body, ip) {
  const [ss, loi] = await canPhien(env, body);
  if (loi) return loi;
  const [p, loi2] = await phongCuaChiNhanh(env, ss, s(body.roomId, 60));
  if (loi2) return loi2;
  const code = String(body.code || '').replace(/\D/g, '');
  if (code.length !== 6) return fail('bad_code', 400, 'Mã trên TV gồm 6 chữ số.');
  const net = await tvCungMang(env, ss, code, ip);
  if (net.err) return net.err;
  const tb = net.kind === 'tb';                                         // mã 6 số do máy tính bảng xin (lần đầu / bị thu hồi)
  if (!net.same && body.force !== true) return fail('khac_mang', 403, tb ? MSG_KHAC_MANG.replace(/TV/g, 'Máy tính bảng') : MSG_KHAC_MANG, { canForce: true, kind: net.kind });
  const { gen } = await call(roomStub(env, p.id), '/rotate', { id: p.id, kind: net.kind });   // máy cũ của phòng (TV / máy tính bảng) bị đẩy ra
  const tok = await mkToken(env, p.id, net.kind, gen);
  const dv = tb ? await mkDev(env, p.chi_nhanh_id) : '';
  const st = await callR(regStub(env), '/tvpair/set', { code, tok, id: p.id, name: p.ten_phong, dv });
  if (st.status !== 200) return fail('bad_code', st.status, st.data.error);
  await mangHoc(env, ss.b, net.tvIp);                                  // máy đã gán: nhớ IP này là của chi nhánh
  await env.DB.prepare('INSERT INTO nhat_ky (luc, loai, noi_dung) VALUES (?,?,?)').bind(Date.now(), tb ? 'MTB_GAN' : 'TV_GAN', ss.u + ' @' + ss.b + ': ' + p.ten_phong + (net.same ? '' : ' (xác nhận dù khác mạng)')).run();
  return ok({ roomName: p.ten_phong, kind: net.kind });
}
// ---------- quay.doiQr {roomId}: QR khách mới ngay giữa lượt (điện thoại đang nối bị ngắt) ----------
async function quayDoiQr(env, body) {
  const [ss, loi] = await canPhien(env, body);
  if (loi) return loi;
  const [p, loi2] = await phongCuaChiNhanh(env, ss, s(body.roomId, 60));
  if (loi2) return loi2;
  await call(roomStub(env, p.id), '/rotate', { id: p.id, kind: 'qr' });
  return ok({});
}
// ---------- quay.goTv {roomId}: gỡ TV khỏi phòng (đổi TV sang phòng khác). Mã TV cũ hết hiệu lực → TV tự quay về màn hình mã 6 số ----------
async function quayGoTv(env, body) {
  const [ss, loi] = await canPhien(env, body);
  if (loi) return loi;
  const [p, loi2] = await phongCuaChiNhanh(env, ss, s(body.roomId, 60));
  if (loi2) return loi2;
  await call(roomStub(env, p.id), '/rotate', { id: p.id, kind: 'tv' });
  await env.DB.prepare('INSERT INTO nhat_ky (luc, loai, noi_dung) VALUES (?,?,?)').bind(Date.now(), 'TV_GO', ss.u + ' @' + ss.b + ': ' + p.ten_phong).run();
  return ok({});
}
// ---------- quay.goMtb {roomId}: gỡ máy tính bảng của phòng (quản lý / admin) ----------
async function quayGoMtb(env, body) {
  const [ss, loi] = await canPhien(env, body, 'quanLy');
  if (loi) return loi;
  const [p, loi2] = await phongCuaChiNhanh(env, ss, s(body.roomId, 60));
  if (loi2) return loi2;
  await call(roomStub(env, p.id), '/rotate', { id: p.id, kind: 'tb' });
  return ok({});
}
// ---------- quay.taiLaiMtb {roomId}: nhân viên bấm ở quầy khi máy chọn bài của phòng bị đơ / hiện sai — trang máy chọn bài tự tải lại ----------
async function quayTaiLaiMtb(env, body) {
  const [ss, loi] = await canPhien(env, body);
  if (loi) return loi;
  const [p, loi2] = await phongCuaChiNhanh(env, ss, s(body.roomId, 60));
  if (loi2) return loi2;
  const r = await call(roomStub(env, p.id), '/tbreload', { id: p.id });
  return ok({ n: r.n || 0 });
}
/* ---------- Mã PIN menu nhân viên của máy chọn bài màn lớn (APK 3.4), 12/2026 ----------
   Quản lý đặt cho CHÍNH chi nhánh của mình (admin: chi nhánh đang chọn). Chưa đặt thì dùng mã mặc định 2024 (KPIN_MAC_DINH). Chỉ lưu băm sha256('bmbk|<chi nhánh>|<mã>') trong order_meta 'kpin'
   ({<chi nhánh>: {h, at, by}}). Máy chọn bài nhận "<chi nhánh>:<băm>" trong tin 'room' (riêng vai trò tablet) rồi app giữ trong máy,
   nên mất mạng vẫn kiểm được mã (để nhân viên còn vào Cài đặt Wi-Fi). Mã là rào chắn khách bấm nhầm, không phải mật khẩu quản trị. */
const KPIN_RE = /^\d{4,8}$/;
let kpinCache = { v: null, at: 0 };
async function kpinCfg(env) {
  if (kpinCache.v && Date.now() - kpinCache.at < 20000) return kpinCache.v;
  let v = {};
  try { const r = await env.DB.prepare(`SELECT v FROM order_meta WHERE k = 'kpin'`).first(); if (r && r.v) v = JSON.parse(r.v); } catch (e) { /* chưa có bảng → chưa đặt */ }
  if (!v || typeof v !== 'object' || Array.isArray(v)) v = {};
  kpinCache = { v, at: Date.now() };
  return v;
}
const KPIN_MAC_DINH = '2024';       // 08/12/2026: chi nhánh chưa đổi mã thì dùng mã mặc định này (anh Hưng chốt); quản lý vẫn đổi được ở quầy
async function kpinTb(env, cn) {
  if (!cn || !/^[A-Za-z0-9_.-]{1,40}$/.test(cn)) return '';
  const x = (await kpinCfg(env))[cn];
  return x && /^[0-9a-f]{64}$/.test(x.h || '') ? cn + ':' + x.h : cn + ':' + await sha256Hex('bmbk|' + cn + '|' + KPIN_MAC_DINH);
}
async function quayKpin(env, body) {
  const [ss, loi] = await canPhien(env, body, 'quanLy');
  if (loi) return loi;
  kpinCache.at = 0;
  const cfg = await kpinCfg(env), cn = ss.b;
  if (body.pin === undefined && !body.xoa) { const x = cfg[cn]; return ok({ co: !!(x && x.h), macDinh: !(x && x.h) ? KPIN_MAC_DINH : '', at: x ? x.at || 0 : 0, by: x ? x.by || '' : '' }); }
  if (body.xoa) delete cfg[cn];
  else {
    const pin = String(body.pin || '').trim();
    if (!KPIN_RE.test(pin)) return fail('bad_pin', 400, 'Mã PIN gồm 4 đến 8 chữ số.');
    cfg[cn] = { h: await sha256Hex('bmbk|' + cn + '|' + pin), at: Date.now(), by: ss.u };
  }
  await pushBangSan(env);
  await env.DB.prepare(`INSERT INTO order_meta (k, v) VALUES ('kpin', ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v`).bind(JSON.stringify(cfg)).run();
  kpinCache = { v: cfg, at: Date.now() };
  // Gửi ngay xuống các máy chọn bài đang nối của chi nhánh (máy đang tắt sẽ nhận khi nối lại)
  let n = 0;
  const { results } = await env.DB.prepare('SELECT id FROM order_phong WHERE chi_nhanh_id = ?').bind(cn).all();
  for (const p of results || []) { try { const r = await call(roomStub(env, p.id), '/kp', { id: p.id }); n += r.n || 0; } catch (e) {} }
  return ok({ co: !!cfg[cn], may: n });
}
// ---------- quay.thuHoiMtb: thu hồi MỌI máy tính bảng của chi nhánh (mất máy, nghi bị lộ): gỡ khỏi mọi phòng + quyền tự quét QR hết hiệu lực ----------
async function quayThuHoiMtb(env, body) {
  const [ss, loi] = await canPhien(env, body, 'quanLy');
  if (loi) return loi;
  await devGen(env, ss.b, true);
  const { results } = await env.DB.prepare('SELECT id FROM order_phong WHERE chi_nhanh_id = ?').bind(ss.b).all();
  for (const p of results || []) await call(roomStub(env, p.id), '/rotate', { id: p.id, kind: 'tb' });
  await env.DB.prepare('INSERT INTO nhat_ky (luc, loai, noi_dung) VALUES (?,?,?)').bind(Date.now(), 'MTB_THU_HOI', ss.u + ' @' + ss.b + ': ' + (results || []).length + ' phòng').run();
  return ok({ rooms: (results || []).length });
}


const PHONG_SQL = `SELECT p.id, p.chi_nhanh_id, p.ten_phong, p.dang_mo, p.mo_luc, COALESCE(NULLIF(c.ten_ngan,''), c.ten, '') AS ten_cn
  FROM order_phong p LEFT JOIN chi_nhanh c ON c.id = p.chi_nhanh_id`;

/* ============================================================
   BMBPlayer Lite (12/2026) — chi nhánh DỰ PHÒNG (đang chạy karaBox): không Quầy, không gọi món.
   - Chế độ từng chi nhánh: bảng bmbl_cn (che_do 'chinh' | 'du_phong'; không có dòng = chính). Tây Hòa giữ chính.
   - TV kích hoạt bằng MÃ 8 SỐ CỦA PHÒNG (7 số ngẫu nhiên + 1 số kiểm Luhn), bảng bmbl_ma: nhập trên TV (/api/lite/kh)
     hoặc điện thoại quét QR trên TV mở kh.html (/api/lite/ghep, dùng lại mã ghép 6 số của TV). 1 mã = 1 TV đang dùng
     (TV mới nhập cùng mã thì TV cũ ra màn kích hoạt). Admin đổi mã thì TV đang dùng cũng ra.
   - Phòng luôn "mở"; LƯỢT KHÁCH do Room tự đổi (QR mới, điện thoại cũ ra, hàng chờ xoá) khi: TV nối lại sau khi vắng quá
     tvve phút (cúp CB), phòng im quá im phút (không phát, không ai bấm), admin bấm "Lượt mới".
   - Vé điện thoại: phien phút từ lúc quét; hết thì quét lại QR. QR trên TV mang chữ ký "đã thấy QR" (qn) đổi 5 phút/lần:
     máy mới / máy hết vé phải có qn còn hạn (≤15 phút) → phải nhìn thấy TV mới vào được. Không khoá theo IP (cho dùng 3G/4G).
   - Tối đa `may` máy / phòng (điện thoại + máy tính bảng quét QR); máy mới vào khi đủ thì đẩy máy im lâu nhất (mã 4009).
   - Bảng bmbl_tt: tình trạng từng phòng (TV đang nối, khách, lượt) cho màn 🛡️ BMBPlayer Lite của admin; bmbl_bao chống
     Telegram lặp (báo admin khi một chi nhánh dự phòng BẮT ĐẦU có khách — dấu hiệu karaBox ở đó đang lỗi). TG_LITE=0 tắt.
   Cài đặt toàn chuỗi: order_meta 'lite_cfg' {phien, im, tvve, may} — admin sửa ở quầy, không sửa code.
   ============================================================ */
const LITE_CFG0 = { phien: 180, im: 20, tvve: 3, may: 3 };
const LITE_QN_MS = 5 * 60000, LITE_QN_SONG = 3;          // chữ ký QR đổi 5 phút/lần, nhận 3 khung gần nhất (≤ 15 phút)
const LITE_BAO_MS = 3 * 3600000;                          // Telegram "chi nhánh bắt đầu dùng Lite": tối đa 1 lần / 3 giờ / chi nhánh
const LITE_LINK = 'https://bmb.id.vn/kh.html';
const litePhut = env => Math.max(200, +env.LITE_PHUT_MS || 60000);   // độ dài 1 "phút" của Lite (chỉ bộ thử đặt nhỏ lại; production = 60000)
const liteTickMs = env => 2 * litePhut(env);              // phòng Lite có khách: alarm xem vé / phòng im 2 phút/lần
function liteCfgSach(o){
  o = o || {};
  const n = (x, a, b, d) => { x = Math.round(+x); return Number.isFinite(x) ? Math.max(a, Math.min(b, x)) : d; };
  return { phien: n(o.phien, 30, 720, LITE_CFG0.phien), im: n(o.im, 5, 240, LITE_CFG0.im), tvve: n(o.tvve, 1, 60, LITE_CFG0.tvve), may: n(o.may, 1, 6, LITE_CFG0.may) };
}
let liteBangOk = false;
async function liteBang(env){
  if(liteBangOk) return;
  await env.DB.batch([
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS bmbl_cn (cn TEXT PRIMARY KEY, che_do TEXT NOT NULL DEFAULT 'chinh', luc INTEGER NOT NULL DEFAULT 0, boi TEXT NOT NULL DEFAULT '')`),
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS bmbl_ma (phong_id TEXT PRIMARY KEY, cn TEXT NOT NULL, ma TEXT NOT NULL UNIQUE, tao INTEGER NOT NULL, doi INTEGER NOT NULL DEFAULT 0,
      kh_luc INTEGER NOT NULL DEFAULT 0, kh_dev TEXT NOT NULL DEFAULT '', kh_may TEXT NOT NULL DEFAULT '', kh_ip TEXT NOT NULL DEFAULT '', kh_cach TEXT NOT NULL DEFAULT '')`),
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS bmbl_tt (phong_id TEXT PRIMARY KEY, cn TEXT NOT NULL DEFAULT '', tv INTEGER NOT NULL DEFAULT 0, tv_luc INTEGER NOT NULL DEFAULT 0,
      khach INTEGER NOT NULL DEFAULT 0, khach_luc INTEGER NOT NULL DEFAULT 0, luot_luc INTEGER NOT NULL DEFAULT 0, app TEXT NOT NULL DEFAULT '')`),
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS bmbl_bao (cn TEXT PRIMARY KEY, luc INTEGER NOT NULL DEFAULT 0)`)
  ]);
  liteBangOk = true;
}
let liteCfgCache = { v: null, at: 0 };
async function liteCfg(env){
  if(liteCfgCache.v && Date.now() - liteCfgCache.at < 30000) return liteCfgCache.v;
  let v = Object.assign({}, LITE_CFG0);
  try{ const r = await env.DB.prepare(`SELECT v FROM order_meta WHERE k = 'lite_cfg'`).first(); if(r && r.v) v = liteCfgSach(JSON.parse(r.v)); }catch(e){ /* chưa có = mặc định */ }
  liteCfgCache = { v, at: Date.now() };
  return v;
}
/* Chi nhánh có đang ở chế độ dự phòng không (gọi món dùng; Room đọc thẳng D1 trong syncDb). Bộ nhớ đệm 30 giây. */
let liteCnCache = { m: null, at: 0 };
/* 22/12: danh sách chi nhánh dự phòng {cn: 1} (Quầy hiện nhãn Lite / Full cạnh tên chi nhánh) */
async function liteMap(env){ await liteLa(env, '_'); return liteCnCache.m || {}; }
async function liteLa(env, cn){
  if(!cn || !env.DB) return false;
  if(!liteCnCache.m || Date.now() - liteCnCache.at > 30000){
    const m = {};
    try{ const { results } = await env.DB.prepare(`SELECT cn FROM bmbl_cn WHERE che_do = 'du_phong'`).all(); for(const r of results || []) m[r.cn] = 1; }
    catch(e){ if(liteCnCache.m) return !!liteCnCache.m[cn]; }   // chưa có bảng = không chi nhánh nào dự phòng
    liteCnCache = { m, at: Date.now() };
  }
  return !!liteCnCache.m[cn];
}
/* Mã kích hoạt: 8 chữ số, số cuối là số kiểm Luhn → gõ sai 1 số (hoặc đảo 2 số kề nhau) là báo ngay, không tốn lượt thử */
function luhnSo(s){ let sum = 0; for(let i = 0; i < s.length; i++){ let d = +s[s.length - 1 - i]; if(i % 2 === 0){ d *= 2; if(d > 9) d -= 9; } sum += d; } return String((10 - sum % 10) % 10); }
const liteMaOk = m => /^\d{8}$/.test(m) && luhnSo(m.slice(0, 7)) === m[7];
const liteMaMoi = () => { const s = String(1000000 + crypto.getRandomValues(new Uint32Array(1))[0] % 9000000); return s + luhnSo(s); };
const liteMaHien = m => /^\d{8}$/.test(m || '') ? m.slice(0, 4) + ' ' + m.slice(4) : '';
/* Chữ ký "đã thấy QR" in kèm QR khách trên TV: <khung 5 phút>.<chữ ký> */
async function liteQn(env, rid, genQ, k){ k = k == null ? Math.floor(Date.now() / LITE_QN_MS) : k; return k + '.' + (await hmac(env.SECRET, 'qn|' + rid + '|' + genQ + '|' + k)).slice(0, 12); }
async function liteQnOk(env, rid, genQ, qn){
  const m = /^(\d{1,12})\.([\w-]{12})$/.exec(String(qn || '')); if(!m) return false;
  const k = +m[1], now = Math.floor(Date.now() / LITE_QN_MS);
  if(k > now || now - k >= LITE_QN_SONG) return false;
  return same(m[2], (await hmac(env.SECRET, 'qn|' + rid + '|' + genQ + '|' + k)).slice(0, 12));
}
/* Báo Telegram admin: chi nhánh dự phòng vừa có khách (lần đầu sau ≥ 3 giờ yên) */
async function liteBaoDung(env, cn, phong){
  if(String(env.TG_LITE || '1') === '0' || !cn) return;
  await liteBang(env);
  const now = Date.now();
  const cl = await env.DB.prepare(`INSERT INTO bmbl_bao (cn, luc) VALUES (?,?) ON CONFLICT(cn) DO UPDATE SET luc = excluded.luc WHERE luc < ?`).bind(cn, now, now - LITE_BAO_MS).run();
  if(!cl.meta || !cl.meta.changes) return;
  const [token, chats, tenCn] = await Promise.all([tgToken(env), knCbNguoiNhan(env), knTenCn(env)]);
  if(!token || !chats.length) return;
  const gio = new Date(now + VN_MS).toISOString().slice(11, 16);
  const text = ['🛡️ <b>' + escHtml(tenCn[cn] || cn) + ' đang dùng BMBPlayer Lite</b>',
    'Phòng ' + escHtml(phong || '?') + ' vừa có khách quét QR lúc ' + gio + '.',
    '→ Có thể karaBox ở chi nhánh này đang gặp sự cố. Xem: Quầy → 🔌 Kết nối → 🛡️ BMBPlayer Lite.'].join('\n');
  await Promise.all(chats.map(c => tgGoi(token, 'sendMessage', { chat_id: c, text, parse_mode: 'HTML', disable_web_page_preview: true }).catch(() => {})));
}
/* Kích hoạt TV bằng mã phòng. cach 'tv' = gõ trên TV (trả mã TV ngay); 'dt' = điện thoại nhập kèm mã ghép 6 số đang hiện trên TV. */
async function liteKichHoat(env, ip, body, cach){
  if(!env.DB) return [503, { error: 'Máy chủ chưa sẵn sàng.' }];
  await liteBang(env);
  const rl = await callR(regStub(env), '/lite/rl', { ip: netKey(ip) });
  if(rl.status === 429) return [429, { error: 'Nhập mã quá nhiều lần. Đợi 10 phút rồi thử lại.' }];
  const ma = String(body.ma || '').replace(/\D/g, '');
  if(!liteMaOk(ma)) return [400, { error: ma.length === 8 ? 'Mã kích hoạt không đúng (sai một chữ số?). Xem lại mã của phòng trong file Excel.' : 'Mã kích hoạt gồm 8 chữ số.' }];
  const row = await env.DB.prepare(`SELECT m.phong_id, m.cn, p.ten_phong, COALESCE(NULLIF(c.ten_ngan,''), c.ten, m.cn) AS ten_cn
    FROM bmbl_ma m JOIN order_phong p ON p.id = m.phong_id LEFT JOIN chi_nhanh c ON c.id = m.cn WHERE m.ma = ?`).bind(ma).first();
  if(!row) return [404, { error: 'Không có phòng nào dùng mã này (mã đã đổi?). Hỏi kỹ thuật mã mới của phòng.' }];
  let tvIp = ip, g = '';
  if(cach === 'dt'){
    g = String(body.g || '').replace(/\D/g, '');
    if(g.length !== 6) return [400, { error: 'Nhập mã 6 số đang hiện trên TV.' }];
    const pk = await callR(regStub(env), '/tvpair/peek', { code: g, ip });
    if(pk.status !== 200) return [pk.status, { error: pk.data.error || 'Mã trên TV không đúng.' }];
    if(pk.data.kind === 'tb') return [400, { error: 'Mã này của máy tính bảng. Máy tính bảng: cài BMBPlayer Lite rồi nhập mã 8 số của phòng ngay trên máy.' }];
    tvIp = pk.data.ip || '';
  }
  /* 22/12/2026 Lite 1.2: máy tính bảng cài Lite nhập CÙNG mã 8 số của phòng → chỉ gán máy tính bảng (TV của phòng không bị đẩy ra), kèm quyền thiết bị
     của chi nhánh để về sau bấm ô PHÒNG → quét QR trên TV phòng khác là đổi phòng (/api/tablet/claim), không phải nhập mã lại. Mỗi phòng 1 máy tính bảng. */
  if(cach === 'tv' && body.loai === 'tb'){
    const { gen: gb } = await call(roomStub(env, row.phong_id), '/rotate', { id: row.phong_id, kind: 'tb' });
    const tokB = await mkToken(env, row.phong_id, 'tb', gb), dv = await mkDev(env, row.cn);
    if(ip) await mangHoc(env, row.cn, ip);
    await env.DB.prepare('INSERT INTO nhat_ky (luc, loai, noi_dung) VALUES (?,?,?)').bind(Date.now(), 'LITE_KH', 'máy tính bảng @' + row.cn + ': ' + row.ten_phong).run().catch(() => {});
    return [200, { ok: true, id: row.phong_id, name: row.ten_phong, bname: row.ten_cn, tok: tokB, dv }];
  }
  const { gen } = await call(roomStub(env, row.phong_id), '/rotate', { id: row.phong_id, kind: 'tv' });   // TV cũ đang giữ phòng (nếu có) ra màn kích hoạt
  const tok = await mkToken(env, row.phong_id, 'tv', gen);
  if(cach === 'dt'){
    const st = await callR(regStub(env), '/tvpair/set', { code: g, tok, id: row.phong_id, name: row.ten_phong });
    if(st.status !== 200) return [st.status, { error: st.data.error || 'Mã trên TV đã hết hạn.' }];
  }
  const dev = String(body.dev || '').slice(0, 80), may = String(body.may || '').replace(/[<>]/g, '').slice(0, 120);
  await env.DB.prepare(`UPDATE bmbl_ma SET kh_luc = ?, kh_dev = ?, kh_may = ?, kh_ip = ?, kh_cach = ? WHERE phong_id = ?`)
    .bind(Date.now(), dev ? await hmac(env.SECRET, 'dev|' + dev) : '', may, netKey(tvIp), cach, row.phong_id).run();
  if(tvIp) await mangHoc(env, row.cn, tvIp);
  await env.DB.prepare('INSERT INTO nhat_ky (luc, loai, noi_dung) VALUES (?,?,?)').bind(Date.now(), 'LITE_KH', (cach === 'dt' ? 'điện thoại' : 'TV') + ' @' + row.cn + ': ' + row.ten_phong).run().catch(() => {});
  return [200, { ok: true, id: row.phong_id, name: row.ten_phong, bname: row.ten_cn, tok: cach === 'tv' ? tok : undefined }];
}
/* ---------- Admin: màn 🛡️ BMBPlayer Lite (quầy → Kết nối) ---------- */
async function litePhien(env, body){
  const [ss, loi] = await canPhien(env, body, 'admin');
  if(loi) return [null, loi];
  await liteBang(env);
  return [ss, null];
}
async function adminLite(env, body){
  const [, loi] = await litePhien(env, body); if(loi) return loi;
  const [cns, ph, ma, tt, cd] = await env.DB.batch([
    env.DB.prepare(`SELECT id, COALESCE(NULLIF(ten_ngan,''), ten, id) AS ten FROM chi_nhanh WHERE trang_thai = 'hoat_dong' ORDER BY thu_tu, id`),
    env.DB.prepare(`SELECT chi_nhanh_id AS cn, COUNT(*) AS n FROM order_phong GROUP BY chi_nhanh_id`),
    env.DB.prepare(`SELECT cn, COUNT(*) AS n, SUM(CASE WHEN kh_luc > 0 THEN 1 ELSE 0 END) AS kh FROM bmbl_ma GROUP BY cn`),
    env.DB.prepare(`SELECT cn, SUM(tv) AS tv, SUM(CASE WHEN khach > 0 THEN 1 ELSE 0 END) AS khach, MAX(khach_luc) AS khach_luc FROM bmbl_tt GROUP BY cn`),
    env.DB.prepare(`SELECT cn, che_do, luc FROM bmbl_cn`)
  ]);
  const by = (rs, k) => { const m = {}; for(const r of (rs && rs.results) || []) m[r[k]] = r; return m; };
  const P = by(ph, 'cn'), M = by(ma, 'cn'), T = by(tt, 'cn'), C = by(cd, 'cn');
  const ds = ((cns && cns.results) || []).map(b => ({ cn: b.id, ten: b.ten, cheDo: (C[b.id] || {}).che_do === 'du_phong' ? 'du_phong' : 'chinh',
    phong: +(P[b.id] || {}).n || 0, coMa: +(M[b.id] || {}).n || 0, daKh: +(M[b.id] || {}).kh || 0, tv: +(T[b.id] || {}).tv || 0, khach: +(T[b.id] || {}).khach || 0, khachLuc: +(T[b.id] || {}).khach_luc || 0 }));
  return ok({ ds, cfg: await liteCfg(env), link: LITE_LINK, now: Date.now() });
}
async function adminLiteCn(env, body){
  const [, loi] = await litePhien(env, body); if(loi) return loi;
  const cn = s(body.cn, 40); if(!cn) return fail('missing_cn');
  const [ph, cd] = await env.DB.batch([
    env.DB.prepare(`SELECT p.id, p.ten_phong, m.ma, m.tao, m.doi, m.kh_luc, m.kh_may, m.kh_ip, m.kh_cach, t.tv, t.tv_luc, t.khach, t.khach_luc, t.luot_luc, t.app
      FROM order_phong p LEFT JOIN bmbl_ma m ON m.phong_id = p.id LEFT JOIN bmbl_tt t ON t.phong_id = p.id WHERE p.chi_nhanh_id = ?`).bind(cn),
    env.DB.prepare(`SELECT che_do FROM bmbl_cn WHERE cn = ?`).bind(cn)
  ]);
  const rooms = ((ph && ph.results) || []).sort(sapPhong).map(r => ({ id: r.id, ten: r.ten_phong, ma: liteMaHien(r.ma), tao: r.tao || 0, doi: r.doi || 0, khLuc: r.kh_luc || 0, khMay: r.kh_may || '',
    khIp: r.kh_ip || '', khCach: r.kh_cach || '', tv: r.tv ? 1 : 0, tvLuc: r.tv_luc || 0, khach: r.khach || 0, khachLuc: r.khach_luc || 0, luotLuc: r.luot_luc || 0, app: r.app || '' }));
  const ten = (await knTenCn(env))[cn] || cn;
  return ok({ cn, ten, cheDo: ((cd && cd.results && cd.results[0]) || {}).che_do === 'du_phong' ? 'du_phong' : 'chinh', rooms, link: LITE_LINK, now: Date.now() });
}
async function adminLiteCheDo(env, body){
  const [ss, loi] = await litePhien(env, body); if(loi) return loi;
  const cn = s(body.cn, 40), cd = body.cheDo === 'du_phong' ? 'du_phong' : 'chinh';
  if(!cn) return fail('missing_cn');
  if(!(await env.DB.prepare(`SELECT id FROM chi_nhanh WHERE id = ?`).bind(cn).first())) return fail('not_found', 404, 'Không có chi nhánh này.');
  await env.DB.prepare(`INSERT INTO bmbl_cn (cn, che_do, luc, boi) VALUES (?,?,?,?) ON CONFLICT(cn) DO UPDATE SET che_do = excluded.che_do, luc = excluded.luc, boi = excluded.boi`)
    .bind(cn, cd, Date.now(), ss.u).run();
  liteCnCache.at = 0;
  const { results } = await env.DB.prepare('SELECT id FROM order_phong WHERE chi_nhanh_id = ?').bind(cn).all();
  await Promise.allSettled((results || []).map(p => call(roomStub(env, p.id), '/sync', { id: p.id })));   // phòng có TV đang nối áp ngay chế độ mới
  await env.DB.prepare('INSERT INTO nhat_ky (luc, loai, noi_dung) VALUES (?,?,?)').bind(Date.now(), 'LITE_CHE_DO', ss.u + ' @' + cn + ': ' + cd).run().catch(() => {});
  return ok({ cn, cheDo: cd, phong: (results || []).length });
}
/* Tạo mã: phongId rỗng = tạo cho mọi phòng CHƯA có mã của chi nhánh; doi = đổi mã của 1 phòng (TV đang dùng mã cũ ra màn kích hoạt) */
async function adminLiteMa(env, body){
  const [ss, loi] = await litePhien(env, body); if(loi) return loi;
  const cn = s(body.cn, 40), pid = s(body.phongId, 60), doi = body.doi === true;
  if(!cn) return fail('missing_cn');
  const { results } = await env.DB.prepare(`SELECT p.id, p.ten_phong, m.ma FROM order_phong p LEFT JOIN bmbl_ma m ON m.phong_id = p.id WHERE p.chi_nhanh_id = ?` + (pid ? ' AND p.id = ?' : ''))
    .bind(...(pid ? [cn, pid] : [cn])).all();
  const can = (results || []).filter(r => doi ? !!pid : !r.ma);
  if(pid && !(results || []).length) return fail('not_found', 404, 'Không có phòng này ở chi nhánh đang chọn.');
  const now = Date.now(); let n = 0;
  for(const r of can){
    for(let thu = 0; thu < 8; thu++){
      const ma = liteMaMoi();
      try{
        await env.DB.prepare(`INSERT INTO bmbl_ma (phong_id, cn, ma, tao, doi) VALUES (?,?,?,?,0) ON CONFLICT(phong_id) DO UPDATE SET ma = excluded.ma, cn = excluded.cn, doi = ?,
          kh_luc = 0, kh_dev = '', kh_may = '', kh_ip = '', kh_cach = ''`).bind(r.id, cn, ma, now, now).run();
        n++; break;
      }catch(e){ if(!/UNIQUE/i.test(String(e && e.message))) throw e; }   // trùng mã của phòng khác (rất hiếm): bốc lại
    }
    if(doi && r.ma) await call(roomStub(env, r.id), '/rotate', { id: r.id, kind: 'tv' });
  }
  if(n) await env.DB.prepare('INSERT INTO nhat_ky (luc, loai, noi_dung) VALUES (?,?,?)').bind(now, doi ? 'LITE_DOI_MA' : 'LITE_TAO_MA', ss.u + ' @' + cn + ': ' + n + ' phòng').run().catch(() => {});
  return ok({ n });
}
async function quayLuotMoi(env, body){
  const [ss, loi] = await canPhien(env, body); if(loi) return loi;
  const id = s(body.roomId, 60); if(!id) return fail('missing_roomId');
  const ph = await env.DB.prepare('SELECT id FROM order_phong WHERE id = ? AND chi_nhanh_id = ?').bind(id, ss.b).first(); if(!ph) return fail('not_found', 404);
  const r = await call(roomStub(env, id), '/luot', { id, why: 'quay' });
  return r.ok ? ok({}) : fail('khong_luot', 409, r.error || 'Phòng không ở chế độ dự phòng.');
}
async function adminLiteLuot(env, body){
  const [, loi] = await litePhien(env, body); if(loi) return loi;
  const id = s(body.roomId, 60); if(!id) return fail('missing_roomId');
  const ph = await env.DB.prepare('SELECT id FROM order_phong WHERE id = ?').bind(id).first(); if(!ph) return fail('not_found', 404);
  const r = await call(roomStub(env, id), '/luot', { id, why: 'admin' });
  return r.ok ? ok({}) : fail('khong_luot', 409, r.error || 'Phòng không ở chế độ dự phòng.');
}
async function adminLiteGoTv(env, body){
  const [ss, loi] = await litePhien(env, body); if(loi) return loi;
  const id = s(body.roomId, 60); if(!id) return fail('missing_roomId');
  const ph = await env.DB.prepare('SELECT id, chi_nhanh_id FROM order_phong WHERE id = ?').bind(id).first(); if(!ph) return fail('not_found', 404);
  await call(roomStub(env, id), '/rotate', { id, kind: 'tv' });
  await env.DB.prepare(`UPDATE bmbl_ma SET kh_luc = 0, kh_dev = '', kh_may = '', kh_ip = '', kh_cach = '' WHERE phong_id = ?`).bind(id).run();
  await env.DB.prepare('INSERT INTO nhat_ky (luc, loai, noi_dung) VALUES (?,?,?)').bind(Date.now(), 'LITE_GO_TV', ss.u + ' @' + ph.chi_nhanh_id + ': ' + id).run().catch(() => {});
  return ok({});
}
async function adminLiteCfg(env, body){
  const [ss, loi] = await litePhien(env, body); if(loi) return loi;
  if(body.cfg && typeof body.cfg === 'object'){
    const v = liteCfgSach(body.cfg);
    await env.DB.prepare(`INSERT INTO order_meta (k, v) VALUES ('lite_cfg', ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v`).bind(JSON.stringify(v)).run();
    liteCfgCache.at = 0;
    await env.DB.prepare('INSERT INTO nhat_ky (luc, loai, noi_dung) VALUES (?,?,?)').bind(Date.now(), 'LITE_CAI_DAT', ss.u + ': ' + JSON.stringify(v)).run().catch(() => {});
  }
  return ok({ cfg: await liteCfg(env) });
}

/* ============================================================
   Registry — mã ghép 6 số (1 bản duy nhất). Danh sách phòng nay nằm ở D1 của Order.
   ============================================================ */
const TVPAIR_MS = 10 * 60 * 1000;                     // mã 6 số trên TV chưa gán phòng sống 10 phút (TV tự xin mã mới)
const rndCode = () => String(crypto.getRandomValues(new Uint32Array(1))[0] % 1000000).padStart(6, '0');
const rndKey = () => b64uB(crypto.getRandomValues(new Uint8Array(16)));

export class Registry extends DurableObject {
  async limited(prefix, ip, max){                      // giới hạn số lần theo địa chỉ mạng, cửa sổ 10 phút
    const now = Date.now(), rk = prefix + String(ip || '?');
    const rl = (await this.ctx.storage.get(rk)) || { n: 0, t: now };
    if(now - rl.t > 600000){ rl.n = 0; rl.t = now; }
    rl.n++; await this.ctx.storage.put(rk, rl);
    return rl.n > max;
  }
  async fetch(req){
    const u = new URL(req.url);
    const body = await req.json().catch(() => ({}));

    /* Gán TV bằng mã 6 số: TV xin mã (kèm khoá bí mật chỉ TV biết) → nhân viên nhập/quét mã → TV hỏi lại bằng khoá và nhận mã TV */
    if(u.pathname === '/tvpair/new'){
      if(await this.limited('rt:', body.ip, 40)) return jres({ error: 'Xin mã quá nhiều lần, đợi 10 phút.' }, 429);
      const now = Date.now(), old = await this.ctx.storage.list({ prefix: 't:' });
      for(const [k, v] of old) if(v.exp < now) await this.ctx.storage.delete(k);
      let code;
      do{ code = rndCode(); }while(old.has('t:' + code) && old.get('t:' + code).exp >= now);
      const key = rndKey(), exp = now + TVPAIR_MS;
      await this.ctx.storage.put('t:' + code, { key, exp, tok: '', ip: netKey(body.ip), kind: body.kind === 'tb' ? 'tb' : 'tv' });
      return jres({ code, key, exp });
    }
    if(u.pathname === '/tvpair/poll'){
      const k = 't:' + String(body.code || ''), v = await this.ctx.storage.get(k);
      if(!v || v.exp < Date.now()) return jres({ error: 'expired' }, 404);
      if(!same(String(body.key || ''), v.key)) return jres({ error: 'key' }, 403);
      if(!v.tok) return jres({ wait: true });
      await this.ctx.storage.delete(k);
      return jres({ tok: v.tok, id: v.id, name: v.name || '', dv: v.dv || '' });
    }
    if(u.pathname === '/tvpair/peek'){
      if(await this.limited('rp:', body.ip, 30)) return jres({ error: 'Nhập sai quá nhiều lần, đợi 10 phút.' }, 429);
      const v = await this.ctx.storage.get('t:' + String(body.code || ''));
      if(!v || v.exp < Date.now()) return jres({ error: 'Mã trên TV không đúng hoặc đã hết hạn. Xem lại mã đang hiện trên TV.' }, 404);
      if(v.tok) return jres({ error: 'Mã này vừa được dùng. Đợi TV hiện mã mới.' }, 409);
      return jres({ ok: true, ip: v.ip || '', kind: v.kind || 'tv' });
    }
    if(u.pathname === '/tvpair/set'){
      const k = 't:' + String(body.code || ''), v = await this.ctx.storage.get(k);
      if(!v || v.exp < Date.now()) return jres({ error: 'Mã trên TV đã hết hạn.' }, 404);
      v.tok = String(body.tok || ''); v.id = String(body.id || ''); v.name = String(body.name || '').slice(0, 60); v.dv = String(body.dv || '');
      v.exp = Date.now() + 60000;                       // TV hỏi lại 2–3 giây/lần nên 1 phút là thừa
      await this.ctx.storage.put(k, v);
      return jres({ ok: true });
    }

    /* BMBPlayer Lite: giới hạn số lần nhập mã kích hoạt theo mạng (20 lần / 10 phút) */
    if(u.pathname === '/lite/rl'){
      if(await this.limited('lk:', body.ip, 20)) return jres({ error: 'rl' }, 429);
      return jres({ ok: true });
    }
    /* Đời quyền thiết bị máy tính bảng của từng chi nhánh (tăng khi quản lý thu hồi) */
    if(u.pathname === '/dev/gen'){
      const k = 'dg:' + String(body.branch || ''); let g = (await this.ctx.storage.get(k)) || 1;
      if(body.bump){ g++; await this.ctx.storage.put(k, g); }
      return jres({ gen: g });
    }

    /* IP công cộng của từng chi nhánh (tự học, nhớ 45 ngày, tối đa 10 IP) */
    if(u.pathname === '/net/learn' || u.pathname === '/net/has'){
      const k = 'n:' + String(body.branch || ''), ips = (await this.ctx.storage.get(k)) || {}, now = Date.now(), ip = String(body.ip || '');
      for(const x of Object.keys(ips)) if(now - ips[x] > 45 * 86400000) delete ips[x];
      if(u.pathname === '/net/has') return jres({ has: !!ips[ip], known: Object.keys(ips).length });
      if(ip){
        ips[ip] = now;
        const ks = Object.keys(ips).sort((x, y) => ips[y] - ips[x]);
        for(const x of ks.slice(10)) delete ips[x];
      }
      await this.ctx.storage.put(k, ips);
      return jres({ ok: true });
    }

    /* Mã ghép 6 số cho nhac.html: TV xin (có mật khẩu), điện thoại đổi lấy vé của đúng phòng đó */
    if(u.pathname === '/pair/new'){
      const now = Date.now(), old = await this.ctx.storage.list({ prefix: 'p:' });
      for(const [k, v] of old) if(v.exp < now) await this.ctx.storage.delete(k);
      let code;
      do{ code = rndCode(); }while(old.has('p:' + code) && old.get('p:' + code).exp >= now);
      const exp = now + PAIR_MS;
      await this.ctx.storage.put('p:' + code, { room: String(body.room || ''), exp });
      return jres({ code, exp });
    }
    if(u.pathname === '/pair/claim'){
      if(await this.limited('rl:', body.ip, 20)) return jres({ error: 'Thử quá nhiều lần, đợi 10 phút rồi quét lại mã trên TV.' }, 429);
      const v = await this.ctx.storage.get('p:' + String(body.code || ''));
      if(!v || v.exp < Date.now()) return jres({ error: 'Mã không đúng hoặc đã hết hạn. Bấm “Ghép điện thoại” trên TV để lấy mã mới.' }, 404);
      return jres({ room: v.room });
    }
    return jres({ error: 'not found' }, 404);
  }
}

/* ============================================================
   Room — kênh riêng của 1 phòng Order
   Vai trò kết nối: 'tv' (mã TV), 'tablet' (mã máy tính bảng), 'remote' (QR khách của lượt đang mở)
   Tình trạng mở/đóng lấy từ order_phong (dang_mo, mo_luc): mo_luc đổi = lượt mới.
   ============================================================ */
const KIND = { tv: 'tv', tablet: 'tb', remote: 'qr' };
const GEN = { tv: 'genT', tablet: 'genB', remote: 'genQ' };
const RESYNC_MS = 5 * 60 * 1000;

export class Room extends DurableObject {
  constructor(ctx, env){
    super(ctx, env);
    this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }
  async cfg(){
    const m = await this.ctx.storage.get(['open', 'since', 'session', 'genQ', 'genT', 'genB', 'tvIp', 'rid', 'moLuc', 'name', 'bname', 'branch', 'gone', 'lite']);
    return { open: !!m.get('open'), since: m.get('since') || 0, session: m.get('session') || 0, genQ: m.get('genQ') || 1, genT: m.get('genT') || 1, genB: m.get('genB') || 1,
      tvIp: m.get('tvIp') || '', rid: m.get('rid') || '', moLuc: m.get('moLuc') || 0, name: m.get('name') || '', bname: m.get('bname') || '', branch: m.get('branch') || '', gone: !!m.get('gone'), lite: !!m.get('lite') };   // lite = chi nhánh dự phòng (BMBPlayer Lite)
  }
  async mangOk(ip, c){ return netKey(ip) === c.tvIp || (!!c.branch && (await mangCo(this.env, c.branch, ip)).has); }
  async remember(id){ if(ID_RE.test(id || '')) this.nkRid = id; if(ID_RE.test(id || '') && (await this.ctx.storage.get('rid')) !== id) await this.ctx.storage.put('rid', id); }
  sockets(role){
    const l = this.ctx.getWebSockets(role);
    return l.filter(w => { const a = w.deserializeAttachment() || {}; return role === 'remote' ? !!a.ok : a.ok !== false; });   // điện thoại khách chỉ tính sau khi qua kiểm tra lúc 'sync'; socket vừa bị dọn (ok=false) không tính
  }
  /* Kết nối "ma" của TV / máy tính bảng: mất mạng đột ngột thì Worker không nhận tin đóng, quầy và điện thoại vẫn tưởng TV còn nối.
     Máy ping 25 giây/lần; im quá 120 giây → đóng (mã 4007, máy tự nối lại) và không đếm nữa. Trả về số socket đã dọn. */
  reapStale(){
    const now = Date.now(); let n = 0;
    for(const role of ['tv', 'tablet']) for(const w of this.ctx.getWebSockets(role)){
      const a = w.deserializeAttachment() || {};
      if(a.ok === false) continue;
      let last = Math.max(+a.at || 0, +a.t || 0);
      try{ const ts = this.ctx.getWebSocketAutoResponseTimestamp(w); if(ts) last = Math.max(last, ts.getTime()); }catch(e){}
      const han = role === 'tv' ? TV_REAP_MS : 120000;       // 11/2026: TV 120 → 60 giây (TV ping dày hơn), máy tính bảng giữ 120 giây
      if(!last || now - last <= han) continue;               // không có mốc giờ nào (socket cũ trước bản này): để yên
      try{ a.ok = false; a.reaped = 1; w.serializeAttachment(a); }catch(e){}
      try{ w.close(4007, 'stale'); }catch(e){}
      this.ghi('cat', { role, code: 4007, why: 'im >' + Math.round(han / 1000) + 's', im: Math.round((now - last) / 1000), ip: netKey(a.ip), isp: a.isp, tuoi: a.at ? Math.round((now - a.at) / 1000) : undefined });
      if(role === 'tv' && !this.sockets('tv').length){ this.ctx.storage.put('tvOff', last); this.liteTt({ tv: 0, tv_luc: now }); }   // Lite: TV mất từ lúc im cuối
      n++;
    }
    return n;
  }
  /* Kết nối "ma" của điện thoại khách: máy ngủ / tab bị trình duyệt đóng băng / mất wifi thì Worker thường KHÔNG nhận được tin đóng,
     socket cũ vẫn được đếm. Máy đó mở lại là nối thêm socket mới → sau vài lần, phòng "đủ số điện thoại" dù chẳng ai đang dùng.
     Mỗi lần có máy mới xin vào: (1) cùng máy (mã máy bmb_dev, gửi qua ?d=) → đóng socket cũ của chính máy đó (mã 4006);
     (2) socket không ping quá 90 giây (máy khách ping 25 giây/lần, Worker tự trả 'pong' và ghi giờ) → coi là đã mất, đóng. */
  reapRemotes(cur, a0){
    const now = Date.now();
    for(const w of this.ctx.getWebSockets('remote')){
      if(w === cur) continue;
      const a = w.deserializeAttachment() || {};
      let last = Math.max(+a.at || 0, +a.t || 0);
      try{ const ts = this.ctx.getWebSocketAutoResponseTimestamp(w); if(ts) last = Math.max(last, ts.getTime()); }catch(e){}
      const dup = !!(a0.dev && a.dev === a0.dev);
      if(dup || now - last > 90000){             // bỏ cờ ok trước (socket đang đóng vẫn còn trong getWebSockets) → không bị đếm nữa
        try{ a.ok = false; a.reaped = 1; w.serializeAttachment(a); }catch(e){}
        try{ w.close(dup ? 4006 : 4007, dup ? 'dup' : 'stale'); }catch(e){}
        this.ghi('cat', { role: 'remote', code: dup ? 4006 : 4007, why: dup ? 'cùng máy nối lại' : 'im >90s', im: Math.round((now - last) / 1000), dev: (a.dev || '').slice(0, 8), ip: netKey(a.ip), isp: a.isp });
      }
    }
  }
  /* Nhật ký kết nối: 60 sự kiện gần nhất của phòng (nối / đóng + mã / từ chối / mở-đóng phòng). Chỉ ghi chuyện hiếm, không ghi tin nhắn. */
  ghi(ev, o){
    const e = Object.assign({ t: Date.now(), ev }, o || {});
    try{ console.log('nk', this.nkRid || '', JSON.stringify(e)); }catch(x){}
    this.nkQ = (this.nkQ || Promise.resolve()).then(async () => {          // xếp hàng: nhiều sự kiện cùng lúc không ghi đè nhau
      if(ev !== 'phat' && ev !== 'lagtv' && ev !== 'lenh' && ev !== 'jsloi'){   // 12/2026: số đo lệnh / lỗi trang cũng chỉ lưu D1                                 // báo cáo phát nhạc từng bài / số đo TV lúc báo lag không chiếm chỗ 60 dòng nhật ký của phòng
        let l = (await this.ctx.storage.get('nk')) || [];
        const e2 = Object.assign({}, e); delete e2.ua; delete e2.asn; delete e2.colo;     // 60 dòng trong phòng: gọn, chi tiết máy nằm ở D1
        l.push(e2); if(l.length > 60) l = l.slice(-60);
        await this.ctx.storage.put('nk', l);
      }
      if(this.env.DB){                                                     // lưu dài ngày cho tab Kết nối (admin); D1 chậm/lỗi thì bỏ qua sau 4 giây
        const c = await this.cfg();
        if(!c.rid && this.nkRid) c.rid = this.nkRid;
        await Promise.race([knGhi(this.env, c, e), new Promise(r => setTimeout(r, 4000))]).catch(err => console.error('knGhi', err));
      }
    }).catch(() => {});
    return this.nkQ;
  }
  listeners(){ return this.sockets('remote').concat(this.sockets('tablet')); }        // máy nhận trạng thái TV
  /* Tải khẩn (xem khanGui): chạy nền, lỗi thì chỉ ghi log, không bao giờ chặn lệnh của khách. loi = true: TV vừa báo bài này bị chặn. */
  khanSau(c, bai, loi){
    const pr = this.khanBai(c, bai, loi).catch(err => console.error('khanBai', err));
    try{ this.ctx.waitUntil(pr); }catch(e){}
    return pr;
  }
  async khanBai(c, bai, loi){
    const env = this.env, cn = c.branch || '', now = Date.now();
    if(!env.DB || !env.TAIVIDEO || !cn || !libCn(await libCfg(env), cn).on) return;     // thư viện tắt: tải về TV cũng không phát
    await chanBang(env);
    if(loi) await chanGhi(env, cn, bai.id, now);
    const chan = await chanDang(env, cn, now);
    if(!loi && !chan) return;
    const ds = [bai];
    if(chan){                                                          // đang bị chặn: tải luôn các bài phòng này đang xếp hàng
      try{
        const j = JSON.parse(await this.ctx.storage.get('last')) || {}, p = j.payload || {};
        for(const q of (Array.isArray(p.queue) ? p.queue.slice(Math.max(0, +p.cur || 0)) : []))
          if(q && !q.mix && !q.ng && /^[\w-]{11}$/.test(q.id || '')) ds.push({ id: q.id, title: String(q.title || '').slice(0, 200) });
      }catch(e){}
    }
    const nho = this.khanNho || (this.khanNho = new Map());           // bài vừa gửi trong 10 phút thì khỏi gửi lại
    for(const [k, t] of nho) if(now - t > KHAN_NHO_MS) nho.delete(k);
    const gui = [];
    for(const x of ds) if(!nho.has(x.id) && gui.length < 30){ nho.set(x.id, now); gui.push(x); }
    if(!gui.length) return;
    try{ await khanGui(env, gui); }catch(e){ for(const x of gui) nho.delete(x.id); throw e; }
  }
  /* TV còn "sống" thật không: có socket TV và trong 45 giây gần nhất có ping / tin nào tới. Socket còn mở mà im lâu = mạng TV đã đứt ngầm. */
  tvSong(){
    const now = Date.now();
    for(const w of this.sockets('tv')){
      const a = w.deserializeAttachment() || {};
      let last = Math.max(+a.at || 0, +a.t || 0);
      try{ const ts = this.ctx.getWebSocketAutoResponseTimestamp(w); if(ts) last = Math.max(last, ts.getTime()); }catch(e){}
      if(now - last <= TV_SONG_MS) return true;
    }
    return false;
  }
  /* TV vắng / im: báo ngay cho điện thoại + máy tính bảng (banner "TV mạng yếu, lệnh sẽ tự gửi khi TV về"), tối đa 5 giây/lần */
  async baoTvVang(){
    const now = Date.now();
    if(this.reapStale()) await this.broadcastRoom();   // TV im quá 60 giây: đóng socket ma luôn
    this.tvVang = true;
    if(now - (this.tvVangT || 0) < 5000) return;
    this.tvVangT = now;
    const msg = JSON.stringify(await this.roomMsg());
    for(const r of this.listeners()){ try{ r.send(msg); }catch(e){} }
  }
  async tvVe(){ if(this.tvVang){ this.tvVang = false; this.tvVangT = 0; await this.broadcastRoom(); } }   // có tin từ TV sau lúc báo vắng → báo TV đã về
  pendGon(l, now){ return (l || []).filter(e => e.ok ? now - e.t < PEND_OK_MS : now - e.t < e.ttl); }
  /* Gửi lệnh tới TV. TV trang cũ (không có cờ ak) không báo nhận: Room tự báo nhận thay để điện thoại không gửi lại (tránh thêm bài 2 lần). */
  async guiTv(list, now){
    const tvs = this.sockets('tv'); if(!tvs.length) return [];
    const cu = tvs.every(w => !(w.deserializeAttachment() || {}).ak), xong = [];
    for(const e of list){
      for(const w of tvs){ try{ w.send(e.m); }catch(x){} }
      e.f = now;
      if(cu){ e.ok = 1; xong.push(e.cid); }
    }
    if(xong.length){ const msg = JSON.stringify({ type: 'ack', c: xong }); for(const r of this.listeners()){ try{ r.send(msg); }catch(x){} } }
    return xong;
  }
  async roomMsg(c, extra){
    c = c || await this.cfg();
    return Object.assign({ type: 'room', open: c.open, since: c.since, session: c.session, name: c.name, bname: c.bname, branch: c.branch, tv: this.tvSong(),
      remotes: this.sockets('remote').length, tablets: this.sockets('tablet').length, seek: await seekOn(this.env), nghe: ngheBat(await ngheCfg(this.env), c.branch), cl: (await this.ctx.storage.get('cl')) || 0,
      hgOn: c.lite ? false : await hgOn(this.env, c.branch), hg: c.open && !c.lite ? await this.hgView() : null, lite: c.lite ? 1 : 0, tn: Date.now() }, extra || {});   // lite: ẩn gọi món / nhắc giờ    // hg = nhắc giờ hát {end, min}; tn = giờ máy chủ (TV/điện thoại tự bù lệch đồng hồ)
  }
  /* Phần riêng từng vai trò: TV nhận mã QR khách để vẽ ở góc màn hình, máy tính bảng nhận vé tìm bài */
  async roleExtra(c, role){
    if(role === 'tablet'){                            // 12/2026: máy chọn bài luôn nhận mã PIN menu nhân viên (đã băm), kể cả khi phòng đóng
      const kp = await kpinTb(this.env, c.branch);
      return (!c.open || !c.rid) ? { kp } : { gt: await guestTicket(this.env, c.rid), kp };
    }
    if(!c.open || !c.rid) return {};
    if(role === 'tv') return Object.assign({ qr: await mkToken(this.env, c.rid, 'qr', c.genQ), lib: await libTv(this.env, c.branch) }, c.lite ? { qn: await liteQn(this.env, c.rid, c.genQ) } : {});   // qn: chữ ký "đã thấy QR" (Lite)
    if(role === 'tablet') return { gt: await guestTicket(this.env, c.rid) };
    return {};
  }
  async broadcastRoom(extra){
    const c = await this.cfg(), base = await this.roomMsg(c, extra);
    for(const role of ['tv', 'tablet', 'remote']){
      const list = this.ctx.getWebSockets(role); if(!list.length) continue;
      const msg = JSON.stringify(Object.assign({}, base, await this.roleExtra(c, role)));
      for(const ws of list){ try{ ws.send(msg); }catch(e){} }
    }
  }
  /* Yêu cầu gọi lễ tân của phòng (đã gửi / đã xác nhận / đã phục vụ / đã huỷ) — TV hiện để khách biết.
     Còn hiện: đang chờ hoặc đã xác nhận (tối đa 2 giờ), đã phục vụ / đã huỷ thì chỉ ~15 giây rồi biến mất. */
  svcView(list, now){
    return (list || []).filter(x => (x.st === 'MOI' || x.st === 'NHAN') ? now - x.upd < SVC_ACTIVE_MS : now - x.upd < SVC_DONE_MS).slice(-6);
  }
  async svcSend(list, ws){
    const msg = JSON.stringify({ type: 'svc', list });
    for(const w of (ws ? [ws] : this.ctx.getWebSockets('tv'))){ try{ w.send(msg); }catch(e){} }
  }
  async svcPut(d){
    const c = await this.cfg(), now = Date.now();
    if(!c.open) return;                                // phòng đang đóng: không báo gì lên TV
    const st = ['MOI', 'NHAN', 'XONG', 'HUY'].includes(d.st) ? d.st : 'MOI', id = String(d.id || '').slice(0, 40);
    if(!id) return;
    const items = (Array.isArray(d.items) ? d.items : []).slice(0, 12).map(i => ({ label: String(i.label || '').slice(0, 60), type: i.type === 'DR' ? 'DR' : 'SV', icon: String(i.icon || '').slice(0, 8), qty: Math.max(1, Math.min(99, +i.qty | 0 || 1)) }));
    let list = (await this.ctx.storage.get('svc')) || [];
    const row = { id, st, items, at: +d.at || now, upd: now }, i = list.findIndex(x => x.id === id);
    if(i >= 0) list[i] = row; else list.push(row);
    list = list.slice(-10);
    await this.ctx.storage.put('svc', list);
    await this.svcSend(this.svcView(list, now));
  }
  async endGuests(){                                   // hết lượt: ngắt điện thoại khách (kể cả máy đang chờ phòng mở)
    const msg = JSON.stringify(await this.roomMsg(null, { open: false, reason: 'closed' }));
    const n = this.ctx.getWebSockets('remote').length;
    for(const ws of this.ctx.getWebSockets('remote')){ try{ if((ws.deserializeAttachment() || {}).ok) ws.send(msg); ws.close(4001, 'closed'); }catch(e){} }
    if(n) this.ghi('cat', { role: 'remote', code: 4001, why: 'hết lượt/đóng phòng', n });
  }
  async applyOpen(c, mo, why){                         // lượt mới: phiên mới + QR khách mới (QR lượt trước chết luôn)
    await this.ghi('mo', why ? { mo: mo || 0, why } : { mo: mo || 0 });
    await this.endGuests();
    await this.ctx.storage.put({ open: true, since: mo || Date.now(), moLuc: mo, session: c.session + 1, genQ: c.genQ + 1, may: {}, luotDung: 0, luotAct: Date.now() });   // may/luot*: chỉ chế độ Lite dùng
    await this.ctx.storage.delete(['last', 'svc', 'pend']);
    await this.hgBo();
    await this.broadcastRoom();
  }
  async applyClose(c){
    await this.ghi('dong', {});
    await this.ctx.storage.put({ open: false, since: 0, moLuc: 0, session: c.session + 1 });
    await this.ctx.storage.delete(['last', 'svc', 'pend']);
    await this.hgBo();
    await this.endGuests();
    await this.broadcastRoom({ reason: 'closed' });     // TV và máy tính bảng vẫn nối, chỉ chuyển sang "phòng chưa mở"
  }
  /* ---- BMBPlayer Lite (xem khối "BMBPlayer Lite" ở trên Registry) ---- */
  liteTt(o){                                           // ghi tình trạng phòng cho màn admin (chỉ chi nhánh dự phòng); chạy nền, không chờ
    const pr = (async () => {
      const c = await this.cfg(); if(!c.lite || !c.rid || !this.env.DB) return;
      const k = Object.keys(o).filter(x => ['tv', 'tv_luc', 'khach', 'khach_luc', 'luot_luc', 'app'].includes(x)); if(!k.length) return;
      await liteBang(this.env);
      await this.env.DB.prepare(`INSERT INTO bmbl_tt (phong_id, cn, ${k.join(', ')}) VALUES (?, ?, ${k.map(() => '?').join(', ')})
        ON CONFLICT(phong_id) DO UPDATE SET cn = excluded.cn, ${k.map(x => x + ' = excluded.' + x).join(', ')}`).bind(c.rid, c.branch || '', ...k.map(x => o[x])).run();
    })().catch(err => console.error('liteTt', err));
    try{ this.ctx.waitUntil(pr); }catch(e){}
    return pr;
  }
  async luotMoi(why){                                  // lượt khách mới: QR mới, điện thoại lượt trước ra, hàng chờ xoá (applyOpen)
    const c = await this.cfg();
    if(!c.lite) return { ok: false, error: 'Phòng không ở chế độ dự phòng.' };
    await this.applyOpen(c, Date.now(), why || 'luot');
    this.liteTt({ khach: 0, luot_luc: Date.now() });
    return { ok: true };
  }
  async liteHen(t){ const cur = await this.ctx.storage.getAlarm(); if(!cur || cur > t) await this.ctx.storage.setAlarm(t); }
  /* Điện thoại / máy tính bảng xin vào (sau 'sync'). Trả [mã đóng, lý do] nếu từ chối, null nếu cho vào.
     Máy mới hoặc máy hết vé phải có chữ ký QR còn hạn (vừa nhìn thấy QR trên TV); máy đang trong hạn vé thì nối lại thoải mái (đổi wifi / 4G không sao). */
  async liteVao(ws, a0, c){
    const cf = await liteCfg(this.env), now = Date.now(), han = cf.phien * litePhut(this.env);
    const may = (await this.ctx.storage.get('may')) || {}, key = a0.dev || '';
    let rec = key ? may[key] : null;
    if(!rec || now - rec.t0 > han){
      if(!(await liteQnOk(this.env, c.rid, c.genQ, a0.qn))) return [4008, rec ? 'hetgio' : 'quetlai'];
      rec = { t0: now };
      if(key) may[key] = rec;
    }
    const khac = this.sockets('remote').filter(w => w !== ws);
    if(khac.length >= cf.may){                         // đủ máy: đẩy máy lâu nhất không bấm gì (thường là máy của khách lượt trước)
      let cu = null, cuT = Infinity;
      for(const w of khac){ const a = w.deserializeAttachment() || {}, last = Math.max(+a.at || 0, +a.lx || 0); if(last < cuT){ cuT = last; cu = w; } }
      if(cu){
        const a = cu.deserializeAttachment() || {};
        try{ a.ok = false; a.reaped = 1; cu.serializeAttachment(a); }catch(e){}
        if(a.dev) delete may[a.dev];                    // máy bị đẩy muốn vào lại phải quét QR mới
        try{ cu.send(JSON.stringify(await this.roomMsg(c, { reason: 'out' }))); cu.close(4009, 'out'); }catch(e){}
        await this.ghi('cat', { role: 'remote', code: 4009, why: 'máy mới vào, phòng đủ ' + cf.may + ' máy', dev: (a.dev || '').slice(0, 8), ip: netKey(a.ip), isp: a.isp });
      }
    }
    for(const k of Object.keys(may)) if(now - may[k].t0 > han) delete may[k];
    const ks = Object.keys(may); if(ks.length > 60) for(const k of ks.sort((x, y) => may[x].t0 - may[y].t0).slice(0, ks.length - 60)) delete may[k];
    const dau = !(await this.ctx.storage.get('luotDung'));
    await this.ctx.storage.put({ may, luotDung: 1, luotAct: now });
    a0.t0 = rec.t0;
    if(dau && this.env.DB){ const pr = liteBaoDung(this.env, c.branch, c.name).catch(err => console.error('liteBaoDung', err)); try{ this.ctx.waitUntil(pr); }catch(e){} }
    await this.liteHen(now + liteTickMs(this.env));
    return null;
  }
  /* Alarm của phòng Lite: (1) điện thoại quá hạn vé → ra (mã 4008, quét lại QR); (2) phòng có khách mà im quá cf.im phút → lượt mới.
     Trả true nếu còn cần xem lại sớm (còn khách / lượt đang dùng). */
  async liteTick(){
    const c = await this.cfg(); if(!c.lite || !c.open) return false;
    const cf = await liteCfg(this.env), now = Date.now(), han = cf.phien * litePhut(this.env);
    let doi = false;
    for(const w of this.sockets('remote')){
      const a = w.deserializeAttachment() || {};
      if(!a.t0 || now - a.t0 <= han) continue;
      try{ a.ok = false; a.reaped = 1; w.serializeAttachment(a); }catch(e){}
      try{ w.send(JSON.stringify(await this.roomMsg(c, { reason: 'hetgio' }))); w.close(4008, 'hetgio'); }catch(e){}
      await this.ghi('cat', { role: 'remote', code: 4008, why: 'hết hạn vé ' + Math.round(cf.phien / 6) / 10 + ' giờ', dev: (a.dev || '').slice(0, 8), ip: netKey(a.ip), isp: a.isp });
      doi = true;
    }
    const m = await this.ctx.storage.get(['luotDung', 'luotAct']);
    let act = +m.get('luotAct') || 0;
    if(this.sockets('tv').length){ const ph = await this.phatTt(); if(ph.st === 'phat' || ph.st === 'diem'){ act = now; await this.ctx.storage.put('luotAct', now); } }
    if(m.get('luotDung') && act && now - act > cf.im * litePhut(this.env)){ await this.luotMoi('im'); return false; }
    if(doi){ await this.broadcastRoom(); this.liteTt({ khach: this.sockets('remote').length, khach_luc: now }); }
    return !!m.get('luotDung') || this.sockets('remote').length > 0;
  }
  /* ---- Nhắc giờ hát (xem khối hgCfg ở trên) ---- */
  async hgView(){ const h = await this.ctx.storage.get('hg'); return h && h.end ? { end: h.end, min: h.min } : null; }
  async hgBo(){                                         // mở lượt mới / đóng phòng: xoá nhắc giờ (storage + bản chép D1)
    await this.ctx.storage.delete('hg');
    const rid = (await this.ctx.storage.get('rid')) || this.nkRid;
    if(rid && this.env.DB){ try{ await hgBang(this.env); await this.env.DB.prepare('DELETE FROM phong_hg WHERE phong_id = ?').bind(rid).run(); }catch(e){} }
  }
  /* o = {min} đặt từ bây giờ (0 = tắt) hoặc {add} thêm phút (đang đếm: cộng vào giờ cũ; đã hết giờ: đếm lại từ bây giờ). nguon: 'quay' | 'khach' */
  async hgDat(o){
    const c = await this.cfg();
    if(!c.open) return { ok: false, error: 'dong' };
    if(!(await hgOn(this.env, c.branch))) return { ok: false, error: 'tat' };
    const now = Date.now(), min = hgPhut(o.min), add = hgPhut(o.add), nguon = o.nguon === 'khach' ? 'khach' : 'quay';
    let hg = await this.ctx.storage.get('hg');
    const truoc = hg;                                  // nhắc giờ ngay trước lệnh này (để so sánh / ghi nhật ký)
    // Hai khách cùng bấm "+n" gần như cùng lúc (hoặc một khách bấm đúp) chỉ tính MỘT lần; nhân viên quầy bấm liên tiếp thì vẫn cộng dồn
    if(add && nguon === 'khach' && truoc && truoc.end > now && truoc.la && truoc.la.a === add && now - truoc.la.t < HG_ADD_DEDUP_MS) return { ok: true, hg: { end: truoc.end, min: truoc.min }, trung: true };
    if(add){
      if(hg && hg.end > now) hg = { min: Math.min(HG_MAX_PHUT, hg.min + add), end: hg.end + add * 60000, nguon, sent: 0, la: { a: add, t: now } };
      else hg = { min: add, end: now + add * 60000 + HG_GRACE_MS, nguon, sent: 0, la: { a: add, t: now } };
    }else if(min) hg = { min, end: now + min * 60000 + HG_GRACE_MS, nguon, sent: 0 };
    else hg = null;
    // Khách tắt / rút ngắn giờ mà quầy đã đặt trước đó → ghi nhật ký phòng để nhân viên biết ai đổi (chỉ lần đầu khách chạm vào giờ của quầy)
    if(nguon === 'khach' && truoc && truoc.nguon === 'quay' && truoc.end > now && (!hg || hg.end < truoc.end)){
      this.ghi('hg', { role: o.role || 'remote', why: hg ? 'khách rút giờ: ' + truoc.min + 'p → ' + hg.min + 'p' : 'khách tắt nhắc (quầy đặt ' + truoc.min + 'p)' });
    }
    if(hg) await this.ctx.storage.put('hg', hg); else await this.ctx.storage.delete('hg');
    if(this.env.DB && c.rid){
      try{
        await hgBang(this.env);
        if(hg) await this.env.DB.prepare('INSERT INTO phong_hg (phong_id, het, phut, nguon) VALUES (?,?,?,?) ON CONFLICT(phong_id) DO UPDATE SET het = excluded.het, phut = excluded.phut, nguon = excluded.nguon').bind(c.rid, hg.end, hg.min, hg.nguon).run();
        else await this.env.DB.prepare('DELETE FROM phong_hg WHERE phong_id = ?').bind(c.rid).run();
      }catch(e){ console.error('hgDat d1', e && e.name); }
    }
    if(hg){ const al = await this.ctx.storage.getAlarm(); if(!al || al > hg.end) await this.ctx.storage.setAlarm(hg.end); }   // báo thức đúng giờ hết (alarm() tự đặt lại lịch kiểm 5 phút của TV)
    console.log('hg', c.rid || '', JSON.stringify({ min: hg ? hg.min : 0, nguon }));
    await this.broadcastRoom();
    if(c.branch) await pokeQuay(this.env, c.branch, 'hg');       // quầy tải lại chip giờ
    return { ok: true, hg: hg ? { end: hg.end, min: hg.min } : null };
  }
  /* Đến giờ hết: TV đã tự hiện thông báo theo đồng hồ; ở đây báo quầy (chuông + chip) và Telegram để nhân viên vào hỏi khách */
  async hetGio(hg){
    const c = await this.cfg();
    if(!c.open) return;
    await this.broadcastRoom();
    if(c.branch) await pokeQuay(this.env, c.branch, 'hg');
    await tgHetGio(this.env, c, hg);
  }
  /* Đọc lại phòng trong D1 của Order và áp thay đổi (mở/đóng/lượt mới/đổi tên/phòng bị xoá) */
  async syncDb(){
    let c = await this.cfg();
    if(!c.rid || !this.env.DB) return c;
    let row;
    try{ row = await this.env.DB.prepare(PHONG_SQL + ' WHERE p.id = ?').bind(c.rid).first(); }catch(e){ return c; }   // D1 lỗi tạm: giữ nguyên
    if(!row){                                           // phòng đã bị admin xoá bên Order: đóng, đẩy TV/máy tính bảng về màn gán
      if(c.gone) return c;
      if(c.open) await this.applyClose(c);
      c = await this.cfg();
      await this.ctx.storage.put({ gone: true, genT: c.genT + 1, genB: c.genB + 1 });
      await this.ghi('xoa', { why: 'phòng không còn trong D1' });
      for(const ws of this.ctx.getWebSockets()){ try{ ws.close(4002, 'rotated'); }catch(e){} }
      return await this.cfg();
    }
    const meta = { name: String(row.ten_phong || ''), bname: String(row.ten_cn || ''), branch: String(row.chi_nhanh_id || ''), gone: false };
    const changedMeta = meta.name !== c.name || meta.bname !== c.bname || meta.branch !== c.branch || c.gone;
    if(changedMeta){ await this.ctx.storage.put(meta); c = Object.assign(c, meta); }
    /* 12/2026 BMBPlayer Lite: chi nhánh dự phòng không có quầy mở/đóng phòng → phòng luôn mở, lượt khách do Room tự đổi (xem liteTick / luotMoi) */
    let lite = false;
    try{ const r2 = await this.env.DB.prepare(`SELECT che_do FROM bmbl_cn WHERE cn = ?`).bind(meta.branch).first(); lite = !!(r2 && r2.che_do === 'du_phong'); }
    catch(e){ lite = /no such table/i.test(String(e && e.message)) ? false : c.lite; }   // chưa có bảng = mọi chi nhánh là chính; D1 lỗi tạm = giữ như cũ
    const doiLite = lite !== c.lite;
    if(doiLite){ await this.ctx.storage.put('lite', lite); c.lite = lite; await this.ghi('chedo', { lite: lite ? 1 : 0 }); }
    if(lite){
      if(!c.open) await this.applyOpen(c, Date.now(), 'lite');
      else if(changedMeta || doiLite) await this.broadcastRoom();
      return await this.cfg();
    }
    const open = !!row.dang_mo, mo = +row.mo_luc || 0;
    if(open && (!c.open || mo !== c.moLuc)) await this.applyOpen(c, mo);
    else if(!open && c.open) await this.applyClose(c);
    else if(changedMeta) await this.broadcastRoom();
    return await this.cfg();
  }
  async alarm(){                                       // TV đang bật: 5 phút/lần tự đọc lại D1 (lưới an toàn nếu Order chưa báo sang); thêm: đến giờ hết của nhắc giờ hát thì báo quầy
    const now = Date.now();
    const hg = await this.ctx.storage.get('hg');
    if(hg && !hg.sent && now >= hg.end - 1000){
      hg.sent = 1; await this.ctx.storage.put('hg', hg);
      try{ await this.hetGio(hg); }catch(e){ console.error('hetGio', e && e.name); }
    }
    let next = 0;
    if(this.ctx.getWebSockets('tv').length){ this.reapStale(); await this.syncDb(); next = Date.now() + RESYNC_MS; }
    if((await this.cfg()).lite){                         // Lite: vé điện thoại hết giờ, phòng im → lượt mới; xem lại 2 phút/lần khi có khách
      const can = await this.liteTick(), tk = liteTickMs(this.env);
      if(can) next = next ? Math.min(next, Date.now() + tk) : Date.now() + tk;
      else if(!next && this.ctx.getWebSockets('remote').length) next = Date.now() + RESYNC_MS;
    }
    const h2 = await this.ctx.storage.get('hg');
    if(h2 && !h2.sent) next = next ? Math.min(next, h2.end) : h2.end;
    if(next) await this.ctx.storage.setAlarm(next);
  }
  /* Quầy hỏi tình trạng (tab TV & phòng, 23+ phòng mỗi lần): KHÔNG đọc D1 mỗi lần nữa — quầy gửi kèm trạng thái mở/đóng đọc từ D1,
     chỉ khi lệch với phòng này đang nhớ thì mới đọc lại D1 (mở/đóng đã được báo sang ngay lúc bấm + lưới an toàn 5 phút). */
  async status(body){
    if(this.reapStale()) await this.broadcastRoom();
    let c = await this.cfg();
    if(!body || body.open === undefined || !!body.open !== c.open || (body.open && (+body.mo || 0) !== c.moLuc) || !c.rid) c = await this.syncDb();
    const net = this.env.NET_CHECK || 'off';
    let off = 0;
    for(const ws of this.sockets('remote')){ const a = ws.deserializeAttachment() || {}; if(a.off) off++; }
    return { remotes: this.sockets('remote').length, tablets: this.sockets('tablet').length, tv: this.sockets('tv').length > 0, net, offNet: off,
      open: c.open, since: c.since, genQ: c.genQ, genT: c.genT, tvIp: (await this.ctx.storage.get('tvIp')) || '', cl: (await this.ctx.storage.get('cl')) || 0,
      ph: c.open && this.sockets('tv').length ? await this.phatTt() : null, hg: c.open ? await this.hgView() : null };
  }
  /* TV đang làm gì (quầy xem): lấy từ bản trạng thái TV báo gần nhất (TV báo mỗi khi đổi bài / dừng / phát / khoá tiếng…). Không thêm tin nhắn nào. */
  async phatTt(){
    const m = await this.ctx.storage.get(['last', 'lastAt']), raw = m.get('last');
    if(!raw) return { st: 'chua' };
    let p; try{ const j = JSON.parse(raw) || {}; p = j.payload || j.state || {}; }catch(e){ return { st: 'chua' }; }   // TV gửi {type:'state', payload:{…}} (remote cũng đọc payload); .state chỉ là dạng của NhacRoom
    const q = Array.isArray(p.queue) ? p.queue.length : 0, cur = typeof p.cur === 'number' ? p.cur : -1;
    const st = p.apiFailed ? 'loi' : p.scoring ? 'diem' : p.needStart || p.soundLocked ? 'cho' : cur < 0 || !q ? 'chua' : p.playing ? 'phat' : 'dung';
    return { st, title: p.nowTitle ? String(p.nowTitle).slice(0, 80) : '', left: cur >= 0 ? Math.max(0, q - 1 - cur) : q, muted: p.muted ? 1 : 0, vol: p.volume, at: m.get('lastAt') || 0,
      src: p.src === 'r2' || p.src === 'nas' ? p.src : undefined, hd: (p.src === 'r2' || p.src === 'nas') && p.hd ? 1 : undefined };   // hd: bản 1080p   // bài đang phát từ thư viện lưu sẵn (R2 / NAS của quán)
  }

  async fetch(req){
    const u = new URL(req.url);
    if(u.pathname === '/ws') return this.connect(req, u);
    const body = await req.json().catch(() => ({}));
    if(u.pathname === '/check'){                         // mã còn dùng được không: TV/máy tính bảng tự quên mã chết; gọi lễ tân kiểm mã khách
      const role = body.role === 'tv' ? 'tv' : body.role === 'remote' ? 'remote' : 'tablet', t = parseToken(body.r);
      if(t) await this.remember(t.id);
      const c = await this.syncDb(), gen = c[GEN[role]];
      const valid = !!(t && !c.gone && t.gen === gen && same(t.sig, await hmac(this.env.SECRET, t.id + '|' + KIND[role] + '|' + gen)));
      return jres({ valid, open: c.open, role, id: t ? t.id : '', branch: c.branch || '' });
    }
    await this.remember(String(body.id || ''));
    if(u.pathname === '/status') return jres(await this.status(body));
    if(u.pathname === '/sync'){ const c = await this.syncDb(); return jres({ ok: true, open: c.open, lite: c.lite }); }
    if(u.pathname === '/luot'){ await this.syncDb(); return jres(await this.luotMoi(String(body.why || 'admin').slice(0, 12))); }   // Lite: admin bấm Lượt khách mới
    if(u.pathname === '/nhatky') return jres({ nk: (await this.ctx.storage.get('nk')) || [] });
    if(u.pathname === '/cl'){                            // giới hạn chất lượng video trên TV phòng này (0 = tự động): TV nhận cờ cl trong tin 'room'
      const cl = KN_CL.includes(+body.cl) ? +body.cl : 0;
      await this.ctx.storage.put('cl', cl);
      await this.broadcastRoom();
      return jres({ ok: true, cl });
    }
    if(u.pathname === '/lag'){                           // nhân viên quầy báo lag: ghi mốc + hỏi TV số đo lúc này (TV trả tin 'lags'); 20 giây mới nhận một lần
      const now = Date.now(), tvs = this.sockets('tv');
      if(now - ((await this.ctx.storage.get('lagT')) || 0) < 20000) return jres({ ok: true, lap: 1, tv: tvs.length });
      await this.ctx.storage.put('lagT', now);
      await this.ghi('lag', { role: 'quay', dg: { by: String(body.by || '').replace(/[^\w.@-]/g, '').slice(0, 40) || undefined, tv: tvs.length, k: now,
        loai: BAO_LOI.includes(body.loai) && body.loai !== 'lag' ? body.loai : undefined, gc: String(body.ghiChu || '').slice(0, 80) || undefined } });
      const msg = JSON.stringify({ type: 'lagq', k: now });
      for(const w of tvs){ try{ w.send(msg); }catch(e){} }
      return jres({ ok: true, tv: tvs.length });
    }
    if(u.pathname === '/svc'){ await this.svcPut(body.don || {}); return jres({ ok: true }); }
    if(u.pathname === '/tbreload'){                      // 12/2026: quầy bấm "Tải lại máy chọn bài" → trang máy chọn bài tự tải lại
      const tbs = this.sockets('tablet'), msg = JSON.stringify({ type: 'reload' });
      for(const w of tbs){ try{ w.send(msg); }catch(e){} }
      await this.ghi('tai_lai_mtb', { role: 'quay', dg: { n: tbs.length } });
      return jres({ ok: true, n: tbs.length });
    }
    if(u.pathname === '/kp'){                            // 12/2026: quản lý vừa đổi mã PIN → gửi tin phòng (kèm kp) cho máy chọn bài đang nối
      const tbs = this.sockets('tablet'); if(!tbs.length) return jres({ ok: true, n: 0 });
      const c = await this.cfg(), msg = JSON.stringify(await this.roomMsg(c, await this.roleExtra(c, 'tablet')));
      for(const w of tbs){ try{ w.send(msg); }catch(e){} }
      return jres({ ok: true, n: tbs.length });
    }
    if(u.pathname === '/hg') return jres(await this.hgDat(body));
    if(u.pathname === '/rotate'){
      const role = body.kind === 'tv' ? 'tv' : body.kind === 'tb' ? 'tablet' : 'remote', c = await this.cfg();
      const g = c[GEN[role]] + 1;
      await this.ctx.storage.put(GEN[role], g);
      const nr = this.ctx.getWebSockets(role).length;
      for(const ws of this.ctx.getWebSockets(role)){ try{ ws.close(4002, 'rotated'); }catch(e){} }
      if(nr) await this.ghi('cat', { role, code: 4002, why: 'đổi mã', n: nr });
      if(role === 'remote') await this.broadcastRoom();   // TV vẽ lại QR mới
      return jres({ ok: true, gen: g });
    }
    if(u.pathname === '/tbclaim'){                       // máy tính bảng đổi QR khách (đang hiện trên TV) lấy mã máy tính bảng
      const t = parseToken(body.r);
      if(t) await this.remember(t.id);
      const c = await this.syncDb();
      const ok = t && t.gen === c.genQ && same(t.sig, await hmac(this.env.SECRET, t.id + '|qr|' + c.genQ));
      if(!ok) return jres({ error: 'Mã QR này đã cũ. Quét mã đang hiện ở góc trái TV.' }, 403);
      if(!c.open) return jres({ error: 'Phòng chưa mở. Mở phòng rồi quét QR trên TV.' }, 409);
      if((this.env.TB_NET || 'on') !== 'off'){
        if(!c.tvIp) return jres({ error: 'TV của phòng chưa nối. Bật TV rồi thử lại.' }, 409);
        if(!(await this.mangOk(body.ip, c))) return jres({ error: 'Máy tính bảng phải dùng wifi của quán (cùng mạng với TV).' }, 403);
      }
      const g = c.genB + 1;
      await this.ctx.storage.put('genB', g);
      for(const ws of this.ctx.getWebSockets('tablet')){ try{ ws.close(4002, 'rotated'); }catch(e){} }   // mỗi phòng 1 máy tính bảng
      return jres({ id: t.id, name: c.name, tok: await mkToken(this.env, t.id, 'tb', g) });
    }
    return jres({ error: 'not found' }, 404);
  }

  async connect(req, u){
    if(req.headers.get('Upgrade') !== 'websocket') return new Response('expected websocket', { status: 426 });
    const q = u.searchParams.get('role'), role = q === 'tv' ? 'tv' : q === 'tablet' ? 'tablet' : 'remote';
    const t = parseToken(u.searchParams.get('r'));
    if(!t) return new Response('bad token', { status: 403 });
    await this.remember(t.id);
    const c = await this.syncDb(), gen = c[GEN[role]];
    const ok = !c.gone && t.gen === gen && same(t.sig, await hmac(this.env.SECRET, t.id + '|' + KIND[role] + '|' + gen));
    if(!ok) return new Response('bad token', { status: 403 });
    const ip = req.headers.get('CF-Connecting-IP') || '';
    let kn = {}; try{ kn = JSON.parse(req.headers.get('x-bmb-kn') || '{}') || {}; }catch(e){}           // nhà mạng / trung tâm Cloudflare (Worker chính gắn vào)
    const mx = { isp: String(kn.isp || '').slice(0, 40) || undefined, asn: +kn.asn || undefined, colo: String(kn.colo || '').slice(0, 6) || undefined, ua: uaGon(req.headers.get('User-Agent')) || undefined };
    const pair = new WebSocketPair(), [client, server] = Object.values(pair);

    if(role === 'remote'){
      this.ctx.acceptWebSocket(server, ['remote']);
      const dev = /^[\w-]{6,40}$/.test(u.searchParams.get('d') || '') ? u.searchParams.get('d') : '';
      server.serializeAttachment({ role, ip, id: t.id, n: 0, t: 0, ok: false, dev, at: Date.now(), isp: mx.isp, ua: mx.ua, qn: String(u.searchParams.get('n') || '').slice(0, 40) || undefined });   // qn: chữ ký QR (Lite)
      await this.ghi('noi', Object.assign({ role, dev: dev.slice(0, 8), ip: netKey(ip) }, mx));   // chưa cho vào: chờ 'sync' mới kiểm phòng mở / mạng / số máy
      return new Response(null, { status: 101, webSocket: client });
    }
    let luotTv = false;
    if(role === 'tv'){
      let gapTv = -1;                                    // Lite: TV vắng bao lâu (giây) trước lần nối này
      for(const old of this.sockets('tv')){
        const oa = old.deserializeAttachment() || {};
        let last = Math.max(+oa.at || 0, +oa.t || 0);
        try{ const ts = this.ctx.getWebSocketAutoResponseTimestamp(old); if(ts) last = Math.max(last, ts.getTime()); }catch(e){}
        const im = last ? Math.round((Date.now() - last) / 1000) : -1;
        if(im > gapTv) gapTv = im;
        try{ oa.ok = false; oa.reaped = 1; old.serializeAttachment(oa); }catch(e){}      // không đếm nữa, không bị dọn/ghi nhật ký lần 2
        try{ old.send(JSON.stringify({ type: 'room', open: c.open, replaced: true })); old.close(4000, 'replaced'); }catch(e){}
        await this.ghi('cat', Object.assign(im > 40 ? { role: 'tv', code: 4000, why: 'dọn kết nối ma cũ của TV (TV nối lại)', im } : { role: 'tv', code: 4000, why: 'TV mới thay TV cũ', im }, { ip: netKey(oa.ip), isp: oa.isp }));
      }
      if(c.lite && c.open){                              // Lite: TV bật lại sau khi tắt quá tvve phút (thường là cúp CB) = khách mới → lượt mới
        if(gapTv < 0){ const off = +(await this.ctx.storage.get('tvOff')) || 0; if(off) gapTv = (Date.now() - off) / 1000; }
        luotTv = gapTv * 1000 >= (await liteCfg(this.env)).tvve * litePhut(this.env);
      }
      await this.ctx.storage.delete('tvOff');
      await this.ctx.storage.put('tvIp', netKey(ip));
      if(c.branch) await mangHoc(this.env, c.branch, ip);   // TV của chi nhánh nối vào: nhớ IP (kể cả đường mạng thứ 2)
      if(!(await this.ctx.storage.getAlarm())) await this.ctx.storage.setAlarm(Date.now() + RESYNC_MS);
    }
    this.ctx.acceptWebSocket(server, [role]);
    server.serializeAttachment({ role, ip, id: t.id, n: 0, t: 0, ok: true, at: Date.now(), isp: mx.isp, ua: mx.ua, ak: role === 'tv' && u.searchParams.get('ak') === '1' ? 1 : 0 });   // ak: trang TV mới biết báo nhận lệnh
    await this.ghi('noi', Object.assign({ role, ip: netKey(ip) }, mx));
    if(luotTv) await this.luotMoi('tv_ve');              // Lite: QR mới, điện thoại lượt trước ra (luotMoi tự báo mọi bên)
    else await this.broadcastRoom();                     // báo số máy đang nối cho mọi bên
    if(role === 'tv' && c.lite){ const av = /BMBPlayer(?:Lite)?App\/([\w.]+)/.exec(req.headers.get('User-Agent') || ''); this.liteTt({ tv: 1, tv_luc: Date.now(), app: av ? av[1].slice(0, 16) : 'web' }); }
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws, data){
    if(typeof data !== 'string' || data.length > MAX_STATE) return;
    if(data === 'sync'){                                 // máy vừa nối xong xin: tình trạng phòng (+ mã/vé theo vai trò) và trạng thái gần nhất của TV
      const a0 = ws.deserializeAttachment() || {};
      const c = a0.role === 'remote' && !a0.ok ? await this.syncDb() : await this.cfg();
      if(a0.role === 'remote' && !a0.ok){
        this.reapRemotes(ws, a0);                         // bỏ kết nối "ma" trước khi đếm số máy (xem reapRemotes)
        this.reapStale();                                 // TV / máy tính bảng ma: roomMsg bên dưới báo đúng TV còn nối hay không
        const net = this.env.NET_CHECK || 'off', off = net !== 'off' && c.tvIp && !(await this.mangOk(a0.ip, c));
        const deny = !c.open ? [4003, 'notopen'] : (off && net === 'on') ? [4004, 'network'] : c.lite ? await this.liteVao(ws, a0, c) : this.sockets('remote').length >= MAX_REMOTES ? [4005, 'full'] : null;   // Lite: vé theo giờ, đủ máy thì đẩy máy im lâu nhất
        if(deny){ try{ ws.send(JSON.stringify(await this.roomMsg(c, { id: a0.id, reason: deny[1] }))); ws.close(deny[0], deny[1]); }catch(e){} await this.ghi('tuchoi', { role: 'remote', code: deny[0], why: deny[1], dem: this.sockets('remote').length, dev: (a0.dev || '').slice(0, 8), ip: netKey(a0.ip), isp: a0.isp }); return; }
        a0.ok = true; a0.off = !!off; ws.serializeAttachment(a0);
        await this.broadcastRoom();
        if(c.lite) this.liteTt({ khach: this.sockets('remote').length, khach_luc: Date.now() });
      }
      const extra = a0.role === 'remote' ? { gt: c.open ? await guestTicket(this.env, a0.id) : '' } : await this.roleExtra(c, a0.role);
      ws.send(JSON.stringify(await this.roomMsg(c, Object.assign({ id: a0.id, you: a0.role }, extra))));
      if(a0.role !== 'tv' && c.open){ const last = await this.ctx.storage.get('last'); if(last) ws.send(last); }
      if(a0.role === 'tv' && c.open){ const v = this.svcView(await this.ctx.storage.get('svc'), Date.now()); if(v.length) await this.svcSend(v, ws); }   // TV vừa nối: hiện lại yêu cầu đang chờ
      if(a0.role === 'tv' && c.open){                     // TV vừa nối (lại): giao các lệnh điện thoại gửi trong lúc TV vắng / mạng TV im
        const now = Date.now(), l = this.pendGon(await this.ctx.storage.get('pend'), now), cho = l.filter(e => !e.ok);
        if(cho.length){ await this.guiTv(cho, now); await this.ctx.storage.put('pend', l); }
        this.tvVang = false; this.tvVangT = 0;
      }
      return;
    }
    const a = ws.deserializeAttachment() || {}, now = Date.now();
    if(now - (a.t || 0) < 1000){ a.n = (a.n || 0) + 1; } else { a.n = 1; a.t = now; }
    ws.serializeAttachment(a);
    if(a.n > RATE_PER_SEC) return;
    let m; try{ m = JSON.parse(data); }catch(e){ return; }
    if(!m || typeof m !== 'object') return;

    if(m.type === 'hg'){                                 // điện thoại / máy tính bảng đặt nhắc giờ hát: {min} đặt từ bây giờ (0 = tắt) hoặc {add} thêm phút
      if(a.role === 'tv' || (a.role === 'remote' && !a.ok) || data.length > 120) return;
      const r = await this.hgDat({ min: m.min, add: m.add, nguon: 'khach', role: a.role });
      try{ ws.send(JSON.stringify({ type: 'hgr', ok: !!r.ok, error: r.error || '' })); }catch(e){}
      return;
    }

    if(m.type === 'dg'){                                 // máy tự báo sau khi nối lại: vì sao mất, mất bao lâu, ping, loại mạng (xem phong-channel.js)
      if(now - (a.dgT || 0) < 15000 || data.length > 600) return;
      a.dgT = now; try{ ws.serializeAttachment(a); }catch(e){}
      const g = m.d || {}, nu = (v, mx) => Number.isFinite(+v) && v !== '' && v !== null ? Math.max(0, Math.min(mx, Math.round(+v))) : undefined, tx = (v, n) => String(v == null ? '' : v).replace(/[^\w:.-]/g, '').slice(0, n) || undefined;
      const dg = { down: nu(g.down, 7 * 86400000), why: tx(g.why, 16), tries: nu(g.tries, 999), on: g.on === 0 ? 0 : 1, hid: g.hid ? 1 : 0, rtt: nu(g.rtt, 60000), rttMax: nu(g.rttMax, 60000),
        net: tx(g.net, 8), nrtt: nu(g.nrtt, 60000), dl: Number.isFinite(+g.dl) ? Math.round(+g.dl * 10) / 10 : undefined, ty: tx(g.ty, 12) };
      await this.ghi('tai', { role: a.role, ip: netKey(a.ip), isp: a.isp, dev: (a.dev || '').slice(0, 8) || undefined, ua: a.ua, dg });
      return;
    }

    if(m.type === 'ct'){                                 // 12/2026: điện thoại / máy tính bảng báo lệnh có tới TV không (độ trễ bấm → TV nhận, gửi lại, lệnh hết hạn) — xem phong-channel.js CT
      if(a.role === 'tv' || now - (a.ctT || 0) < 50000 || data.length > 700) return;
      a.ctT = now; try{ ws.serializeAttachment(a); }catch(e){}
      const g = m.d || {}, nu = (v, mx) => Number.isFinite(+v) && v !== '' && v !== null ? Math.max(0, Math.min(mx, Math.round(+v))) : undefined;
      const exa = {}; if(g.exa && typeof g.exa === 'object') for(const k of Object.keys(g.exa).slice(0, 12)) if(ACTIONS.has(k)) exa[k] = nu(g.exa[k], 999);
      const dg = { n: nu(g.n, 9999), ok: nu(g.ok, 9999), la: nu(g.la, 600000), p50: nu(g.p50, 600000), p90: nu(g.p90, 600000), lx: nu(g.lx, 600000), re: nu(g.re, 9999),
        ex: nu(g.ex, 9999), exa: Object.keys(exa).length ? exa : undefined, pd: nu(g.pd, 99) };
      if(!dg.n && !dg.ex) return;
      await this.ghi('lenh', { role: a.role, ip: netKey(a.ip), isp: a.isp, dev: (a.dev || '').slice(0, 8) || undefined, ua: a.ua, dg });
      return;
    }

    if(m.type === 'je'){                                 // 12/2026: lỗi trang (JavaScript) trên TV / máy tính bảng / điện thoại — xem phong-channel.js (window.__bmbJE)
      if(now - (a.jeT || 0) < 25000 || data.length > 2500) return;
      a.jeT = now; try{ ws.serializeAttachment(a); }catch(e){}
      const l = jeLoc(m.d && m.d.l); if(!l.length) return;
      await this.ghi('jsloi', { role: a.role, ip: netKey(a.ip), isp: a.isp, ua: a.ua, dg: { pg: String((m.d || {}).pg || '').replace(/[^\w-]/g, '').slice(0, 12) || undefined, l } });
      return;
    }

    if(m.type === 'kd'){                                 // 11/2026: TV báo vì sao trang vừa mở lại (máy mới bật / app văng / trình hiển thị dựng lại / tải lại có chủ đích) — xem index.html kdTinh
      if(a.role !== 'tv' || a.kdOk || data.length > 1800) return;
      a.kdOk = 1; try{ ws.serializeAttachment(a); }catch(e){}
      const g = m.d || {}, nu = (v, mx) => Number.isFinite(+v) && v !== '' && v !== null ? Math.max(0, Math.min(mx, Math.round(+v))) : undefined, tx = (v, n) => String(v == null ? '' : v).replace(/[^\w.-]/g, '').slice(0, n) || undefined;
      const KD_K = ['dau', 'bat', 'capnhat', 'app', 'web', 'tai', 'dot'], NAM = 400 * 86400000, T9 = 9e15;
      const dg = { k: KD_K.includes(g.k) ? g.k : undefined, nav: tx(g.nav, 12), gap: nu(g.gap, NAM), pd: nu(g.pd, NAM), pn: nu(g.pn, 99999), bye: tx(g.bye, 10), yt: nu(g.yt, 99),
        up: nu(g.up, NAM), pup: nu(g.pup, NAM), aup: nu(g.aup, NAM), wup: Number.isFinite(+g.wup) && +g.wup >= 0 ? nu(g.wup, NAM) : undefined, boot: g.boot ? 1 : undefined, lw: tx(g.lw, 8), lwt: nu(g.lwt, T9),
        sdk: nu(g.sdk, 99), ng: nu(g.ng, 1e6), nh: nu(g.nh, 1e6), nc: nu(g.nc, 1e6), nn: nu(g.nn, 1e6), upd: nu(g.upd, T9), ram: nu(g.ram, 1e6), ramf: nu(g.ramf, 1e6), low: g.low ? 1 : undefined,
        ex: nu(g.ex, 99), ext: nu(g.ext, T9), exd: g.exd == null ? undefined : String(g.exd).replace(/[<>&"']/g, '').slice(0, 60),
        // 12/2026 (APK 3.3+): hãng / model / bản Android / bản WebView / dung lượng trống (MB) / mức nóng máy
        mf: g.mf == null ? undefined : String(g.mf).replace(/[<>&"']/g, '').slice(0, 24), md: g.md == null ? undefined : String(g.md).replace(/[<>&"']/g, '').slice(0, 32),
        an: tx(g.an, 10), wv: tx(g.wv, 20), wvp: tx(g.wvp, 40), st: nu(g.st, 1e8), th: nu(g.th, 9),
        // 24/12/2026 (APK 3.7.1+): ID máy / serial / chip / bản phần mềm máy / màn hình / số nhân / mã bản app — để quản lý TV, chỉ chủ hệ thống xem
        aid: tx(g.aid, 24), ser: tx(g.ser, 32), hw: tx(g.hw, 24), fw: g.fw == null ? undefined : String(g.fw).replace(/[<>&"']/g, '').slice(0, 60), sc: tx(g.sc, 20), cpu: nu(g.cpu, 64), av: nu(g.av, 1e6) };
      await this.ghi('kd', { role: 'tv', ip: netKey(a.ip), isp: a.isp, ua: a.ua, dg });
      return;
    }

    if(m.type === 'pq'){                                 // TV báo chất lượng phát 1 bài (mở bài bao lâu, đứng hình, độ phân giải, CPU bận) — xem index.html
      if(a.role !== 'tv' || now - (a.pqT || 0) < 8000 || data.length > 2200) return;      // 12/2026: 1800 → 2200 byte (thêm âm thanh, lệch giờ, thử YouTube, mạng thật từ app)      // 11/2026: 700 → 1800 byte vì tin có thêm số đo khung hình / đổi độ nét / bộ đệm / ping / mốc đứng hình
      a.pqT = now; try{ ws.serializeAttachment(a); }catch(e){}
      const g = m.d || {}, nu = (v, mx) => Number.isFinite(+v) && v !== '' && v !== null ? Math.max(0, Math.min(mx, Math.round(+v))) : undefined, tx = (v, n) => String(v == null ? '' : v).replace(/[^\w.-]/g, '').slice(0, n) || undefined;
      const dg = { n: nu(g.n, 9999), st: nu(g.st, 600000), bn: nu(g.bn, 999), bms: nu(g.bms, 3600000), q: tx(g.q, 10), qmx: tx(g.qmx, 10), ltn: nu(g.ltn, 99999), ltms: nu(g.ltms, 3600000),
        pl: nu(g.pl, 36000), up: nu(g.up, 30 * 86400), sk: nu(g.sk, 999), cl: nu(g.cl, 4320), vw: nu(g.vw, 10000), vh: nu(g.vh, 10000), dpr: Number.isFinite(+g.dpr) ? Math.round(+g.dpr * 100) / 100 : undefined,
        hc: nu(g.hc, 256), mem: Number.isFinite(+g.mem) ? +g.mem : undefined, err: nu(g.err, 999), why: tx(g.why, 6), id: /^[\w-]{11}$/.test(g.id || '') ? g.id : undefined,
        src: ['yt', 'r2', 'nas'].includes(g.src) ? g.src : undefined, fb: tx(g.fb, 12),
        // 11/2026: ac = cl do TV tự đặt (box yếu); df/tf khung rớt/tổng của file; qc/qd số lần đổi / hạ độ nét YouTube; fn fs fj fjj fmx nhịp khung hình của trang (xem index.html, pqFrames)
        ac: nu(g.ac, 1), df: nu(g.df, 10000000), tf: nu(g.tf, 10000000), qc: nu(g.qc, 999), qd: nu(g.qd, 999), fn: nu(g.fn, 1000000), fs: nu(g.fs, 3600000), fj: nu(g.fj, 1000000), fjj: nu(g.fjj, 1000000), fmx: nu(g.fmx, 60000) };
      Object.assign(dg, pqThem(g));                        // 11/2026: mốc đứng hình, bộ đệm, ping, báo lag, bài êm theo độ nét (xem pqThem)
      await this.ghi('phat', { role: 'tv', ip: netKey(a.ip), isp: a.isp, ua: a.ua, dg });
      return;
    }

    if(m.type === 'lags'){                               // TV trả lời "Báo lag" của quầy: số đo ngay lúc đó (bài, giây thứ mấy, trạng thái, bộ đệm, ping…) — xem index.html lagSnap
      if(a.role !== 'tv' || now - (a.lgT || 0) < 15000 || data.length > 1600) return;
      a.lgT = now; try{ ws.serializeAttachment(a); }catch(e){}
      const g = m.d || {}, nu = (v, mx) => Number.isFinite(+v) && v !== '' && v !== null ? Math.max(0, Math.min(mx, Math.round(+v))) : undefined, tx = (v, n) => String(v == null ? '' : v).replace(/[^\w.-]/g, '').slice(0, n) || undefined;
      const dg = Object.assign({ k: nu(g.k, 9e15), ps: Number.isFinite(+g.ps) ? Math.max(-9, Math.min(9, Math.round(+g.ps))) : undefined, t: nu(g.t, 86400), dur: nu(g.dur, 86400), q: tx(g.q, 10),
        src: ['yt', 'r2', 'nas'].includes(g.src) ? g.src : undefined, cl: nu(g.cl, 4320), on: g.on === 0 ? 0 : 1, hid: g.hid ? 1 : 0, up: nu(g.up, 30 * 86400), ls: g.ls ? 1 : undefined,
        ba: pqN1(g.ba, 36000), id: /^[\w-]{11}$/.test(g.id || '') ? g.id : undefined, n: nu(g.n, 9999), st: nu(g.st, 600000), bn: nu(g.bn, 999), bms: nu(g.bms, 3600000), bnow: nu(g.bnow, 3600000),
        qd: nu(g.qd, 999), df: nu(g.df, 10000000), tf: nu(g.tf, 10000000), fj: nu(g.fj, 1000000), fjj: nu(g.fjj, 1000000), fmx: nu(g.fmx, 60000), ltms: nu(g.ltms, 3600000), pl: nu(g.pl, 36000),
        rtn: nu(g.rtn, 60000) }, pqThem(g));
      await this.ghi('lagtv', { role: 'tv', ip: netKey(a.ip), isp: a.isp, ua: a.ua, dg });
      return;
    }

    if(m.type === 'mixbad' || m.type === 'mixdur'){      // TV báo mix Nghe nhạc: lỗi nhúng (mã 100/101/150) hoặc độ dài thật — xem ngheTvBao
      if(a.role !== 'tv' || now - (a.mxT || 0) < 1500 || data.length > 200 || !this.env.DB) return;
      a.mxT = now; try{ ws.serializeAttachment(a); }catch(e){}
      const pr = ngheTvBao(this.env, m, this.ctx).catch(err => console.error('ngheTvBao', err));
      try{ this.ctx.waitUntil(pr); }catch(e){}
      return;
    }

    if(m.type === 'ls'){                                 // TV báo số bài theo nguồn phát (thư viện NAS/R2, YouTube, lỗi → YouTube), gửi theo lô
      if(a.role !== 'tv' || now - (a.lsT || 0) < 30000 || data.length > 300) return;
      a.lsT = now; try{ ws.serializeAttachment(a); }catch(e){}
      const c = await this.cfg();
      const pr = libDemGhi(this.env, c.branch || '', m.d || {}).catch(err => console.error('libDemGhi', err));
      try{ this.ctx.waitUntil(pr); }catch(e){}
      return;
    }

    if(m.type === 'nh'){                                 // TV báo sức khoẻ NAS của quán (kiểm tra 5 phút/lần; xem nasGhi)
      if(a.role !== 'tv' || now - (a.nhT || 0) < 45000 || data.length > 600) return;
      a.nhT = now; try{ ws.serializeAttachment(a); }catch(e){}
      const c = await this.cfg();
      const pr = nasGhi(this.env, c, a, m.d || {}, now).catch(err => console.error('nasGhi', err));
      try{ this.ctx.waitUntil(pr); }catch(e){}
      return;
    }

    if(m.type === 'qn'){                                 // Lite: TV xin chữ ký QR mới (5 phút/lần) để vẽ lại QR khách
      if(a.role !== 'tv' || now - (a.qnT || 0) < 20000) return;
      a.qnT = now; try{ ws.serializeAttachment(a); }catch(e){}
      const c = await this.cfg(); if(!c.lite || !c.open || !c.rid) return;
      try{ ws.send(JSON.stringify({ type: 'qn', qn: await liteQn(this.env, c.rid, c.genQ), qr: await mkToken(this.env, c.rid, 'qr', c.genQ) })); }catch(e){}
      return;
    }

    if(m.type === 'luot'){                               // Lite: nhân viên bấm "Lượt khách mới" ở menu ẩn của app trên TV
      if(a.role !== 'tv' || now - (a.luotT || 0) < 10000) return;
      a.luotT = now; try{ ws.serializeAttachment(a); }catch(e){}
      await this.luotMoi('nv');
      return;
    }

    if(a.role === 'remote' || a.role === 'tablet'){
      if(!a.ok || data.length > MAX_MSG || m.type !== 'cmd') return;
      const c = await this.cfg(); if(!c.open) return;
      if(c.lite){ a.lx = now; try{ ws.serializeAttachment(a); }catch(e){} await this.ctx.storage.put('luotAct', now); }   // Lite: phòng còn người dùng (không tính là im); lx = máy này bấm lần cuối
      const p = m.payload || {}; if(!ACTIONS.has(p.action)) return;
      const cid = CMD_TTL[p.action] && CID_RE.test(m.cid || '') ? m.cid : '';
      /* age = tuổi lệnh do máy gửi tự đo (không phụ thuộc đồng hồ máy): hạn tính từ lúc khách bấm, không phải lúc máy chủ nhận.
         Lệnh đã quá hạn thì bỏ — kể cả lần gửi lại sát hạn, để lệnh không "sống lại" thêm một vòng hạn mới. */
      const age = cid ? Math.max(0, Math.min(Number(m.age) || 0, CMD_TTL[p.action])) : 0;
      if(cid && age >= CMD_TTL[p.action]) return;
      let pend = null;
      if(cid){                                                        // lệnh có mã: đã thấy thì không làm lại (không đếm bài 2 lần, không xin mix 2 lần)
        pend = this.pendGon(await this.ctx.storage.get('pend'), now);
        const e = pend.find(x => x.cid === cid);
        if(e){
          if(e.ok){ try{ ws.send(JSON.stringify({ type: 'ack', c: [cid] })); }catch(x){} return; }   // TV đã nhận từ trước, chỉ là điện thoại chưa biết
          if(this.tvSong()){ if(now - (e.f || 0) > 4000){ await this.guiTv([e], now); await this.ctx.storage.put('pend', pend); } }
          else await this.baoTvVang();
          return;
        }
      }
      const out = { action: p.action };
      if(p.action === 'add'){
        if(!/^[\w-]{11}$/.test(p.id || '')) return;
        out.id = p.id; out.title = String(p.title || 'Bài không tên').slice(0, 200);
        if(p.prio === true) out.prio = true;
        if(p.ng === true){                                              // 22/12/2026: bài NGHE NHẠC (không phải karaoke): TV không chấm điểm, cho tua; không đếm "Bài hay chọn"
          out.ng = 1;
          const d = Math.round(+p.dur || 0); if(d > 0 && d <= 86400) out.dur = d;
          const mid = +p.mid | 0;
          if(mid > 0 && this.env.DB){ const pr = ngheChonGhi(this.env, mid, out.id, c.branch || '', this.ctx).catch(err => console.error('ngheChonGhi', err)); try{ this.ctx.waitUntil(pr); }catch(e){} }
        }else if(p.pl !== true && this.env.DB){                              // pl:true = "Thêm tất cả" cả playlist: không phải khách chọn từng bài → không đếm
          const pr = baiChonGhi(this.env, c.branch || '', out.id, out.title).catch(err => console.error('baiChonGhi', err));
          try{ this.ctx.waitUntil(pr); }catch(e){}
        }
        if(!out.ng) this.khanSau(c, { id: out.id, title: out.title }, false);   // chi nhánh đang bị YouTube chặn: tải trước bài vừa chọn
      }else if(p.action === 'next' || p.action === 'replay'){         // at = bài đang hát lúc khách bấm: TV đã sang bài khác thì bỏ lệnh (lệnh tới trễ không làm qua nhầm bài)
        if(/^[\w-]{11}$/.test(p.at || '')) out.at = p.at;
      }else if(p.action === 'vol'){ out.value = Math.max(0, Math.min(100, +p.value || 0));
      }else if(p.action === 'prio' || p.action === 'up' || p.action === 'remove'){ out.index = Math.max(0, Math.min(500, +p.index | 0)); if(/^[\w-]{11}$/.test(p.id || '')) out.id = p.id;   // id bài: TV đối chiếu, hàng chờ đã đổi thì bỏ lệnh
      }else if(p.action === 'mix'){                                   // Nghe nhạc: chỉ mã mix trong danh sách admin duyệt; Worker tự dựng lệnh (mã YouTube từ D1, không tin điện thoại)
        const mid = +p.mid | 0; if(mid <= 0 || !this.env.DB) return;
        const r = await ngheLenh(this.env, mid, c.branch, this.ctx).catch(err => { console.error('ngheLenh', err); return null; });
        if(!r){ try{ ws.send(JSON.stringify({ type: 'mixr', ok: false, mid })); }catch(e){} return; }
        Object.assign(out, r);
      }else if(p.action === 'play' || p.action === 'mute'){ if(typeof p.on === 'boolean') out.on = p.on;                       // đặt hẳn phát/dừng, bật/tắt tiếng (không đảo)
      }else if(p.action === 'seek'){                                 // tua bài đang hát: t = giây tuyệt đối, hoặc by = ±giây; admin tắt thì bỏ
        if(!(await seekOn(this.env)) && !ngheBat(await ngheCfg(this.env), c.branch)) return;     // Nghe nhạc bật thì mix dài luôn tua được (TV chỉ cho tua khi đang nghe mix hoặc admin bật tua)
        if(typeof p.t === 'number' && isFinite(p.t)) out.t = Math.max(0, Math.min(86400, p.t));
        else if(typeof p.by === 'number' && isFinite(p.by)) out.by = Math.max(-600, Math.min(600, p.by));
        else return;
      }
      if(!cid){                                                       // lệnh không mã (âm lượng, tua, hello, hoặc trang điện thoại cũ): gửi thẳng như trước
        const msg = JSON.stringify({ type: 'cmd', payload: out });
        for(const tv of this.sockets('tv')){ try{ tv.send(msg); }catch(e){} }
        return;
      }
      pend = this.pendGon(await this.ctx.storage.get('pend'), now);   // đọc lại: lệnh mix có chờ D1, trong lúc đó Room có thể đã xử lý lệnh khác
      if(pend.some(x => x.cid === cid)) return;
      const e = { cid, m: JSON.stringify({ type: 'cmd', payload: out, cid }), t: now - age, ttl: CMD_TTL[out.action], f: 0, ok: 0 };
      pend.push(e); if(pend.length > PEND_MAX) pend.splice(0, pend.length - PEND_MAX);
      const song = this.tvSong();
      await this.guiTv([e], now);                                     // vẫn gửi cả khi TV im: mạng TV chậm chứ chưa chết thì TV vẫn nhận
      await this.ctx.storage.put('pend', pend);
      if(!song) await this.baoTvVang();
      return;
    }
    /* từ TV */
    if(m.type === 'ack'){                                             // TV báo đã nhận lệnh có mã → xoá khỏi hàng giữ, báo mọi điện thoại / máy tính bảng
      if(a.role !== 'tv' || data.length > 1500) return;
      const c = (Array.isArray(m.c) ? m.c : []).filter(x => CID_RE.test(x)).slice(0, 60); if(!c.length) return;
      const l = this.pendGon(await this.ctx.storage.get('pend'), now); let doi = false;
      for(const e of l) if(!e.ok && c.includes(e.cid)){ e.ok = 1; doi = true; }
      if(doi) await this.ctx.storage.put('pend', l);
      const msg = JSON.stringify({ type: 'ack', c });
      for(const r of this.listeners()){ try{ r.send(msg); }catch(e){} }
      await this.tvVe();
      return;
    }
    if(m.type === 'khan'){                                            // TV báo bài vừa bị YouTube chặn (lỗi 101/150) → tải khẩn về R2
      if(a.role !== 'tv' || data.length > 700 || !/^[\w-]{11}$/.test(m.id || '') || now - (a.khT || 0) < 800) return;
      a.khT = now; try{ ws.serializeAttachment(a); }catch(e){}
      const c = await this.cfg(); if(!c.open) return;
      this.khanSau(c, { id: m.id, title: String(m.title || '').slice(0, 200) }, true);
      return;
    }
    if(m.type === 'state'){
      const c = await this.cfg(); if(!c.open) return;
      await this.ctx.storage.put({ last: data, lastAt: now });
      for(const r of this.listeners()){ try{ r.send(data); }catch(e){} }
      await this.tvVe();
    }else if(m.type === 'dead' || m.type === 'pos'){          // 'pos' = giây đang phát (nhẹ, không lưu): remote vẽ thanh tua
      if(m.type === 'pos' && data.length > 512) return;
      for(const r of this.listeners()){ try{ r.send(data); }catch(e){} }
    }
  }
  async webSocketClose(ws, code, reason){
    const a = ws.deserializeAttachment() || {};
    try{ ws.close(code === 1005 || code === 1006 ? 1000 : code, reason); }catch(e){}
    const wasOk = a.ok, wasReaped = a.reaped;
    try{ a.ok = false; ws.serializeAttachment(a); }catch(e){}                        // socket đang đóng không còn được đếm (TV nối lại ngay sau đó không bị coi là 'thay TV cũ')
    if(!wasReaped && code < 4000 && (wasOk || a.role !== 'remote')) await this.ghi('dut', { role: a.role, code, why: String(reason || '').slice(0, 30), tuoi: a.at ? Math.round((Date.now() - a.at) / 1000) : undefined, dev: (a.dev || '').slice(0, 8) || undefined, ip: netKey(a.ip), isp: a.isp });   // máy tự rớt (mạng/ngủ/đóng app); socket do server cắt đã ghi dòng 'cat'
    if(a.role === 'tv' && !wasReaped && !this.sockets('tv').length){ await this.ctx.storage.put('tvOff', Date.now()); this.liteTt({ tv: 0, tv_luc: Date.now() }); }   // Lite: mốc TV tắt (TV về sau lâu = lượt mới)
    else if(a.role === 'remote' && wasOk) this.liteTt({ khach: this.sockets('remote').length, khach_luc: Date.now() });
    await this.broadcastRoom();
  }
  async webSocketError(ws){
    const a = ws.deserializeAttachment() || {};
    try{ ws.close(1011, 'error'); }catch(e){}
    await this.ghi('loi', { role: a.role, code: 1011, ip: netKey(a.ip), isp: a.isp });
    await this.broadcastRoom();
  }
}

/* ============================================================
   NhacRoom — kênh tức thì cho nhac.html (TV nghe nhạc + điện thoại điều khiển)
   - Trình duyệt không gắn được header vào WebSocket ⇒ tin nhắn ĐẦU TIÊN phải là
       {type:'auth', role:'tv'|'remote', pass}  (mật khẩu NHAC_PASS, không đặt thì dùng APP_PASS)
     hoặc {type:'auth', tok}                    (vé ghép mã, chỉ làm điều khiển, chỉ đúng phòng này)
     Sai/không gửi trong 15 giây ⇒ đóng kết nối.
   - Điện thoại {type:'cmd', action, payload} → mọi TV trong phòng.
   - TV {type:'state', state} và {type:'list', …} → mọi điện thoại; giữ bản mới nhất để gửi ngay cho máy vừa vào.
   ============================================================ */
const NHAC_ACTIONS = new Set(['toggle', 'next', 'prev', 'vol', 'shuffle', 'repeat', 'playid', 'reload', 'playlist', 'hello', 'fs', 'mute', 'seek']);   // fs = phóng to / thu nhỏ màn hình TV
const NHAC_ROOM_RE = /^[\w-]{1,20}$/;
const PAIR_MS = 5 * 60 * 1000, PAIR_TOKEN_MS = 24 * 3600 * 1000, MAX_LIST = 400000;
const nhacPass = env => env.NHAC_PASS || env.APP_PASS;
/* Vé người dùng của nhac.html: nhac-<id>.<hết hạn ms>.<chữ ký>, do Worker nhac-playlist cấp (cùng GUEST_SECRET, cùng cách ký với vé khách của kho).
   Cho người trong nhà dùng mã riêng vẫn ghép TV / điều khiển tức thì được. Chỉ dùng cho phòng nhạc. */
async function nhacUserOk(env, t){
  if(!env.GUEST_SECRET) return false;
  const m = /^(nhac-u[a-z0-9]{5})\.(\d{13})\.([\w-]{22})$/.exec(String(t || ''));
  if(!m || +m[2] < Date.now()) return false;
  return same(m[3], await hmac(env.GUEST_SECRET, 'guest|' + m[1] + '.' + m[2]));
}
async function nhacToken(env, room, exp){ return room + '.' + exp + '.' + await hmac(env.SECRET, 'nhac|' + room + '|' + exp); }
async function nhacTokenOk(env, room, tok){
  const m = /^([\w-]{1,20})\.(\d{13})\.([\w-]{22})$/.exec(String(tok || ''));
  if(!m || m[1] !== room || +m[2] < Date.now()) return false;
  return same(m[3], await hmac(env.SECRET, 'nhac|' + room + '|' + m[2]));
}

export class NhacRoom extends DurableObject {
  constructor(ctx, env){
    super(ctx, env);
    this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }
  peers(role){ return this.ctx.getWebSockets().filter(w => { const a = w.deserializeAttachment() || {}; return a.auth && (!role || a.role === role); }); }
  sendAll(list, msg){ for(const w of list){ try{ w.send(msg); }catch(e){} } }
  peersMsg(){ return JSON.stringify({ type: 'peers', tv: this.peers('tv').length > 0, remotes: this.peers('remote').length }); }

  async fetch(req){
    const u = new URL(req.url);
    if(req.headers.get('Upgrade') !== 'websocket') return new Response('expected websocket', { status: 426 });
    const room = u.searchParams.get('room') || '';
    const pair = new WebSocketPair(), [client, server] = Object.values(pair);
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ auth: false, room, at: Date.now(), n: 0, t: 0 });
    if(!(await this.ctx.storage.getAlarm())) await this.ctx.storage.setAlarm(Date.now() + 15000);
    return new Response(null, { status: 101, webSocket: client });
  }
  async alarm(){                                      // đóng các kết nối không xác thực trong 15 giây
    const now = Date.now(); let next = 0;
    for(const w of this.ctx.getWebSockets()){
      const a = w.deserializeAttachment() || {};
      if(!a.auth){ if(now - a.at >= 14000){ try{ w.send(JSON.stringify({ type: 'denied', reason: 'timeout' })); w.close(4001, 'auth'); }catch(e){} } else if(!next || a.at < next) next = a.at; }
    }
    if(next) await this.ctx.storage.setAlarm(next + 15000);
  }
  async webSocketMessage(ws, data){
    if(typeof data !== 'string' || data.length > MAX_LIST) return;
    const a = ws.deserializeAttachment() || {}, now = Date.now();
    if(now - (a.t || 0) < 1000) a.n = (a.n || 0) + 1; else { a.n = 1; a.t = now; }
    let m; try{ m = JSON.parse(data); }catch(e){ m = null; }
    if(!a.auth){
      if(!m || m.type !== 'auth'){ try{ ws.close(4001, 'auth'); }catch(e){} return; }
      let role = null, full = false;
      if(m.pass && same(m.pass, nhacPass(this.env))){ role = m.role === 'tv' ? 'tv' : 'remote'; full = true; }
      else if(m.guest && await nhacUserOk(this.env, m.guest)){ role = m.role === 'tv' ? 'tv' : 'remote'; full = true; }       // mã riêng của người trong nhà
      else if(m.tok && await nhacTokenOk(this.env, a.room, m.tok)) role = 'remote';
      if(!role){ try{ ws.send(JSON.stringify({ type: 'denied', reason: m.tok ? 'token' : 'pass' })); ws.close(4001, 'auth'); }catch(e){} return; }
      a.auth = true; a.role = role; a.full = full; ws.serializeAttachment(a);
      ws.send(JSON.stringify({ type: 'hello', role, full, room: a.room }));
      if(role === 'remote'){
        const [last, list] = await Promise.all([this.ctx.storage.get('last'), this.ctx.storage.get('list')]);
        if(list) ws.send(list);
        if(last) ws.send(last);
      }
      const pm = this.peersMsg(); this.sendAll(this.peers(), pm);
      return;
    }
    ws.serializeAttachment(a);
    if(a.n > 20 || !m) return;
    if(a.role === 'remote'){
      if(m.type !== 'cmd' || data.length > 4096 || !NHAC_ACTIONS.has(m.action)) return;
      const p = m.payload && typeof m.payload === 'object' ? m.payload : {};
      const out = {};
      if(m.action === 'vol') out.value = Math.max(0, Math.min(100, +p.value || 0));
      if(m.action === 'playid'){ if(!/^[\w-]{11}$/.test(p.id || '')) return; out.id = p.id; }
      if(m.action === 'playlist') out.name = String(p.name || '').slice(0, 60);
      if(m.action === 'fs' && typeof p.on === 'boolean') out.on = p.on;
      if(m.action === 'seek'){                                  // tua (chỉ phòng nhạc nhac.html): t = giây tuyệt đối, by = ±giây
        if(p.t != null && Number.isFinite(+p.t)) out.t = Math.max(0, Math.min(86400, +p.t));
        else if(p.by != null && Number.isFinite(+p.by)) out.by = Math.max(-600, Math.min(600, +p.by));
        else return;
      }
      this.sendAll(this.peers('tv'), JSON.stringify({ type: 'cmd', action: m.action, payload: out, at: now }));
      return;
    }
    if(m.type === 'state'){
      if(data.length > 32768) return;
      const msg = JSON.stringify({ type: 'state', state: m.state || null, at: now });
      await this.ctx.storage.put('last', msg);
      this.sendAll(this.peers('remote'), msg);
    }else if(m.type === 'list'){
      const msg = JSON.stringify({ type: 'list', playlists: Array.isArray(m.playlists) ? m.playlists.slice(0, 200) : [], name: m.name || null, items: Array.isArray(m.items) ? m.items.slice(0, 2000) : [] });
      if(msg.length > MAX_LIST) return;
      await this.ctx.storage.put('list', msg);
      this.sendAll(this.peers('remote'), msg);
    }
  }
  async webSocketClose(ws, code, reason){ try{ ws.close(code === 1005 || code === 1006 ? 1000 : code, reason); }catch(e){} this.sendAll(this.peers().filter(w => w !== ws), this.peersMsg()); }
  async webSocketError(ws){ try{ ws.close(1011, 'error'); }catch(e){} }
}

/* ============================================================
   Cổng vào
   ============================================================ */
const roomStub = (env, id) => env.ROOM.get(env.ROOM.idFromName(id));
const regStub = env => env.REG.get(env.REG.idFromName('registry'));
const call = (stub, path, body) => stub.fetch('https://do' + path, body === undefined ? undefined : { method: 'POST', body: JSON.stringify(body) }).then(r => r.json());
const callR = (stub, path, body) => stub.fetch('https://do' + path, { method: 'POST', body: JSON.stringify(body) }).then(async r => ({ status: r.status, data: await r.json() }));

// ============================================================
// QUẦY THỜI GIAN THỰC (WebSocket "cái chuông") + THÔNG BÁO ĐẨY (Web Push)
// ------------------------------------------------------------
// • Mỗi chi nhánh một Durable Object QuayHub. Màn quầy (quay.html) nối /quay/ws; có đơn mới / đổi trạng thái / mở-đóng phòng
//   thì Worker "rung chuông" ({t:'rev'}) và quầy tự gọi lại quay.feed. Chuông KHÔNG chở dữ liệu: WebSocket rớt thì quầy vẫn
//   tự hỏi định kỳ như cũ, không mất đơn nào.
// • Thông báo đẩy: mỗi máy (điện thoại / PC) tự bật trong quay.html (nút 🔔). Đơn mới → máy của quản lý + quầy chi nhánh đó
//   nhận thông báo có nút "Tiếp nhận"; đã xác nhận → thông báo đổi thành nút "Đã xong"; xong/huỷ → thông báo đổi theo.
//   Máy đang mở màn quầy (tab đang hiện) thì KHÔNG đẩy, vì màn quầy đã kêu chuông.
// • Khoá VAPID tự sinh lần đầu, lưu ở order_meta (D1). ĐỪNG xoá dòng 'vapid': xoá là mọi máy phải bật lại thông báo.
// • Telegram vẫn chạy song song (kênh dự phòng).
// ============================================================
const QHUB_MAX_SOCK_USER = 4;            // mỗi tài khoản tối đa 4 màn quầy nối cùng lúc (đóng cái cũ nhất)
const PUSH_MAX_MAY_USER = 6;             // mỗi tài khoản tối đa 6 máy nhận thông báo
const NHAC_MS_MAC_DINH = 3 * 60 * 1000;      // đơn MỚI sau 3 phút chưa ai tiếp nhận → đẩy thêm 1 thông báo nhắc (đổi bằng biến NHAC_PHUT; 0 = tắt)
const PUSH_NUT_HAN_MS = 12 * 3600 * 1000;    // nút trên thông báo dùng được trong 12 giờ
const DV_Q_RE = /^[A-Za-z0-9_-]{8,40}$/;     // mã máy (quay.html tự sinh, nhớ trong trình duyệt; app tự sinh)
const TRANG_THAI_TEN = { MOI: 'chờ xác nhận', NHAN: 'đã xác nhận', XONG: 'đã phục vụ', HUY: 'đã huỷ' };

const quayHub = (env, cn) => (env.QHUB && cn) ? env.QHUB.get(env.QHUB.idFromName('cn:' + cn)) : null;
async function pokeQuay(env, cn, why) {
  const st = quayHub(env, cn);
  if (!st) return;
  try { await st.fetch('https://hub/poke', { method: 'POST', body: JSON.stringify({ why: why || '' }) }); }
  catch (e) { console.error('pokeQuay:', e && e.name); }
}
/** Mã các máy đang mở màn quầy (tab đang hiện) của chi nhánh → khỏi đẩy thông báo cho máy đó */
async function quayDangXem(env, cn) {
  const st = quayHub(env, cn);
  if (!st) return [];
  try { const j = await (await st.fetch('https://hub/visible')).json(); return Array.isArray(j.visible) ? j.visible : []; }
  catch (e) { return []; }
}
/** GET /quay/ws?b=<chi nhánh (admin)>&dv=<mã máy> — phiên quầy gửi qua Sec-WebSocket-Protocol: ['bmbq.v1', 'tok.<phiên>'] */
async function quayWs(req, env) {
  if ((req.headers.get('Upgrade') || '').toLowerCase() !== 'websocket') return new Response('Cần WebSocket', { status: 426 });
  if (!env.QHUB) return new Response('Chưa bật thời gian thực', { status: 501 });
  const u = new URL(req.url);
  const protos = String(req.headers.get('Sec-WebSocket-Protocol') || '').split(',').map(x => x.trim());
  const tok = protos.find(x => x.startsWith('tok.')), dk = protos.find(x => x.startsWith('dk.'));
  if (dk) {                                  // app BMBPlayer chế độ Quầy (dịch vụ nền): khoá máy dài hạn, không tính là "đang xem"
    const may = await appMay(env, dk).catch(() => null);
    if (!may) return new Response('may', { status: 403 });
    return quayHub(env, may.cn).fetch('https://hub/ws', { headers: { Upgrade: 'websocket', 'X-User': may.u, 'X-Dv': 'app-' + may.dv, 'X-Vis': '0' } });
  }
  const ss = await getSession(env, { session: tok ? tok.slice(4) : '', branchId: u.searchParams.get('b') || '' }).catch(() => null);
  if (!ss || !ss.b) return new Response('phien', { status: 403 });
  const dv = DV_Q_RE.test(u.searchParams.get('dv') || '') ? u.searchParams.get('dv') : '';
  return quayHub(env, ss.b).fetch('https://hub/ws', { headers: { Upgrade: 'websocket', 'X-User': ss.u, 'X-Dv': dv } });
}

export class QuayHub extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    try { this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong')); } catch (e) { /* môi trường thử */ }
  }
  socks() { return this.ctx.getWebSockets(); }
  info(ws) { try { return ws.deserializeAttachment() || {}; } catch (e) { return {}; } }
  visibleList() {
    const set = new Set();
    for (const ws of this.socks()) { const a = this.info(ws); if (a.dv && a.v) set.add(a.dv); }
    return [...set];
  }
  broadcast(obj) {
    const s = JSON.stringify(obj);
    for (const ws of this.socks()) { try { ws.send(s); } catch (e) { /* socket đã đóng */ } }
  }
  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === '/poke') {
      let why = ''; try { why = String((await request.json()).why || '').slice(0, 20); } catch (e) {}
      this.broadcast({ t: 'rev', why, at: Date.now() });
      return new Response('ok');
    }
    if (url.pathname === '/nhac') {                     // hẹn nhắc 1 đơn mới (không đặt lại nếu đã hẹn)
      let b = {}; try { b = await request.json(); } catch (e) {}
      if (!/^[\w-]{4,40}$/.test(String(b.id || '')) || !(b.sau > 0)) return new Response('bad', { status: 400 });
      const k = 'n:' + b.id;
      if (!(await this.ctx.storage.get(k))) await this.ctx.storage.put(k, Date.now() + Math.min(+b.sau, 3600000));
      await this.datBao();
      return new Response('ok');
    }
    if (url.pathname === '/visible') return new Response(JSON.stringify({ visible: this.visibleList() }), { headers: { 'content-type': 'application/json' } });
    if (url.pathname === '/ws') {
      const user = request.headers.get('X-User') || '';
      if (!user) return new Response('no user', { status: 400 });
      const mine = this.socks().filter(w => this.info(w).u === user);
      while (mine.length >= QHUB_MAX_SOCK_USER) { try { mine.shift().close(1000, 'replaced'); } catch (e) {} }
      const pair = new WebSocketPair(), client = pair[0], server = pair[1];
      this.ctx.acceptWebSocket(server);
      server.serializeAttachment({ u: user, dv: request.headers.get('X-Dv') || '', v: request.headers.get('X-Vis') === '0' ? 0 : 1 });
      try { server.send(JSON.stringify({ t: 'hello', at: Date.now() })); } catch (e) {}
      return new Response(null, { status: 101, webSocket: client, headers: { 'Sec-WebSocket-Protocol': 'bmbq.v1' } });
    }
    return new Response('not found', { status: 404 });
  }
  async webSocketMessage(ws, data) {
    let m; try { m = JSON.parse(String(data)); } catch (e) { return; }
    if (!m || m.t !== 'vis') return;
    const a = this.info(ws), v = m.v ? 1 : 0;
    if (a.u && v !== a.v) ws.serializeAttachment(Object.assign({}, a, { v }));
  }
  /** đặt báo thức vào giờ nhắc gần nhất */
  async datBao() {
    const m = await this.ctx.storage.list({ prefix: 'n:' });
    let min = 0; for (const t of m.values()) if (!min || t < min) min = t;
    if (min) await this.ctx.storage.setAlarm(Math.max(min, Date.now() + 1000));
  }
  async alarm() {
    const m = await this.ctx.storage.list({ prefix: 'n:' }), now = Date.now();
    for (const [k, t] of m) {
      if (t > now + 500) continue;
      await this.ctx.storage.delete(k);
      try { await nhacDon(this.env, k.slice(2)); } catch (e) { console.error('nhacDon:', e && e.name, e && e.message); }
    }
    await this.datBao();
  }
  async webSocketClose(ws, code, reason) { try { ws.close(code === 1005 || code === 1006 ? 1000 : code, reason); } catch (e) {} }
  async webSocketError(ws) { try { ws.close(1011, 'error'); } catch (e) {} }
}

/* ---------- Bảng riêng của thông báo đẩy (tự tạo, không phải dán SQL) ---------- */
let pushBangXong = false;
async function pushBangSan(env) {
  if (pushBangXong) return;
  await env.DB.batch([
    env.DB.prepare('CREATE TABLE IF NOT EXISTS order_meta (k TEXT PRIMARY KEY, v TEXT NOT NULL)'),
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS order_push_sub (endpoint TEXT PRIMARY KEY, username TEXT NOT NULL, chi_nhanh_id TEXT NOT NULL,
      dv TEXT NOT NULL DEFAULT '', p256dh TEXT NOT NULL, auth TEXT NOT NULL, ua TEXT NOT NULL DEFAULT '', tao_luc INTEGER NOT NULL)`),
    env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_order_push_sub_cn ON order_push_sub (chi_nhanh_id)')
  ]);
  // Cột vt = "vân tay" mật khẩu lúc bật thông báo: đổi mật khẩu (ở quầy hay app quản lý BMB) → máy cũ thôi nhận.
  try { await env.DB.prepare(`ALTER TABLE order_push_sub ADD COLUMN vt TEXT NOT NULL DEFAULT ''`).run(); }
  catch (e) { if (!/duplicate column/i.test(String(e && e.message))) throw e; }
  pushBangXong = true;
}

/* ---------- Web Push: VAPID + mã hoá aes128gcm (RFC 8291), tự làm bằng WebCrypto ---------- */
const b64uBytes = buf => { const a = buf instanceof Uint8Array ? buf : new Uint8Array(buf); let s = ''; for (let i = 0; i < a.length; i++) s += String.fromCharCode(a[i]); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
const unb64uBytes = str => { str = String(str).replace(/-/g, '+').replace(/_/g, '/'); while (str.length % 4) str += '='; const bin = atob(str), a = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) a[i] = bin.charCodeAt(i); return a; };
const noiBytes = (...xs) => { let n = 0; for (const x of xs) n += x.length; const out = new Uint8Array(n); let o = 0; for (const x of xs) { out.set(x, o); o += x.length; } return out; };

let _vapid = null;
async function getVapid(env) {
  if (_vapid) return _vapid;
  await pushBangSan(env);
  let r = await env.DB.prepare(`SELECT v FROM order_meta WHERE k = 'vapid'`).first();
  if (!r) {
    const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
    const jwk = await crypto.subtle.exportKey('jwk', kp.privateKey);
    const pub = b64uBytes(await crypto.subtle.exportKey('raw', kp.publicKey));
    await env.DB.prepare(`INSERT OR IGNORE INTO order_meta (k, v) VALUES ('vapid', ?)`).bind(JSON.stringify({ pub, jwk })).run();
    r = await env.DB.prepare(`SELECT v FROM order_meta WHERE k = 'vapid'`).first();   // hai isolate cùng sinh: lấy bản đã lưu
  }
  const o = JSON.parse(r.v);
  _vapid = { pub: o.pub, key: await crypto.subtle.importKey('jwk', o.jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']) };
  return _vapid;
}
async function vapidAuth(env, endpoint) {
  const v = await getVapid(env);
  const part = x => b64uBytes(enc.encode(JSON.stringify(x)));
  const head = part({ typ: 'JWT', alg: 'ES256' });
  const claims = part({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: origins(env)[0] || 'https://bmb.id.vn' });
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, v.key, enc.encode(head + '.' + claims));
  return 'vapid t=' + head + '.' + claims + '.' + b64uBytes(sig) + ', k=' + v.pub;
}
async function hkdf(salt, ikm, info, len) {
  const k = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, k, len * 8));
}
/** RFC 8291 aes128gcm. sub = { p256dh, auth } dạng base64url */
export async function encryptPush(sub, plain) {
  const uaPub = unb64uBytes(sub.p256dh), authSecret = unb64uBytes(sub.auth);
  const eph = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const asPub = new Uint8Array(await crypto.subtle.exportKey('raw', eph.publicKey));
  const uaKey = await crypto.subtle.importKey('raw', uaPub, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, eph.privateKey, 256));
  const prk = await hkdf(authSecret, shared, noiBytes(enc.encode('WebPush: info\0'), uaPub, asPub), 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, prk, enc.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, prk, enc.encode('Content-Encoding: nonce\0'), 12);
  const aes = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, aes, noiBytes(plain, new Uint8Array([2]))));
  return noiBytes(salt, new Uint8Array([0, 0, 0x10, 0]), new Uint8Array([asPub.length]), asPub, ct);
}
async function sendPush(env, sub, payload, opts) {
  opts = opts || {};
  let res;
  try {
    res = await fetch(sub.endpoint, {
      method: 'POST',
      headers: {
        'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream',
        'TTL': String(opts.ttl || 3600), 'Urgency': opts.urgency || 'normal',
        'Authorization': await vapidAuth(env, sub.endpoint)
      },
      body: await encryptPush(sub, enc.encode(JSON.stringify(payload))),
      signal: AbortSignal.timeout(8000)
    });
  } catch (e) { return 0; }
  if (res.status === 404 || res.status === 410) await env.DB.prepare('DELETE FROM order_push_sub WHERE endpoint = ?').bind(sub.endpoint).run();   // máy đã gỡ / tắt thông báo
  return res.status;
}

/* ---------- Chữ ký cho nút trên thông báo (service worker không giữ phiên quầy) ---------- */
const nutKy = (env, orderId, u, cn, exp) => hmac(env.SECRET, 'pa|' + orderId + '|' + u + '|' + cn + '|' + exp);

/* ---------- Gửi thông báo của 1 đơn ---------- */
function pushNoiDung(don, items, nguoi) {
  const mon = items.map(i => (iconChu(i.icon) ? iconChu(i.icon) + ' ' : '') + i.label + (i.type === 'DR' && i.qty > 1 ? ' ×' + (+i.qty | 0) : '')).join(', ');
  const st = don.trang_thai;
  const title = st === 'MOI' ? '🛎️ ' + don.ten_phong + ' gọi lễ tân'
    : st === 'NHAN' ? '✅ ' + don.ten_phong + ' · đã xác nhận'
    : st === 'XONG' ? '🎉 ' + don.ten_phong + ' · đã phục vụ'
    : '⚠️ ' + don.ten_phong + ' · đã huỷ';
  const dong = [mon || '(không có món)'];
  if (don.ghi_chu) dong.push('“' + String(don.ghi_chu).slice(0, 120) + '”');
  if (st === 'MOI' && don.nghi_ngo) dong.push('⚠️ Phòng đang đóng lúc khách gửi');
  if (st !== 'MOI' && nguoi) dong.push((st === 'NHAN' ? 'Xác nhận: ' : st === 'XONG' ? 'Phục vụ: ' : 'Huỷ: ') + nguoi);
  return { title, body: dong.join('\n') };
}
/** Báo quầy chi nhánh của đơn: rung chuông WebSocket + (mặc định) đẩy thông báo. opt.nguoi = tài khoản vừa thao tác; opt.push=false: chỉ rung chuông */
async function baoQuayDon(env, orderId, opt = {}) {
  try {
    if (!env.DB) return;
    const don = await env.DB.prepare('SELECT id, chi_nhanh_id, ten_phong, items, ghi_chu, nghi_ngo, trang_thai, nguoi_xu_ly, tao_luc FROM order_don WHERE id = ?').bind(orderId).first();
    if (!don || !don.chi_nhanh_id) return;
    await pokeQuay(env, don.chi_nhanh_id, 'don');
    if (opt.push === false || String(env.PUSH_LETAN || '1') === '0') return;
    if (don.trang_thai === 'MOI') await henNhacDon(env, don);
    await pushDon(env, don, opt);
  } catch (e) { console.error('baoQuayDon:', e && e.name, e && e.message); }
}
/** Hẹn nhắc đơn MỚI (báo thức của QuayHub chi nhánh). NHAC_PHUT=0 → tắt */
async function henNhacDon(env, don) {
  const phut = env.NHAC_PHUT === undefined || env.NHAC_PHUT === '' ? NHAC_MS_MAC_DINH / 60000 : +env.NHAC_PHUT;
  const st = quayHub(env, don.chi_nhanh_id);
  if (!st || !(phut > 0)) return;
  try { await st.fetch('https://hub/nhac', { method: 'POST', body: JSON.stringify({ id: don.id, sau: phut * 60000 }) }); }
  catch (e) { console.error('henNhacDon:', e && e.name); }
}
/** Đến giờ nhắc: đơn còn MỚI → rung chuông lại + đẩy thông báo nhắc (đơn đã tiếp nhận/xong/huỷ thì thôi) */
export async function nhacDon(env, orderId) {
  if (!env.DB) return 0;
  const don = await env.DB.prepare('SELECT id, chi_nhanh_id, ten_phong, items, ghi_chu, nghi_ngo, trang_thai, nguoi_xu_ly, tao_luc FROM order_don WHERE id = ?').bind(orderId).first();
  if (!don || don.trang_thai !== 'MOI' || !don.chi_nhanh_id) return 0;
  await pokeQuay(env, don.chi_nhanh_id, 'nhac');
  if (String(env.PUSH_LETAN || '1') === '0') return 0;
  return await pushDon(env, don, { nhac: true });
}
async function pushDon(env, don, opt) {
  await pushBangSan(env);
  // máy của quản lý + quầy đúng chi nhánh (admin: máy admin đã bật khi đang chọn chi nhánh này), tài khoản còn hoạt động
  const tatCa = (await env.DB.prepare(
    `SELECT s.endpoint, s.username, s.chi_nhanh_id, s.dv, s.p256dh, s.auth, s.vt, t.ho_ten, t.mat_khau_hash FROM order_push_sub s
       JOIN tai_khoan t ON t.username = s.username AND t.hoat_dong = 1 AND t.vai_tro IN ('admin', 'manager', 'quay')
      WHERE s.chi_nhanh_id = ?1 AND (t.vai_tro = 'admin' OR t.chi_nhanh_id = ?1)`
  ).bind(don.chi_nhanh_id).all()).results || [];
  // Chỉ gửi cho máy bật thông báo với mật khẩu HIỆN TẠI. Máy bật trước khi có cột vt (vt rỗng) được gắn vân tay hiện tại 1 lần;
  // máy có vân tay cũ (mật khẩu đã đổi) bị gỡ — máy chính chủ đăng nhập lại quầy là tự bật lại.
  const vtTk = {}, sua = [], subs = [];
  for (const x of tatCa) {
    const vt = vtTk[x.username] || (vtTk[x.username] = await vanTay(env, x.mat_khau_hash));
    if (!x.vt) sua.push(env.DB.prepare(`UPDATE order_push_sub SET vt = ? WHERE endpoint = ? AND vt = ''`).bind(vt, x.endpoint));
    else if (!same(x.vt, vt)) { sua.push(env.DB.prepare('DELETE FROM order_push_sub WHERE endpoint = ? AND vt = ?').bind(x.endpoint, x.vt)); continue; }
    subs.push({ endpoint: x.endpoint, username: x.username, chi_nhanh_id: x.chi_nhanh_id, dv: x.dv, p256dh: x.p256dh, auth: x.auth, ho_ten: x.ho_ten });
  }
  if (sua.length) await env.DB.batch(sua);
  if (!subs.length) return 0;
  const dangXem = new Set(await quayDangXem(env, don.chi_nhanh_id));
  const nhan = subs.filter(s => !(s.dv && dangXem.has(s.dv)));
  if (!nhan.length) return 0;
  let items = []; try { items = JSON.parse(don.items); } catch (e) {}
  const tenNguoi = async u => {
    if (!u) return '';
    const r = await env.DB.prepare('SELECT ho_ten FROM tai_khoan WHERE username = ?').bind(u).first();
    return (r && r.ho_ten) || u;
  };
  const nd = pushNoiDung(don, items, await tenNguoi(opt.nguoi || don.nguoi_xu_ly));
  const st = don.trang_thai, moi = st === 'MOI';
  if (opt.nhac) {
    const ph = Math.max(1, Math.round((Date.now() - don.tao_luc) / 60000));
    nd.title = '⏰ ' + don.ten_phong + ' đợi ' + ph + ' phút chưa ai tiếp nhận';
  }
  const exp = Date.now() + PUSH_NUT_HAN_MS;
  const actions = moi ? [{ action: 'nhan', title: '✅ Tiếp nhận' }] : st === 'NHAN' ? [{ action: 'xong', title: '🎉 Đã xong' }] : [];
  const ky = {};
  let gui = 0;
  await Promise.allSettled(nhan.map(async s => {
    const khoa = s.username + '|' + s.chi_nhanh_id;
    if (actions.length && !ky[khoa]) ky[khoa] = await nutKy(env, don.id, s.username, s.chi_nhanh_id, exp);
    const payload = {
      t: 'don', id: don.id, st, title: nd.title, body: nd.body, tag: 'don-' + don.id, at: don.tao_luc,
      renotify: moi, silent: !moi, final: st === 'XONG' || st === 'HUY', actions,
      act: actions.length ? { u: s.username, cn: s.chi_nhanh_id, exp, sig: ky[khoa] } : null
    };
    const code = await sendPush(env, s, payload, moi ? { urgency: 'high', ttl: 900 } : { urgency: 'normal', ttl: 3600 });
    if (code >= 200 && code < 300) gui++;
  }));
  return gui;
}


/* ---------- App BMBPlayer chế độ QUẦY (APK 2.0): dịch vụ nền giữ WebSocket + tự hiện thông báo, không qua Web Push ----------
   Đăng nhập quầy trong app → app.dangKy cấp "khoá máy" (dk) gắn tài khoản + chi nhánh + mã máy. Dịch vụ nền dùng dk để nối /quay/ws
   (nghe chuông) và gọi app.sync (lấy đơn đang mở kèm chữ ký nút Tiếp nhận / Đã xong). Khoá không hết hạn theo phiên 12 giờ,
   nhưng mất hiệu lực ngay khi: đăng xuất bằng nút (app.huy), tài khoản bị khoá / đổi vai trò / đổi chi nhánh, hoặc máy bị gỡ. */
const APP_MAX_MAY_USER = 6;
let appBangXong = false;
async function appBangSan(env) {
  if (appBangXong) return;
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS order_app_may (dv TEXT PRIMARY KEY, username TEXT NOT NULL, chi_nhanh_id TEXT NOT NULL,
      ten TEXT NOT NULL DEFAULT '', ua TEXT NOT NULL DEFAULT '', tao_luc INTEGER NOT NULL, lan_cuoi INTEGER NOT NULL DEFAULT 0)`).run();
  appBangXong = true;
}
// vt = vân tay mật khẩu lúc đăng ký máy (ký kèm): đổi mật khẩu ở quầy hay ở app quản lý BMB → khoá máy cũ hết hiệu lực.
const appKy = (env, u, cn, dv, t, vt) => hmac(env.SESSION_SECRET, 'dk|' + u + '|' + cn + '|' + dv + '|' + t + '|' + vt);
/** dk.<base64url {u,cn,dv,t}>.<chữ ký> → {u, cn, dv} nếu còn hiệu lực */
async function appMay(env, dk) {
  const m = /^dk\.([A-Za-z0-9_-]{10,400})\.([\w-]{22})$/.exec(String(dk || ''));
  if (!m || !env.SESSION_SECRET) return null;
  let p; try { p = JSON.parse(unb64uS(m[1])); } catch (e) { return null; }
  if (!p || typeof p.u !== 'string' || typeof p.cn !== 'string' || !DV_Q_RE.test(p.dv || '') || !p.t || typeof p.vt !== 'string' || !p.vt) return null;
  if (!same(m[2], await appKy(env, p.u, p.cn, p.dv, p.t, p.vt))) return null;
  await appBangSan(env);
  const r = await env.DB.prepare(
    `SELECT a.tao_luc, t.vai_tro, t.chi_nhanh_id, t.mat_khau_hash FROM order_app_may a JOIN tai_khoan t ON t.username = a.username AND t.hoat_dong = 1
      WHERE a.dv = ? AND a.username = ? AND a.chi_nhanh_id = ?`).bind(p.dv, p.u, p.cn).first();
  if (!r || r.tao_luc !== p.t || !VAI_TRO_ORDER.includes(r.vai_tro) || (r.vai_tro !== 'admin' && r.chi_nhanh_id !== p.cn)) return null;
  if (!same(await vanTay(env, r.mat_khau_hash), p.vt)) return null;     // mật khẩu đã đổi → máy phải đăng nhập lại
  return { u: p.u, cn: p.cn, dv: p.dv, r: r.vai_tro };
}
async function appDangKy(env, body, request) {
  const [ss, loi] = await canPhien(env, body);
  if (loi) return loi;
  const dv = s(body.dv, 40);
  if (!DV_Q_RE.test(dv)) return fail('bad_dv', 400, 'Mã máy không hợp lệ.');
  await appBangSan(env);
  const t = Date.now();
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO order_app_may (dv, username, chi_nhanh_id, ten, ua, tao_luc, lan_cuoi) VALUES (?,?,?,?,?,?,?)
        ON CONFLICT(dv) DO UPDATE SET username = excluded.username, chi_nhanh_id = excluded.chi_nhanh_id, ten = excluded.ten,
          ua = excluded.ua, tao_luc = excluded.tao_luc, lan_cuoi = excluded.lan_cuoi`)
      .bind(dv, ss.u, ss.b, s(body.ten, 60), s(request.headers.get('User-Agent') || '', 160), t, t),
    env.DB.prepare(`DELETE FROM order_app_may WHERE username = ?1 AND dv NOT IN
        (SELECT dv FROM order_app_may WHERE username = ?1 ORDER BY tao_luc DESC LIMIT ${APP_MAX_MAY_USER})`).bind(ss.u)
  ]);
  const p = b64uS(JSON.stringify({ u: ss.u, cn: ss.b, dv, t, vt: ss.vt }));
  const cn = await env.DB.prepare(`SELECT COALESCE(NULLIF(ten_ngan,''), ten, id) AS ten FROM chi_nhanh WHERE id = ?`).bind(ss.b).first();
  return ok({ dk: 'dk.' + p + '.' + await appKy(env, ss.u, ss.b, dv, t, ss.vt), branchName: (cn && cn.ten) || ss.b, ql: await qlCo(env, ss.r) });
}
async function appHuy(env, body) {
  const may = await appMay(env, s(body.dk, 600));
  if (!may) return ok({});                                   // đã hết hiệu lực từ trước
  await env.DB.prepare('DELETE FROM order_app_may WHERE dv = ?').bind(may.dv).run();
  return ok({});
}
/** Đơn đang chờ / đang xử lý của chi nhánh (ngày kinh doanh hiện tại) + đơn vừa xong/huỷ 15 phút gần đây (để app gỡ thông báo) */
async function appSync(env, body) {
  const may = await appMay(env, s(body.dk, 600));
  if (!may) return fail('may_het_han', 403, 'Máy này đã bị gỡ khỏi quầy — mở app và đăng nhập lại.');
  const now = Date.now();
  const [rs, tk] = await env.DB.batch([
    env.DB.prepare(`SELECT id, ten_phong, items, ghi_chu, nghi_ngo, trang_thai, nguoi_xu_ly, tao_luc, cap_nhat_luc FROM order_don
      WHERE chi_nhanh_id = ?1 AND tao_luc >= ?2 AND (trang_thai IN ('MOI', 'NHAN') OR cap_nhat_luc >= ?3) ORDER BY tao_luc ASC LIMIT 60`)
      .bind(may.cn, mocNgay(ngayKinhDoanh()), now - 15 * 60000),
    env.DB.prepare('SELECT username, ho_ten FROM tai_khoan WHERE username IN (SELECT nguoi_xu_ly FROM order_don WHERE chi_nhanh_id = ? AND tao_luc >= ?)').bind(may.cn, mocNgay(ngayKinhDoanh()))
  ]);
  const ten = new Map(tk.results.map(r => [r.username, r.ho_ten || r.username]));
  const exp = now + PUSH_NUT_HAN_MS;
  const orders = [];
  for (const d of rs.results) {
    let items = []; try { items = JSON.parse(d.items); } catch (e) {}
    const nd = pushNoiDung(d, items, ten.get(d.nguoi_xu_ly) || d.nguoi_xu_ly || '');
    const coNut = d.trang_thai === 'MOI' || d.trang_thai === 'NHAN';
    orders.push({ id: d.id, st: d.trang_thai, room: d.ten_phong, title: nd.title, body: nd.body, at: d.tao_luc, upd: d.cap_nhat_luc || d.tao_luc,
      act: coNut ? { u: may.u, cn: may.cn, exp, sig: await nutKy(env, d.id, may.u, may.cn, exp) } : null });
  }
  if (Math.random() < 0.05) await env.DB.prepare('UPDATE order_app_may SET lan_cuoi = ? WHERE dv = ?').bind(now, may.dv).run();
  return ok({ now, u: may.u, cn: may.cn, orders, ql: await qlThongBao(env, may, body.tbSau) });
}


/* ---------- App chế độ Quầy cho QUẢN LÝ CHI NHÁNH: Bảo trì / Đặt phòng (admin.html) + thông báo sự cố / đặt phòng ----------
   Hai công tắc ở admin.html → Cài đặt (bảng cai_dat dùng chung): app_ql_baotri, app_ql_thongbao. Chỉ tài khoản manager.
   - Thông báo: bmb-quanly-worker ghi bảng app_thong_bao (đúng các tin Telegram riêng gửi quản lý chi nhánh) rồi gọi
     /api/app/relay để rung chuông; app gọi app.sync kèm tbSau (id cuối đã thấy) → nhận phần mới.
   - Mở admin.html không đăng nhập lại: app.veAdmin ghi 1 vé dùng 1 lần (sso_ve, 60 giây) → admin.html#ve=… → sso_doi. */
const QL_VAI_TRO = ['manager'];
async function qlBangSan(env) {
  await env.DB.batch([
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS app_thong_bao (id INTEGER PRIMARY KEY AUTOINCREMENT, chi_nhanh_id TEXT NOT NULL,
      loai TEXT NOT NULL, ma TEXT NOT NULL DEFAULT '', tieu_de TEXT NOT NULL DEFAULT '', noi_dung TEXT NOT NULL DEFAULT '',
      muc_do INTEGER, im_lang INTEGER NOT NULL DEFAULT 0, tru_user TEXT NOT NULL DEFAULT '', tao_luc INTEGER NOT NULL)`),
    env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_app_thong_bao_cn ON app_thong_bao (chi_nhanh_id, id)'),
    env.DB.prepare('CREATE TABLE IF NOT EXISTS sso_ve (ve TEXT PRIMARY KEY, username TEXT NOT NULL, tao_luc INTEGER NOT NULL, het_han INTEGER NOT NULL)')
  ]);
}
let qlBangXong = false;
async function qlCaiDat(env) {
  const { results } = await env.DB.prepare(`SELECT khoa, gia_tri FROM cai_dat WHERE khoa IN ('app_ql_baotri', 'app_ql_thongbao')`).all();
  const m = {}; (results || []).forEach(r => { m[r.khoa] = r.gia_tri; });
  return { tabs: m.app_ql_baotri === 'Y', tb: m.app_ql_thongbao === 'Y' };
}
async function qlCo(env, vaiTro) {
  if (!QL_VAI_TRO.includes(vaiTro)) return { tabs: false, tb: false };
  return qlCaiDat(env);
}
/** Thông báo quản lý mới hơn tbSau. Lần đầu (app chưa có mốc: tbSau trống hoặc âm) chỉ trả mốc, không dồn tin cũ. */
async function qlThongBao(env, may, tbSau) {
  const dau = tbSau === undefined || tbSau === null || tbSau === '' || !(Number(tbSau) >= 0);
  const co = await qlCo(env, may.r);
  if (!co.tb) return { tabs: co.tabs, tb: [], moc: dau ? -1 : Math.floor(Number(tbSau)) };
  if (!qlBangXong) { await qlBangSan(env); qlBangXong = true; }
  const sau = dau ? 0 : Math.floor(Number(tbSau));
  if (dau) {
    const r = await env.DB.prepare('SELECT COALESCE(MAX(id), 0) AS m FROM app_thong_bao WHERE chi_nhanh_id = ?').bind(may.cn).first();
    return { tabs: co.tabs, tb: [], moc: (r && r.m) || 0 };
  }
  const { results } = await env.DB.prepare(`SELECT id, loai, ma, tieu_de, noi_dung, muc_do, im_lang, tru_user, tao_luc FROM app_thong_bao
      WHERE chi_nhanh_id = ?1 AND id > ?2 AND tao_luc > ?3 ORDER BY id ASC LIMIT 30`).bind(may.cn, sau, Date.now() - 24 * 3600000).all();
  let moc = sau;
  const tb = [];
  for (const x of results || []) {
    moc = Math.max(moc, x.id);
    if (x.tru_user && x.tru_user === may.u) continue;            // chính người này vừa làm: khỏi báo lại
    tb.push({ id: x.id, loai: x.loai, ma: x.ma, title: x.tieu_de, body: x.noi_dung, md: x.muc_do, im: !!x.im_lang, at: x.tao_luc });
  }
  return { tabs: co.tabs, tb, moc };
}
/** App xin vé mở admin.html (Bảo trì / Đặt phòng) đã đăng nhập sẵn */
async function appVeAdmin(env, body) {
  const may = await appMay(env, s(body.dk, 600));
  if (!may) return fail('may_het_han', 403, 'Máy này đã bị gỡ khỏi quầy — mở app và đăng nhập lại.');
  const co = await qlCo(env, may.r);
  if (!co.tabs) return fail('forbidden', 403, 'Chức năng Bảo trì / Đặt phòng trong app chưa được bật cho tài khoản này.');
  if (!qlBangXong) { await qlBangSan(env); qlBangXong = true; }
  const ve = b64uB(crypto.getRandomValues(new Uint8Array(24)));
  const now = Date.now();
  await env.DB.batch([
    env.DB.prepare('INSERT INTO sso_ve (ve, username, tao_luc, het_han) VALUES (?,?,?,?)').bind(ve, may.u, now, now + 60000),
    env.DB.prepare('DELETE FROM sso_ve WHERE het_han < ?').bind(now - 3600000)
  ]);
  return ok({ ve, url: 'https://boommusicbox.vn/admin.html' });
}

/* ---------- Kết nối Telegram riêng ngay trong quầy (quay.html) ----------
   Cùng cơ chế với admin.html → Cài đặt → Thông báo: mã dùng 1 lần (bảng tg_ma_ket_noi) → deep link t.me/<bot>?start=<mã> → bot (webhook nằm ở
   bmb-quanly-worker) ghi tg_chat_id vào tai_khoan. Worker này chỉ tạo mã / đọc trạng thái / tạm dừng / ngắt cho CHÍNH tài khoản đang đăng nhập.
   Người nhận tin "gọi lễ tân" = manager + quay đã kết nối (xem tgDon). */
let tgRiengXong = false;
async function tgRiengBangSan(env) {
  if (tgRiengXong) return;
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS tg_ma_ket_noi (ma TEXT PRIMARY KEY, username TEXT NOT NULL, het_han INTEGER NOT NULL)').run();
  tgRiengXong = true;
}
async function tgRiengBot(env) {
  const { results } = await env.DB.prepare(`SELECT khoa, gia_tri FROM cai_dat WHERE khoa IN ('tg_bot_token', 'tg_bot_username')`).all();
  const m = {}; (results || []).forEach(r => { m[r.khoa] = String(r.gia_tri || '').trim(); });
  let bot = m.tg_bot_username || '';
  if (!bot && m.tg_bot_token) {
    const j = await fetch('https://api.telegram.org/bot' + m.tg_bot_token + '/getMe', { signal: AbortSignal.timeout(5000) }).then(r => r.json()).catch(() => ({}));
    bot = (j && j.ok && j.result && j.result.username) || '';
  }
  return { coBot: !!m.tg_bot_token, bot };
}
async function tgRiengDoc(env, ss) {
  const [u, b] = await Promise.all([
    env.DB.prepare('SELECT tg_chat_id, tg_ten, tg_tam_dung, tg_ket_noi_luc FROM tai_khoan WHERE username = ?').bind(ss.u).first(),
    tgRiengBot(env)
  ]);
  return ok({ coBot: b.coBot, bot: b.bot, ketNoi: !!(u && u.tg_chat_id && u.tg_ket_noi_luc), ten: (u && u.tg_ten) || '', tamDung: !!(u && u.tg_tam_dung) });
}
async function tgRiengTrangThai(env, body) {
  const [ss, loi] = await canPhien(env, body);
  if (loi) return loi;
  await tgRiengBangSan(env);
  return tgRiengDoc(env, ss);
}
async function tgRiengTaoMa(env, body) {
  const [ss, loi] = await canPhien(env, body);
  if (loi) return loi;
  await tgRiengBangSan(env);
  const b = await tgRiengBot(env);
  if (!b.bot) return fail('chua_co_bot', 400, 'Hệ thống chưa cài bot Telegram — báo admin.');
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  const ma = [...crypto.getRandomValues(new Uint8Array(20))].map(x => A[x % A.length]).join('');
  const now = Date.now();
  await env.DB.batch([
    env.DB.prepare('DELETE FROM tg_ma_ket_noi WHERE het_han < ?').bind(now),      // chỉ dọn mã hết hạn (mã cũ của chính người này giữ lại tới khi kết nối xong)
    env.DB.prepare('INSERT INTO tg_ma_ket_noi (ma, username, het_han) VALUES (?,?,?)').bind(ma, ss.u, now + 15 * 60000)
  ]);
  return ok({ link: 'https://t.me/' + b.bot + '?start=' + ma });
}
async function tgRiengTamDung(env, body) {
  const [ss, loi] = await canPhien(env, body);
  if (loi) return loi;
  await env.DB.prepare('UPDATE tai_khoan SET tg_tam_dung = ? WHERE username = ?').bind(body.bat ? 1 : 0, ss.u).run();
  return tgRiengDoc(env, ss);
}
async function tgRiengNgat(env, body) {
  const [ss, loi] = await canPhien(env, body);
  if (loi) return loi;
  const u = await env.DB.prepare('SELECT tg_chat_id FROM tai_khoan WHERE username = ?').bind(ss.u).first();
  if (u && u.tg_chat_id) {
    try { const t = await tgToken(env); if (t) await tgGoi(t, 'sendMessage', { chat_id: u.tg_chat_id, text: '🔕 Đã ngắt kết nối Telegram từ màn Quầy.' }); } catch (e) {}
  }
  await env.DB.prepare(`UPDATE tai_khoan SET tg_chat_id = '', tg_ten = '', tg_tam_dung = 0, tg_ket_noi_luc = NULL WHERE username = ?`).bind(ss.u).run();
  return tgRiengDoc(env, ss);
}

/* ---------- API thông báo đẩy (action trong POST /api) ---------- */
async function pushKey(env) { return ok({ key: (await getVapid(env)).pub }); }
async function pushDangKy(env, body, request) {
  const [ss, loi] = await canPhien(env, body);
  if (loi) return loi;
  const sub = body.sub || {}, k = sub.keys || {};
  const ep = s(sub.endpoint, 800);
  let u; try { u = new URL(ep); } catch (e) { u = null; }
  if (!u || u.protocol !== 'https:') return fail('bad_endpoint', 400, 'Địa chỉ thông báo không hợp lệ.');
  const p256dh = s(k.p256dh, 200), auth = s(k.auth, 100);
  if (!p256dh || !auth) return fail('bad_keys', 400, 'Khoá thông báo không hợp lệ.');
  const dv = DV_Q_RE.test(s(body.dv, 40)) ? s(body.dv, 40) : '';
  await pushBangSan(env);
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO order_push_sub (endpoint, username, chi_nhanh_id, dv, p256dh, auth, ua, tao_luc, vt) VALUES (?,?,?,?,?,?,?,?,?)
        ON CONFLICT(endpoint) DO UPDATE SET username = excluded.username, chi_nhanh_id = excluded.chi_nhanh_id, dv = excluded.dv,
          p256dh = excluded.p256dh, auth = excluded.auth, ua = excluded.ua, tao_luc = excluded.tao_luc, vt = excluded.vt`)
      .bind(ep, ss.u, ss.b, dv, p256dh, auth, s(request.headers.get('User-Agent') || '', 160), Date.now(), ss.vt || ''),
    env.DB.prepare(`DELETE FROM order_push_sub WHERE username = ?1 AND endpoint NOT IN
        (SELECT endpoint FROM order_push_sub WHERE username = ?1 ORDER BY tao_luc DESC LIMIT ${PUSH_MAX_MAY_USER})`).bind(ss.u)
  ]);
  return ok({});
}
async function pushHuyDangKy(env, body) {
  const ep = s((body.sub && body.sub.endpoint) || body.endpoint, 800);
  if (!ep) return fail('missing_endpoint');
  await pushBangSan(env);
  await env.DB.prepare('DELETE FROM order_push_sub WHERE endpoint = ?').bind(ep).run();   // chỉ người giữ máy biết endpoint
  return ok({});
}
async function pushThu(env, body) {
  const [ss, loi] = await canPhien(env, body);
  if (loi) return loi;
  await pushBangSan(env);
  const ep = s(body.endpoint, 800);
  const sub = await env.DB.prepare('SELECT * FROM order_push_sub WHERE endpoint = ? AND username = ?').bind(ep, ss.u).first();
  if (!sub) return fail('chua_bat', 404, 'Máy này chưa bật thông báo.');
  const code = await sendPush(env, sub, { t: 'thu', title: '🔔 BMBPlayer · thử thông báo', body: 'Máy này sẽ nhận yêu cầu gọi lễ tân của chi nhánh đang chọn.', tag: 'thu', renotify: true }, { urgency: 'high', ttl: 120 });
  if (code >= 200 && code < 300) return ok({});
  return fail('gui_loi', 502, code === 404 || code === 410 ? 'Máy đã tắt thông báo — bấm Bật lại.' : 'Dịch vụ thông báo của trình duyệt chưa nhận (mã ' + code + '). Thử lại sau.');
}
/** Bấm nút trên thông báo: {orderId, act:'nhan'|'xong', u, cn, exp, sig} — chữ ký do Worker cấp lúc gửi thông báo cho đúng tài khoản đó */
async function pushBam(env, body, ctx) {
  const orderId = s(body.orderId, 40), act = s(body.act, 10), u = s(body.u, 40), cn = s(body.cn, 40), exp = Math.floor(Number(body.exp) || 0);
  if (!orderId || !['nhan', 'xong'].includes(act) || !u || !cn || !exp) return fail('missing_or_bad_params');
  if (Date.now() > exp) return fail('het_han', 403, 'Thông báo đã cũ — mở màn quầy để xử lý.');
  if (!same(s(body.sig, 40), await nutKy(env, orderId, u, cn, exp))) return fail('forbidden', 403, 'Nút không hợp lệ.');
  const tk = await env.DB.prepare('SELECT username, vai_tro, chi_nhanh_id FROM tai_khoan WHERE username = ? AND hoat_dong = 1').bind(u).first();
  if (!tk || !VAI_TRO_ORDER.includes(tk.vai_tro) || (tk.vai_tro !== 'admin' && tk.chi_nhanh_id !== cn))
    return fail('forbidden', 403, 'Tài khoản này không còn quyền xử lý đơn ở chi nhánh này.');
  const r = await doiTrangThai(env, ctx, orderId, act, cn, u);
  if (!r.ok) return fail(r.error, r.status || 400, r.msg);
  chayNen(ctx, tgDon(env, orderId, { nguoi: u }));
  chayNen(ctx, baoQuayDon(env, orderId, { nguoi: u }));
  return ok({ st: r.st });
}


/* ============================================================
   Ảnh món (menu mẫu + món riêng)
   Ảnh đã được trình duyệt cắt vuông, thu 256 px, nén WebP/JPEG (~10–25 KB) trước khi gửi lên.
   Lưu R2 (binding FILES) khóa mon/<10 ký tự đầu SHA-256>. Trong bảng menu, cột icon giữ 'img:<10 hex>'
   (không đổi cấu trúc D1). Cùng nội dung → cùng khóa nên không bị lưu trùng; phục vụ kèm cache 1 năm (immutable).
   ============================================================ */
const MON_ANH_MAX = 150 * 1024;
const MON_ANH_RE = /^\/mon\/([0-9a-f]{10})$/;
function loaiAnh(b) {
  if (b.length > 12 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return 'image/webp';
  if (b.length > 3 && b[0] === 0xFF && b[1] === 0xD8 && b[2] === 0xFF) return 'image/jpeg';
  if (b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4E && b[3] === 0x47) return 'image/png';
  return '';
}
async function monAnhTai(req, env, ch) {
  const ss = await getSession(env, { session: req.headers.get('x-session') || '' }).catch(() => null);
  if (!ss) return jres({ ok: false, error: 'unauthorized', msg: 'Phiên đã hết, đăng nhập lại.' }, 401, ch);
  if (!ss.suaMenu) return jres({ ok: false, error: 'forbidden', msg: 'Tài khoản chưa được cấp quyền sửa menu.' }, 403, ch);
  if (!env.FILES) return jres({ ok: false, error: 'no_r2', msg: 'Worker chưa gắn R2 (binding FILES).' }, 501, ch);
  const len = Number(req.headers.get('content-length') || 0);
  if (!len || len > MON_ANH_MAX) return jres({ ok: false, error: 'size', msg: 'Ảnh rỗng hoặc quá lớn (tối đa 150 KB sau khi nén).' }, 413, ch);
  const buf = await req.arrayBuffer();
  const u8 = new Uint8Array(buf), ct = loaiAnh(u8);
  if (buf.byteLength !== len || !ct) return jres({ ok: false, error: 'khong_phai_anh', msg: 'File không phải ảnh WebP/JPEG/PNG.' }, 400, ch);
  const dg = new Uint8Array(await crypto.subtle.digest('SHA-256', buf));
  const h = Array.from(dg.slice(0, 5), x => x.toString(16).padStart(2, '0')).join('');
  await env.FILES.put('mon/' + h, buf, { httpMetadata: { contentType: ct } });
  return jres({ ok: true, icon: 'img:' + h }, 200, ch);
}
async function monAnhDoc(env, h) {
  const o = env.FILES ? await env.FILES.get('mon/' + h) : null;
  if (!o) return new Response('Không có ảnh.', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'public, max-age=60' } });
  return new Response(o.body, { headers: { 'content-type': (o.httpMetadata && o.httpMetadata.contentType) || 'image/webp', 'cache-control': 'public, max-age=31536000, immutable', 'access-control-allow-origin': '*', 'x-content-type-options': 'nosniff' } });
}


/* ============================================================
   Phát hành APK (từ 10/2026) — thay cho việc chép dist/BMBPlayer.apk lên GitHub.
   Chỉ admin CAO NHẤT (tai_khoan.sieu_admin = 1) tải lên được, từ quay.html → Cài đặt.
   File nằm trong R2 (binding FILES, bucket bmbplayer-files) tại apk/BMBPlayer.apk; số phiên bản nằm ở bảng riêng order_app_phat_hanh
   (không đụng cai_dat dùng chung với app quản lý BMB).
     PUT /api/admin/apk?vc=&vn=&pk=   (header x-session)   tải lên + phát hành
     GET /api/app/ver                  {vc, vn, url}       công khai — APK hỏi để tự cập nhật
     GET /app.apk                      file APK mới nhất   công khai
   12/2026 thêm kênh BMBPlayer Lite (gói riêng vn.boommusicbox.bmbplayer.lite, app dự phòng không quầy):
     kênh do TÊN GÓI trong file quyết định (không chọn tay → không phát nhầm kênh); Lite giữ ở apk/BMBPlayer-lite.apk, khoá lite_vc/lite_vn/...
     GET /api/app/ver?k=lite → {vc, vn, url:/lite.apk};  GET /lite.apk
   ============================================================ */
const APK_KEY = 'apk/BMBPlayer.apk';
const APK_MAX = 60 * 1024 * 1024;
const APK_PKG = 'vn.boommusicbox.bmbplayer';
const APK_KENH = {
  full: { key: APK_KEY, pk: APK_PKG, tep: 'BMBPlayer.apk', pre: '', ten: 'BMBPlayer', duong: '/app.apk' },
  lite: { key: 'apk/BMBPlayer-lite.apk', pk: 'vn.boommusicbox.bmbplayer.lite', tep: 'BMBPlayer-Lite.apk', pre: 'lite_', ten: 'BMBPlayer Lite', duong: '/lite.apk' }
};
const apkKenhCuaGoi = pk => Object.keys(APK_KENH).find(k => APK_KENH[k].pk === pk) || '';
async function apkBang(env) {
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS order_app_phat_hanh (khoa TEXT PRIMARY KEY, gia_tri TEXT NOT NULL DEFAULT \'\')').run();
}
async function apkPhienBan(env, kenh) {
  const pre = (APK_KENH[kenh] || APK_KENH.full).pre;
  try {
    await apkBang(env);
    const { results } = await env.DB.prepare(`SELECT khoa, gia_tri FROM order_app_phat_hanh WHERE khoa IN (?,?,?,?)`).bind(pre + 'vc', pre + 'vn', pre + 'luc', pre + 'kb').all();
    const m = {}; for (const r of results) m[r.khoa.slice(pre.length)] = r.gia_tri;
    return { vc: Number(m.vc) || 0, vn: m.vn || '', luc: Number(m.luc) || 0, kb: Number(m.kb) || 0 };
  } catch (e) { return { vc: 0, vn: '', luc: 0, kb: 0 }; }
}
async function apkPhatHanh(req, env, u, ch) {
  const ss = await getSession(env, { session: req.headers.get('x-session') || '' }).catch(() => null);
  if (!ss) return jres({ ok: false, error: 'unauthorized', msg: 'Phiên đã hết, đăng nhập lại.' }, 401, ch);
  const tk = await env.DB.prepare('SELECT sieu_admin FROM tai_khoan WHERE username = ?').bind(ss.u).first();
  if (ss.r !== 'admin' || !tk || !(await laChuHTCap(env, Number(tk.sieu_admin) || 0)))
    return jres({ ok: false, error: 'forbidden', msg: 'Chỉ tài khoản hệ thống mới phát hành được APK.' }, 403, ch);
  if (!env.FILES) return jres({ ok: false, error: 'no_r2', msg: 'Worker chưa gắn R2 (binding FILES). Xem wrangler.toml.' }, 501, ch);
  const vc = Math.floor(Number(u.searchParams.get('vc')));
  const vn = s(u.searchParams.get('vn') || '', 20), pk = s(u.searchParams.get('pk') || '', 80);
  if (!(vc >= 1 && vc < 1e9) || !vn || !/^[0-9A-Za-z._-]+$/.test(vn)) return jres({ ok: false, error: 'ver', msg: 'Thiếu hoặc sai versionCode / versionName.' }, 400, ch);
  const kenh = apkKenhCuaGoi(pk), K = APK_KENH[kenh];
  if (!K) return jres({ ok: false, error: 'pkg', msg: 'Đây không phải APK BMBPlayer hay BMBPlayer Lite (' + APK_PKG + ', ' + APK_KENH.lite.pk + ').' }, 400, ch);
  const kHoi = s(u.searchParams.get('k') || '', 10);
  if (kHoi && kHoi !== kenh) return jres({ ok: false, error: 'kenh', msg: 'File là ' + K.ten + ' nhưng đang phát hành vào kênh khác. Chọn lại file.' }, 400, ch);
  const cu = await apkPhienBan(env, kenh);
  if (vc <= cu.vc) return jres({ ok: false, error: 'vc_thap', msg: 'versionCode ' + vc + ' không lớn hơn bản ' + K.ten + ' đang phát hành (' + cu.vc + '). Máy sẽ không cập nhật được.' }, 409, ch);
  const len = Number(req.headers.get('content-length') || 0);
  if (!len || len > APK_MAX) return jres({ ok: false, error: 'size', msg: 'File rỗng hoặc quá lớn (tối đa 60 MB).' }, 413, ch);
  const buf = await req.arrayBuffer();
  const mag = new Uint8Array(buf.slice(0, 4));
  if (buf.byteLength !== len || mag[0] !== 0x50 || mag[1] !== 0x4B) return jres({ ok: false, error: 'khong_phai_apk', msg: 'File không phải APK (zip).' }, 400, ch);
  await env.FILES.put(K.key, buf, { httpMetadata: { contentType: 'application/vnd.android.package-archive', contentDisposition: 'attachment; filename="' + K.tep + '"' } });
  await apkBang(env);
  const now = Date.now();
  await env.DB.batch([
    ...[['vc', String(vc)], ['vn', vn], ['luc', String(now)], ['kb', String(len)]].map(([k, v]) =>
      env.DB.prepare('INSERT INTO order_app_phat_hanh (khoa, gia_tri) VALUES (?,?) ON CONFLICT(khoa) DO UPDATE SET gia_tri = excluded.gia_tri').bind(K.pre + k, v)),
    ghiNhatKy(env, 'APK_RELEASE', ss.u + ' phát hành ' + K.ten + ' ' + vn + ' (' + vc + '), ' + Math.round(len / 1024) + ' KB')
  ]);
  return jres({ ok: true, vc, vn, kenh }, 200, ch);
}

/* ---------- Báo cáo sáng (7h55 mỗi ngày, gửi Telegram cho admin) ----------
   Gộp: sức khoẻ BMBPlayer 24 giờ qua + kho Việt + kho quốc tế. Chạy bằng Cron Trigger "55 0 * * *" (UTC) = 07:55 giờ Việt Nam (wrangler.toml → [triggers]).
   • BMBPlayer: đọc thẳng D1 (kn_sk, order_phong, order_don, kn_may, kn_canhbao). Chỉ nêu điều BẤT THƯỜNG so với trung bình 7 ngày trước; TV rớt mới tính là xấu (khớp tab Kết nối).
   • Kho: gọi /api/kho/stats, /grow, /channels của hai Worker kho bằng header x-pass. Cần KHO_VI_URL, KHO_EN_URL (biến) và KHO_VI_PASS, KHO_EN_PASS (Secret) — không sửa kho-worker.js.
   • Luôn ghi TÊN chi nhánh (knTenCn), không ghi mã.
   • bc_ngay: giữ bản chụp mỗi ngày (để so kho hôm nay với hôm qua) + dấu "đã gửi hôm nay" chống gửi đôi.
   • Tắt hẳn: đặt biến BAO_CAO_SANG = "0". Nút "Gửi thử báo cáo" ở quầy → Kết nối → Cảnh báo (admin.baoCaoThu) gửi cho riêng tài khoản bấm, không ghi dấu "đã gửi". */
async function bcBang(env) {
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS bc_ngay (ngay TEXT PRIMARY KEY, gia_tri TEXT NOT NULL DEFAULT '', luc INTEGER NOT NULL DEFAULT 0)`).run();
}
const bcSo = v => (Number.isFinite(+v) ? String(Math.round(+v)) : '—').replace(/\B(?=(\d{3})+(?!\d))/g, '.');
const bcGio = t => new Date(t + VN_MS).toISOString().slice(11, 16);
const bcTruoc = ms => { const p = Math.max(0, Math.round((Date.now() - ms) / 60000)); return p < 90 ? p + ' phút' : p < 2880 ? Math.round(p / 60) + ' giờ' : Math.round(p / 1440) + ' ngày'; };
const bcSoPhong = (a, b) => SAP_PHONG.compare(String(a), String(b));
const bcVer = v => String(v || '').split('.').map(x => parseInt(x, 10) || 0);
function bcSoVer(a, b) { const x = bcVer(a), y = bcVer(b); for (let i = 0; i < Math.max(x.length, y.length); i++) { const d = (x[i] || 0) - (y[i] || 0); if (d) return d; } return 0; }
function bcTrongTin(text) {                       // Telegram tối đa 4096 ký tự/tin: cắt theo dòng
  const out = []; let cur = '';
  for (const ln of text.split('\n')) {
    if (cur && cur.length + ln.length + 1 > 3800) { out.push(cur); cur = ''; }
    cur += (cur ? '\n' : '') + ln;
  }
  if (cur) out.push(cur);
  return out;
}

/* Rớt đồng loạt trong 24 giờ: nhiều TV KHÁC PHÒNG của cùng chi nhánh rớt trong cuaSo giây (cùng ngưỡng với cảnh báo Telegram) */
function bcDongLoat(rows, cfg) {
  const byCn = {};
  for (const r of rows) (byCn[r.cn] = byCn[r.cn] || []).push(r);
  const ev = [];
  for (const cn of Object.keys(byCn)) {
    const a = byCn[cn]; let i = 0, bo = 0;
    for (let j = 0; j < a.length; j++) {
      if (a[j].t < bo) continue;
      while (a[i].t < a[j].t - cfg.cuaSo * 1000) i++;
      const ph = new Map();
      for (let k = i; k <= j; k++) ph.set(a[k].phong_id, a[k].phong);
      if (ph.size >= cfg.nguong) { ev.push({ cn, t: a[j].t, n: ph.size, ph: [...ph.values()].sort(bcSoPhong) }); bo = a[j].t + 10 * 60000; }
    }
  }
  return ev.sort((x, y) => x.t - y.t);
}

async function bcBmb(env, now, ten) {
  await knBang(env);
  const t24 = now - 86400000, t8 = now - 8 * 86400000, t14 = now - 14 * 86400000;
  const thieu = [];
  const Q = async (nhan, sql, ...b) => { try { return ((await env.DB.prepare(sql).bind(...b).all()).results) || []; } catch (e) { thieu.push(nhan); return []; } };
  const [cfg, rot, minT, phat, loiPh, moQua, may, treo, cb] = await Promise.all([
    knCbDoc(env, true).catch(() => KN_CB_MAC_DINH),
    Q('rớt TV', `SELECT cn, phong_id, phong, t FROM kn_sk WHERE role = 'tv' AND t >= ? AND (ev = 'dut' OR (ev = 'cat' AND code = 4007)) ORDER BY t LIMIT 20000`, t8),
    Q('lịch sử', `SELECT MIN(t) AS m FROM kn_sk WHERE t >= ?`, t8),
    Q('chất lượng phát', `SELECT cn, phong_id, phong, dg FROM kn_sk WHERE ev = 'phat' AND t >= ? LIMIT 8000`, t24),
    Q('lỗi phòng', `SELECT cn, phong, COUNT(*) AS n FROM kn_sk WHERE ev = 'loi' AND t >= ? GROUP BY phong_id ORDER BY n DESC LIMIT 5`, t24),
    Q('phòng mở lâu', `SELECT ten_phong, chi_nhanh_id AS cn, mo_luc FROM order_phong WHERE dang_mo = 1 AND mo_luc IS NOT NULL AND mo_luc < ? ORDER BY mo_luc LIMIT 30`, t24),
    Q('phiên bản app', `SELECT cn, phong, role, ua FROM kn_may WHERE role IN ('tv','tablet') AND ua LIKE '%BMBPlayerApp/%' AND lan_noi >= ?`, t14),
    Q('đơn treo', `SELECT chi_nhanh_id AS cn, COUNT(*) AS n, MIN(tao_luc) AS cu FROM order_don WHERE trang_thai = 'MOI' AND tao_luc >= ? AND tao_luc < ? GROUP BY chi_nhanh_id`, t24, now - 30 * 60000),
    Q('cảnh báo đã gửi', `SELECT cn, luc, so FROM kn_canhbao WHERE luc >= ?`, t24)
  ]);
  const tn = cn => ten[cn] || 'chi nhánh khác';
  const mT = minT[0] && minT[0].m ? minT[0].m : now;
  const nenNgay = Math.min(7, Math.max(0, (t24 - Math.max(mT, t8)) / 86400000)), chia = Math.max(1, Math.round(nenNgay));    // số ngày LỊCH SỬ thật để so sánh (mới bật thì chưa đủ 7 ngày)
  const nen = nenNgay >= 2;
  const o = { mau: 0, viec: [], dong: [] };
  const nang = (m, v) => { o.mau = Math.max(o.mau, m); if (v) o.viec.push([m, v]); };

  /* TV rớt: theo chi nhánh / phòng, so với trung bình 7 ngày trước (b/7) */
  const ph = new Map(), cnS = new Map(), r24 = [];
  for (const r of rot) {
    const h = r.t >= t24;
    if (h) r24.push(r);
    let p = ph.get(r.phong_id); if (!p) ph.set(r.phong_id, p = { cn: r.cn, phong: r.phong, h: 0, b: 0 });
    let c = cnS.get(r.cn); if (!c) cnS.set(r.cn, c = { h: 0, b: 0, ph: new Set() });
    if (h) { p.h++; c.h++; c.ph.add(r.phong_id); } else { p.b++; c.b++; }
  }
  const tongH = [...cnS.values()].reduce((a, c) => a + c.h, 0), tongB = [...cnS.values()].reduce((a, c) => a + c.b, 0) / chia;
  o.dong.push('• TV rớt: <b>' + tongH + '</b> lần trong 24 giờ ' + (nen ? '(trung bình ' + chia + ' ngày trước: ' + (Math.round(tongB * 10) / 10) + '/ngày)' : '(chưa đủ lịch sử để so sánh: mới có ' + (Math.round(nenNgay * 10) / 10) + ' ngày dữ liệu trước đó)'));
  const cnRot = [...cnS.entries()].filter(([, c]) => c.h > 0).sort((a, b) => b[1].h - a[1].h);
  if (cnRot.length) o.dong.push('• Theo chi nhánh: ' + cnRot.map(([cn, c]) => escHtml(tn(cn)) + ' ' + c.h + ' lần/' + c.ph.size + ' phòng (TB ' + (Math.round(c.b / chia * 10) / 10) + ')').join(' · '));
  const bat = [...ph.values()].filter(p => p.h >= (nen ? 4 : 6) && p.h >= 2 * Math.max(1, p.b / chia)).sort((a, b) => b.h - a.h);
  if (bat.length) {
    o.dong.push('• Phòng rớt nhiều bất thường: ' + bat.slice(0, 5).map(p => '<b>' + escHtml(p.phong) + '</b> (' + escHtml(tn(p.cn)) + ') ' + p.h + ' lần, TB ' + (Math.round(p.b / chia * 10) / 10)).join(' · '));
    nang(bat.length >= 3 ? 2 : 1, bat.slice(0, 3).map(p => escHtml(p.phong) + ' ' + escHtml(tn(p.cn))).join(', ') + ': TV rớt nhiều bất thường → xem Quầy → Kết nối → Máy / IP; chỉ một phòng rớt riêng thường là nguồn, dây LAN hoặc wifi của TV');
  }
  const dl = bcDongLoat(r24, cfg);
  if (dl.length) {
    o.dong.push('• Rớt đồng loạt: <b>' + dl.length + '</b> lần — ' + dl.slice(0, 4).map(e => bcGio(e.t) + ' ' + escHtml(tn(e.cn)) + ' (' + e.n + ' TV: ' + escHtml(e.ph.slice(0, 6).join(', ')) + (e.ph.length > 6 ? '…' : '') + ')').join('; '));
    nang(dl.length >= 3 ? 2 : 1, 'Rớt đồng loạt ' + dl.length + ' lần ở ' + [...new Set(dl.map(e => escHtml(tn(e.cn))))].join(', ') + ' → nhiều phòng cùng lúc thường là router/đường mạng: xem Kết nối → Rớt đồng loạt, hỏi nhà mạng nếu lặp lại');
  } else o.dong.push('• Rớt đồng loạt: không có');
  if (cb.length) o.dong.push('• Đã gửi cảnh báo Telegram: ' + cb.length + ' chi nhánh (' + cb.map(x => escHtml(tn(x.cn)) + ' lúc ' + bcGio(x.luc)).join(', ') + ')');

  /* Phòng mở quá 24 giờ */
  if (moQua.length) {
    o.dong.push('• Phòng đang mở quá 24 giờ: ' + moQua.slice(0, 6).map(r => '<b>' + escHtml(r.ten_phong) + '</b> (' + escHtml(tn(r.cn)) + ') ' + bcTruoc(r.mo_luc)).join(' · ') + (moQua.length > 6 ? ' … +' + (moQua.length - 6) : ''));
    nang(1, 'Phòng mở quá 24 giờ: ' + moQua.slice(0, 4).map(r => escHtml(r.ten_phong) + ' ' + escHtml(tn(r.cn))).join(', ') + ' → hỏi quầy có quên đóng phòng không');
  }

  /* Chất lượng phát */
  if (phat.length) {
    const nhom = new Map();
    for (const r of phat) { let a = nhom.get(r.cn); if (!a) nhom.set(r.cn, a = []); a.push(r); }
    const xau = [];
    for (const [cn, a] of nhom) { const k = knPhatTk(a); if (k.n >= 30 && k.xau / k.n >= 0.15) xau.push(escHtml(tn(cn)) + ' ' + Math.round(k.xau * 100 / k.n) + '% bài giật/đứng hình (' + k.xau + '/' + k.n + ')'); }
    const yeu = [], nhomP = new Map();
    for (const r of phat) { let a = nhomP.get(r.phong_id); if (!a) nhomP.set(r.phong_id, a = { cn: r.cn, phong: r.phong, rows: [] }); a.rows.push(r); }
    for (const a of nhomP.values()) { const k = knPhatTk(a.rows); if (k.xau >= 5 && k.xau / k.n >= 0.3) yeu.push({ a, k }); }
    if (xau.length) { o.dong.push('• Chất lượng phát kém: ' + xau.join(' · ')); nang(1, 'Chất lượng phát kém ở ' + xau.length + ' chi nhánh → đặt giới hạn 720p cho box yếu (Kết nối → Máy)'); }
    if (yeu.length) o.dong.push('• Box có vẻ yếu: ' + yeu.sort((x, y) => y.k.xau - x.k.xau).slice(0, 4).map(({ a, k }) => '<b>' + escHtml(a.phong) + '</b> (' + escHtml(tn(a.cn)) + ') ' + k.xau + '/' + k.n).join(' · '));
  }

  /* Lỗi phòng (sự kiện 'loi') */
  const nLoi = loiPh.reduce((a, r) => a + r.n, 0);
  if (nLoi >= 20) { o.dong.push('• Lỗi phòng: ' + nLoi + ' — nhiều nhất ' + loiPh.slice(0, 3).map(r => escHtml(r.phong) + ' (' + escHtml(tn(r.cn)) + ') ' + r.n).join(', ')); nang(1, 'Có ' + nLoi + ' sự kiện lỗi phòng trong 24 giờ → xem Kết nối → Nhật ký, lọc "loi"'); }

  /* Đơn gọi phục vụ treo ở trạng thái mới > 30 phút */
  if (treo.length) {
    const n = treo.reduce((a, r) => a + r.n, 0);
    o.dong.push('• Đơn chưa ai tiếp nhận quá 30 phút: <b>' + n + '</b> (' + treo.map(r => escHtml(tn(r.cn)) + ' ' + r.n + ', cũ nhất ' + bcTruoc(r.cu)).join('; ') + ')');
    nang(n >= 3 ? 2 : 1, n + ' đơn gọi phục vụ treo ở trạng thái mới → nhắc quầy ' + treo.map(r => escHtml(tn(r.cn))).join(', '));
  }

  /* Máy còn app cũ (so với bản cao nhất đang thấy) */
  const dsApp = [];
  let cao = '';
  for (const r of may) { const m = /BMBPlayerApp\/([\d.]+)/.exec(r.ua || ''); if (!m) continue; dsApp.push({ r, v: m[1] }); if (!cao || bcSoVer(m[1], cao) > 0) cao = m[1]; }
  const cu = dsApp.filter(x => bcSoVer(x.v, cao) < 0);
  if (cu.length) o.dong.push('• Máy chưa lên app ' + cao + ': ' + cu.length + ' — ' + cu.slice(0, 6).map(x => '<b>' + escHtml(x.r.phong) + '</b> ' + (x.r.role === 'tv' ? 'TV' : 'MTB') + ' ' + x.v + ' (' + escHtml(tn(x.r.cn)) + ')').join(', ') + (cu.length > 6 ? ' …' : ''));

  const v = env.CF_VERSION_METADATA && env.CF_VERSION_METADATA.timestamp ? Date.parse(env.CF_VERSION_METADATA.timestamp) : 0;
  if (v && now - v < 86400000) o.dong.push('• Worker vừa được deploy lúc ' + bcGio(v) + ' ' + new Date(v + VN_MS).toISOString().slice(8, 10) + '/' + new Date(v + VN_MS).toISOString().slice(5, 7) + ' (các phòng rớt WebSocket vài giây là bình thường)');
  if (thieu.length) { o.dong.push('• ⚠ Không đọc được: ' + escHtml(thieu.join(', ')) + ' — số liệu mục này có thể thiếu'); nang(1, 'Báo cáo không đọc được dữ liệu: ' + escHtml(thieu.join(', '))); }
  return o;
}

/* Kho: đọc 3 API của Worker kho; lỗi thì báo thẳng trong báo cáo (kho im lặng là một sự cố) */
async function bcKhoDoc(env, k, nhan) {
  /* Ưu tiên Service Binding (env.KHO_VI / env.KHO_EN, khai báo ở wrangler.toml [[services]]): Worker gọi Worker qua địa chỉ workers.dev thường bị Cloudflare chặn (404, "error code: 1042"). Không có binding thì mới gọi bằng URL. */
  const bind = env['KHO_' + k] && typeof env['KHO_' + k].fetch === 'function' ? env['KHO_' + k] : null;
  const url = String(env['KHO_' + k + '_URL'] || '').replace(/\/+$/, ''), pass = String(env['KHO_' + k + '_PASS'] || '');
  if ((!url && !bind) || !pass) return { nhan, mau: 1, loi: 'chưa cấu hình (thiếu KHO_' + k + '_PASS' + (bind ? '' : ' hoặc KHO_' + k + '_URL') + ' trong Worker bmbplayer)' };
  const h = { 'x-pass': pass, 'Origin': 'https://bmb.id.vn' };
  const get = async p => {
    const init = { headers: h, signal: AbortSignal.timeout(8000) };
    const r = bind ? await bind.fetch('https://kho.internal' + p, init) : await fetch(url + p, init);
    if (!r.ok) {
      const tx = await r.text().catch(() => '');
      let d = {}; try { d = JSON.parse(tx); } catch (e) {}
      throw new Error(r.status === 401 ? 'sai mật khẩu kho' : d.reason === 'origin' ? 'kho chưa cho phép địa chỉ https://bmb.id.vn (ALLOWED_ORIGINS của kho)'
        : 'lỗi ' + r.status + (/1042/.test(tx) ? ' (error 1042: Worker không gọi được Worker qua địa chỉ workers.dev, cần Service Binding)' : tx && !d.error ? ' — ' + tx.replace(/\s+/g, ' ').slice(0, 80) : d.error ? ' — ' + String(d.error).slice(0, 80) : ''));
    }
    return r.json();
  };
  let s;
  try { s = await get('/api/kho/stats'); } catch (e) { return { nhan, mau: 2, loi: 'không đọc được kho — ' + (e && e.message ? e.message : 'không kết nối được') }; }
  const [g, c] = await Promise.all([get('/api/kho/grow').catch(() => null), get('/api/kho/channels').catch(() => null)]);
  return { nhan, s, g, c };
}
function bcKhoPhanTich(d, truoc, now, workerTen) {
  const o = { nhan: d.nhan, mau: 0, viec: [], dong: [], snap: null };
  const nang = (m, v) => { o.mau = Math.max(o.mau, m); if (v) o.viec.push([m, v]); };
  if (d.loi) { o.dong.push('• ⚠ ' + escHtml(d.loi)); nang(d.mau, d.nhan + ': ' + escHtml(d.loi)); return o; }
  const s = d.s, g = d.g, c = d.c;
  o.snap = { videos: s.videos || 0, songs: s.songs || 0 };
  const dv = truoc && truoc.videos != null ? s.videos - truoc.videos : null;
  o.dong.push('• ' + bcSo(s.videos) + ' bản · ' + bcSo(s.songs) + ' bài' + (dv != null ? ' (' + (dv >= 0 ? '+' : '') + bcSo(dv) + ' bản so với hôm qua)' : '') + ' · nguồn bật ' + (s.channelsOn || 0) + '/' + (s.channels || 0));
  o.dong.push('• 7 ngày: +' + bcSo(s.newSongs7 || 0) + ' bài / +' + bcSo(s.newVersions7 || 0) + ' bản · khách chọn 30 ngày: ' + bcSo(s.picks30 || 0));
  if (s.q7) o.dong.push('• Tìm hụt 7 ngày: ' + (s.miss7 || 0) + '/' + s.q7 + ' (' + Math.round((s.miss7 || 0) * 100 / s.q7) + '%)');

  if (!s.last) nang(1, d.nhan + ': kho chưa có lượt chạy nào → bấm ⚡ Quét nhanh trong kho.html và kiểm Cron Trigger');
  else if (now - s.last.at > 30 * 60000) { o.dong.push('• 🔴 Cron kho im ' + bcTruoc(s.last.at)); nang(2, d.nhan + ': lịch tự chạy (cron) im ' + bcTruoc(s.last.at) + ' → Cloudflare → Worker ' + workerTen + ' → Settings → Triggers: xoá rồi thêm lại */10 * * * *'); }
  else o.dong.push('• Cron kho chạy lúc ' + bcGio(s.last.at) + ' (cách ' + bcTruoc(s.last.at) + ')');

  const keys = (s.keys || []).filter(k => k.set), hong = keys.filter(k => k.bad);
  if (hong.length) {
    const het = hong.length >= keys.length;
    o.dong.push('• ' + (het ? '🔴' : '🟡') + ' Khoá YouTube hỏng: ' + hong.map(k => escHtml(k.name) + ' (' + escHtml((k.bad && k.bad.reason) || '') + ')').join(', '));
    nang(het ? 2 : 1, d.nhan + ': ' + (het ? 'MỌI khoá YouTube hỏng, kho không gọi được YouTube → tạo khoá mới cùng project Google và cập nhật secret' : 'một khoá YouTube hỏng, kho đang chạy bằng khoá dự phòng → thay khoá khi tiện'));
  } else if (s.keys && s.keys[1] && !s.keys[1].set) o.viec.push([0, d.nhan + ': chưa có khoá dự phòng → thêm secret YT_KEY_2 (khoá thứ hai trong CÙNG project Google)']);

  if (s.writeLimit && s.writesToday >= s.writeLimit * 0.8) { const het = s.writesToday >= s.writeLimit; o.dong.push('• ' + (het ? '🔴' : '🟡') + ' Ghi D1 hôm nay ' + bcSo(s.writesToday) + '/' + bcSo(s.writeLimit)); nang(het ? 2 : 1, d.nhan + ': ' + (het ? 'chạm trần ghi D1, kho tự dừng ghi tới ngày mới' : 'sắp chạm trần ghi D1') + ' → nếu không đang quét kênh lớn thì có thể Worker kho ghi lặp, cần kiểm tra'); }
  if (s.budget && s.unitsToday >= s.budget * 0.9) { o.dong.push('• 🟡 Đơn vị YouTube hôm nay ' + bcSo(s.unitsToday) + '/' + bcSo(s.budget)); nang(1, d.nhan + ': gần hết đơn vị YouTube trong ngày → tạm ngưng quét tay, đợi reset 14–15h'); }
  if (s.late > 0) { o.dong.push('• 🟡 ' + s.late + ' nguồn trễ hạn kiểm bài mới > 3 ngày' + (s.oldestDue ? ' (trễ nhất ' + bcTruoc(s.oldestDue) + ')' : '')); nang(1, d.nhan + ': ' + s.late + ' nguồn trễ hạn → bấm ⚡ Quét nhanh; nếu lặp lại thì tắt bớt nguồn có "bài riêng" thấp'); }
  if (s.refreshOldest && now - s.refreshOldest > 3 * 86400000) { o.dong.push('• 🟡 Làm mới tồn đọng: ' + bcSo(s.refreshDue || 0) + ' bản, cũ nhất ' + bcTruoc(s.refreshOldest)); nang(1, d.nhan + ': bản chờ làm mới tồn đọng ' + bcTruoc(s.refreshOldest)); }
  if (s.hotAt && now - s.hotAt > 3 * 86400000) { o.dong.push('• 🟡 Bài hot cập nhật lần cuối ' + bcTruoc(s.hotAt)); nang(1, d.nhan + ': danh sách bài hot đã ' + bcTruoc(s.hotAt) + ' chưa cập nhật → nếu dùng danh sách tay (hết hạn sau 30 ngày) thì dán lại, KHÔNG tick "Thay toàn bộ"'); }

  if (s.q7 >= 20 && (s.miss7 || 0) / s.q7 >= 0.15) {
    const top = ((g && g.misses) || []).filter(m => !m.searched || !m.added).slice(0, 5).map(m => escHtml(m.label || m.q) + ' (' + m.n + ')');
    nang(1, d.nhan + ': tìm hụt ' + Math.round((s.miss7 || 0) * 100 / s.q7) + '% trong 7 ngày' + (top.length ? ', nhiều nhất: ' + top.join(', ') : '') + ' → thêm kênh/ca sĩ phù hợp hoặc dán bài vào ô Bài hot');
  }
  if (!(s.newSongs7 > 0) && !(s.pendingFull > 0) && !(s.dueNow > 0)) { o.dong.push('• 🟡 Kho không tăng thêm trong 7 ngày'); nang(1, d.nhan + ': 7 ngày không có bài mới và đã quét xong mọi nguồn → thêm 2–3 kênh karaoke mới để kho lớn thêm'); }
  if (s.maxVideos && s.videos >= s.maxVideos * 0.9) { o.dong.push('• 🟡 Gần trần số bản: ' + bcSo(s.videos) + '/' + bcSo(s.maxVideos)); nang(1, d.nhan + ': gần trần ' + bcSo(s.maxVideos) + ' bản → tăng MAX_VIDEOS hoặc dọn bản ít dùng'); }
  const kem = ((c && c.channels) || []).filter(x => x.enabled !== false && x.rej && x.rej.seen >= 50 && (x.rej.ok || 0) * 100 / x.rej.seen < 20);
  if (kem.length) { o.dong.push('• 🟡 Kênh nhận dưới 20%: ' + kem.slice(0, 3).map(x => escHtml(x.title) + ' ' + Math.round((x.rej.ok || 0) * 100 / x.rej.seen) + '%').join(', ')); nang(1, d.nhan + ': ' + kem.length + ' kênh bị loại gần hết (thường tắt nhúng/thiếu chữ karaoke) → thay bằng kênh khác'); }
  return o;
}

/* 🎧 Kho nghe trong báo cáo sáng: đọc /api/nghe/stats của Worker kho-nghe (Service Binding KHO_NGHE) — mix khách nghe được, mix chờ duyệt,
   mix vừa hỏng (kho kiểm nhúng hằng ngày / TV báo trong 30 giờ qua, đã tự ẩn khỏi khách), khoá YouTube, lịch tự chạy của kho. */
async function bcNghe(env, now) {
  const o = { mau: 0, viec: [], dong: [] };
  const cfg = await ngheCfg(env);
  if (!ngheCoBat(cfg)) return o;
  if (!ngheKho(env)) {
    o.dong.push('• ⚠ Chưa nối Kho nghe (thiếu Service Binding KHO_NGHE hoặc Secret KHO_NGHE_PASS trong Worker bmbplayer)');
    o.viec.push([0, 'Kho nghe: chưa nối với Worker bmbplayer → xem hướng dẫn cài Kho nghe']);
    return o;
  }
  let st;
  try { st = await ngheGoi(env, '/api/nghe/stats'); }
  catch (e) { o.mau = 1; o.dong.push('• ⚠ Không đọc được Kho nghe — ' + escHtml(e.message)); o.viec.push([1, 'Kho nghe: không đọc được (' + escHtml(e.message) + ') → kiểm tra Worker kho-nghe trong Cloudflare']); return o; }
  const tt = await ngheDongBo(env, true).catch(() => null);
  const mx = st.mixes || {}, sr = st.sources || {};
  o.dong.push('• Khách nghe được ' + (mx.live || 0) + ' mix · chờ duyệt ' + (mx.cho || 0) + (mx.cho7 ? ' (+' + mx.cho7 + ' trong 7 ngày)' : '') + ' · ' + (sr.on || 0) + ' nguồn đang gom · lượt chọn 30 ngày: ' + (st.picks30 || 0));
  const ds = (st.badNew || []).slice(0, 6).map(r => '«' + escHtml(String(r.title || '').slice(0, 50)) + '»');
  if (ds.length) {
    o.mau = 1; o.dong.push('• 🟡 Mix vừa hỏng (đã tự ẩn khỏi khách): ' + ds.join(', '));
    o.viec.push([1, 'Kho nghe: ' + ds.length + ' mix không còn phát nhúng được → ' + ds.join(', ') + ' — duyệt thêm mix khác (kho.html → 🎧 Kho nghe), hoặc bấm ↺ nếu TV báo nhầm']);
  }
  if (cfg.on && !(mx.live > 0)) { o.mau = Math.max(o.mau, 1); o.viec.push([1, 'Kho nghe: không có mix nào khách nghe được → khách không thấy ô Nghe nhạc. Duyệt mix ở kho.html → 🎧 Kho nghe']); }
  else if (mx.cho > 0) o.viec.push([0, 'Kho nghe: ' + mx.cho + ' mix đang chờ duyệt (kho.html → 🎧 Kho nghe → Chờ duyệt)']);
  const keys = (st.keys || []).filter(k => k.set), hong = keys.filter(k => k.bad);
  if (hong.length) { const het = hong.length >= keys.length; o.mau = Math.max(o.mau, het ? 2 : 1); o.dong.push('• ' + (het ? '🔴' : '🟡') + ' Khoá YouTube của Kho nghe hỏng: ' + hong.map(k => escHtml(k.name)).join(', '));
    o.viec.push([het ? 2 : 1, 'Kho nghe: ' + (het ? 'mọi khoá YouTube hỏng, kho không kiểm nhúng được' : 'một khoá YouTube hỏng') + ' → cập nhật Secret YT_KEY của Worker kho-nghe']); }
  if (!st.last || now - st.last.at > 2 * 3600000) { o.mau = Math.max(o.mau, 1); o.dong.push('• 🟡 Kho nghe chưa tự chạy ' + (st.last ? bcTruoc(st.last.at) : 'lần nào'));
    o.viec.push([1, 'Kho nghe: lịch tự chạy im ' + (st.last ? bcTruoc(st.last.at) : '(chưa chạy lần nào)') + ' → Cloudflare → Worker kho-nghe → Settings → Triggers: thêm Cron Trigger */15 * * * *']); }
  if (tt && tt.err) { o.mau = Math.max(o.mau, 1); o.dong.push('• 🟡 Đồng bộ danh sách mix sang BMBPlayer lỗi: ' + escHtml(tt.err)); }
  return o;
}

async function bcLap(env, opt = {}) {
  const now = Date.now();
  await bcBang(env);
  const ten = await knTenCn(env).catch(() => ({}));
  const ngay = new Date(now + VN_MS).toISOString().slice(0, 10), hom = new Date(now + VN_MS - 86400000).toISOString().slice(0, 10);
  const truocRow = await env.DB.prepare('SELECT gia_tri FROM bc_ngay WHERE ngay = ?').bind(hom).first().catch(() => null);
  let truoc = {}; try { truoc = JSON.parse((truocRow && truocRow.gia_tri) || '{}'); } catch (e) {}
  const [bmb, dvi, den, nas, ng] = await Promise.all([
    bcBmb(env, now, ten).catch(e => ({ mau: 1, viec: [[1, 'BMBPlayer: không lập được mục này (' + escHtml(e && e.message) + ')']], dong: ['• ⚠ Lỗi khi đọc dữ liệu BMBPlayer'] })),
    bcKhoDoc(env, 'VI', 'Kho Việt'), bcKhoDoc(env, 'EN', 'Kho quốc tế'),
    bcNas(env, now, ten).catch(e => ({ mau: 0, viec: [], dong: ['• ⚠ Không đọc được số liệu NAS (' + escHtml(e && e.message) + ')'] })),
    bcNghe(env, now).catch(e => ({ mau: 0, viec: [], dong: ['• ⚠ Không đọc được số liệu Nghe nhạc (' + escHtml(e && e.message) + ')'] }))
  ]);
  const vi = bcKhoPhanTich(dvi, truoc.vi, now, 'kho-karaoke'), en = bcKhoPhanTich(den, truoc.en, now, 'kho-karaoke-en');
  const mau = Math.max(bmb.mau, nas.mau, ng.mau, vi.mau, en.mau);
  const viec = [...bmb.viec, ...nas.viec, ...ng.viec, ...vi.viec, ...en.viec].sort((a, b) => b[0] - a[0]);
  const viecCan = viec.filter(v => v[0] >= 1), viecGoiY = viec.filter(v => v[0] === 0);
  const dm = new Date(now + VN_MS).toISOString(), nhan = dm.slice(8, 10) + '/' + dm.slice(5, 7);
  const L = [];
  L.push((mau >= 2 ? '🔴' : mau === 1 ? '🟡' : '🟢') + ' <b>BMB sáng ' + nhan + ' — ' + (mau === 0 ? 'mọi thứ ổn' : viecCan.length + ' việc cần để ý') + '</b>');
  if (viecCan.length) {
    L.push('', '<b>Cần làm hôm nay</b>');
    viecCan.slice(0, 8).forEach((v, i) => L.push((i + 1) + '. ' + (v[0] >= 2 ? '🔴 ' : '') + v[1]));
    if (viecCan.length > 8) L.push('Còn ' + (viecCan.length - 8) + ' việc nhẹ hơn: ' + viecCan.slice(8).map(v => v[1].split(' → ')[0]).join('; ').slice(0, 700));
  }
  if (viecGoiY.length) { L.push('', '<i>Gợi ý:</i>'); viecGoiY.slice(0, 3).forEach(v => L.push('• ' + v[1])); }
  L.push('', '<b>📺 BMBPlayer — 24 giờ qua</b>', ...bmb.dong);
  if (nas.dong.length) L.push('', '<b>📀 NAS quán — 24 giờ qua</b>', ...nas.dong);
  if (ng.dong.length) L.push('', '<b>🎧 Nghe nhạc</b>', ...ng.dong);
  L.push('', '<b>🎵 ' + vi.nhan + '</b>', ...vi.dong);
  L.push('', '<b>🌐 ' + en.nhan + '</b>', ...en.dong);
  L.push('', '<i>Chi tiết: Quầy → 🔌 Kết nối · kho.html. Chỉ nêu điều bất thường so với những ngày trước (tối đa 7 ngày); màu đỏ chỉ dành cho TV rớt.</i>');
  return { text: L.join('\n'), ngay, snap: { vi: vi.snap || truoc.vi || null, en: en.snap || truoc.en || null }, mau };
}

async function baoCaoSang(env, opt = {}) {
  if (!opt.thu && String(env.BAO_CAO_SANG || '1') === '0') return { gui: 0, lyDo: 'tat' };
  const [token, chats] = await Promise.all([tgToken(env), opt.chat ? Promise.resolve([String(opt.chat)]) : knCbNguoiNhan(env)]);
  if (!token || !chats.length) return { gui: 0, lyDo: !token ? 'chua_co_bot' : 'chua_co_nguoi_nhan' };
  await bcBang(env);
  const ngay = new Date(Date.now() + VN_MS).toISOString().slice(0, 10);
  if (!opt.thu) {                                  // chống gửi đôi nếu Cron chạy lặp
    const r = await env.DB.prepare(`INSERT OR IGNORE INTO bc_ngay (ngay, gia_tri, luc) VALUES (?, '', ?)`).bind('gui-' + ngay, Date.now()).run();
    if (!r.meta || !r.meta.changes) return { gui: 0, lyDo: 'da_gui' };
  }
  let bc;
  try { bc = await bcLap(env, opt); }
  catch (e) { if (!opt.thu) await env.DB.prepare('DELETE FROM bc_ngay WHERE ngay = ?').bind('gui-' + ngay).run().catch(() => {}); throw e; }
  const tin = bcTrongTin(bc.text);
  let guiDuoc = 0;
  for (const c of chats) {
    for (const t of tin) {
      const r = await tgGoi(token, 'sendMessage', { chat_id: c, text: (opt.thu ? '🧪 <i>Bản gửi thử</i>\n' : '') + t, parse_mode: 'HTML', disable_web_page_preview: true }).catch(() => null);
      if (r && r.ok) guiDuoc++;
    }
  }
  if (!opt.thu) {
    if (guiDuoc) await env.DB.prepare(`INSERT INTO bc_ngay (ngay, gia_tri, luc) VALUES (?,?,?) ON CONFLICT(ngay) DO UPDATE SET gia_tri = excluded.gia_tri, luc = excluded.luc`).bind(bc.ngay, JSON.stringify(bc.snap), Date.now()).run().catch(() => {});
    else await env.DB.prepare('DELETE FROM bc_ngay WHERE ngay = ?').bind('gui-' + ngay).run().catch(() => {});     // gửi hụt hết → cho phép thử lại
    await env.DB.prepare('DELETE FROM bc_ngay WHERE ngay < ? AND ngay NOT LIKE ?').bind(new Date(Date.now() + VN_MS - 40 * 86400000).toISOString().slice(0, 10), 'gui-%').run().catch(() => {});
  }
  return { gui: guiDuoc, mau: bc.mau };
}
/** Quầy → Kết nối → Cảnh báo: gửi thử tin cảnh báo lối thoát YouTube cho riêng tài khoản bấm, kèm tình trạng hiện tại của hai kho (kiểm luôn biến KHO_*_PASS). */
async function adminWebCbThu(env, body) {
  const [q, loi] = await knPhien(env, body);
  if (loi) return loi;
  const [token, tg] = await Promise.all([tgToken(env), env.DB.prepare('SELECT tg_chat_id FROM tai_khoan WHERE username = ?').bind(q.ss.u).first()]);
  if (!token) return fail('chua_co_bot', 400, 'Hệ thống chưa cài bot Telegram.');
  if (!tg || !tg.tg_chat_id) return fail('chua_ket_noi', 400, 'Tài khoản admin này chưa kết nối Telegram.');
  const now = Date.now(), dong = [], kq = {};
  for (const [k, nhan] of [['VI', 'Kho Việt'], ['EN', 'Kho quốc tế (EN)']]) {
    const w = await webTtKho(env, k);
    kq[k] = !w ? 'chua' : w.loi ? 'loi' : 'ok';
    if (!w) { dong.push('⚪ ' + nhan + ': Worker này chưa nối tới kho (thiếu KHO_' + k + ' hoặc KHO_' + k + '_URL), sẽ không cảnh báo được.'); continue; }
    if (w.loi) { dong.push('🔴 ' + nhan + ': ' + escHtml(w.loi) + ', sẽ không cảnh báo được.'); continue; }
    const hom = (w.byDay || [])[0] || {};
    const tt = w.pausedUntil > now ? '🚫 đang tự nghỉ vì bị chặn' : w.streak > 0 ? (w.failKind === 'blocked' ? '🚫 đang bị chặn' : '⚠️ đang đọc không ra video') + ' (' + w.streak + ' lần liền)' : '✅ đang chạy bình thường';
    dong.push('• ' + nhan + ': ' + tt + '. Từ 7h sáng nay: ' + (hom.used || 0) + ' lượt, bị chặn ' + (hom.blocked || 0) + ', đọc lỗi ' + (hom.format || 0) + '.');
  }
  const tin = '🧪 <b>Thử cảnh báo lối thoát YouTube</b>\nKhi YouTube chặn, hoặc trang trả về mà đọc không ra video 3 lần liền, máy chủ nhắn tin như thế này cho chủ hệ thống (kiểm mỗi 30 phút, từ 23h đến 7h im lặng, sáng gửi bù).\n\n' + dong.join('\n') + '\n🕐 ' + new Date(now + VN_MS).toISOString().slice(11, 16);
  const r = await tgGoi(token, 'sendMessage', { chat_id: tg.tg_chat_id, text: tin, parse_mode: 'HTML', disable_web_page_preview: true }).catch(() => null);
  return r && r.ok ? ok({ guiDuoc: true, kho: kq }) : fail('gui_loi', 502, 'Telegram không nhận tin (đã chặn bot hoặc ngắt kết nối?).');
}
async function adminBaoCaoThu(env, body) {
  const [q, loi] = await knPhien(env, body);
  if (loi) return loi;
  const [token, tg] = await Promise.all([tgToken(env), env.DB.prepare('SELECT tg_chat_id FROM tai_khoan WHERE username = ?').bind(q.ss.u).first()]);
  if (!token) return fail('chua_co_bot', 400, 'Hệ thống chưa cài bot Telegram.');
  if (!tg || !tg.tg_chat_id) return fail('chua_ket_noi', 400, 'Tài khoản admin này chưa kết nối Telegram.');
  const r = await baoCaoSang(env, { thu: true, chat: tg.tg_chat_id });
  return r.gui ? ok({ guiDuoc: true }) : fail('gui_loi', 502, 'Telegram không nhận tin (đã chặn bot hoặc ngắt kết nối?).');
}

/* ---------- 26/12/2026: HỎI BẰNG LỜI (Claude/Duet) — cổng nội bộ cho Worker bmb-quanly-worker, CHỈ ĐỌC ----------
   Worker quản lý gọi qua Service Binding (entrypoint "NoiBo"). Không có đường nào từ Internet vào lớp này.
   phong = phòng nào đang mở, đang hát bài gì, nguồn nào · r2 = độ phủ và tỉ lệ phát từ R2 theo ngày · loiThoat = số lần kho tìm bằng trang YouTube. */
async function hoiPhong(env, cn) {
  await liteBang(env).catch(() => {});
  const lite = await liteLa(env, cn);
  const rs = await env.DB.prepare('SELECT id, ten_phong, dang_mo, mo_luc FROM order_phong WHERE chi_nhanh_id = ?').bind(cn).all();
  const phong = await Promise.all((rs.results || []).sort(sapPhong).map(async r => {
    let st = {};
    try { st = await call(roomStub(env, r.id), '/status', { id: r.id, open: !!r.dang_mo, mo: r.mo_luc || 0 }); } catch (e) { console.error('hoiPhong', r.id, e); st = { err: 1 }; }
    return { ten: r.ten_phong, mo: lite || !!r.dang_mo, moLuc: lite ? 0 : r.mo_luc || 0, tv: !!st.tv, ph: st.ph || null, loi: st.err ? 1 : 0 };
  }));
  return { lite, phong, now: Date.now() };
}
const hoiNgay = (o) => {                                                           // khoảng ngày được hỏi: kết thúc ở `den`, dài `soNgay`
  const den = /^\d{4}-\d{2}-\d{2}$/.test(o && o.den || '') ? o.den : ngayKinhDoanh();
  const soNgay = Math.max(1, Math.min(31, Math.round(+(o && o.soNgay)) || 1));
  const cuoi = Date.parse(den + 'T00:00:00Z');
  return Array.from({ length: soNgay }, (_, i) => new Date(cuoi - (soNgay - 1 - i) * 86400000).toISOString().slice(0, 10));
};
async function hoiR2(env, o) {
  await libBang(env);
  const ngay = hoiNgay(o), tu = ngay[0], den = ngay[ngay.length - 1], cn = s(o && o.cn, 40);
  const w = cn ? ' AND cn = ?' : '', b = cn ? [tu, den, cn] : [tu, den];
  const co = (sql, ...x) => env.DB.prepare(sql).bind(...x).all().then(r => r.results || []);
  const [chon, phat, dauChon, dauPhat] = await Promise.all([
    co(`SELECT ngay, id, SUM(n) AS n FROM bai_chon WHERE ngay >= ? AND ngay <= ?${w} GROUP BY ngay, id`, ...b),
    co(`SELECT ngay, cn, src, SUM(n) AS n FROM lib_dem WHERE ngay >= ? AND ngay <= ?${w} GROUP BY ngay, cn, src`, ...b),
    env.DB.prepare('SELECT MIN(ngay) AS d FROM bai_chon').first(),
    env.DB.prepare('SELECT MIN(ngay) AS d FROM lib_dem').first()
  ]);
  let coR2 = null, top = [];
  if (env.TVDB) try {
    const tv = (sql, ...x) => env.TVDB.prepare(sql).bind(...x).all().then(r => r.results || []);
    coR2 = new Set((await tv(`SELECT DISTINCT vid FROM r2f WHERE size > 0 AND vid IN (SELECT value FROM json_each(?))`, JSON.stringify([...new Set(chon.map(r => r.id))]))).map(r => r.vid));
    top = (await tv('SELECT kho, last_at, report FROM kho_cfg')).map(c => ({ kho: c.kho, luc: +c.last_at || 0, muc: (tqJson(c.report).tiers || []).map(t => ({ top: t.top, can: t.files, co: t.have, pct: t.pct })) }));
  } catch (e) { console.error('hoiR2 tvdb', e && e.message); coR2 = null; }
  const theoNgay = {}, theoCn = {};
  const o0 = () => ({ r2: 0, nas: 0, yt: 0 });
  for (const d of ngay) theoNgay[d] = { ngay: d, luot: 0, co: coR2 ? 0 : null, phat: o0() };
  for (const r of chon) { const x = theoNgay[r.ngay]; if (!x) continue; x.luot += +r.n || 0; if (coR2 && coR2.has(r.id)) x.co += +r.n || 0; }
  for (const r of phat) {
    if (!['r2', 'nas', 'yt'].includes(r.src)) continue;                            // r2hd/nashd đã nằm trong r2/nas, loi đã tính ở yt
    const x = theoNgay[r.ngay]; if (!x) continue;
    x.phat[r.src] += +r.n || 0;
    (theoCn[r.cn] = theoCn[r.cn] || o0())[r.src] += +r.n || 0;
  }
  return { ngay: ngay.map(d => theoNgay[d]), cn: theoCn, top, tuNgayChon: (dauChon && dauChon.d) || '', tuNgayPhat: (dauPhat && dauPhat.d) || '', homNay: ngayKinhDoanh(), now: Date.now() };
}
/* Đọc thẳng bộ đếm trong D1 của hai kho (bảng meta, khoá web:<tên>:<ngày UTC> do kho-worker ghi) — kho Worker đang bận cũng vẫn trả lời được. */
async function hoiLoiThoat(env, o) {
  const homNay = new Date().toISOString().slice(0, 10);                            // kho đếm theo ngày UTC = từ 7h sáng giờ VN
  const ngay = hoiNgay({ den: (o && o.den) || homNay, soNgay: o && o.soNgay });
  const ten = { dung: 'web:', ra: 'web:found:', chan: 'web:blocked:', sai: 'web:format:', trong: 'web:empty:' };
  const khoa = JSON.stringify(ngay.flatMap(d => Object.values(ten).map(t => t + d)));
  const ds = [];
  for (const [k, nhan, db] of [['vi', 'Kho Việt', env.KHO_VI_DB], ['en', 'Kho quốc tế', env.KHO_EN_DB]]) {
    const x = { k, ten: nhan };
    try {
      if (!db) throw new Error('chưa nối D1');
      const m = {};
      for (const r of (await db.prepare(`SELECT k, v FROM meta WHERE k IN (SELECT value FROM json_each(?))`).bind(khoa).all()).results || []) m[r.k] = +r.v || 0;
      x.ngay = ngay.map(d => Object.assign({ ngay: d }, Object.fromEntries(Object.entries(ten).map(([n, t]) => [n, m[t + d] || 0]))));
    } catch (e) { console.error('hoiLoiThoat', k, e && e.message); x.loi = 'chưa đọc được'; }
    ds.push(x);
  }
  return { ds, homNay };
}
export class NoiBo extends WorkerEntrypoint {
  phong(cn) { return hoiPhong(this.env, s(cn, 40)); }
  r2(o) { return hoiR2(this.env, o); }
  loiThoat(o) { return hoiLoiThoat(this.env, o); }
  async fetch() { return new Response('not found', { status: 404 }); }
}

export default {
  async scheduled(event, env, ctx){      // Cron Trigger (wrangler.toml → [triggers]): báo cáo sáng 07:55 giờ Việt Nam
    if(event.cron === '*/30 * * * *'){ ctx.waitUntil(canhBaoLoi(env).catch(e => console.error('canhBaoLoi', e))); ctx.waitUntil(canhBaoHetLuot(env).catch(e => console.error('canhBaoHetLuot', e))); ctx.waitUntil(canhBaoLoiThoatWeb(env).catch(e => console.error('canhBaoLoiThoatWeb', e))); }      // 12/2026: cảnh báo lỗi phát tăng bất thường
    else ctx.waitUntil(baoCaoSang(env).catch(e => console.error('baoCaoSang', e)));
  },
  async fetch(req, env, ctx){
    const u = new URL(req.url);
    if(!env.SECRET) return jres({ error: 'Worker chưa đặt secret SECRET' }, 500);

    /* Nút bấm Telegram: bmb-quanly-worker (nơi đặt webhook của bot) chuyển callback "od:" sang đây, kèm header x-relay-secret = secret TG_RELAY_SECRET */
    if(u.pathname === '/api/tg/relay' && req.method === 'POST'){
      const kho = String(env.TG_RELAY_SECRET || '');
      if(!kho) return new Response('not found', { status: 404 });
      const gui = req.headers.get('x-relay-secret') || '';
      if(gui.length !== kho.length || !same(gui, kho)) return new Response('forbidden', { status: 403 });
      const up = await req.json().catch(() => null);
      if(up && up.callback_query) await tgCallback(env, ctx, up.callback_query);
      return jres({ ok: true });
    }

    /* bmb-quanly-worker vừa ghi thông báo quản lý (sự cố / đặt phòng) → rung chuông chi nhánh để app quản lý lấy về ngay.
       Cùng secret với nút Telegram: TG_RELAY_SECRET (ở đây) = BMBPLAYER_RELAY_SECRET (bên bmb-quanly-worker). */
    if(u.pathname === '/api/app/relay' && req.method === 'POST'){
      const kho = String(env.TG_RELAY_SECRET || '');
      if(!kho) return new Response('not found', { status: 404 });
      const gui = req.headers.get('x-relay-secret') || '';
      if(gui.length !== kho.length || !same(gui, kho)) return new Response('forbidden', { status: 403 });
      const b = await req.json().catch(() => ({}));
      const cn = String(b.cn || '').slice(0, 40);
      if(cn) ctx.waitUntil(pokeQuay(env, cn, 'ql'));
      return jres({ ok: true });
    }

    /* Ảnh món: GET /mon/<hash> (công khai, cache dài) · PUT /api/admin/mon-anh (cần phiên có quyền sửa menu) */
    { const mm = MON_ANH_RE.exec(u.pathname); if(mm && req.method === 'GET') return monAnhDoc(env, mm[1]); }
    if(u.pathname === '/api/admin/mon-anh'){
      const ch0 = cors(req, env), org = req.headers.get('Origin');
      if(org && !origins(env).includes(org)) return jres({ ok: false, error: 'origin' }, 403, ch0);
      if(req.method === 'OPTIONS') return new Response(null, { status: 204, headers: ch0 });
      if(req.method === 'PUT') return monAnhTai(req, env, ch0);
      return jres({ ok: false, error: 'method' }, 405, ch0);
    }

    /* Phát hành / tự cập nhật APK (xem khối "Phát hành APK" phía trên) */
    if(u.pathname === '/api/app/ver' && req.method === 'GET'){
      const kenh = u.searchParams.get('k') === 'lite' ? 'lite' : 'full';
      const v = await apkPhienBan(env, kenh);
      return jres({ vc: v.vc, vn: v.vn, url: u.origin + APK_KENH[kenh].duong }, 200, { 'Access-Control-Allow-Origin': '*' });
    }
    if((u.pathname === '/app.apk' || u.pathname === '/lite.apk') && req.method === 'GET'){
      const K = APK_KENH[u.pathname === '/lite.apk' ? 'lite' : 'full'];
      const o = env.FILES ? await env.FILES.get(K.key) : null;
      if(!o) return new Response('Chưa phát hành bản ' + K.ten + ' nào.', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8' } });
      return new Response(o.body, { headers: { 'content-type': 'application/vnd.android.package-archive', 'content-disposition': 'attachment; filename="' + K.tep + '"', 'content-length': String(o.size), 'cache-control': 'no-store' } });
    }
    if(u.pathname === '/api/admin/apk'){
      const ch0 = cors(req, env), org = req.headers.get('Origin');
      if(org && !origins(env).includes(org)) return jres({ ok: false, error: 'origin' }, 403, ch0);
      if(req.method === 'OPTIONS') return new Response(null, { status: 204, headers: ch0 });
      if(req.method === 'GET'){                                   // quay.html hỏi bản đang phát hành (cần phiên quầy)
        const ss = await getSession(env, { session: req.headers.get('x-session') || '' }).catch(() => null);
        if(!ss) return jres({ ok: false, error: 'unauthorized' }, 401, ch0);
        return jres(Object.assign({ ok: true, r2: !!env.FILES }, await apkPhienBan(env, 'full'), { lite: await apkPhienBan(env, 'lite') }), 200, ch0);
      }
      if(req.method === 'PUT') return apkPhatHanh(req, env, u, ch0);
      return jres({ ok: false, error: 'method' }, 405, ch0);
    }

    /* API quầy + gọi lễ tân (giữ nguyên cách gọi của quay.html cũ: POST JSON {action,...}) */
    if(u.pathname === '/api' || u.pathname === '/api/') return handleApi(req, env, ctx);

    const ch = cors(req, env);
    if(req.method === 'OPTIONS') return new Response(null, { status: 204, headers: ch });
    const origin = req.headers.get('Origin'), originOk = !!origin && origins(env).includes(origin);
    const ip = req.headers.get('CF-Connecting-IP') || '';
    // Trang gốc: mở trang TV (index.html) giống GitHub Pages trước đây; chưa có file tĩnh thì trả chữ như cũ
    if(u.pathname === '/' && req.method === 'GET'){
      if(env.ASSETS) return env.ASSETS.fetch(new Request(new URL('/index.html', u), req));
      return new Response('BMBPlayer API', { headers: { 'content-type': 'text/plain; charset=utf-8' } });
    }
    // Phiên bản đang chạy (cùng lúc cho cả trang HTML và API vì deploy chung một lần)
    if(u.pathname === '/api/ver' && req.method === 'GET'){
      const v = env.CF_VERSION_METADATA || {};
      return jres({ id: v.id || '', tag: v.tag || '', at: v.timestamp || '' }, 200, originOk ? { 'Access-Control-Allow-Origin': origin, 'Vary': 'Origin' } : {});
    }

    // Chủ đề trang trí tivi đang chọn (công khai, chỉ một chuỗi ngắn). TV gửi kèm vé thư viện (?t=) thì trả thêm công tắc thư viện của chi nhánh.
    if(u.pathname === '/api/deco' && req.method === 'GET'){
      const out = { deco: await decoGet(env), score: await scoreGet(env) };
      const lcn = u.searchParams.get('t') ? await libTicketOk(env, u.searchParams.get('t')) : '';
      if(lcn && env.LIB){ const c = libCn(await libCfg(env), lcn); out.lib = { on: c.on, nas: c.nas }; }
      return jres(out, 200, Object.assign({ 'Cache-Control': 'no-store' }, originOk ? { 'Access-Control-Allow-Origin': origin, 'Vary': 'Origin' } : {}));
    }
    // Thư viện video lưu sẵn: TV hỏi bài có file không (cần vé TV) + phát file (link ký riêng, có tua)
    if(u.pathname === '/api/lib/src' && req.method === 'GET'){
      const [st, d] = await libSrc(env, u);
      return jres(d, st, originOk ? { 'Access-Control-Allow-Origin': origin, 'Vary': 'Origin' } : {});
    }
    if(u.pathname.startsWith('/lib/') && (req.method === 'GET' || req.method === 'HEAD')) return libServe(req, env, u);

    /* Màn quầy (quay.html): WebSocket "cái chuông" của chi nhánh — có đơn / đổi trạng thái thì quầy tự tải lại hàng đợi */
    if(u.pathname === '/quay/ws'){
      if(!originOk) return new Response('origin', { status: 403 });
      return quayWs(req, env);
    }

    /* Kết nối WebSocket của TV / máy tính bảng / điện thoại */
    if(u.pathname === '/ws'){
      if(!originOk) return new Response('origin', { status: 403 });
      const t = parseToken(u.searchParams.get('r'));
      if(!t) return new Response('bad token', { status: 403 });
      const cf = req.cf || {}, h = new Headers(req.headers);              // nhà mạng của máy (Viettel/VNPT/FPT…) → biết đường mạng nào của chi nhánh hay rớt
      h.set('x-bmb-kn', JSON.stringify({ isp: String(cf.asOrganization || '').slice(0, 40), asn: cf.asn || 0, colo: cf.colo || '' }));
      return roomStub(env, t.id).fetch(new Request(req, { headers: h }));
    }

    /* TV chưa gán phòng: xin mã 6 số, rồi hỏi lại tới khi quầy gán (không cần mật khẩu, chỉ đúng tên miền) */
    if(u.pathname === '/api/tv/pair/new' && req.method === 'POST'){
      if(!originOk) return jres({ error: 'origin' }, 403, ch);
      const body = await req.json().catch(() => ({}));
      const r = await callR(regStub(env), '/tvpair/new', { ip, kind: body.kind === 'tb' ? 'tb' : 'tv' });   // kind tb: máy tính bảng chưa gán xin mã
      return jres(r.data, r.status, ch);
    }
    if(u.pathname === '/api/tv/pair/poll' && req.method === 'POST'){
      if(!originOk) return jres({ error: 'origin' }, 403, ch);
      const body = await req.json().catch(() => ({}));
      const r = await callR(regStub(env), '/tvpair/poll', { code: String(body.code || '').replace(/\D/g, ''), key: String(body.key || '') });
      return jres(r.data, r.status, ch);
    }
    /* Máy tính bảng ĐÃ được quầy cho phép (có quyền thiết bị dv, hoặc đang giữ mã máy tính bảng còn hiệu lực)
       đổi QR khách đang hiện trên TV lấy mã máy tính bảng của phòng đó (đổi phòng trong cùng chi nhánh).
       Điện thoại khách có QR nhưng không có quyền thiết bị → bị từ chối (trước đây ai có QR cũng chiếm được máy tính bảng của phòng). */
    if(u.pathname === '/api/tablet/claim' && req.method === 'POST'){
      if(!originOk) return jres({ error: 'origin' }, 403, ch);
      const body = await req.json().catch(() => ({})), t = parseToken(body.r);
      if(!t) return jres({ error: 'Không phải mã QR phòng. Quét mã ở góc trái TV.' }, 400, ch);
      const ph = await env.DB.prepare('SELECT chi_nhanh_id FROM order_phong WHERE id = ?').bind(t.id).first();
      if(!ph) return jres({ error: 'Không có phòng này.' }, 404, ch);
      let branch = await devOk(env, body.dv);
      if(!branch){                                       // máy gán từ bản cũ (chưa có dv): mã máy tính bảng đang dùng được thì vẫn cho
        const cur = parseToken(body.tb);
        if(cur){
          const ck = await call(roomStub(env, cur.id), '/check', { r: body.tb, role: 'tablet' }).catch(() => ({}));
          if(ck.valid){ const p0 = await env.DB.prepare('SELECT chi_nhanh_id FROM order_phong WHERE id = ?').bind(cur.id).first(); branch = p0 ? p0.chi_nhanh_id : ''; }
        }
      }
      if(!branch) return jres({ error: 'Máy này chưa được quầy cho phép làm máy tính bảng. Nhờ nhân viên quầy quét mã gán đang hiện trên máy.', need: 'pair' }, 403, ch);
      if(branch !== ph.chi_nhanh_id) return jres({ error: 'Máy tính bảng này thuộc chi nhánh khác. Nhờ nhân viên quầy gán lại.', need: 'pair' }, 403, ch);
      const r = await callR(roomStub(env, t.id), '/tbclaim', { r: body.r, ip });
      if(r.status === 200 && r.data.tok) r.data.dv = await mkDev(env, branch);
      return jres(r.data, r.status, ch);
    }
    /* BMBPlayer Lite: kích hoạt TV bằng mã phòng 8 số — gõ trên TV (/kh) hoặc điện thoại kèm mã 6 số trên TV (/ghep, trang kh.html) */
    if((u.pathname === '/api/lite/kh' || u.pathname === '/api/lite/ghep') && req.method === 'POST'){
      if(!originOk) return jres({ error: 'origin' }, 403, ch);
      const body = await req.json().catch(() => ({}));
      const [st, d] = await liteKichHoat(env, ip, body, u.pathname === '/api/lite/kh' ? 'tv' : 'dt').catch(e => { console.error('liteKichHoat', e); return [500, { error: 'Lỗi máy chủ, thử lại sau ít phút.' }]; });
      return jres(d, st, ch);
    }
    if(u.pathname === '/api/tokcheck' && req.method === 'POST'){
      if(!originOk) return jres({ error: 'origin' }, 403, ch);
      const body = await req.json().catch(() => ({})), t = parseToken(body.r);
      if(!t) return jres({ valid: false }, 200, ch);
      const role = body.role === 'tv' ? 'tv' : body.role === 'remote' ? 'remote' : 'tablet';
      return jres(await call(roomStub(env, t.id), '/check', { r: body.r, role }), 200, ch);
    }

    /* nhac.html: kênh tức thì + ghép mã */
    if(u.pathname === '/nhac/ws'){
      const room = u.searchParams.get('room') || '';
      if(!originOk) return new Response('origin', { status: 403 });
      if(!NHAC_ROOM_RE.test(room)) return new Response('room', { status: 400 });
      return env.NHAC.get(env.NHAC.idFromName(room)).fetch(req);
    }
    if(u.pathname === '/api/nhac/pair' && req.method === 'POST'){        // TV (có mật khẩu) xin mã 6 số sống 5 phút
      const body = await req.json().catch(() => ({})), room = String(body.room || '');
      const passOk = !!nhacPass(env) && same(req.headers.get('x-pass') || '', nhacPass(env));
      if(!passOk && !(body.guest && await nhacUserOk(env, body.guest))) return jres({ error: 'Sai mật khẩu' }, 401, ch);
      if(!NHAC_ROOM_RE.test(room)) return jres({ error: 'Tên phòng không hợp lệ' }, 400, ch);
      return jres(await call(regStub(env), '/pair/new', { room }), 200, ch);
    }
    if(u.pathname === '/api/nhac/claim' && req.method === 'POST'){       // điện thoại đổi mã lấy vé 24 giờ (không cần mật khẩu)
      if(!originOk) return jres({ error: 'origin' }, 403, ch);
      const body = await req.json().catch(() => ({})), code = String(body.code || '').replace(/\D/g, '');
      if(code.length !== 6) return jres({ error: 'Mã gồm 6 chữ số' }, 400, ch);
      const r = await callR(regStub(env), '/pair/claim', { code, ip });
      if(r.status !== 200) return jres(r.data, r.status, ch);
      const exp = Date.now() + PAIR_TOKEN_MS;
      return jres({ room: r.data.room, tok: await nhacToken(env, r.data.room, exp), exp }, 200, ch);
    }
    return jres({ error: 'not found' }, 404, ch);
  }
};
