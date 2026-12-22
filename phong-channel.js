/* ============================================================
   Kênh phòng cho TV (index.html), máy tính bảng và điện thoại khách (remote.html).
   - TV: mở có ?r=<mã TV> hoặc đã nhớ mã (gán bằng mã 6 số ở quay.html) → nối WebSocket tới Worker bmbplayer.
   - Điện thoại khách: mở có ?r=<QR khách đang hiện trên TV>.
   - Máy tính bảng: không có ?r nhưng đã được gán (nhớ mã máy tính bảng) → tự theo phòng qua mọi lượt mở/đóng.
   - Không có mã nào → BroadcastChannel như cũ (cùng trình duyệt, để thử trên 1 máy).
   Mọi kiểu đều có giao diện giống nhau: postMessage(), onmessage, và onroom()/onstatus() (chỉ kiểu WebSocket).
   ============================================================ */
(function(){
  const DEFAULT_API = 'https://bmbplayer.vumanhhung85.workers.dev';     // Worker gộp bmbplayer
  const p = new URLSearchParams(location.search);
  const lsGet = k => { try{ return localStorage.getItem(k); }catch(e){ return null; } };
  const lsSet = (k, v) => { try{ localStorage.setItem(k, v); }catch(e){} };
  const lsDel = k => { try{ localStorage.removeItem(k); }catch(e){} };
  if(p.get('api')) lsSet('bmb_api', p.get('api').replace(/\/+$/, ''));
  window.phongApi = () => (p.get('api') || lsGet('bmb_api') || DEFAULT_API).replace(/\/+$/, '');
  window.TB_KEY = 'bmb_r_tb'; window.TV_KEY = 'bmb_r_tv';

  window.openRoomChannel = function(role, fallbackName){
    let token = (p.get('r') || '').trim();
    if(role === 'tv'){ if(token) lsSet(TV_KEY, token); else token = lsGet(TV_KEY) || ''; }   // TV nhớ mã, mở lại không cần liên kết
    else if(!token && lsGet(TB_KEY)){ role = 'tablet'; token = lsGet(TB_KEY); }             // máy tính bảng đã gán phòng
    if(!token){
      const bc = new BroadcastChannel('bmb-yt-' + fallbackName);
      bc.ws = false; bc.roomId = fallbackName; bc.onroom = null; bc.status = 'local'; bc.role = role;
      return bc;
    }
    const api = phongApi(), wsRole = role === 'tv' ? 'tv' : role === 'tablet' ? 'tablet' : 'remote';
    /* Điện thoại khách gửi kèm mã máy (cùng mã bmb_dev của gọi lễ tân): máy nối lại thì Worker đóng socket cũ của chính máy đó,
       không để socket "ma" chiếm chỗ làm phòng báo đủ số điện thoại */
    let dev = '';
    if(wsRole === 'remote'){ dev = lsGet('bmb_dev') || ''; if(!dev){ dev = 'D' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8); lsSet('bmb_dev', dev); } }
    const isTv = wsRole === 'tv';
    /* 11/2026: TV ping 10 giây/lần (trước 25), im 35 giây là tự nối lại (trước 100) → mạng TV đứt ngầm được phát hiện trong ~40 giây thay vì ~2 phút.
       Ping do Cloudflare tự trả lời ('pong') nên không đánh thức máy chủ phòng. ak=1: trang TV này biết báo đã nhận lệnh (xem bên dưới). */
    const PING_MS = isTv ? 10000 : 25000, SILENT_MS = isTv ? 35000 : 100000, OPEN_MS = isTv ? 8000 : 12000;
    const url = api.replace(/^http/, 'ws') + '/ws?role=' + wsRole + '&r=' + encodeURIComponent(token) + (dev ? '&d=' + encodeURIComponent(dev) : '') + (isTv ? '&ak=1' : '')
      + (wsRole === 'remote' && /^\d{1,12}\.[\w-]{12}$/.test(p.get('n') || '') ? '&n=' + encodeURIComponent(p.get('n')) : '');   // 12/2026 BMBPlayer Lite: chữ ký "đã thấy QR" in kèm QR trên TV
    const persistent = wsRole !== 'remote';               // TV và máy tính bảng: luôn chờ / nối lại, không bỏ cuộc
    const ch = { ws: true, role: wsRole, tablet: wsRole === 'tablet', token, roomId: token.split('.')[0], onmessage: null, onroom: null, onstatus: null, status: 'connecting', last: null };
    let sock = null, tries = 0, timer = null, ping = null, openT = null, stopped = false, waitedSince = 0, checking = false, lastRx = Date.now();
    /* Chẩn đoán phía máy: máy tự biết vì sao mất kết nối (thiết bị báo offline? tab ẩn? socket chết ngầm?), mất bao lâu, ping bao nhiêu ms, loại mạng.
       Lần nối lại thành công kế tiếp, máy gửi 1 tin {type:'dg'} → Worker ghi vào nhật ký (tab 🔌 Kết nối của admin). Không gửi lúc kết nối bình thường. */
    let loss = null, pingT = 0; const rtts = [];
    /* 11/2026: bộ đếm ping cộng dồn cho trang TV đọc (đo theo từng bài, xem index.html pqNet): n lần đo, sum tổng ms, max cao nhất từ lần trang đặt lại,
       last lần gần nhất, lost số ping không thấy trả lời trước nhịp kế. Ping đi tới máy chủ Cloudflare gần nhất (không phải tới YouTube). Không gửi thêm gói nào. */
    const R = { n: 0, sum: 0, max: 0, last: 0, lost: 0 };
    /* ---- 11/2026: lệnh không bao giờ mất ----
       Điện thoại / máy tính bảng: lệnh quan trọng có mã (cid) và nằm trong hàng chờ CQ tới khi TV báo đã nhận ('ack').
       Mất mạng thì nối lại là tự gửi lại; còn nối mà chưa thấy báo nhận thì 8 giây gửi lại 1 lần, tới hết hạn của lệnh.
       Máy chủ phòng cũng giữ lệnh khi TV vắng và giao lại khi TV về; TV bỏ lệnh trùng mã → không bao giờ thêm 1 bài 2 lần.
       Âm lượng / tua / hello không cần: chậm thì khách kéo lại, để lâu gửi lại còn sai ý. */
    const RELY = { add: 180000, mix: 180000, prio: 60000, up: 60000, remove: 60000, next: 30000, replay: 30000, karaoke: 30000, play: 20000, mute: 20000 };
    const CQ = []; let cqReady = false, cqTimer = null;
    /* 12/2026 — chẩn đoán khi hát: lệnh của khách có tới TV không. Mỗi lệnh có mã: đếm số lệnh, số lệnh TV đã nhận, thời gian từ lúc bấm tới lúc
       TV báo nhận (ms), số lần phải gửi lại, số lệnh hết hạn bị bỏ (khách phải chọn lại). Gom lại rồi gửi 1 tin {type:'ct'} mỗi 3 phút khi có lệnh
       (lệnh hết hạn thì gửi sớm). Không gửi khi không có lệnh → phòng không hát không tốn gì. */
    const CT = { n: 0, ok: 0, ls: 0, lx: 0, lt: [], re: 0, ex: 0, exa: {}, t: 0 };
    const ctAck = it => { const d = Date.now() - it.at; CT.ok++; CT.ls += d; if(d > CT.lx) CT.lx = d; if(CT.lt.length < 60) CT.lt.push(d); if(it.n > 1) CT.re += it.n - 1; };
    const ctSend = force => {
      if(isTv || !CT.n && !CT.ex) return;
      if(!force && Date.now() - CT.t < 180000) return;
      if(!sock || sock.readyState !== 1) return;
      const a = CT.lt.slice().sort((x, y) => x - y), p = k => a.length ? a[Math.min(a.length - 1, Math.floor(k * a.length))] : undefined;
      const d = { n: CT.n, ok: CT.ok, la: CT.ok ? Math.round(CT.ls / CT.ok) : undefined, p50: p(.5), p90: p(.9), lx: CT.lx || undefined, re: CT.re, ex: CT.ex, exa: CT.ex ? CT.exa : undefined, pd: CQ.length };
      try{ sock.send(JSON.stringify({ type: 'ct', d })); }catch(e){ return; }
      CT.n = CT.ok = CT.ls = CT.lx = CT.re = CT.ex = 0; CT.lt = []; CT.exa = {}; CT.t = Date.now();
    };
    const mkCid = () => { const a = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'; let r; try{ r = crypto.getRandomValues(new Uint8Array(12)); }catch(e){ r = Array.from({ length: 12 }, () => Math.floor(Math.random() * 256)); } let o = ''; for(let i = 0; i < 12; i++) o += a[r[i] % 62]; return o; };
    const cqEmit = () => { if(ch.onpend) try{ ch.onpend(CQ.slice()); }catch(e){} };
    /* age = tuổi lệnh (ms) lúc gửi: máy chủ tính hạn theo đúng tuổi này, lệnh gửi lại sát hạn không bị coi là lệnh mới (không "sống lại") */
    const cqSend = it => { if(!cqReady || !sock || sock.readyState !== 1) return false; const age = Date.now() - it.at; if(age >= it.ttl) return false;
      try{ sock.send(JSON.stringify({ type: 'cmd', payload: it.p, cid: it.cid, age })); it.sent = Date.now(); it.n++; return true; }catch(e){ return false; } };
    const cqFlush = () => { let k = 0; for(const it of CQ){ if(k >= 8) break; if(!it.sent || Date.now() - it.sent > 8000){ if(cqSend(it)) k++; } } };   // tối đa 8 lệnh/lượt (máy chủ giới hạn 15 tin/giây)
    function cqTick(){
      const now = Date.now(); let doi = false;
      for(let i = CQ.length - 1; i >= 0; i--){ const it = CQ[i]; if(now - it.at > it.ttl){ CQ.splice(i, 1); doi = true; CT.ex++; const ac = String(it.p.action || '?').slice(0, 8); CT.exa[ac] = (CT.exa[ac] || 0) + 1; if(CT.re < 9999) CT.re += Math.max(0, it.n - 1); if(ch.oncmdfail) try{ ch.oncmdfail(it.p, it.cid); }catch(e){} } }
      cqFlush(); if(doi){ cqEmit(); ctSend(true); }
      if(!CQ.length){ clearInterval(cqTimer); cqTimer = null; }
    }
    /* TV: nhớ mã lệnh đã làm (30 phút) → lệnh trùng chỉ báo nhận lại, không làm lần 2. Báo nhận gộp lô sau 40 ms. */
    const seen = new Map(), akQ = []; let akT = null;
    function akFlush(){
      akT = null; if(!akQ.length) return;
      if(sock && sock.readyState === 1){ try{ sock.send(JSON.stringify({ type: 'ack', c: akQ.splice(0, 50) })); }catch(e){} }
      else akQ.length = 0;                                 // socket đứt: bỏ, máy chủ còn giữ lệnh và giao lại khi nối → lúc đó báo nhận lại
      if(akQ.length) akT = setTimeout(akFlush, 300);
    }
    const markLoss = (why, at) => { if(loss) return; loss = { at: at || Date.now(), why, on: navigator.onLine !== false, hid: !!document.hidden, tries: 0 }; };
    const netInfo = () => { const c = navigator.connection || {}; return { net: c.effectiveType || '', nrtt: c.rtt, dl: c.downlink, ty: c.type || '' }; };
    const sendDiag = () => {
      if(!loss) return; const l = loss; loss = null;
      const a = rtts.length ? Math.round(rtts.reduce((x, y) => x + y, 0) / rtts.length) : undefined, mx = rtts.length ? Math.max.apply(null, rtts) : undefined;
      try{ sock.send(JSON.stringify({ type: 'dg', d: Object.assign({ down: Date.now() - l.at, why: l.why, tries: l.tries, on: l.on ? 1 : 0, hid: l.hid ? 1 : 0, rtt: a, rttMax: mx }, netInfo()) })); }catch(e){}
    };
    /* 12/2026: lỗi trang (JavaScript) gom ở window.__bmbJE (xem cuối file) → gửi {type:'je'} khi kênh đang mở, tối đa 1 lần / 30 giây */
    let jeT = 0;
    const jeSend = () => {
      const J = window.__bmbJE; if(!J || !J.q.length || !sock || sock.readyState !== 1 || Date.now() - jeT < 30000) return;
      jeT = Date.now();
      try{ sock.send(JSON.stringify({ type: 'je', d: { pg: J.pg, l: J.q.splice(0, 5) } })); }catch(e){}
    };
    const setStatus = (s, info) => { ch.status = s; if(ch.onstatus) ch.onstatus(s, info); };
    function schedule(ms){ clearTimeout(timer); timer = setTimeout(connect, ms); }
    function dead(){                                     // mã bị đổi (gán TV/máy tính bảng khác): quên mã, báo trang
      stopped = true;
      if(wsRole === 'tv') lsDel(TV_KEY); else if(wsRole === 'tablet') lsDel(TB_KEY);
      setStatus('rotated');
    }
    /* Mã hết hiệu lực trong lúc máy tắt thì Worker từ chối ngay ở bước nối (trình duyệt chỉ thấy "mất kết nối"):
       sau vài lần không nối được, hỏi Worker xem mã còn dùng được không. */
    async function checkToken(){
      if(checking) return; checking = true;
      try{
        const r = await fetch(api + '/api/tokcheck', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ r: token, role: wsRole }) });
        if(r.ok){ const d = await r.json(); if(d.valid === false){
          if(persistent) dead();
          else{ stopped = true; clearTimeout(timer); setStatus('rotated'); }   // điện thoại khách giữ mã QR lượt trước: dừng hẳn, không nối lại mãi (mỗi lần nối tốn 1 lượt Worker + Durable Object + D1)
        } }
      }catch(e){}
      checking = false;
    }
    function connect(){
      if(stopped) return;
      setStatus('connecting');
      try{ sock = new WebSocket(url); }catch(e){ return schedule(5000); }
      /* 11/2026: lần nối có thể TREO (mạng đứt ngầm đúng lúc bắt tay: không mở, cũng không báo lỗi) → trình duyệt chờ rất lâu mới bỏ.
         Quá OPEN_MS mà chưa mở thì tự bỏ và thử lại (TV 8 giây, máy khác 12 giây). */
      const s0 = sock; clearTimeout(openT);
      openT = setTimeout(() => {
        if(stopped || sock !== s0 || s0.readyState !== 0) return;
        markLoss('treo'); s0.onopen = s0.onmessage = s0.onclose = null; try{ s0.close(); }catch(e){}
        setStatus('offline'); tries++;
        if(tries === 3 || tries % 10 === 0) checkToken();
        schedule(Math.min(15000, 800 * Math.pow(1.7, tries)));
      }, OPEN_MS);
      sock.onopen = () => { clearTimeout(openT); if(loss) loss.tries = tries; tries = 0; lastRx = Date.now(); try{ sock.send('sync'); }catch(e){} sendDiag(); setTimeout(jeSend, 2500); clearInterval(ping);
        ping = setInterval(() => {
          if(Date.now() - lastRx > SILENT_MS) return recycle();          // lâu không nhận được gì (kể cả 'pong'): socket đã chết ngầm → nối lại (TV 35 giây, máy khác 100 giây)
          if(pingT) R.lost++;
          ctSend(false); jeSend();
          pingT = Date.now(); try{ sock.send('ping'); }catch(e){}
        }, PING_MS); };
      sock.onmessage = ev => {
        lastRx = Date.now();
        if(ev.data === 'pong'){ if(pingT){ const d = Date.now() - pingT; rtts.push(d); if(rtts.length > 12) rtts.shift(); pingT = 0; R.n++; R.sum += d; R.last = d; if(d > R.max) R.max = d; } return; }
        let m; try{ m = JSON.parse(ev.data); }catch(e){ return; }
        if(m.type === 'room'){
          ch.last = m; setStatus(m.open ? 'open' : 'closed', m);
          if(!isTv && m.you){ cqReady = !!m.open; if(cqReady) cqFlush(); }   // trả lời 'sync' của chính máy này = máy chủ đã cho vào phòng → gửi các lệnh còn chờ
          if(ch.onroom) ch.onroom(m);
          return;
        }
        if(m.type === 'ack' && !isTv && Array.isArray(m.c)){
          const ds = new Set(m.c); let doi = false;
          for(let i = CQ.length - 1; i >= 0; i--) if(ds.has(CQ[i].cid)){ ctAck(CQ[i]); CQ.splice(i, 1); doi = true; }
          if(doi) cqEmit();
        }
        if(isTv && m.type === 'cmd' && typeof m.cid === 'string' && m.cid){
          const trung = seen.has(m.cid); seen.set(m.cid, Date.now());
          if(seen.size > 600){ const han = Date.now() - 1800000; for(const [k, t] of seen){ if(t < han || seen.size > 500) seen.delete(k); else break; } }
          if(!trung && ch.onmessage){ try{ ch.onmessage({ data: m }); }catch(e){ console.error(e); } }
          akQ.push(m.cid); if(!akT) akT = setTimeout(akFlush, 40);
          return;
        }
        if(ch.onmessage) ch.onmessage({ data: m });
      };
      sock.onclose = ev => {
        clearInterval(ping); cqReady = false;
        if(stopped) return;
        const c = ev.code;
        if(c === 4002 && persistent) return dead();
        if(c === 4006){ stopped = true; setStatus('dup'); return; }        // cùng máy vừa mở phòng ở tab/lần nối khác → tab này nhường
        if(c === 4003){                                   // khách quét lúc phòng chưa mở: chờ nhân viên mở, thử lại tối đa 5 phút
          waitedSince = waitedSince || Date.now();
          if(Date.now() - waitedSince < 300000){ setStatus('waiting'); return schedule(6000); }
        }
        if(c === 4008 || c === 4009){ stopped = true; setStatus(c === 4008 ? 'quetlai' : 'out'); return; }   // BMBPlayer Lite: hết hạn vé / phòng đủ máy, máy này bị nhường → quét lại QR trên TV
        if(c === 4000 || c === 4001 || c === 4002 || c === 4004 || c === 4005 || c === 4003){
          stopped = true; setStatus(c === 4001 ? 'ended' : c === 4002 ? 'rotated' : c === 4004 ? 'network' : c === 4005 ? 'full' : c === 4000 ? 'replaced' : 'expired');
          return;
        }
        markLoss('close:' + c);
        setStatus('offline'); tries++;
        if(tries === 3 || tries % 10 === 0) checkToken();
        schedule(Math.min(15000, 800 * Math.pow(1.7, tries)));
      };
      sock.onerror = () => {};
    }
    /* Socket chết ngầm (điện thoại ngủ máy / đổi mạng: trình duyệt vẫn báo 'đang nối' nhưng không còn tin nào tới): bỏ và nối lại.
       Máy khác đổi trạng thái (tắt tiếng, dừng nhạc...) mà máy này không nhận được thì icon bị lệch thực tế. */
    function recycle(){ markLoss('silent', lastRx); clearInterval(ping); cqReady = false; const s = sock; try{ s.onclose = null; s.close(); }catch(e){} setStatus('offline'); schedule(200); }
    function probe(){
      if(stopped) return;
      if(!sock || sock.readyState > 1){ schedule(100); return; }
      if(sock.readyState !== 1) return;
      const s0 = sock, t0 = Date.now();
      pingT = Date.now(); try{ s0.send('sync'); s0.send('ping'); }catch(e){}                   // xin lại trạng thái mới nhất + thử xem còn sống không
      setTimeout(() => { if(!stopped && sock === s0 && lastRx < t0) recycle(); }, 4000);
    }
    window.addEventListener('online', probe);
    ch.postMessage = msg => { if(sock && sock.readyState === 1) sock.send(JSON.stringify(msg)); };
    /* Gửi lệnh: lệnh quan trọng vào hàng chờ CQ (trả về mã lệnh), lệnh khác gửi thẳng (trả ''). Chỉ giữ lệnh phát-dừng / tắt tiếng / về karaoke mới nhất. */
    ch.sendCmd = payload => {
      const ttl = !isTv && payload && RELY[payload.action];
      if(!ttl){ ch.postMessage({ type: 'cmd', payload }); return ''; }
      if(payload.action === 'play' || payload.action === 'mute' || payload.action === 'karaoke') for(let i = CQ.length - 1; i >= 0; i--) if(CQ[i].p.action === payload.action) CQ.splice(i, 1);
      const cid = mkCid(), it = { cid, p: payload, ttl, at: Date.now(), sent: 0, n: 0 };
      CQ.push(it); if(CQ.length > 40) CQ.shift();
      CT.n++;
      cqSend(it); cqEmit();
      if(!cqTimer) cqTimer = setInterval(cqTick, 2000);
      return cid;
    };
    ch.isPending = cid => !!cid && CQ.some(x => x.cid === cid);
    ch.pending = () => CQ.slice();
    ch.isOpen = () => !!(sock && sock.readyState === 1);   // 11/2026: trang TV chờ kênh mở để gửi 1 dòng 'khởi động' (xem index.html, kdBao)
    ch.rtt = R; ch.netInfo = netInfo;
    ch.close = () => { stopped = true; try{ sock.close(); }catch(e){} };
    document.addEventListener('visibilitychange', () => {   // điện thoại ngủ máy rồi mở lại: nối lại ngay (hoặc làm tươi trạng thái nếu còn nối)
      if(document.visibilityState === 'visible') probe();
      else ctSend(true);                                     // 12/2026: khách tắt màn hình / rời trang → gửi nốt số đo lệnh (nếu kênh còn mở)
    });
    connect();
    return ch;
  };
  /* ---- 12/2026: bắt lỗi trang (JavaScript) trên TV, máy tính bảng, điện thoại khách ----
     Gom tối đa 20 lỗi khác nhau mỗi lần mở trang (lỗi lặp lại chỉ tăng số lần), kênh phòng gửi dần lên Worker (tab 🔌 Kết nối → 🩺 Chẩn đoán khi hát).
     Không gửi nội dung trang, chỉ câu lỗi, tên file, dòng/cột. Lỗi do tiện ích trình duyệt hoặc trang khác (thông báo "Script error.") bỏ qua. */
  const J = window.__bmbJE = { q: [], seen: {}, n: 0, pg: (location.pathname.split('/').pop() || 'index.html').replace(/\.html$/, '').slice(0, 12) || 'index' };
  const jeAdd = (k, m, src, ln, col) => {
    m = String(m || '').replace(/[<>]/g, '').slice(0, 160); if(!m || /^Script error\.?$/i.test(m)) return;
    src = String(src || '').split('?')[0].split('/').pop().slice(0, 40);
    if(src && !/\.(html?|js)$/i.test(src)) return;
    const key = k + m + src + ln;
    if(J.seen[key]){ J.seen[key].n++; return; }
    if(J.n >= 20) return;
    J.n++; const e = { k, m, s: src || undefined, ln: +ln || undefined, c: +col || undefined, n: 1, t: Date.now() };
    J.seen[key] = e; J.q.push(e);
  };
  window.addEventListener('error', ev => {
    try{
      const el = ev.target;
      if(el && el !== window && el.tagName){                       // tải file hỏng: chỉ quan tâm script của chính trang (ảnh, video có chỗ xử lý riêng)
        if(el.tagName === 'SCRIPT') jeAdd('res', 'Không tải được ' + String(el.src || '').split('?')[0].split('/').pop(), '', 0, 0);
        return;
      }
      jeAdd('e', ev.message, ev.filename, ev.lineno, ev.colno);
    }catch(x){}
  }, true);
  window.addEventListener('unhandledrejection', ev => {
    try{ const r = ev.reason; jeAdd('r', r && r.message ? r.message : String(r), r && r.stack ? (/\/([\w.-]+\.(?:html?|js))/.exec(r.stack) || [])[1] : '', 0, 0); }catch(x){}
  });
})();
