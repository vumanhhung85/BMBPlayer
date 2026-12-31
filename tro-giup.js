/* Robot trợ giúp ở remote.html (12/2026, anh Hưng chọn robot 1).
   QUY TẮC: sửa tính năng nào của remote.html thì sửa luôn lời hướng dẫn của mục đó ở topics() bên dưới, cùng một lần đẩy.
   Ẩn/hiện thì tự nhận theo trang: tính năng đang tắt không có trong danh sách.
   Chỉ tải thân robot (tro-giup-than.webp, ~180KB) khi khách bấm. Viết cho WebView cũ: không dùng inset, ?., ??, gap của flex, min(). */
(function(){
  var ui = document.getElementById('uiBtn'); if(!ui) return;
  var q1 = function(s){ return document.querySelector(s); };
  var seen = function(s){ var l = document.querySelectorAll(s); for(var i = 0; i < l.length; i++) if(l[i].getClientRects().length) return l[i]; return null; };
  var st = document.createElement('style');
  st.textContent = [
    '#tgBtn{position:relative;width:38px;height:38px;flex:0 0 38px;margin-left:auto;border:0;border-radius:50%;padding:0;background:#f3ecfc;box-shadow:0 0 0 2px #FFD21F;cursor:pointer}',
    '#tgBtn img{width:36px;height:36px;display:block;margin:1px}',
    '#tgBtn b{position:absolute;right:-4px;bottom:-4px;width:17px;height:17px;border-radius:50%;background:#FFD21F;color:#3b0f63;font:900 12px/17px system-ui}',
    '#tgBtn + #uiBtn{margin-left:0 !important}',
    'body.wide #tgBtn{order:4;margin-left:0}',
    '#tgBub{position:fixed;z-index:90;background:#FFD21F;color:#2b0b4a;font:800 13px system-ui;padding:7px 11px;border-radius:12px}',
    '#tgOv{position:fixed;top:0;left:0;right:0;bottom:0;z-index:100;background:rgba(18,5,31,.66);display:none;align-items:flex-end;justify-content:center}',
    '#tgOv.on{display:flex}',
    '#tgSh{width:100%;max-width:520px;max-height:86vh;overflow:auto;background:#fff;color:#24123A;border-radius:22px 22px 0 0;padding:14px 16px 22px;box-sizing:border-box;font-family:system-ui,sans-serif}',
    '.tgHd{display:flex;align-items:center}',
    '#tgRb{width:110px;height:132px;flex:0 0 110px;margin-right:10px;background-size:2200px 132px;animation:tgWv 2s steps(20) infinite}',
    '@keyframes tgWv{to{background-position:-2200px 0}}',
    '.tgHd h3{margin:0;font-size:calc(19px * var(--fs,1))}.tgHd p{margin:4px 0 0;font-size:calc(14px * var(--fs,1));color:#7B6A91}',
    '#tgX{margin-left:auto;align-self:flex-start;border:0;background:#EFE4F8;border-radius:50%;width:34px;height:34px;font-size:16px;color:#4B1272}',
    '#tgLs{display:grid;grid-template-columns:1fr 1fr;grid-gap:9px;margin-top:8px}',
    '#tgLs button{border:1.5px solid #E2D6F0;background:#faf7fd;border-radius:14px;padding:13px 10px;text-align:left;font:700 calc(15px * var(--fs,1)) system-ui;color:#24123A}',
    '#tgLs button:last-child:nth-child(odd){grid-column:1/-1}',
    '#tgDt ol{margin:10px 0;padding-left:22px;font-size:calc(15px * var(--fs,1));line-height:1.5}',
    '.tgBt{display:flex}.tgBt button{flex:1;border:0;border-radius:12px;padding:13px;font:800 calc(15px * var(--fs,1)) system-ui;background:#EFE4F8;color:#4B1272}.tgBt button + button{margin-left:8px;background:#4B1272;color:#fff}',
    '.tgGlow{outline:4px solid #FF8A00 !important;outline-offset:3px;animation:tgPu .7s ease-in-out infinite alternate}',
    '@keyframes tgPu{to{outline-color:#FFD21F}}',
    '#tgTip{position:fixed;z-index:95;left:12px;right:12px;max-width:480px;margin:0 auto;background:#24123A;color:#fff;font:700 calc(14px * var(--fs,1)) system-ui;padding:11px 14px;border-radius:14px;display:none;text-align:center}',
    '#tgTip button{margin:8px 4px 0;border:0;border-radius:99px;padding:7px 16px;background:#FFD21F;color:#24123A;font:800 13px system-ui}'
  ].join('\n');
  document.head.appendChild(st);
  var mk = function(tag, id, html){ var e = document.createElement(tag); e.id = id; if(html) e.innerHTML = html; return e; };
  var btn = mk('button', 'tgBtn', '<img alt="" src="./tro-giup-dau.webp"><b>?</b>'); btn.type = 'button'; btn.setAttribute('aria-label', 'Trợ giúp');
  ui.parentNode.insertBefore(btn, ui);
  var ov = mk('div', 'tgOv', '<div id="tgSh"><div class="tgHd"><div id="tgRb"></div><div><h3 id="tgT"></h3><p id="tgS"></p></div><button id="tgX" type="button" aria-label="Đóng">✕</button></div><div id="tgLs"></div><div id="tgDt"></div></div>');
  var tip = mk('div', 'tgTip');
  document.body.appendChild(ov); document.body.appendChild(tip);
  var $i = function(i){ return document.getElementById(i); };

  function ng(){ return typeof NG !== 'undefined' ? NG : {}; }
  function topics(){
    var tab = !!ng().on, tim = !!ng().tim, lon = document.body.classList.contains('lon'), l = [
      { t:'🔎 Tìm bài', s:[['#q', 'Bấm ô này, gõ vài chữ tên bài hát.'], ['#goBtn, #lonKb .go', 'Bấm «Tìm».']] },
      { t:'🎤 Chọn và ưu tiên bài', s:[['#results .row, #khoSec .row', 'Bấm vào bài muốn hát.'], ['.pkBtns, #results .row, #khoSec .row', 'Chọn «CHỌN» để xếp vào hàng chờ, hoặc «ƯU TIÊN» để hát sớm.']] },
      { t:'📋 Xem hàng chờ', s:[['#tabQueue, #lonBar .lb:nth-child(2), #side .sHead', lon ? 'Bấm «Đã chọn».' : 'Xem các bài đã chọn ở «Hàng chờ».'], ['#queueList, #sList, #tabQueue', 'Bấm ↑ để hát kế tiếp. Bấm ✕ hai lần để xoá.']] }
    ];
    var ix = typeof IDX !== 'undefined' && IDX, gr = ix && typeof genreReady === 'function' && genreReady();       // mục Ca sĩ / thể loại chỉ có khi danh mục kho Việt đã về máy (26/12/2026)
    if(ix) l.push({ t:gr ? '🎙️ Chọn theo ca sĩ, thể loại' : '🎙️ Chọn theo ca sĩ', s:[['.gnbar .gn-cs, #q', 'Xoá hết chữ trong ô tìm bài, hàng «🔥 Bài hot · 🎙️ Ca sĩ' + (gr ? ' · thể loại' : '') + '» hiện ra.'],
      ['.gnbar .gn-cs', 'Bấm «🎙️ Ca sĩ».'], ['.csFind input, .gnbar .gn-cs', 'Gõ tên ca sĩ để lọc nhanh, hoặc lướt danh sách.'], ['.csCard, .gnbar .gn-cs', 'Bấm vào ca sĩ để xem các bài của người đó, rồi bấm bài muốn hát.']]
      .concat(gr ? [['.gnbar .gn:nth-child(3)', 'Muốn theo thể loại thì bấm Bolero, Remix, Song ca… ở cùng hàng.']] : []) });
    l.push({ t:'🔠 Chữ to nhỏ, đổi giao diện', s:[['#uiBtn', 'Bấm nút «Aa» ở góc trên.'], ['#uiMenu .uiSeg[data-k=size], #uiBtn', 'Chọn cỡ chữ: Vừa, Lớn hoặc Rất lớn.'], ['#uiMenu .uiSeg[data-k=skin], #uiBtn', 'Chọn «Liquid Glass» (mới) hoặc «Cổ điển» (giao diện cũ). Bố cục Đứng hoặc Ngang chọn ở hàng trên.']] });
    if($i('fsMenu')) l.push({ t:'📱 Bỏ thanh trên, toàn màn hình', s:[['#uiBtn', 'Phía trên có thanh ghi tên trang và dấu ⋮ thì bấm nút «Aa».'], ['#fsMenu, #uiBtn', 'Bấm «Bật toàn màn hình». Muốn thoát thì bấm nút Quay về của máy.'],
      ['#fsPill a', 'Vẫn còn thanh đó: bấm dấu ⋮ ở góc trên cùng, chọn «Mở trong trình duyệt Chrome», rồi chạm vào màn hình một cái.']] });   // 31/12/2026: chỉ hiện ở máy có mục này trong menu Aa
    if(tim) l.push({ t:'🎧 Nghe nhạc', s:[['#q', 'Gõ «nghe nhạc», «nonstop», «tiktok» hoặc «video» kèm tên bài muốn nghe.'], ['.ngGo, #q', 'Bấm nút «Bấm vào đây để tìm» để tìm trên YouTube.'], ['#results .row, #q', 'Chạm bài muốn nghe rồi chọn «CHỌN».']] });
    else if(tab) l.push({ t:'🎧 Nghe nhạc', s:[['.modeBar .ngb', 'Bấm «🎧 Nghe nhạc».'], ['#results .ngc, #khoSec .ngc, #q', 'Chọn một danh sách nhạc của quán.'], ['.modeBar .kmic, .modeBar .ngb', 'Muốn hát tiếp: bấm «KARA».']] });
    l.push({ t:'🔊 Âm lượng, qua bài', s:[['#dock .ctrlRow, #side .sCtl', 'Loa nhỏ, loa to để chỉnh âm. «Qua bài» sang bài kế. «Hát lại» hát từ đầu.']] });
    var od = $i('tabOrder');
    if(od && od.style.display !== 'none') l.push({ t:lon ? '🛎️ Gọi phục vụ' : '🛎️ Gọi lễ tân', s:[['#tabOrder, #lonBar .lb.od', 'Bấm vào đây để gọi nước hoặc báo sự cố.']] });
    return l;
  }
  var cur = null, k = 0, lit = null, tmr = 0;
  function off(){ if(lit) lit.classList.remove('tgGlow'); lit = null; }
  function stop(){ off(); cur = null; tip.style.display = 'none'; clearTimeout(tmr); }
  function home(){
    $i('tgT').textContent = 'Em giúp gì ạ?'; $i('tgS').textContent = 'Chọn việc anh/chị muốn làm'; $i('tgDt').innerHTML = '';
    var L = $i('tgLs'); L.style.display = ''; L.innerHTML = '';
    topics().forEach(function(h){ var b = document.createElement('button'); b.type = 'button'; b.textContent = h.t; b.onclick = function(){ open(h); }; L.appendChild(b); });
  }
  function open(h){
    $i('tgT').textContent = h.t; $i('tgS').textContent = 'Làm theo các bước sau'; $i('tgLs').style.display = 'none';
    $i('tgDt').innerHTML = '<ol>' + h.s.map(function(x){ return '<li>' + x[1] + '</li>'; }).join('') + '</ol><div class="tgBt"><button type="button" id="tgBk">← Quay lại</button><button type="button" id="tgGo">👉 Chỉ cho tôi</button></div>';
    $i('tgBk').onclick = home;
    $i('tgGo').onclick = function(){ ov.classList.remove('on'); cur = h; k = 0; if(typeof window.tab === 'function') window.tab('search'); window.scrollTo(0, 0); tmr = setTimeout(step, 250); };
  }
  function find(sels){ var a = sels.split(','); for(var i = 0; i < a.length; i++){ var e = seen(a[i].trim()); if(e) return e; } return null; }   // theo thứ tự ưu tiên
  function step(){
    off(); clearTimeout(tmr);
    if(!cur || k >= cur.s.length){ stop(); return; }
    var n = cur.s.length;
    lit = find(cur.s[k][0]); if(lit) lit.classList.add('tgGlow');
    tip.innerHTML = '<div></div><button type="button" id="tgNx"></button><button type="button" id="tgEnd">Đóng</button>';
    tip.firstChild.textContent = cur.s[k][1];
    $i('tgNx').textContent = k < n - 1 ? 'Tiếp ▸ (' + (k + 1) + '/' + n + ')' : 'Xong ✓';
    $i('tgNx').onclick = function(){ k++; step(); }; $i('tgEnd').onclick = stop;
    tip.style.display = 'block';
    var y = lit ? lit.getBoundingClientRect() : { top:innerHeight / 2, bottom:innerHeight / 2 };
    var top = y.bottom + 14; if(top + tip.offsetHeight > innerHeight - 8) top = y.top - tip.offsetHeight - 14;
    tip.style.top = Math.max(8, top) + 'px';
  }
  /* khách bấm đúng nút đang sáng thì tự sang bước sau */
  document.addEventListener('click', function(e){ if(cur && lit && lit !== $i('q') && lit.contains(e.target)){ k++; off(); tip.style.display = 'none'; clearTimeout(tmr); tmr = setTimeout(step, 700); } }, true);

  var bub = null;
  function noBub(){ if(bub){ bub.remove(); bub = null; } }
  btn.onclick = function(){
    noBub(); stop();
    $i('tgRb').style.backgroundImage = 'url(./tro-giup-than.webp)';
    home(); ov.classList.add('on');
  };
  $i('tgX').onclick = function(){ ov.classList.remove('on'); };
  ov.onclick = function(e){ if(e.target === ov) ov.classList.remove('on'); };
  setTimeout(function(){                                   // một lần trên mỗi máy, sau lời nhắc của nút Aa
    try{ if(localStorage.getItem('bmb_tg_nhac')) return; }catch(e){}
    var r = btn.getBoundingClientRect(), t = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    if(!t || !btn.contains(t)) return;                     // đang bị màn khác che
    try{ localStorage.setItem('bmb_tg_nhac', '1'); }catch(e){}
    bub = mk('div', 'tgBub'); bub.textContent = 'Cần giúp?'; bub.style.top = (r.bottom + 8) + 'px'; bub.style.right = Math.max(8, innerWidth - r.right - 30) + 'px';
    document.body.appendChild(bub); setTimeout(noBub, 5000);
  }, 9000);
})();
