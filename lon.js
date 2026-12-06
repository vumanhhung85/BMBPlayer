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

  /* 3) Tắt giao diện màn lớn trên máy này (trong menu Aa) */
  const ui = $('uiMenu');
  if(ui){
    ui.append(mk('div', 'uiT', 'MÁY CHỌN BÀI MÀN LỚN'));
    const off = mk('div', 'uiSeg'); const b = mk('button', '', 'Tắt giao diện màn lớn'); b.type = 'button';
    b.onclick = () => { try{ localStorage.removeItem('bmb_lon'); }catch(e){} const u = new URL(location.href); u.searchParams.set('lon', '0'); location.replace(u.toString()); };
    off.append(b); ui.append(off);
  }
})();
