/* Giao diện MÁY CHỌN BÀI MÀN LỚN — chỉ nạp khi remote.html bật LON (remote2.html hoặc ?lon=1).
   Không viết lại logic: chuyển chỗ các khối có sẵn (#searchBox, #dock) và bấm hộ các nút có sẵn (tab(), #goBtn).
   Bàn phím ảo gõ không dấu: tìm trên danh mục máy đã hiểu không dấu và gõ tắt chữ cái đầu ("slca" → Sai lầm của anh). */
(function(){
  if(!document.body.classList.contains('lon')) return;
  const $ = id => document.getElementById(id);
  const mk = (tag, cls, html) => { const e = document.createElement(tag); if(cls) e.className = cls; if(html != null) e.innerHTML = html; return e; };
  const q = $('q'), side = $('side');

  /* 1) Ô tìm + bàn phím sang cột phải, ngay dưới bìa bài đang hát */
  q.setAttribute('inputmode', 'none');            // không bật bàn phím Android đè lên; bàn phím cứng (nếu cắm) vẫn gõ được
  q.placeholder = 'Gõ tên bài hoặc chữ đầu…';
  const sNow = side.querySelector('.sNow');
  sNow.after($('searchBox'));
  $('searchBox').after($('detect'));
  const kb = mk('div'); kb.id = 'lonKb';
  const rows = ['1234567890', 'QWERTYUIOP', 'ASDFGHJKL', 'ZXCVBNM'];
  const keyBtn = (label, cls, fn) => { const b = mk('button', cls, label); b.type = 'button';
    b.addEventListener('pointerdown', e => { e.preventDefault(); b.classList.add('hit'); setTimeout(() => b.classList.remove('hit'), 120); fn(); });
    b.addEventListener('click', e => e.preventDefault());
    kb.append(b); return b; };
  const put = v => { q.value = v; q.dispatchEvent(new Event('input', { bubbles:true })); };
  rows.forEach((r, i) => {
    [...r].forEach(ch => keyBtn(ch, i === 0 ? 'n' : '', () => put(q.value + ch.toLowerCase())));
    if(i === 2) keyBtn('⌫', 'del', () => put(q.value.slice(0, -1)));
    if(i === 3) keyBtn('🔍 Tìm', 'go', () => $('goBtn').click());
  });
  keyBtn('Xoá hết', 'clr', () => put(''));
  keyBtn('khoảng trắng', 'sp', () => { if(q.value && !q.value.endsWith(' ')) put(q.value + ' '); });
  kb.append(mk('div', 'tip', 'Gõ không dấu cũng được · gõ chữ đầu mỗi từ: <b>tnp</b> → Tình nhạt phai'));
  $('detect').after(kb);

  /* 2) Thanh dưới: Trang chủ · Đã chọn · Gọi phục vụ | thanh điều khiển có sẵn (#dock) */
  const bar = mk('div'); bar.id = 'lonBar';
  const lb = (ic, tx, cls, fn) => { const b = mk('button', 'lb ' + (cls || ''), '<span class="c">' + ic + '</span><span>' + tx + '</span>'); b.type = 'button'; b.onclick = fn; return b; };
  const scrollTop = () => { const p = $('paneSearch'); if(p) p.scrollTop = 0; };
  const home = lb('🏠', 'Trang chủ', 'on', () => { setQ(false); tab('search'); if(q.value) put(''); scrollTop(); mark(home); });
  const picked = lb('🎵', 'Đã chọn', '', () => { const on = !document.body.classList.contains('lonQ'); setQ(on); mark(on ? picked : (curTab === 'order' ? order : home)); });
  const badge = mk('b', 'bd', '0'); picked.append(badge);
  const order = lb('🛎️', 'Gọi phục vụ', 'od', () => { setQ(false); tab('order'); mark(order); });
  function setQ(on){ document.body.classList.toggle('lonQ', on); }
  function mark(b){ [home, picked, order].forEach(x => x.classList.toggle('on', x === b)); }
  bar.append(home, picked, order, mk('span', 'sep'), $('dock'));
  document.body.append(bar);

  /* Số bài đã chọn = số bài kế tiếp trong hàng chờ (#sCount do remote.html cập nhật) */
  const cnt = $('sCount');
  const syncCnt = () => { const n = +cnt.textContent || 0; badge.textContent = n > 99 ? '99+' : n; badge.style.display = n ? '' : 'none'; };
  new MutationObserver(syncCnt).observe(cnt, { childList:true, characterData:true, subtree:true }); syncCnt();
  /* Nút Gọi phục vụ chỉ hiện khi chi nhánh bật gọi lễ tân (theo đúng nút tab có sẵn) */
  const tOrd = $('tabOrder');
  const syncOrd = () => { order.style.display = tOrd.style.display === 'none' ? 'none' : ''; };
  new MutationObserver(syncOrd).observe(tOrd, { attributes:true, attributeFilter:['style'] }); syncOrd();

  /* 3) Tắt giao diện màn lớn trên máy này (trong menu Aa). App chế độ "Máy chọn bài màn lớn" thì đổi chế độ ở menu nhân viên của app. */
  const ui = $('uiMenu');
  if(ui && !LON_APP){
    ui.append(mk('div', 'uiT', 'MÁY CHỌN BÀI MÀN LỚN'));
    const off = mk('div', 'uiSeg'); const b = mk('button', '', 'Tắt giao diện màn lớn'); b.type = 'button';
    b.onclick = () => { try{ localStorage.setItem('bmb_lon', '0'); }catch(e){} const u = new URL(location.href); u.searchParams.delete('lon'); location.replace(u.toString()); };
    off.append(b); ui.append(off);
  }

  /* 4) Màn chờ: không ai chạm IDLE_MS thì màn cảm ứng hiện như "TV nhỏ": ảnh bìa lớn + tên bài đang hát + 3 bài kế tiếp + nút gọi phục vụ.
     Chạm bất kỳ đâu là về chọn bài. Lúc vào màn chờ: xoá ô tìm, về Trang chủ, gập hộp thoại — khách sau không thấy dở dang của khách trước.
     Nhẹ cho máy yếu: không phát video; chỉ đọc trạng thái đã có (lastState) mỗi 2 giây khi màn chờ đang hiện; chuyển động bằng transform/opacity. */
  const IDLE_MS = +(new URLSearchParams(location.search).get('idle') || 0) * 1000 || 600000;   // 10 phút (anh chốt 08/12/2026; ?idle=giây để thử)
  const idle = mk('div'); idle.id = 'lonIdle';
  idle.innerHTML = '<div class="liBg"></div><div class="liBox"><div class="liTh"><img alt=""><span class="liNo">🎤</span></div>'
    + '<div class="liInfo"><div class="liRoom"></div><div class="liLb">ĐANG HÁT</div><div class="liT"></div><div class="liNx"></div></div></div>'
    + '<div class="liFoot"><span class="liTap">👆 Chạm để chọn bài</span><button type="button" class="liOd">🛎️ Gọi phục vụ</button></div>';
  document.body.append(idle);
  const iImg = idle.querySelector('.liTh img'), iT = idle.querySelector('.liT'), iNx = idle.querySelector('.liNx'), iRoom = idle.querySelector('.liRoom'), iOd = idle.querySelector('.liOd');
  let lastTouch = Date.now(), idleOn = false, idleT = 0;
  function idleFill(){
    const s = window.lastState || null, q = (s && s.queue) || [], cur = s ? s.cur : -1, now = cur >= 0 ? q[cur] : null;
    const th = now && typeof thumbOf === 'function' ? thumbOf(now.id).replace('mqdefault', 'hqdefault') : '';
    if(iImg.getAttribute('src') !== th){ if(th) iImg.src = th; else iImg.removeAttribute('src'); }
    idle.classList.toggle('noTh', !th);
    idle.classList.toggle('playing', !!(s && s.playing));
    iT.textContent = s && s.listen ? '🎧 ' + s.listen.title : now ? now.title : 'Mời quý khách chọn bài';
    idle.querySelector('.liLb').textContent = s && s.listen ? 'ĐANG NGHE' : now ? 'ĐANG HÁT' : 'BOOM MUSIC BOX';
    iRoom.textContent = (document.getElementById('roomTag') || {}).textContent || '';
    iNx.replaceChildren();
    const nx = q.filter((x, i) => i > cur).slice(0, 3);
    if(nx.length){ iNx.append(mk('div', 'liNh', 'TIẾP THEO')); nx.forEach((x, k) => { const r = mk('div', 'liR'); r.append(mk('b', null, String(k + 1)), document.createTextNode(x.title)); iNx.append(r); }); }
    iOd.style.display = (document.getElementById('tabOrder') || {}).style.display === 'none' ? 'none' : '';
  }
  function idleShow(){
    if(idleOn) return;
    if(document.getElementById('pair') && getComputedStyle(document.getElementById('pair')).display !== 'none'){ lastTouch = Date.now(); return; }   // đang màn gán phòng
    try{ closePick(); closeVers(); }catch(e){}            // hộp chọn bài bỏ dở của khách trước
    try{ if($('odSent').style.display === 'flex') odSentClose(); $('odLs').style.display = 'none'; }catch(e){}
    idleOn = true; idleFill(); idle.classList.add('on'); idleT = setInterval(idleFill, 2000);
    if(document.activeElement && document.activeElement.blur) document.activeElement.blur();
    home.onclick();                                         // về Trang chủ, xoá ô tìm, đóng "Đã chọn"
  }
  function idleHide(){ if(!idleOn) return; idleOn = false; idle.classList.remove('on'); clearInterval(idleT); }
  const touched = () => { lastTouch = Date.now(); if(idleOn) idleHide(); };
  ['pointerdown', 'keydown', 'wheel'].forEach(ev => document.addEventListener(ev, touched, { capture:true, passive:true }));
  idle.addEventListener('click', e => { e.preventDefault(); e.stopPropagation(); }, true);
  iOd.addEventListener('pointerup', () => setTimeout(() => order.onclick(), 50));
  setInterval(() => { if(!idleOn && Date.now() - lastTouch >= IDLE_MS) idleShow(); }, 5000);
  window.__lonIdle = { show: idleShow, hide: idleHide, get st(){ return { idleOn, ago: Date.now() - lastTouch, IDLE_MS }; } };   // để thử

  /* 5) Nút ⚙ cài đặt nhân viên ngay trên màn (APK 3.5+): bấm → hộp nhập mã PIN → menu nhân viên. Cổng vào vẫn là mã PIN (mặc định 2024, chi nhánh tự đổi được ở quầy). APK cũ không có BMBNative.openMenu thì không hiện nút. */
  try{
    if(window.BMBNative && typeof BMBNative.openMenu === 'function'){
      const g = mk('button', null, '⚙'); g.id = 'lonGear'; g.type = 'button'; g.setAttribute('aria-label', 'Cài đặt nhân viên');
      g.onclick = () => { try{ BMBNative.openMenu(); }catch(e){} };
      $('uiBtn').after(g);
    }
  }catch(e){}
})();
