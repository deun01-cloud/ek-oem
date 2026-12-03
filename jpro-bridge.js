/* J-PRO 고객 포털 ↔ EK 플랫폼 연결
 * ─────────────────────────────────────────────────────────────
 * index.html 맨 아래 <script src="jpro-bridge.js"></script> 한 줄로 붙는다. (이 줄을 지우면 연결이 끊김)
 *  1) 포털에서 들어온 샘플의뢰·발주(노션 메모에 'J-PRO(' 표시)를 실시간 서버(SSOT)로 가져와 샘플·발주 탭에 띄운다.
 *     A/S는 원래 노션 기준이라 별도 처리 없이 기존 동기화로 들어온다.
 *  2) 고객 문의(💬 J-PRO 소통기록, 작성=고객, 확인 안 함)와 가입 대기 계정을 화면 왼쪽 아래 버튼으로 알리고,
 *     버튼을 누르면 답변·확인 처리를 여기서 바로 할 수 있다.
 * 기존 기능은 건드리지 않는다. EK 플랫폼의 노션 함수(notionCall, nCreate, nUpdate)와 가져오기 함수(_ekImportNotionRows)만 쓴다.
 */
(function(){
  'use strict';
  var MSG_DB  = '7ca0d97e78b64790ba802b7e2c0544f5';   // 💬 J-PRO 소통기록
  var ACCT_DB = '3bf01c81f1b542228a829b6b37dfa218';   // 🔐 J-PRO 계정
  var ACCT_URL = 'https://www.notion.so/' + ACCT_DB;
  var POLL_MS = 3 * 60 * 1000;
  var state = { msgs: [], pending: 0, open: false, busy: false, att: {} };   // att: 답변에 붙일 사진 {메시지id: [{name,url,type,up}]}
  var ATT_MAX = 10;

  function ready(){
    return typeof notionCfg !== 'undefined' && notionCfg && notionCfg.workerUrl &&
      typeof window._ekImportNotionRows === 'function' && typeof notionCall === 'function' && typeof nCreate === 'function';
  }
  function esc(s){ return String(s == null ? '' : s).replace(/[&<>"']/g, function(c){ return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]; }); }
  function txt(p, k){ var v = p && p.properties && p.properties[k]; if (!v) return ''; var a = v.title || v.rich_text || []; return a.map(function(x){ return x.plain_text || ''; }).join(''); }
  function sel(p, k){ var v = p && p.properties && p.properties[k]; return (v && v.select && v.select.name) || ''; }
  function rt(s){ return { rich_text: [{ text: { content: String(s || '').slice(0, 1900) } }] }; }
  function rtLong(s){ s = String(s || ''); var o = []; for (var i = 0; i < s.length && o.length < 90; i += 1900) o.push({ text: { content: s.slice(i, i + 1900) } }); return { rich_text: o.length ? o : [{ text: { content: '' } }] }; }

  // 1) 접수 가져오기 — 최근 45일 안에 포털로 들어온 건만 조회 (이미 있는 건은 건너뜀)
  async function importOrders(){
    var since = new Date(Date.now() - 45 * 864e5).toISOString();
    var filter = { and: [ { property: '메모', rich_text: { contains: 'J-PRO(' } }, { timestamp: 'created_time', created_time: { on_or_after: since } } ] };
    var n = 0;
    try { n += (await window._ekImportNotionRows('sample', { filter: filter })) || 0; } catch (e) { console.warn('[J-PRO] 샘플 가져오기', e && e.message); }
    try { n += (await window._ekImportNotionRows('order',  { filter: filter })) || 0; } catch (e) { console.warn('[J-PRO] 발주 가져오기', e && e.message); }
    if (n){
      try { renderTab(); } catch (_) {}
      try { updateBadges(); } catch (_) {}
      try { showToast('🧾 J-PRO로 새 접수 ' + n + '건이 들어왔습니다', 'var(--grn)', 4000); } catch (_) {}
    }
  }

  // 2) 문의·가입 대기
  async function loadInbox(){
    var r = await notionCall('POST', '/databases/' + MSG_DB + '/query', {
      page_size: 100, filter: { and: [ { property: '작성', select: { equals: '고객' } }, { property: '확인', checkbox: { equals: false } } ] },
      sorts: [ { timestamp: 'created_time', direction: 'ascending' } ] }, { bypassCircuit: true });
    state.msgs = ((r && r.results) || []).filter(function(p){ return !p.archived && !p.in_trash; });
    var a = await notionCall('POST', '/databases/' + ACCT_DB + '/query', { page_size: 100, filter: { property: '상태', select: { equals: '승인 대기' } } }, { bypassCircuit: true });
    state.pending = ((a && a.results) || []).filter(function(p){ return !p.archived; }).length;
    paint();
  }

  function paint(){
    var n = state.msgs.length, btn = document.getElementById('jproInboxBtn');
    if (!n && !state.pending){ if (btn) btn.remove(); closePanel(); return; }
    if (!btn){
      btn = document.createElement('button'); btn.id = 'jproInboxBtn'; btn.type = 'button';
      btn.style.cssText = 'position:fixed;left:16px;bottom:calc(16px + env(safe-area-inset-bottom,0px));z-index:9000;border:0;border-radius:999px;padding:10px 16px;font-weight:700;font-size:13px;cursor:pointer;background:#f15a24;color:#fff;box-shadow:0 4px 14px rgba(0,0,0,.18)';
      btn.addEventListener('click', function(){ state.open ? closePanel() : openPanel(); });
      document.body.appendChild(btn);
    }
    btn.textContent = '💬 J-PRO' + (n ? ' 문의 ' + n : '') + (state.pending ? ' · 가입 대기 ' + state.pending : '');
    if (state.open) openPanel();
  }
  function closePanel(){ state.open = false; var p = document.getElementById('jproInbox'); if (p) p.remove(); }
  function openPanel(){
    state.open = true;
    var p = document.getElementById('jproInbox');
    if (!p){
      p = document.createElement('div'); p.id = 'jproInbox';
      p.style.cssText = 'position:fixed;left:16px;bottom:calc(64px + env(safe-area-inset-bottom,0px));z-index:9000;width:min(440px,calc(100vw - 32px));max-height:70vh;overflow:auto;background:var(--bg,#fff);color:var(--t1,#111);border:1px solid var(--bd,#ddd);border-radius:14px;box-shadow:0 10px 30px rgba(0,0,0,.2);padding:14px;font-size:13px';
      document.body.appendChild(p);
      p.addEventListener('click', onPanelClick);
      p.addEventListener('change', onPanelChange);
      p.addEventListener('paste', onPanelPaste);
    }
    // [2026-12-01] 3분마다 다시 그릴 때 쓰던 답변 글이 지워지지 않게 보관
    var keep = {};
    p.querySelectorAll('[data-id]').forEach(function(r){ var t = r.querySelector('textarea'); if (t && t.value) keep[r.getAttribute('data-id')] = t.value; });
    var rows = state.msgs.map(function(m){
      var d = String(m.created_time || '').slice(5, 16).replace('T', ' ');
      return '<div data-id="' + m.id + '" style="border-top:1px solid var(--bd,#eee);padding:10px 0;display:flex;flex-direction:column;gap:6px">'
        + '<div><b>' + esc(txt(m, '이니셜')) + '</b> · ' + esc(sel(m, '대상')) + ' <span style="font-family:monospace">' + esc(txt(m, '대상번호')) + '</span> <span style="color:#888">' + esc(d) + ' · ' + esc(txt(m, '작성자')) + '</span></div>'
        + '<div style="white-space:pre-wrap">' + esc(txt(m, '내용')) + '</div>'
        + jpThumbs(m)
        + photoLinks(txt(m, '사진JSON'))
        + '<textarea rows="2" placeholder="답변 (고객 화면 소통 기록에 바로 보입니다 · 사진은 붙여넣기도 됩니다)" style="width:100%;box-sizing:border-box;border:1px solid var(--bd,#ccc);border-radius:8px;padding:6px 8px;font:inherit;background:transparent;color:inherit"></textarea>'
        + '<div data-att-strip style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">' + attHtml(m.id) + '</div>'
        + '<div style="display:flex;gap:6px;justify-content:flex-end;align-items:center"><label style="' + btnCss(false) + ';margin-right:auto;display:inline-flex;align-items:center;gap:4px">📷 사진 첨부<input type="file" accept="image/*" multiple data-att style="display:none"></label>' + (sel(m, '대상') !== '발주' && sel(m, '대상') !== 'A/S' ? '<button type="button" data-act="thread" title="이 샘플의 소통 기록 전체 · 회차 피드백 보내기" style="' + btnCss(false) + '">대화 전체</button>' : '') + '<button type="button" data-act="ok" style="' + btnCss(false) + '">확인만</button><button type="button" data-act="reply" style="' + btnCss(true) + '">답변 보내기</button></div></div>';
    }).join('');
    p.innerHTML = '<div style="display:flex;align-items:center;gap:8px"><b style="font-size:15px">J-PRO 고객 문의</b><span style="margin-left:auto"></span><button type="button" data-act="close" style="' + btnCss(false) + '">닫기</button></div>'
      + (state.pending ? '<div style="margin-top:8px;padding:8px 10px;border-radius:8px;background:rgba(241,90,36,.1)">가입 대기 ' + state.pending + '명 · <a href="' + ACCT_URL + '" target="_blank" rel="noopener">계정 DB에서 승인</a> (이니셜 넣고 상태를 "승인"으로)</div>' : '')
      + (rows || '<div style="padding:12px 0;color:#888">새 문의가 없습니다.</div>');
    Object.keys(keep).forEach(function(id){ var r = p.querySelector('[data-id="' + id + '"] textarea'); if (r) r.value = keep[id]; });
  }
  // [2026-12-01] 답변 사진 첨부 — 고르거나 붙여넣으면 바로 R2에 올리고, 보낼 때 고객 문의와 같은 '사진JSON' 칸에 저장
  function attHtml(id){
    var a = state.att[id] || [];
    return a.map(function(f, i){
      return '<span style="position:relative;display:inline-block">'
        + '<img src="' + esc(f.url || f.local) + '"' + (f.url ? ' data-zoom="' + esc(f.url) + '" data-cap="' + esc(f.name) + '"' : '') + ' alt="" style="width:56px;height:56px;object-fit:cover;border-radius:8px;border:1px solid var(--bd,#ddd);background:#fff;' + (f.up ? 'opacity:.45' : 'cursor:zoom-in') + '">'
        + (f.up ? '<span style="position:absolute;inset:0;display:flex;align-items:center;justify-content:center;font-size:11px;font-weight:700">올리는 중</span>'
                : '<button type="button" data-act="unatt" data-i="' + i + '" title="빼기" style="position:absolute;top:-6px;right:-6px;width:20px;height:20px;border-radius:50%;border:0;background:#333;color:#fff;font-size:12px;line-height:20px;padding:0;cursor:pointer">×</button>')
        + '</span>';
    }).join('');
  }
  function paintAtt(id){ var s = document.querySelector('#jproInbox [data-id="' + id + '"] [data-att-strip]'); if (s) s.innerHTML = attHtml(id); }
  async function addAtt(id, files){
    files = Array.prototype.filter.call(files || [], function(f){ return f && /^image\//.test(f.type || ''); });
    if (!files.length) return;
    var a = state.att[id] = state.att[id] || [];
    if (a.length + files.length > ATT_MAX){ try { showToast('사진은 한 답변에 ' + ATT_MAX + '장까지 붙일 수 있습니다', 'var(--org)', 3000); } catch (_) {} files = files.slice(0, Math.max(0, ATT_MAX - a.length)); }
    await Promise.all(files.map(async function(file){
      var item = { name: file.name || ('사진_' + Date.now() + '.jpg'), type: file.type, up: true, local: URL.createObjectURL(file) };
      a.push(item); paintAtt(id);
      var r = null;
      try { r = await uploadFileToR2(file); } catch (_) {}
      if (r && r.publicUrl){ item.url = r.publicUrl; item.up = false; }
      else { var k = a.indexOf(item); if (k >= 0) a.splice(k, 1); try { showToast('⚠ 사진을 올리지 못했습니다: ' + item.name, 'var(--red)', 4000); } catch (_) {} }
      try { URL.revokeObjectURL(item.local); } catch (_) {} delete item.local;
      paintAtt(id);
    }));
  }
  function onPanelChange(e){
    var inp = e.target; if (!inp || !inp.matches || !inp.matches('input[data-att]')) return;
    var row = inp.closest('[data-id]'); if (!row) return;
    var files = Array.prototype.slice.call(inp.files || []); inp.value = '';
    addAtt(row.getAttribute('data-id'), files);
  }
  function onPanelPaste(e){
    var row = e.target && e.target.closest && e.target.closest('[data-id]'); if (!row) return;
    var items = (e.clipboardData && e.clipboardData.items) || [], files = [];
    for (var i = 0; i < items.length; i++){ if (items[i].kind === 'file' && /^image\//.test(items[i].type)){ var f = items[i].getAsFile(); if (f) files.push(f); } }
    if (!files.length) return;
    e.preventDefault();
    addAtt(row.getAttribute('data-id'), files);
  }
  function btnCss(pri){ return 'border:1px solid ' + (pri ? '#f15a24' : 'var(--bd,#ccc)') + ';background:' + (pri ? '#f15a24' : 'transparent') + ';color:' + (pri ? '#fff' : 'inherit') + ';border-radius:8px;padding:5px 10px;font-weight:600;cursor:pointer;font-size:12px'; }
  function photoLinks(s){
    try { var a = JSON.parse(s || '[]'); if (!a.length) return ''; return '<div>' + a.map(function(f){ return '<a href="' + esc(f.url) + '" target="_blank" rel="noopener">📎 ' + esc(f.name || '사진') + '</a>'; }).join(' ') + '</div>'; } catch (_) { return ''; }
  }
  // [2026-11-24] 문의 대상 제품 썸네일 — 대상번호(S-/O- + 노션 페이지 ID 끝 6자리)로 샘플·발주·A/S를 찾아 사진을 보여 주고, 누르면 크게 본다
  function jpFindTarget(m){
    var code = String(txt(m, '대상번호') || '').split('-').pop().replace(/[^0-9a-z]/gi, '').toUpperCase();
    if (code.length < 4) return null;
    var tail = function(x){ return String(x || '').replace(/-/g, '').toUpperCase(); };
    var hit = function(x){ return x && (tail(x._notionId).slice(-code.length) === code || tail(x.id).slice(-code.length) === code); };
    var kind = sel(m, '대상'), lists = [];
    try { if (kind !== '발주' && typeof samples !== 'undefined') lists.push(samples); } catch (_) {}
    try { if (kind !== '샘플' && typeof orders !== 'undefined') lists.push(orders); } catch (_) {}
    try { if (typeof asItems !== 'undefined') lists.push(asItems); } catch (_) {}
    for (var i = 0; i < lists.length; i++){ var f = (lists[i] || []).find(hit); if (f) return f; }
    return null;
  }
  function jpIsImg(f){ var u = (f && (f.url || f)) || ''; return typeof u === 'string' && u && (/^image\//.test((f && f.type) || '') || /\.(png|jpe?g|gif|webp|bmp)(\?|$)/i.test(decodeURIComponent(u)) || /^data:image\//.test(u)); }
  function jpTargetImgs(t){
    var out = [], add = function(u, label){ if (u && out.length < 6 && !out.some(function(x){ return x.url === u; })) out.push({ url: u, label: label || '' }); };
    (t.imgs || []).forEach(function(f){ if (jpIsImg(f)) add(f.url || f, t.name); });
    (t.rows || []).forEach(function(r){
      var u = r && r.img;
      if (!u && r && r.itemCode){ try { var p = (productDB || []).find(function(x){ return x && x.code === r.itemCode; }); var pi = p && (p.imgs || [])[0]; u = pi && (pi.url || pi); } catch (_) {} }
      add(u, r && (r.name || r.itemCode));
    });
    if (!out.length) (t.files || []).forEach(function(f){ if (jpIsImg(f)) add(f.url, t.name || t.no); });
    return out;
  }
  function jpThumbs(m){
    var t = jpFindTarget(m); if (!t) return '';
    var imgs = jpTargetImgs(t), name = t.name || t.no || t.vendor || '';
    if (!imgs.length) return name ? '<div style="color:#888;font-size:12px">' + esc(name) + ' · 사진 없음</div>' : '';
    return '<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">'
      + imgs.map(function(x){ return '<img src="' + esc(x.url) + '" data-zoom="' + esc(x.url) + '" data-cap="' + esc(x.label || name) + '" loading="lazy" alt="" style="width:56px;height:56px;object-fit:cover;border-radius:8px;border:1px solid var(--bd,#ddd);cursor:zoom-in;background:#fff">'; }).join('')
      + (name ? '<span style="font-size:12px;color:#666;flex:1;min-width:80px">' + esc(name) + '</span>' : '') + '</div>';
  }
  function jpZoom(url, cap){
    var o = document.createElement('div');
    o.style.cssText = 'position:fixed;inset:0;z-index:100000;background:rgba(0,0,0,.85);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;cursor:zoom-out;padding:16px;box-sizing:border-box';
    o.innerHTML = '<img src="' + esc(url) + '" alt="" style="max-width:100%;max-height:calc(100% - 40px);object-fit:contain;border-radius:8px;background:#fff">' + (cap ? '<div style="color:#fff;font-size:14px;text-align:center">' + esc(cap) + '</div>' : '');
    var off = function(e){ if (!e || e.type === 'click' || e.key === 'Escape'){ o.remove(); document.removeEventListener('keydown', off); } };
    o.addEventListener('click', off); document.addEventListener('keydown', off);
    document.body.appendChild(o);
  }
  async function onPanelClick(e){
    var z = e.target.closest('img[data-zoom]'); if (z){ jpZoom(z.getAttribute('data-zoom'), z.getAttribute('data-cap')); return; }
    var b = e.target.closest('button'); if (!b) return;
    var act = b.getAttribute('data-act');
    if (act === 'close'){ closePanel(); return; }
    var row = b.closest('[data-id]');
    if (act === 'unatt'){ if (row){ var la = state.att[row.getAttribute('data-id')] || []; la.splice(+b.getAttribute('data-i'), 1); paintAtt(row.getAttribute('data-id')); } return; }
    if (act === 'thread'){   // [2026-12-03] 샘플 소통 기록 전체 (💬 고객 피드백 창)
      var tm = row && state.msgs.find(function(x){ return x.id === row.getAttribute('data-id'); });
      if (tm && window.ekFeedbackByCode && window.ekFeedbackByCode(txt(tm, '대상번호'))) closePanel();
      else { try { showToast('이 문의의 샘플을 플랫폼에서 찾지 못했습니다', 'var(--org)', 3000); } catch (_) {} }
      return;
    }
    if (act !== 'ok' && act !== 'reply') return;
    if (!row || state.busy) return;
    var m = state.msgs.find(function(x){ return x.id === row.getAttribute('data-id'); }); if (!m) return;
    var reply = (row.querySelector('textarea').value || '').trim();
    var att = state.att[m.id] || [];
    if (act === 'reply' && att.some(function(f){ return f.up; })){ try { showToast('사진을 올리는 중입니다 — 잠시 후 다시 눌러 주세요', 'var(--org)', 2500); } catch (_) {} return; }
    var pics = att.filter(function(f){ return f.url; }).map(function(f){ return { name: f.name, url: f.url, type: f.type || 'image/jpeg' }; });
    if (act === 'reply' && !reply && !pics.length){ row.querySelector('textarea').focus(); return; }
    if (act === 'reply' && !reply) reply = '사진 ' + pics.length + '장';
    state.busy = true; b.disabled = true; b.textContent = '보내는 중…';
    try {
      if (act === 'reply'){
        var r = await nCreate(MSG_DB, { '내용': { title: [{ text: { content: reply.slice(0, 1900) } }] }, '이니셜': rt(txt(m, '이니셜')), '대상': { select: { name: sel(m, '대상') || '샘플' } },
          '대상번호': rt(txt(m, '대상번호')), '작성': { select: { name: 'EK' } }, '작성자': rt('EK'), '확인': { checkbox: true },
          '사진JSON': rtLong(pics.length ? JSON.stringify(pics) : '') });
        if (!r) throw new Error('답변을 저장하지 못했습니다');
      }
      var u = await notionCall('PATCH', '/pages/' + m.id, { properties: { '확인': { checkbox: true } } }, { bypassCircuit: true });
      if (!u) throw new Error('확인 표시를 저장하지 못했습니다');
      state.msgs = state.msgs.filter(function(x){ return x.id !== m.id; });
      if (act === 'reply') delete state.att[m.id];
      try { showToast(act === 'reply' ? '답변을 보냈습니다' : '확인했습니다', 'var(--grn)', 2000); } catch (_) {}
      paint();
    } catch (err){
      try { showToast('⚠ ' + (err.message || '처리하지 못했습니다'), 'var(--red)', 4000); } catch (_) {}
      b.disabled = false; b.textContent = act === 'reply' ? '답변 보내기' : '확인만';
    } finally { state.busy = false; }
  }

  // 3) [2026-11-17] 고객이 J-PRO에서 추가한 '고객 공유 체크리스트'(노션 고객공유사항, isNew) → 실시간 서버 샘플에 합침
  //    고정 키(_notionId)로 찾고, 이미 있는 글은 건너뜀(중복 방지). 고객 항목만 더하고 나머지 칸은 건드리지 않음
  async function mergeShare(){
    if (typeof samples === 'undefined' || !Array.isArray(samples)) return;
    var r = await notionCall('POST', '/databases/dad8448577d74ea8bbbcb52f4419be3b/query', { page_size: 100,
      filter: { property: '고객공유사항', rich_text: { contains: '"isNew":true' } } }, { bypassCircuit: true });
    var n = 0, names = [];
    ((r && r.results) || []).forEach(function(pg){
      if (pg.archived || pg.in_trash) return;
      var a; try { a = JSON.parse(txt(pg, '고객공유사항').replace(/^JSON::/, '')); } catch (_) { return; }
      if (!Array.isArray(a)) return;
      var pid = String(pg.id).replace(/-/g, '');
      var s = samples.find(function(x){ return x && x._notionId && String(x._notionId).replace(/-/g, '') === pid; });
      if (!s) return;
      var cur = Array.isArray(s.shareNotes) ? s.shareNotes : [];
      var add = a.filter(function(x){ return x && x.by === 'client' && x.isNew && x.text && !cur.some(function(c){ return c && c.text === x.text; }); });
      if (!add.length) return;
      s.shareNotes = cur.concat(add.map(function(x){ return { text: String(x.text), checked: false, by: 'client', at: x.at || '', isNew: true }; }));
      try { realtimePublish('sample', s); } catch (_) {}
      n += add.length; names.push(s.name || '샘플');
    });
    if (n){
      try { save(); } catch (_) {}
      try { renderTab(); } catch (_) {}
      try { showToast('🆕 고객사 요청 ' + n + '개 — ' + names.slice(0, 3).join(', ') + (names.length > 3 ? ' 외' : '') + ' (샘플 공유 체크리스트)', '#f15a24', 7000); } catch (_) {}
    }
  }

  async function tick(){
    if (!ready()) return;
    try { await importOrders(); } catch (e) { console.warn('[J-PRO]', e && e.message); }
    try { await mergeShare(); } catch (e) { console.warn('[J-PRO] 공유 체크리스트', e && e.message); }
    try { await loadInbox(); } catch (e) { console.warn('[J-PRO] 문의', e && e.message); }
  }
  setTimeout(tick, 12000);
  setInterval(function(){ if (!document.hidden) tick(); }, POLL_MS);
  window.jproSyncNow = tick;   // 콘솔에서 바로 가져오기: jproSyncNow()
})();

/* ── 🏭 J-PRO 공장 화면 → EK 플랫폼 ─────────────────────────────
 * 공장이 /factory 에서 올린 것 두 가지를 왼쪽 아래 「🏭 공장」 버튼으로 알린다.
 *  1) 출고 명세서(🏭 공장 출고 신고 DB, 반영 안 됨)
 *     · 「입출고 등록」 → 입출고 창을 중국 입고로 채워 엶 (서류 사진 첨부, 재고 반영 체크는 끔)
 *     · 「발주 입고현황」 → 발주 창을 열고 품목별 입고 기록을 넣어 둠 → 확인 후 저장하면 재고 반영
 *     · 「반영 완료」 → 공장 화면에 'EK 입고 완료'로 바뀜
 *  2) 공장 출고일 회신(발주·샘플의 공장출고일변경이력 마지막 값이 공장출고일과 다름)
 *     · 「반영」 → 발주/샘플 창의 공장 출고일 칸에 넣어 둠 → 저장
 *     · 「그대로」 → 회신을 확인한 것으로 표시
 * 저장은 모두 플랫폼 창의 저장 버튼으로 (실시간 서버가 기준이므로 노션에 직접 쓰지 않음)
 */
(function(){
  'use strict';
  var SHIP_DB = '084073b76d334df5b2a9309d420a9c4e', ORD_DB = '97ff79daa2c04b309df42a7a1a2c7b89', SMP_DB = 'dad8448577d74ea8bbbcb52f4419be3b';
  var st = { reps: [], dates: [], open: false, busy: false };
  function ok(){ return typeof notionCfg !== 'undefined' && notionCfg && notionCfg.workerUrl && typeof notionCall === 'function'; }
  function esc(s){ return String(s == null ? '' : s).replace(/[&<>"']/g, function(c){ return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]; }); }
  function txt(p, k){ var v = p && p.properties && p.properties[k]; if (!v) return ''; return (v.title || v.rich_text || []).map(function(x){ return x.plain_text || ''; }).join(''); }
  function dt(p, k){ var v = p && p.properties && p.properties[k]; return (v && v.date && v.date.start || '').slice(0, 10); }
  function js(s, d){ try { return JSON.parse(String(s || '').replace(/^JSON::/, '')); } catch (_) { return d; } }
  function md(d){ return d ? Number(d.slice(5, 7)) + '/' + Number(d.slice(8, 10)) : '—'; }
  function today(){ return new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10); }
  function chunks(s){ var o = []; for (var i = 0; i < s.length && o.length < 90; i += 1900) o.push({ text: { content: s.slice(i, i + 1900) } }); return o.length ? o : [{ text: { content: '' } }]; }
  function nid(x){ return String(x || '').replace(/-/g, ''); }
  function findLocal(kind, pid, no){
    var arr = kind === 's' ? (typeof samples !== 'undefined' ? samples : []) : (typeof orders !== 'undefined' ? orders : []);
    return arr.find(function(x){ return x && nid(x._notionId) === nid(pid); }) || (no && kind !== 's' ? arr.find(function(x){ return x && x.no === no; }) : null) || null;
  }
  async function q(db, filter, sorts){
    var r = await notionCall('POST', '/databases/' + db + '/query', { page_size: 100, filter: filter, sorts: sorts }, { bypassCircuit: true });
    return ((r && r.results) || []).filter(function(p){ return !p.archived && !p.in_trash; });
  }
  async function load(){
    st.reps = await q(SHIP_DB, { property: '반영', checkbox: { equals: false } }, [{ property: '출고일', direction: 'ascending' }]);
    var f = { property: '공장출고일변경이력', rich_text: { is_not_empty: true } };
    var rows = (await q(ORD_DB, f)).map(function(p){ return { kind: 'o', p: p }; }).concat((await q(SMP_DB, f)).map(function(p){ return { kind: 's', p: p }; }));
    st.dates = rows.map(function(r){
      var h = js(txt(r.p, '공장출고일변경이력'), []) || [], last = h[h.length - 1];
      if (!last || last.ek || last.to === dt(r.p, '공장출고일') || dt(r.p, '공장출고일') !== (last.from || '')) return null;   // 이미 반영했거나, 그 뒤 EK가 다른 날짜로 바꿨으면 끝
      return { kind: r.kind, pid: r.p.id, no: r.kind === 's' ? txt(r.p, '샘플명') : txt(r.p, '발주번호'), fac: txt(r.p, '공장'), cur: dt(r.p, '공장출고일'), last: last, hist: h };
    }).filter(Boolean);
    paint();
  }
  function css(pri){ return 'border:1px solid ' + (pri ? '#0f766e' : 'var(--bd,#ccc)') + ';background:' + (pri ? '#0f766e' : 'transparent') + ';color:' + (pri ? '#fff' : 'inherit') + ';border-radius:8px;padding:5px 10px;font-weight:600;cursor:pointer;font-size:12px'; }
  function paint(){
    var n = st.reps.length + st.dates.length, btn = document.getElementById('jproFacBtn');
    if (!n){ if (btn) btn.remove(); close(); return; }
    if (!btn){
      btn = document.createElement('button'); btn.id = 'jproFacBtn'; btn.type = 'button';
      btn.style.cssText = 'position:fixed;left:16px;bottom:calc(64px + env(safe-area-inset-bottom,0px));z-index:9000;border:0;border-radius:999px;padding:10px 16px;font-weight:700;font-size:13px;cursor:pointer;background:#0f766e;color:#fff;box-shadow:0 4px 14px rgba(0,0,0,.18)';
      btn.addEventListener('click', function(){ st.open ? close() : open(); });
      document.body.appendChild(btn);
    }
    btn.textContent = '🏭 공장' + (st.reps.length ? ' 출고 ' + st.reps.length : '') + (st.dates.length ? ' · 출고일 회신 ' + st.dates.length : '');
    if (st.open) open();
  }
  function close(){ st.open = false; var p = document.getElementById('jproFac'); if (p) p.remove(); }
  function open(){
    st.open = true;
    var ib = document.getElementById('jproInbox'); if (ib) ib.remove();
    var p = document.getElementById('jproFac');
    if (!p){
      p = document.createElement('div'); p.id = 'jproFac';
      p.style.cssText = 'position:fixed;left:16px;bottom:calc(112px + env(safe-area-inset-bottom,0px));z-index:9001;width:min(480px,calc(100vw - 32px));max-height:70vh;overflow:auto;background:var(--bg,#fff);color:var(--t1,#111);border:1px solid var(--bd,#ddd);border-radius:14px;box-shadow:0 10px 30px rgba(0,0,0,.2);padding:14px;font-size:13px';
      document.body.appendChild(p); p.addEventListener('click', onClick);
    }
    var reps = st.reps.map(function(r){
      var items = js(txt(r, '품목JSON'), []) || [], docs = js(txt(r, '서류JSON'), []) || [], by = {};
      items.forEach(function(it){ (by[it.no] = by[it.no] || []).push(it); });
      var total = items.reduce(function(a, x){ return a + (+x.qty || 0); }, 0);
      return '<div data-rep="' + r.id + '" style="border-top:1px solid var(--bd,#eee);padding:10px 0;display:flex;flex-direction:column;gap:6px">'
        + '<div><b>' + esc(txt(r, '공장')) + ' · ' + md(dt(r, '출고일')) + ' 출고</b> · ' + total + '개 <span style="color:#888">' + esc(txt(r, '작성자')) + '</span></div>'
        + Object.keys(by).map(function(no){ var its = by[no], kind = its[0].kind;
            return '<div style="display:flex;gap:8px;align-items:flex-start"><div style="flex:1"><b>' + esc(no) + '</b> ' + its.map(function(it){ return esc(it.name || it.code) + (it.size ? ' ' + esc(it.size) : '') + ' <b>' + it.qty + '</b>'; }).join(', ') + '</div>'
              + '<button type="button" data-act="rcv" data-no="' + esc(no) + '" style="' + css(false) + '">' + (kind === 's' ? '샘플 열기' : '발주 입고현황') + '</button></div>'; }).join('')
        + (txt(r, '메모') ? '<div style="color:#666">' + esc(txt(r, '메모')) + '</div>' : '')
        + (docs.length ? '<div>' + docs.map(function(f){ return '<a href="' + esc(f.url) + '" target="_blank" rel="noopener">📎 ' + esc(f.name || '서류') + '</a>'; }).join(' ') + '</div>' : '')
        + '<div style="display:flex;gap:6px;justify-content:flex-end"><button type="button" data-act="io" style="' + css(false) + '">입출고 등록</button><button type="button" data-act="done" style="' + css(true) + '">반영 완료</button></div></div>';
    }).join('');
    var dates = st.dates.map(function(d, i){
      return '<div data-date="' + i + '" style="border-top:1px solid var(--bd,#eee);padding:10px 0;display:flex;gap:8px;align-items:center;flex-wrap:wrap"><div style="flex:1;min-width:200px">'
        + '<b>' + (d.kind === 's' ? '샘플 ' : '') + esc(d.no) + '</b> <span style="color:#888">' + esc(d.fac) + '</span><br>공장 출고일 ' + md(d.cur) + ' → <b>' + md(d.last.to) + '</b>' + (d.last.reason ? ' · ' + esc(d.last.reason) : '') + ' <span style="color:#888">(' + md(String(d.last.at || '').slice(0, 10)) + ' 회신)</span></div>'
        + '<button type="button" data-act="keep" style="' + css(false) + '">그대로</button><button type="button" data-act="apply" style="' + css(true) + '">반영</button></div>';
    }).join('');
    p.innerHTML = '<div style="display:flex;align-items:center;gap:8px"><b style="font-size:15px">🏭 공장에서 온 것</b><span style="margin-left:auto"></span><button type="button" data-act="close" style="' + css(false) + '">닫기</button></div>'
      + (reps ? '<div style="margin-top:8px;font-weight:700">출고 명세서</div>' + reps : '')
      + (dates ? '<div style="margin-top:12px;font-weight:700">출고일 회신</div>' + dates : '');
  }
  function toast(m, c){ try { showToast(m, c || 'var(--grn)', 3500); } catch (_) {} }
  function set(id, v){ var el = document.getElementById(id); if (el){ el.value = v; el.style.outline = '2px solid #0f766e'; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); } }
  // 발주 창 열고 입고 기록 넣기
  function openOrderRcv(rep, no){
    var items = (js(txt(rep, '품목JSON'), []) || []).filter(function(it){ return it.no === no; });
    if (!items.length) return;
    var kind = items[0].kind, o = findLocal(kind, items[0].pid, no);
    if (!o){ toast('⚠ 플랫폼에서 ' + no + ' 를 찾지 못했습니다. 새로고침 후 다시 해 주세요', 'var(--red)'); return; }
    close();
    if (kind === 's'){ openSmpModal(o.id); toast('샘플 ' + (o.name || '') + ' — 상태를 바꾼 뒤 저장해 주세요'); return; }
    openOrdModal(o.id);
    var date = today(), memo = 'J-PRO 공장 출고 ' + md(dt(rep, '출고일')), put = 0, miss = [];
    items.forEach(function(it){
      var row = ordRowsBuf[it.i] && (ordRowsBuf[it.i].itemCode || '') === (it.code || '') ? ordRowsBuf[it.i]
        : ordRowsBuf.find(function(r){ return (r.itemCode || '') === (it.code || '') && String(r.size || '') === String(it.size || ''); })
        || ordRowsBuf.find(function(r){ return it.code && r.itemCode === it.code; });
      if (!row){ miss.push(it.name || it.code); return; }
      row.rcvHistory = row.rcvHistory || [];
      if (row.rcvHistory.some(function(h){ return h && h.note === memo && +h.qty === +it.qty; })) return;   // 두 번 누름 방지
      row.rcvHistory.push({ date: date, qty: +it.qty, note: memo }); row._expanded = true; put++;
    });
    try { renderOrdRows(); } catch (_) {}
    toast('입고 기록 ' + put + '줄을 넣었습니다' + (miss.length ? ' · 못 찾은 품목: ' + miss.join(', ') : '') + ' — 날짜·수량 확인 후 저장', miss.length ? 'var(--org)' : 'var(--grn)');
  }
  // 입출고 창(중국 입고) 채워서 열기
  function openIo(rep){
    var items = js(txt(rep, '품목JSON'), []) || [], docs = js(txt(rep, '서류JSON'), []) || [];
    close(); openIoModal(null);
    set('io_date', today()); set('io_kind', '입고'); set('io_flow', '중국→한국'); set('io_vendor', txt(rep, '공장'));
    set('io_qty', items.reduce(function(a, x){ return a + (+x.qty || 0); }, 0));
    set('io_items', items.map(function(it){ return it.no + ' ' + (it.name || it.code) + (it.size ? ' ' + it.size : '') + ' ' + it.qty; }).join(', '));
    set('io_memo', 'J-PRO 공장 출고 신고 ' + md(dt(rep, '출고일')) + (txt(rep, '메모') ? ' · ' + txt(rep, '메모') : ''));
    var cb = document.getElementById('io_applyStock'); if (cb) cb.checked = false;
    try { _ioPhotoBuf = docs.map(function(f){ return { name: f.name, url: f.url, type: f.type || '' }; }); _renderIoPhotoGrid(); } catch (_) {}
    toast('중국 입고로 채웠습니다 — 확인 후 등록 (재고는 발주 입고현황으로 반영)');
  }
  async function onClick(e){
    var b = e.target.closest('button'); if (!b) return;
    var act = b.getAttribute('data-act');
    if (act === 'close'){ close(); return; }
    var rw = b.closest('[data-rep]'), dw = b.closest('[data-date]');
    var rep = rw && st.reps.find(function(x){ return x.id === rw.getAttribute('data-rep'); });
    if (act === 'rcv' && rep){ openOrderRcv(rep, b.getAttribute('data-no')); return; }
    if (act === 'io' && rep){ openIo(rep); return; }
    if (st.busy) return;
    if (act === 'done' && rep){
      st.busy = true; b.disabled = true;
      try { var u = await notionCall('PATCH', '/pages/' + rep.id, { properties: { '반영': { checkbox: true }, '반영일': { date: { start: today() } } } }, { bypassCircuit: true });
        if (!u) throw new Error('저장 실패'); st.reps = st.reps.filter(function(x){ return x.id !== rep.id; }); toast('반영 완료 — 공장 화면에 입고 완료로 보입니다'); paint(); }
      catch (err){ toast('⚠ ' + err.message, 'var(--red)'); b.disabled = false; } finally { st.busy = false; }
      return;
    }
    var d = dw && st.dates[+dw.getAttribute('data-date')]; if (!d) return;
    if (act === 'apply'){
      var o = findLocal(d.kind, d.pid, d.no);
      if (!o){ toast('⚠ 플랫폼에서 ' + d.no + ' 를 찾지 못했습니다', 'var(--red)'); return; }
      close();
      if (d.kind === 's'){ openSmpModal(o.id); set('s_factShip', d.last.to); } else { openOrdModal(o.id); set('o_factShip', d.last.to); }
      toast('공장 출고일을 ' + md(d.last.to) + '로 넣었습니다 — 저장하면 반영');
      return;
    }
    if (act === 'keep'){
      st.busy = true; b.disabled = true;
      try { d.hist[d.hist.length - 1].ek = 'kept@' + today();
        var r = await notionCall('PATCH', '/pages/' + d.pid, { properties: { '공장출고일변경이력': { rich_text: chunks(JSON.stringify(d.hist)) } } }, { bypassCircuit: true });
        if (!r) throw new Error('저장 실패'); st.dates = st.dates.filter(function(x){ return x !== d; }); paint(); }
      catch (err){ toast('⚠ ' + err.message, 'var(--red)'); b.disabled = false; } finally { st.busy = false; }
    }
  }
  async function tick(){ if (!ok()) return; try { await load(); } catch (e) { console.warn('[J-PRO 공장]', e && e.message); } }
  setTimeout(tick, 15000);
  setInterval(function(){ if (!document.hidden) tick(); }, 3 * 60 * 1000);
  window.jproFactoryNow = tick;
})();

/* ── 💰 J-PRO 견적 요청 → EK 견적서 ─────────────────────────────  [2026-12-02]
 * 고객이 J-PRO에서 「+ 견적 요청」으로 보낸 건은 노션 샘플의뢰 DB에 '[견적] 이름' + 메모 'J-PRO(견적)'로 들어온다.
 * 샘플 의뢰가 아니므로 샘플 목록에서는 빼고(index.html isJproQuoteReq) 여기 「💰 견적 요청」 버튼에서 처리한다.
 *  1) 「견적서로 만들기」 → 견적서 창을 고객사·품목(비교할 소재·도금별 1줄)·사진·수량으로 채워 엶. 저장하면 견적의 '연결 샘플'로 묶임
 *  2) 「고객에게 회신」 → 연결된 견적서의 품목·단가를 샘플 메모에 'EK견적::{…}' 한 줄로 넣음 → 고객 화면 '견적 도착'에 표시
 *     (+ 소통기록에 안내 한 줄, 견적서 상태 '작성중'이면 '발송'으로)
 *  3) 「샘플 의뢰로 전환」 → 이름의 '[견적] '을 떼고 메모 표시를 'J-PRO(샘플·견적에서)'로 → 샘플 목록에 의뢰로 나옴
 *  4) 「진행 안 함」 → 상태 '취소' (고객 화면에서도 빠짐)
 * 저장은 플랫폼 기본 경로(debouncedSync: 실시간 서버 즉시 + 노션 백업)만 쓴다.
 */
(function(){
  'use strict';
  var MSG_DB = '7ca0d97e78b64790ba802b7e2c0544f5';   // 💬 J-PRO 소통기록
  var st = { open: false, busy: false, showSent: false, tf: 'open', q: '', exp: {} };   // tf: 영업 > 견적 요청 탭 필터
  function ok(){ return typeof samples !== 'undefined' && Array.isArray(samples) && typeof quotes !== 'undefined' && typeof isJproQuoteReq === 'function'; }
  function esc(s){ return String(s == null ? '' : s).replace(/[&<>"']/g, function(c){ return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]; }); }
  function toast(m, c, ms){ try { showToast(m, c || 'var(--grn)', ms || 3000); } catch (_) {} }
  function reqs(){ return samples.filter(isJproQuoteReq).sort(function(a, b){ return String(b.reqDate || '').localeCompare(String(a.reqDate || '')); }); }
  // 지난 요청까지: 샘플로 전환한 것(J-PRO(샘플·견적에서))·진행 안 함(취소)·샘플 목록에서 상태를 바꾼 것
  function allReqs(){ return samples.filter(function(s){ return s && /J-PRO\((견적|샘플·견적에서)\)/.test(String(s.desc || '')); }).sort(function(a, b){ return String(b.reqDate || '').localeCompare(String(a.reqDate || '')) || ((+b.id || 0) - (+a.id || 0)); }); }
  function pastLabel(s){
    if (isJproQuoteReq(s)) return '';
    if (/J-PRO\(샘플·견적에서\)/.test(String(s.desc || ''))) return '샘플로 전환 · ' + (s.status || '의뢰');
    return s.status === '취소' ? '진행 안 함' : '샘플 ' + (s.status || '');
  }
  function quoteOf(s){
    var hit = quotes.filter(function(q){ return q && !q._deleted && (q.sampleIds || []).some(function(i){ return String(i) === String(s.id); }); });
    return hit.sort(function(a, b){ return (+b.id || 0) - (+a.id || 0); })[0] || null;
  }
  var SENT_RE = /^EK견적::(.*)$/m;
  function sentOf(s){ var m = String(s.desc || '').match(SENT_RE); if (!m) return null; try { return JSON.parse(m[1]); } catch (_) { return null; } }
  function title(s){ return String(s.name || '').replace(/^\s*\[견적\]\s*/, '') || '견적 요청'; }
  function clientName(s){
    var m = String(s.manager || '').trim();
    try { var c = (clients || []).find(function(x){ return x && (String(x.initials || '').trim().toUpperCase() === m.toUpperCase() || String(x.name || '').trim() === m); }); if (c && c.name) return c.name; } catch (_) {}
    return m;
  }
  // 메모 풀기: 첫 줄 = 'J-PRO(견적) 이름(아이디)', 이어서 비교/예상 수량/목표 단가/스톤/그림 설명, 나머지는 고객 메모
  function parse(s){
    var o = { by: '', combos: [], qty: '', target: '', extra: [], memo: [] };
    String(s.desc || '').split('\n').forEach(function(l, i){
      var t = l.replace(/\t+/g, '  ').trim(); if (!t) return;
      if (i === 0 && /^J-PRO\(/.test(t)){ o.by = t.replace(/^J-PRO\([^)]*\)\s*/, ''); return; }
      if (SENT_RE.test(t)) return;
      var m;
      if ((m = t.match(/^비교:\s*(.*)$/))) { o.combos = m[1].split(/\s*\/\s*/).filter(Boolean); return; }
      if ((m = t.match(/^예상 수량\s*(.*)$/))) { o.qty = m[1]; return; }
      if ((m = t.match(/^목표 단가\s*(.*)$/))) { o.target = m[1]; return; }
      if (/^(스톤|그림 설명):/.test(t)) { o.extra.push(t); return; }
      o.memo.push(t);
    });
    return o;
  }
  // '925 실버 로듐' → 소재 '925 실버', 도금 '로듐' / '14K 골드' → 소재 그대로
  function splitCombo(c){
    var m = String(c || '').trim().match(/^(.*\S)\s+(무도금|로듐|골드도금|은도금|도금|화이트도금|로즈골드도금)$/);
    return m ? { mat: m[1], plating: m[2] } : { mat: String(c || '').trim(), plating: '' };
  }
  // [2026-12-02] 고객이 견적 요청에 올린 파일 — 사진은 예시이미지(imgs), 그 밖의 파일(PDF·AI·엑셀 등)은 작업지시서(sourceDoc)로 들어옴
  function isImgF(f){ var u = String((f && (f.url || f)) || ''); return /^image\//.test((f && f.type) || '') || /\.(png|jpe?g|gif|webp|bmp|heic)(\?|$)/i.test(decodeURIComponent(u.split('#')[0])); }
  function attFiles(s){
    var out = [], seen = {};
    (s.imgs || []).concat(s.sourceDoc || []).forEach(function(f){
      var u = f && (f.url || f); if (typeof u !== 'string' || !/^https?:/.test(u) || seen[u]) return; seen[u] = 1;
      var nm = (f && f.name) || decodeURIComponent(u.split('?')[0].split('/').pop() || '파일');
      out.push({ url: u, name: nm, img: isImgF(f) });
    });
    return out;
  }
  // 다른 주소(R2) 파일은 <a download>가 무시되므로 받아서 저장. 막히면 새 탭으로 엶
  async function download(f){
    try {
      var r = await fetch(f.url); if (!r.ok) throw new Error(r.status);
      var b = await r.blob(), u = URL.createObjectURL(b), a = document.createElement('a');
      a.href = u; a.download = f.name || 'file'; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(function(){ URL.revokeObjectURL(u); }, 4000);
    } catch (_) { window.open(f.url, '_blank', 'noopener'); }
  }
  function attHtml(s){
    var a = attFiles(s); if (!a.length) return '';
    var dlBtn = function(i, nm){ return '<button type="button" data-act="dl" data-i="' + i + '" title="받기: ' + esc(nm) + '" style="position:absolute;right:4px;bottom:4px;width:22px;height:22px;border-radius:6px;border:0;background:rgba(0,0,0,.55);color:#fff;font-size:11px;line-height:22px;padding:0;cursor:pointer">⬇</button>'; };
    return '<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">'
      + a.map(function(f, i){
        return f.img
          ? '<span style="position:relative;display:inline-block;width:64px;height:64px;border-radius:8px;overflow:hidden;border:1px solid var(--bdr,#e5e5e5);background:#fff"><img src="' + esc(f.url) + '" data-zoom="' + i + '" title="' + esc(f.name) + ' — 누르면 크게" loading="lazy" alt="" style="width:100%;height:100%;object-fit:cover;cursor:zoom-in;display:block">' + dlBtn(i, f.name) + '</span>'
          : '<button type="button" data-act="dl" data-i="' + i + '" title="받기: ' + esc(f.name) + '" style="display:inline-flex;align-items:center;gap:6px;height:36px;border:1px solid var(--bdr,#ddd);background:#fff;color:inherit;border-radius:8px;padding:0 10px;font-size:12px;cursor:pointer;max-width:240px"><span>📎</span><span style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">' + esc(f.name) + '</span><span style="color:#b7791f;font-weight:700">⬇</span></button>';
      }).join('')
      + (a.length > 1 ? '<button type="button" data-act="dlall" style="height:36px;border:1px solid #b7791f;background:transparent;color:#b7791f;font-weight:700;font-size:12px;cursor:pointer;padding:0 10px;border-radius:8px">⬇ 모두 받기 (' + a.length + ')</button>' : '')
      + '</div>';
  }
  function zoom(f){
    var o = document.createElement('div');
    o.style.cssText = 'position:fixed;inset:0;z-index:100000;background:rgba(0,0,0,.85);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;cursor:zoom-out;padding:16px;box-sizing:border-box';
    o.innerHTML = '<img src="' + esc(f.url) + '" alt="" style="max-width:100%;max-height:calc(100% - 40px);object-fit:contain;border-radius:8px;background:#fff"><div style="color:#fff;font-size:14px">' + esc(f.name) + '</div>';
    var off = function(e){ if (!e || e.type === 'click' || e.key === 'Escape'){ o.remove(); document.removeEventListener('keydown', off); } };
    o.addEventListener('click', off); document.addEventListener('keydown', off);
    document.body.appendChild(o);
  }
  function firstImg(s){ var f = (s.imgs || []).find(function(x){ var u = x && (x.url || x); return typeof u === 'string' && /^https?:/.test(u); }); return f ? (f.url || f) : ''; }
  function code(s){ return s._notionId ? 'S-' + String(s._notionId).replace(/-/g, '').slice(-6).toUpperCase() : ''; }
  function persist(s){
    try { debouncedSync('sample', s, true); } catch (e) { try { realtimePublish('sample', s); } catch (_) {} }
    try { save(); } catch (_) {}
    try { renderTab(); } catch (_) {}
  }
  function price(v, cur){ v = +v || 0; return cur === 'USD' ? '$' + v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : v.toLocaleString('ko-KR') + '원'; }

  // 1) 견적서로 만들기
  function makeQuote(s){
    var o = parse(s), qty = (String(o.qty).match(/\d[\d,]*/) || ['1'])[0].replace(/,/g, '');
    var img = firstImg(s), combos = o.combos.length ? o.combos : [[s.mat, s.plating].filter(Boolean).join(' ')];
    openQuoteModal(null);
    var rows = combos.map(function(c){ var x = splitCombo(c);
      return { name: title(s), mat: x.mat || s.mat || '', plating: x.plating || s.plating || '', spec: s.type || '', weight: '', qty: +qty || 1, unitPrice: 0, cnPrice: 0, matRate: 0, note: o.target ? '목표 ' + o.target : '', img: img }; });
    var set = function(id, v){ var el = document.getElementById(id); if (el){ el.value = v; } };
    var name = clientName(s);
    set('qt_vendor', name);
    try { _qtOnVendorChange(name); } catch (_) {}
    set('qt_subject', title(s));
    // 고객 요청 메모는 내부 메모로 (고객 메모 칸은 견적서 PDF에 찍힘)
    set('qt_intMemo', ['J-PRO 견적 요청 ' + code(s) + (o.by ? ' · ' + o.by : '') + (o.qty ? ' · 예상 수량 ' + o.qty : '') + (o.target ? ' · 목표 단가 ' + o.target : '')].concat(o.extra, o.memo).join('\n'));
    _qtRowsBuf = rows;
    _qtSampleIdsBuf = [s.id];
    try { var ra = document.getElementById('qt_rowsArea'); if (ra) ra.innerHTML = _renderQtRows(); } catch (_) {}
    try { _refreshQtSampleArea(); } catch (_) {}
    try { _updateQtTotals(); } catch (_) {}
    close();
    toast('💰 견적 요청 내용으로 견적서를 채웠습니다 — 단가 넣고 저장하세요', 'var(--blu)', 4000);
  }

  // 2) 고객에게 회신
  async function sendBack(s){
    var q = quoteOf(s); if (!q) return;
    var cur = (q.cur === 'USD' || (q.intl && q.intl.cur === 'USD')) ? 'USD' : 'KRW';
    var lines = (q.rows || []).filter(function(r){ return r && String(r.name || '').trim() && +r.unitPrice > 0; })
      // [2026-12-02] 4~6번째: 소재·도금·품번(이미 있는 제품만) — 고객 「이 단가로 발주」가 이 값으로 발주 행을 만듦
      .map(function(r){ var code = String(r.itemCode || '').trim(); if (code && !(typeof productDB !== 'undefined' && productDB.some(function(p){ return p && p.code === code; }))) code = '';
        return [String(r.name).slice(0, 80), [r.mat, r.plating].filter(Boolean).join(' ').slice(0, 60), +r.unitPrice, String(r.mat || '').slice(0, 40), String(r.plating || '').slice(0, 30), code]; });
    if (!lines.length){ toast('⚠ 견적서에 단가가 있는 품목이 없습니다 — 견적서에 단가를 먼저 넣어 주세요', 'var(--red)', 4000); return; }
    var info = { no: q.no || '', cur: cur, vat: cur === 'USD' ? '' : '별도', valid: q.validUntil || '', at: new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10), lines: lines };
    if (!confirm('고객사에 견적을 회신할까요?\n\n' + lines.map(function(l){ return '· ' + l[0] + ' / ' + l[1] + ' : ' + price(l[2], cur); }).join('\n') + '\n\n고객 J-PRO 화면 「견적 도착」에 이 단가가 보입니다.')) return;
    var line = 'EK견적::' + JSON.stringify(info);
    s.desc = SENT_RE.test(String(s.desc || '')) ? String(s.desc).replace(SENT_RE, line) : String(s.desc || '') + '\n' + line;
    persist(s);
    if (!q.status || q.status === '작성중'){
      q.status = '발송'; q.sentAt = new Date().toISOString();
      try { slSave(); } catch (_) {}
      try { realtimePublish('quote', q); } catch (_) {}
      try { if (notionCfg.workerUrl && notionCfg.quoteDb) syncQuoteToNotion(q, true).catch(function(e){ console.warn('[견적 요청] 견적 노션', e); }); } catch (_) {}
    }
    var c = code(s);
    if (c && typeof nCreate === 'function'){
      try {
        await nCreate(MSG_DB, { '내용': { title: [{ text: { content: '견적을 보내드렸습니다. 화면의 「견적 도착」에서 단가를 확인해 주세요.' + (info.valid ? ' (유효기한 ' + info.valid + ')' : '') } }] },
          '이니셜': { rich_text: [{ text: { content: String(s.manager || '').trim().toUpperCase() } }] }, '대상': { select: { name: '견적' } },
          '대상번호': { rich_text: [{ text: { content: c } }] }, '작성': { select: { name: 'EK' } }, '작성자': { rich_text: [{ text: { content: 'EK' } }] }, '확인': { checkbox: true } });
      } catch (e){ console.warn('[견적 요청] 안내 메시지', e); }
    }
    toast('✓ 고객사에 견적을 회신했습니다 (' + (q.no || '견적서') + ')');
    paint(); refreshTab();
  }

  // 3) 샘플 의뢰로 전환 · 4) 진행 안 함
  function toSample(s){
    if (!confirm('「' + title(s) + '」을(를) 샘플 의뢰로 전환할까요?\n샘플 의뢰 현황의 「의뢰」에 나오고, 고객 화면에서도 샘플 진행 건으로 바뀝니다.')) return;
    s.name = title(s);
    s.desc = String(s.desc || '').replace(/J-PRO\(견적\)/, 'J-PRO(샘플·견적에서)');
    persist(s);
    toast('✓ 샘플 의뢰로 전환했습니다 — 샘플 목록에서 의뢰서를 정리해 주세요');
    paint(); refreshTab();
  }
  function drop(s){
    if (!confirm('「' + title(s) + '」 견적 요청을 진행하지 않음(취소)으로 닫을까요?\n고객 화면에서도 이 요청이 빠집니다.')) return;
    s.status = '취소';
    persist(s);
    toast('견적 요청을 닫았습니다', 'var(--t3)');
    paint(); refreshTab();
  }

  function css(pri){ return 'border:1px solid ' + (pri ? '#b7791f' : 'var(--bd,#ccc)') + ';background:' + (pri ? '#b7791f' : 'transparent') + ';color:' + (pri ? '#fff' : 'inherit') + ';border-radius:8px;padding:5px 10px;font-weight:600;cursor:pointer;font-size:12px'; }
  function place(btn){
    var ib = document.getElementById('jproInboxBtn'), left = 16;
    if (ib){ var r = ib.getBoundingClientRect(); if (r.width) left = Math.round(r.right + 8); }
    btn.style.left = left + 'px';
    var p = document.getElementById('jproQuote'); if (p) p.style.left = Math.min(left, Math.max(16, window.innerWidth - p.offsetWidth - 16)) + 'px';
  }
  function paint(){
    if (!ok()) return;
    var list = reqs(), btn = document.getElementById('jproQuoteBtn');
    // [2026-12-03] 회신 여부는 패널·영업 탭과 같은 기준(메모의 EK견적:: 줄)으로 — 예전엔 연결 견적서를 못 찾으면 회신한 건도 '새 요청'으로 셌음.
    //   버튼은 새 요청 알림용 → 처리할 것(새 요청·회신 전)이 없으면 숨김. 회신한 건은 영업 > 💰 견적 요청 탭 '회신함'에서 봄.
    var sent = list.filter(function(s){ return !!sentOf(s); }).length;
    var draft = list.filter(function(s){ return !sentOf(s) && quoteOf(s); }).length;
    var fresh = list.length - sent - draft;
    if (!fresh && !draft){ if (btn) btn.remove(); close(); return; }
    if (!btn){
      btn = document.createElement('button'); btn.id = 'jproQuoteBtn'; btn.type = 'button';
      btn.style.cssText = 'position:fixed;left:16px;bottom:calc(16px + env(safe-area-inset-bottom,0px));z-index:9000;border:0;border-radius:999px;padding:10px 16px;font-weight:700;font-size:13px;cursor:pointer;background:#b7791f;color:#fff;box-shadow:0 4px 14px rgba(0,0,0,.18)';
      btn.addEventListener('click', function(){ st.open ? close() : open(); });
      document.body.appendChild(btn);
    }
    btn.textContent = '💰 견적 요청' + (fresh ? ' ' + fresh : '') + (draft ? ' · 회신 전 ' + draft : '');
    btn.title = '새 요청 ' + fresh + ' · 견적서 작성(회신 전) ' + draft + ' · 고객에게 회신함 ' + sent;
    place(btn);
    if (st.open) open();
  }
  function close(){ st.open = false; var p = document.getElementById('jproQuote'); if (p) p.remove(); }
  function badgeHtml(txt, bg, fg){ return '<span style="background:' + bg + ';color:' + fg + ';border-radius:5px;padding:1px 7px;font-size:11px;font-weight:700;white-space:nowrap;flex:0 0 auto">' + esc(txt) + '</span>'; }
  function iniHtml(s){
    var ini = String(s.manager || '').trim().toUpperCase().slice(0, 3), col = '#64748b';
    try { if (typeof vendorColor === 'function') col = vendorColor(s.manager) || col; } catch (_) {}
    return '<span style="background:' + esc(col) + ';color:#fff;border-radius:5px;padding:1px 6px;font-size:11px;font-weight:700;flex:0 0 auto">' + esc(ini || '?') + '</span>';
  }
  // [2026-12-02] 목록은 두 줄(제목·상태 / 요약)로 깔끔하게, 메모·첨부·나머지 버튼은 「열어보기」에서
  function row(s){
    var o = parse(s), q = quoteOf(s), sent = sentOf(s), img = firstImg(s), att = attFiles(s), n = att.length, past = pastLabel(s);
    var isOpen = !!st.exp[String(s.id)];
    var badge = past ? badgeHtml(past, 'var(--s2,#eee)', '#666')
      : !q ? badgeHtml('새 요청', '#fde7c4', '#8a5a00')
      : !sent ? badgeHtml('회신 전 · ' + (q.no || '견적서'), '#e0ecfb', '#1d4f91')
      : badgeHtml('회신함 ' + (sent.at || ''), '#ddf3e4', '#1e6b3a');
    var summary = [o.combos.length ? o.combos.join(' / ') : '', o.qty ? '수량 ' + o.qty : '', o.target ? '목표 ' + o.target : ''].filter(Boolean).join(' · ');
    var meta = [clientName(s), s.reqDate || '', n ? '📎 ' + n : ''].filter(Boolean).join(' · ');
    var primary = past ? (q ? '<button type="button" data-act="openq" style="' + css(false) + '">견적서 ' + esc(q.no || '') + '</button>' : '')
      : !q ? '<button type="button" data-act="make" style="' + css(true) + '">견적서로 만들기</button>'
      : !sent ? '<button type="button" data-act="send" style="' + css(true) + '">고객에게 회신</button>'
      : '<button type="button" data-act="sample" style="' + css(false) + '">샘플 의뢰로 전환</button>';
    var one = 'white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0';
    var head = '<div data-act="exp" style="display:flex;gap:12px;align-items:center;cursor:pointer;padding:10px 4px">'
      + (img ? '<img src="' + esc(img) + '" alt="" loading="lazy" style="width:44px;height:44px;object-fit:cover;border-radius:8px;border:1px solid var(--bdr,#e5e5e5);background:#fff;flex:0 0 auto">' : '<div style="width:44px;height:44px;border-radius:8px;background:var(--s2,#f3f3f3);flex:0 0 auto"></div>')
      + '<div style="flex:1;min-width:0;display:flex;flex-direction:column;gap:3px">'
      +   '<div style="display:flex;gap:6px;align-items:center;min-width:0">' + iniHtml(s) + '<b style="' + one + ';font-size:13.5px">' + esc(title(s)) + '</b>' + badge + '<span style="' + one + ';color:var(--t3,#999);font-size:12px;margin-left:2px">' + esc(meta) + '</span></div>'
      +   '<div style="' + one + ';font-size:12px;color:var(--t2,#555)">' + esc(summary || o.memo[0] || '') + '</div>'
      + '</div>'
      + '<div style="display:flex;gap:6px;align-items:center;flex:0 0 auto">' + primary
      +   '<span style="color:var(--t3,#999);font-size:12px;white-space:nowrap;min-width:64px;text-align:right">' + (isOpen ? '접기 ▴' : '열어보기 ▾') + '</span></div>'
      + '</div>';
    var body = '';
    if (isOpen){
      var acts = past ? '' : '<button type="button" data-act="drop" style="' + css(false) + ';color:#999">진행 안 함</button><span style="flex:1"></span>'
        + (q ? '<button type="button" data-act="openq" style="' + css(false) + '">견적서 열기</button>' : '')
        + (q ? '<button type="button" data-act="send" style="' + css(false) + '">' + (sent ? '다시 회신' : '고객에게 회신') + '</button>' : '')
        + '<button type="button" data-act="sample" style="' + css(false) + '">샘플 의뢰로 전환</button>';
      var dl = function(k, v){ return v ? '<div style="display:flex;gap:10px;font-size:12px;line-height:1.6"><span style="color:var(--t3,#999);width:64px;flex:0 0 auto">' + k + '</span><span style="flex:1;min-width:0;white-space:pre-wrap;word-break:break-word">' + esc(v) + '</span></div>' : ''; };
      body = '<div style="margin:0 4px 12px 60px;padding:10px 12px;border-radius:8px;background:var(--s1,#faf8f4);display:flex;flex-direction:column;gap:8px">'
        + '<div>' + dl('고객사', o.by ? (o.by.indexOf(clientName(s)) === 0 ? o.by : clientName(s) + ' · ' + o.by) : clientName(s)) + dl('번호', code(s)) + dl('비교', o.combos.join(' / ')) + dl('예상 수량', o.qty) + dl('목표 단가', o.target)
        + (sent ? dl('회신', (sent.no || '') + ' · ' + (sent.at || '') + ' · ' + (sent.lines || []).map(function(l){ return l[0] + ' ' + l[1] + ' ' + price(l[2], sent.cur); }).join(', ')) : '')
        + dl('요청 사항', o.memo.concat(o.extra).join('\n')) + '</div>'
        + (n ? '<div><div style="font-size:12px;color:var(--t3,#999);margin-bottom:4px">첨부 ' + n + '개</div>' + attHtml(s) + '</div>' : '')
        + (acts ? '<div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">' + acts + '</div>' : '')
        + '</div>';
    }
    return '<div data-id="' + esc(s.id) + '" style="border-top:1px solid var(--bdr,#eee)">' + head + body + '</div>';
  }
  function open(){
    st.open = true;
    ['jproInbox', 'jproFac'].forEach(function(id){ var x = document.getElementById(id); if (x) x.remove(); });
    var p = document.getElementById('jproQuote');
    if (!p){
      p = document.createElement('div'); p.id = 'jproQuote';
      p.style.cssText = 'position:fixed;left:16px;bottom:calc(64px + env(safe-area-inset-bottom,0px));z-index:9000;width:min(480px,calc(100vw - 32px));max-height:70vh;overflow:auto;background:var(--bg,#fff);color:var(--t1,#111);border:1px solid var(--bd,#ddd);border-radius:14px;box-shadow:0 10px 30px rgba(0,0,0,.2);padding:14px;font-size:13px';
      document.body.appendChild(p);
      p.addEventListener('click', onClick);
    }
    var list = reqs(), act = list.filter(function(s){ return !sentOf(s); }), done = list.filter(function(s){ return !!sentOf(s); });
    p.innerHTML = '<div style="display:flex;align-items:center;gap:8px"><b style="font-size:15px">💰 J-PRO 견적 요청</b><span style="margin-left:auto"></span><button type="button" data-act="tab" style="' + css(false) + '">영업 탭에서 전체 보기</button><button type="button" data-act="close" style="' + css(false) + '">닫기</button></div>'
      + '<div style="margin-top:6px;color:#777;font-size:12px">고객이 J-PRO 「견적 요청」으로 보낸 건입니다. 샘플 목록에는 나오지 않습니다.</div>'
      + (act.map(row).join('') || '<div style="padding:12px 0;color:#888">처리할 새 요청이 없습니다.</div>')
      + (done.length ? '<div style="border-top:1px solid var(--bd,#eee);padding-top:8px;margin-top:4px"><button type="button" data-act="toggle" style="' + css(false) + '">' + (st.showSent ? '▾' : '▸') + ' 고객에게 회신한 요청 ' + done.length + '건</button></div>' + (st.showSent ? done.map(row).join('') : '') : '');
    place(document.getElementById('jproQuoteBtn') || p);
  }
  function onClick(e){
    var z = e.target.closest('img[data-zoom]');
    if (z){ var zr = z.closest('[data-id]'), zs = zr && samples.find(function(x){ return String(x.id) === zr.getAttribute('data-id'); }); if (zs){ var zf = attFiles(zs).filter(function(f){ return f.img; }), zi = attFiles(zs)[+z.getAttribute('data-zoom')]; zoom(zi && zi.img ? zi : zf[0] || { url: z.src, name: '' }); } return; }
    var b = e.target.closest('button');
    if (!b){ var hd = e.target.closest('[data-act="exp"]'); if (hd){ var er = hd.closest('[data-id]'), k = er && er.getAttribute('data-id'); if (k){ st.exp[k] = !st.exp[k]; if (document.getElementById('jproQrView') && document.getElementById('jproQrView').contains(hd)) refreshTab(); else if (st.open) open(); } } return; }
    var act = b.getAttribute('data-act');
    if (act === 'close'){ close(); return; }
    if (act === 'tab'){ close(); try { switchTab('sales'); } catch (_) {} try { setSalesSubTab('quotereq'); } catch (_) {} return; }
    if (act === 'tf'){ st.tf = b.getAttribute('data-v'); refreshTab(); return; }
    if (act === 'toggle'){ st.showSent = !st.showSent; open(); return; }
    var r = b.closest('[data-id]'); if (!r) return;
    var s = samples.find(function(x){ return String(x.id) === r.getAttribute('data-id'); }); if (!s) return;
    if (act === 'dl'){ var f = attFiles(s)[+b.getAttribute('data-i')]; if (f) download(f); return; }
    if (act === 'dlall'){ var all = attFiles(s); (async function(){ for (var i = 0; i < all.length; i++){ await download(all[i]); await new Promise(function(r){ setTimeout(r, 400); }); } })(); toast('⬇ 첨부 ' + all.length + '개를 받습니다', 'var(--blu)', 2500); return; }
    if (act === 'make') return makeQuote(s);
    if (act === 'openq'){ var q = quoteOf(s); if (q){ close(); openQuoteModal(q.id); } return; }
    if (pastLabel(s) && act !== 'dl' && act !== 'dlall') return;
    if (act === 'send'){ if (st.busy) return; st.busy = true; Promise.resolve(sendBack(s)).finally(function(){ st.busy = false; }); return; }
    if (act === 'sample') return toSample(s);
    if (act === 'drop') return drop(s);
  }
  // [2026-12-02] 영업 > 「💰 견적 요청」 탭 — 고객사가 넣은 견적 요청을 모두(지난 것 포함) 모아 봄
  function tabList(){
    var all = allReqs(), q = st.q.trim().toLowerCase();
    var groups = {
      open: all.filter(function(s){ return isJproQuoteReq(s) && !sentOf(s); }),
      sent: all.filter(function(s){ return isJproQuoteReq(s) && !!sentOf(s); }),
      past: all.filter(function(s){ return !isJproQuoteReq(s); }),
      all: all
    };
    var list = (groups[st.tf] || groups.open).filter(function(s){ return !q || (title(s) + ' ' + clientName(s) + ' ' + s.manager + ' ' + code(s)).toLowerCase().indexOf(q) >= 0; });
    return { groups: groups, list: list };
  }
  function renderTab(c){
    var d = tabList(), g = d.groups;
    var chip = function(v, label, n){ var on = st.tf === v; return '<button type="button" data-act="tf" data-v="' + v + '" style="border:1px solid ' + (on ? '#b7791f' : 'var(--bdr,#ddd)') + ';background:' + (on ? '#b7791f' : 'transparent') + ';color:' + (on ? '#fff' : 'inherit') + ';border-radius:999px;padding:4px 12px;font-size:12px;font-weight:600;cursor:pointer">' + label + ' ' + n + '</button>'; };
    c.innerHTML = '<div class="card" id="jproQrView" style="padding:14px 16px">'
      + '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap"><b style="font-size:15px">💰 J-PRO 견적 요청</b><span style="font-size:12px;color:var(--t3)">고객사가 J-PRO 「견적 요청」으로 보낸 건 · 샘플 목록에는 나오지 않습니다</span>'
      + '<input id="jproQrSearch" class="fi" placeholder="고객사·제품명 검색" value="' + esc(st.q) + '" style="margin-left:auto;width:200px;padding:5px 8px;font-size:12px"></div>'
      + '<div style="display:flex;gap:6px;flex-wrap:wrap;margin:10px 0 2px">' + chip('open', '처리할 요청', g.open.length) + chip('sent', '회신함', g.sent.length) + chip('past', '지난 요청', g.past.length) + chip('all', '전체', g.all.length) + '</div>'
      + '<div id="jproQrRows">' + (d.list.map(row).join('') || '<div style="padding:24px 0;text-align:center;color:var(--t3)">' + (st.q ? '검색 결과가 없습니다.' : '해당하는 견적 요청이 없습니다.') + '</div>') + '</div></div>';
    var v = document.getElementById('jproQrView');
    v.addEventListener('click', onClick);
    var inp = document.getElementById('jproQrSearch');
    inp.addEventListener('input', function(){ st.q = inp.value; var r = document.getElementById('jproQrRows'); if (r) r.innerHTML = tabList().list.map(row).join('') || '<div style="padding:24px 0;text-align:center;color:var(--t3)">검색 결과가 없습니다.</div>'; });
  }
  function refreshTab(){ var v = document.getElementById('jproQrView'); if (v && v.parentNode && !document.querySelector('#jproQrView input:focus')) renderTab(v.parentNode); }
  window.jproQuoteReqView = function(c){ if (!ok()){ c.innerHTML = '<div class="card" style="padding:30px;text-align:center;color:var(--t3)">견적 요청을 불러오는 중입니다…</div>'; setTimeout(function(){ if (ok() && document.body.contains(c)) renderTab(c); }, 1500); return; } renderTab(c); };
  // 샘플이 들어오거나 견적서가 저장되면 숫자가 바뀌므로 자주(가볍게) 다시 그림
  setTimeout(paint, 13000);
  setInterval(function(){ if (!document.hidden && !st.open) paint(); else { var b = document.getElementById('jproQuoteBtn'); if (b) place(b); } }, 5000);
  window.jproQuoteNow = paint;
})();

/* 💬 고객 피드백 — 샘플 1건의 J-PRO 소통 기록 (DW 2026-12-03)
 *  EK가 먼저 고객에게 샘플 피드백을 보내고(1차·2차·3차…), 고객 답과 함께 한 곳에서 본다.
 *  저장 위치 = 💬 J-PRO 소통기록 DB (고객 문의·답변과 같은 곳) → 고객 J-PRO 샘플의 「소통 기록」에 바로 보임.
 *    내용 첫머리 '[N차 피드백]' = 회차 표시. 사진은 여러 장(사진JSON). 작성=EK, 확인=체크(EK 글은 확인할 필요 없음)
 *  보내면 이 샘플에 남아 있던 고객 문의(확인 안 함)도 확인 처리 — 답한 것이므로.
 *  체크 시 각 줄을 🤝 고객 공유 체크리스트에도 추가(수정할 항목 현황). PC·모바일이 같은 코드(어댑터만 다름) */
function __ekFeedback(A){
  'use strict';
  var MSG_DB = '7ca0d97e78b64790ba802b7e2c0544f5', MAX = 10;
  var st = { s:null, code:'', ini:'', msgs:[], att:[], busy:false, loading:false };
  function esc(x){ return String(x==null?'':x).replace(/[&<>"']/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];}); }
  function txt(p,k){ var v=p&&p.properties&&p.properties[k]; if(!v) return ''; return (v.title||v.rich_text||[]).map(function(x){return x.plain_text||'';}).join(''); }
  function sel(p,k){ var v=p&&p.properties&&p.properties[k]; return (v&&v.select&&v.select.name)||''; }
  function chk(p,k){ var v=p&&p.properties&&p.properties[k]; return !!(v&&v.checkbox); }
  function rt(x){ return { rich_text:[{ text:{ content:String(x||'').slice(0,1900) } }] }; }
  function rtLong(x){ x=String(x||''); var o=[]; for(var i=0;i<x.length&&o.length<90;i+=1900) o.push({text:{content:x.slice(i,i+1900)}}); return { rich_text:o.length?o:[{text:{content:''}}] }; }
  function files(p){ try{ var a=JSON.parse(txt(p,'사진JSON')||'[]'); return Array.isArray(a)?a.filter(function(f){return f&&f.url;}):[]; }catch(_){ return []; } }
  function isImg(f){ return /^image\//.test(f.type||'') || /\.(png|jpe?g|gif|webp|bmp|heic)(\?|$)/i.test(decodeURIComponent(String(f.url||''))); }
  function codeOf(s){ return s && s._notionId ? 'S-' + String(s._notionId).replace(/-/g,'').slice(-6).toUpperCase() : ''; }
  var RD = /^\s*\[(\d+)차 피드백\]\s*/;
  function nextRound(){ var n=0; st.msgs.forEach(function(m){ if(sel(m,'작성')==='EK'){ var r=txt(m,'내용').match(RD); if(r) n=Math.max(n,+r[1]); } }); return n+1; }
  function when(iso){ var d=new Date(iso); if(isNaN(d)) return ''; var p=function(n){return String(n).padStart(2,'0');}; return (d.getMonth()+1)+'/'+d.getDate()+' '+p(d.getHours())+':'+p(d.getMinutes()); }
  function btn(pri){ return 'border:1px solid '+(pri?'#f15a24':'var(--bd,var(--bdr,#ccc))')+';background:'+(pri?'#f15a24':'transparent')+';color:'+(pri?'#fff':'inherit')+';border-radius:8px;padding:8px 14px;font-weight:600;cursor:pointer;font-size:13px;font-family:inherit'; }

  function root(){ return document.getElementById('ekFbWrap'); }
  function close(){ var r=root(); if(r) r.remove(); st.s=null; st.att=[]; document.removeEventListener('keydown', onKey); }
  function onKey(e){ if(e.key==='Escape' && !document.querySelector('#ekFbZoom')) close(); }

  async function open(sample){
    var s = sample; if(!s) return;
    close();
    st.s = s; st.code = codeOf(s); st.ini = A.iniOf(s) || ''; st.msgs = []; st.att = [];
    var w = document.createElement('div'); w.id = 'ekFbWrap';
    w.style.cssText = 'position:fixed;inset:0;z-index:'+(A.z||9500)+';background:rgba(0,0,0,.45);display:flex;align-items:'+(A.mobile?'flex-end':'center')+';justify-content:center';
    w.innerHTML = '<div id="ekFbBox" style="background:var(--s1,#fff);color:var(--t1,#111);width:'+(A.mobile?'100%':'min(720px,94vw)')+';max-height:'+(A.mobile?'92vh':'90vh')+';display:flex;flex-direction:column;border-radius:'+(A.mobile?'16px 16px 0 0':'14px')+';box-shadow:0 20px 50px rgba(0,0,0,.3);overflow:hidden;font-size:14px"></div>';
    document.body.appendChild(w);
    w.addEventListener('click', onClick); w.addEventListener('change', onChange); w.addEventListener('paste', onPaste);
    w.addEventListener('dragover', function(e){ e.preventDefault(); }); w.addEventListener('drop', function(e){ e.preventDefault(); addAtt(e.dataTransfer && e.dataTransfer.files); });
    document.addEventListener('keydown', onKey);
    paint(); await load();
  }
  async function load(){
    if(!st.code){ paint(); return; }
    st.loading = true; paint();
    try{
      var r = await A.call('POST', '/databases/'+MSG_DB+'/query', { page_size:100, filter:{ property:'대상번호', rich_text:{ equals: st.code } }, sorts:[{ timestamp:'created_time', direction:'ascending' }] });
      st.msgs = ((r && r.results) || []).filter(function(p){ return !p.archived && !p.in_trash; });
    }catch(e){ A.toast('⚠ 소통 기록을 불러오지 못했습니다', 'err'); }
    st.loading = false; paint(true);
  }
  function blocked(){
    var s = st.s;
    if(!s._notionId) return '아직 노션에 저장되지 않은 샘플입니다 — 먼저 저장해 주세요.';
    if(s.noJpro) return '🔒 JPRO 비공개 샘플이라 고객이 볼 수 없습니다. 비공개를 풀어야 보낼 수 있어요.';
    if(!st.ini) return '고객사 이니셜을 찾지 못했습니다 — 샘플의 담당자/업체를 고객사 목록의 이름으로 맞춰 주세요.';
    return '';
  }
  function msgHtml(m){
    var ek = sel(m,'작성')==='EK', t = txt(m,'내용'), fs = files(m), r = t.match(RD);
    var body = esc(r ? t.replace(RD,'') : t);
    var pics = fs.filter(isImg), oth = fs.filter(function(f){ return !isImg(f); });
    return '<div style="display:flex;flex-direction:column;align-items:'+(ek?'flex-end':'flex-start')+';margin:8px 0">'
      + '<div style="font-size:11px;color:#888;margin-bottom:3px">'+(ek?'EK':'고객 ('+esc(txt(m,'작성자')||txt(m,'이니셜'))+')')+' · '+esc(when(m.created_time))
      +   (r?' · <b style="color:#f15a24">'+r[1]+'차 피드백</b>':'')+(!ek && !chk(m,'확인')?' · <span style="color:#c0392b;font-weight:700">확인 안 함</span>':'')+'</div>'
      + '<div style="max-width:86%;padding:9px 12px;border-radius:12px;white-space:pre-wrap;word-break:break-word;line-height:1.5;'+(ek?'background:#fde7dc;border-top-right-radius:4px':'background:var(--s2,#f2f2f2);border-top-left-radius:4px')+'">'+(body||'<span style="color:#999">(사진)</span>')
      +   (pics.length?'<div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:8px">'+pics.map(function(f){ return '<img src="'+esc(f.url)+'" data-zoom="'+esc(f.url)+'" alt="" loading="lazy" style="width:74px;height:74px;object-fit:cover;border-radius:8px;cursor:zoom-in;background:#fff">'; }).join('')+'</div>':'')
      +   (oth.length?'<div style="margin-top:6px">'+oth.map(function(f){ return '<a href="'+esc(f.url)+'" target="_blank" rel="noopener">📎 '+esc(f.name||'파일')+'</a>'; }).join(' ')+'</div>':'')
      + '</div></div>';
  }
  function attHtml(){
    return st.att.map(function(f,i){
      return '<span style="position:relative;display:inline-block"><img src="'+esc(f.url||f.local)+'" alt="" style="width:56px;height:56px;object-fit:cover;border-radius:8px;border:1px solid #ddd;'+(f.up?'opacity:.45':'')+'">'
        + (f.up?'<span style="position:absolute;inset:0;display:flex;align-items:center;justify-content:center;font-size:10px;font-weight:700">올리는 중</span>'
               :'<button type="button" data-act="unatt" data-i="'+i+'" style="position:absolute;top:-6px;right:-6px;width:20px;height:20px;border-radius:50%;border:0;background:#333;color:#fff;font-size:12px;line-height:20px;padding:0;cursor:pointer">×</button>')+'</span>';
    }).join('');
  }
  function paint(scroll){
    var box = document.getElementById('ekFbBox'); if(!box) return;
    var s = st.s, why = blocked(), keepTxt = (document.getElementById('ekFbText')||{}).value || '';
    var keepRound = document.getElementById('ekFbRound') ? document.getElementById('ekFbRound').checked : true;
    var keepShare = document.getElementById('ekFbShare') ? document.getElementById('ekFbShare').checked : false;
    var ekN = st.msgs.filter(function(m){ return sel(m,'작성')==='EK' && RD.test(txt(m,'내용')); }).length;
    box.innerHTML =
      '<div style="padding:12px 16px;border-bottom:1px solid var(--bd,var(--bdr,#eee));display:flex;align-items:center;gap:8px">'
      + '<div style="flex:1;min-width:0"><div style="font-weight:700;font-size:15px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">💬 고객 피드백 — '+esc(s.name||'')+'</div>'
      + '<div style="font-size:12px;color:#888">'+esc(s.manager||'')+(st.code?' · <span style="font-family:monospace">'+st.code+'</span>':'')+' · 피드백 '+ekN+'회 · 고객 J-PRO 「소통 기록」에 그대로 보입니다</div></div>'
      + '<button type="button" data-act="close" style="'+btn(false)+'">닫기</button></div>'
      + '<div id="ekFbList" style="flex:1;overflow:auto;padding:6px 16px;min-height:140px">'
      +   (st.loading ? '<div style="padding:30px;text-align:center;color:#888">불러오는 중…</div>'
          : st.msgs.length ? st.msgs.map(msgHtml).join('') : '<div style="padding:30px 10px;text-align:center;color:#888">아직 소통 기록이 없습니다.<br>아래에 첫 피드백을 적어 보내 주세요.</div>')
      + '</div>'
      + '<div style="border-top:1px solid var(--bd,var(--bdr,#eee));padding:10px 16px 14px;background:var(--s2,#fafafa)">'
      + (why ? '<div style="padding:10px;border-radius:8px;background:#fff3cd;color:#7a5b00;font-size:13px">'+esc(why)+'</div>'
        : '<textarea id="ekFbText" rows="'+(A.mobile?3:4)+'" placeholder="고객에게 보낼 피드백 — 수정할 곳·확인할 점을 줄마다 적어 주세요. 사진은 붙여넣기·끌어다 놓기도 됩니다" style="width:100%;box-sizing:border-box;border:1px solid var(--bd,var(--bdr,#ccc));border-radius:8px;padding:8px 10px;font:inherit;font-size:'+(A.mobile?16:14)+'px;background:var(--s1,#fff);color:inherit;resize:vertical">'+esc(keepTxt)+'</textarea>'
          + '<div id="ekFbAtt" style="display:flex;flex-wrap:wrap;gap:8px;margin:6px 0">'+attHtml()+'</div>'
          + '<div style="display:flex;flex-wrap:wrap;gap:6px 14px;align-items:center;font-size:12.5px;color:var(--t2,#555)">'
          +   '<label style="display:inline-flex;align-items:center;gap:5px;cursor:pointer"><input type="checkbox" id="ekFbRound" '+(keepRound?'checked':'')+'> 회차 표시 <b>['+nextRound()+'차 피드백]</b></label>'
          +   '<label style="display:inline-flex;align-items:center;gap:5px;cursor:pointer" title="각 줄이 샘플의 고객 공유 체크리스트 항목이 됩니다"><input type="checkbox" id="ekFbShare" '+(keepShare?'checked':'')+'> 각 줄을 공유 체크리스트에도 추가</label>'
          + '</div>'
          + '<div style="display:flex;gap:8px;align-items:center;margin-top:8px"><label style="'+btn(false)+';display:inline-flex;align-items:center;gap:4px">📷 사진 <input type="file" accept="image/*" multiple data-att style="display:none"></label>'
          +   '<span style="font-size:11.5px;color:#999">'+st.att.length+'/'+MAX+'장</span><span style="margin-left:auto"></span><button type="button" data-act="send" id="ekFbSend" style="'+btn(true)+'">피드백 보내기</button></div>')
      + '</div>';
    if(scroll !== false){ var l=document.getElementById('ekFbList'); if(l) l.scrollTop = l.scrollHeight; }
  }
  function paintAtt(){ var e=document.getElementById('ekFbAtt'); if(e) e.innerHTML = attHtml(); }
  async function addAtt(list){
    var fs = Array.prototype.filter.call(list||[], function(f){ return f && /^image\//.test(f.type||''); });
    if(!fs.length || blocked()) return;
    if(st.att.length + fs.length > MAX){ A.toast('사진은 한 번에 '+MAX+'장까지 보낼 수 있습니다','warn'); fs = fs.slice(0, Math.max(0, MAX - st.att.length)); }
    await Promise.all(fs.map(async function(file){
      var it = { name: file.name || ('사진_'+Date.now()+'.jpg'), type: file.type||'image/jpeg', up:true, local: URL.createObjectURL(file) };
      st.att.push(it); paintAtt();
      var url = ''; try{ url = await A.upload(file); }catch(_){}
      if(url){ it.url = url; it.up = false; } else { var k=st.att.indexOf(it); if(k>=0) st.att.splice(k,1); A.toast('⚠ 사진을 올리지 못했습니다: '+it.name,'err'); }
      try{ URL.revokeObjectURL(it.local); }catch(_){} delete it.local; paintAtt();
    }));
  }
  function onChange(e){ var t=e.target; if(t && t.matches && t.matches('input[data-att]')){ var f=Array.prototype.slice.call(t.files||[]); t.value=''; addAtt(f); } }
  function onPaste(e){
    var items=(e.clipboardData&&e.clipboardData.items)||[], fs=[];
    for(var i=0;i<items.length;i++){ if(items[i].kind==='file' && /^image\//.test(items[i].type)){ var f=items[i].getAsFile(); if(f) fs.push(f); } }
    if(fs.length){ e.preventDefault(); addAtt(fs); }
  }
  function zoom(url){
    var o=document.createElement('div'); o.id='ekFbZoom';
    o.style.cssText='position:fixed;inset:0;z-index:'+((A.z||9500)+10)+';background:rgba(0,0,0,.88);display:flex;align-items:center;justify-content:center;padding:14px;box-sizing:border-box;cursor:zoom-out';
    o.innerHTML='<img src="'+esc(url)+'" alt="" style="max-width:100%;max-height:100%;object-fit:contain;border-radius:8px;background:#fff">';
    o.addEventListener('click', function(){ o.remove(); }); document.body.appendChild(o);
  }
  async function onClick(e){
    if(e.target.id === 'ekFbWrap'){ if(!(document.getElementById('ekFbText')||{}).value && !st.att.length) close(); return; }
    var z=e.target.closest('img[data-zoom]'); if(z){ zoom(z.getAttribute('data-zoom')); return; }
    var b=e.target.closest('button[data-act]'); if(!b) return;
    var act=b.getAttribute('data-act');
    if(act==='close'){ close(); return; }
    if(act==='unatt'){ st.att.splice(+b.getAttribute('data-i'),1); paintAtt(); return; }
    if(act==='send') send(b);
  }
  async function send(b){
    if(st.busy || blocked()) return;
    var ta=document.getElementById('ekFbText'), body=(ta&&ta.value||'').trim();
    if(st.att.some(function(f){return f.up;})){ A.toast('사진을 올리는 중입니다 — 잠시 후 다시 눌러 주세요','warn'); return; }
    var pics = st.att.filter(function(f){return f.url;}).map(function(f){ return { name:f.name, url:f.url, type:f.type }; });
    if(!body && !pics.length){ if(ta) ta.focus(); return; }
    var round = document.getElementById('ekFbRound').checked, share = document.getElementById('ekFbShare').checked;
    var n = nextRound(), text = (round ? '['+n+'차 피드백] ' : '') + (body || ('사진 '+pics.length+'장'));
    st.busy = true; b.disabled = true; b.textContent = '보내는 중…';
    try{
      var r = await A.create({ '내용':{ title:[{ text:{ content:text.slice(0,1900) } }] }, '이니셜':rt(st.ini), '대상':{ select:{ name:'샘플' } }, '대상번호':rt(st.code),
        '작성':{ select:{ name:'EK' } }, '작성자':rt('EK'), '확인':{ checkbox:true }, '사진JSON':rtLong(pics.length?JSON.stringify(pics):'') });
      if(!r || !r.id) throw new Error('피드백을 저장하지 못했습니다');
      // 이 샘플에 남은 고객 문의(확인 안 함) → 답했으니 확인 처리
      var open_ = st.msgs.filter(function(m){ return sel(m,'작성')!=='EK' && !chk(m,'확인'); });
      for(var i=0;i<open_.length;i++){ try{ await A.call('PATCH','/pages/'+open_[i].id,{ properties:{ '확인':{ checkbox:true } } }); }catch(_){} }
      var note = '';
      if(share && body){
        var lines = body.split('\n').map(function(x){ return x.replace(/^\s*[-•·*\d.)]+\s*/,'').trim(); }).filter(Boolean);
        if(lines.length){ try{ note = (await A.addShare(st.s, lines)) || ''; }catch(err){ A.toast('⚠ 체크리스트 추가 실패: '+(err&&err.message||''),'err'); } }
      }
      if(ta) ta.value = ''; st.att = [];
      A.toast('✓ '+(round?n+'차 ':'')+'피드백을 보냈습니다 — 고객 J-PRO 소통 기록에 보입니다'+(note?' · '+note:''), note?'warn':'ok');
      try{ A.afterSend && A.afterSend(st.s); }catch(_){}
      await load();
    }catch(err){
      A.toast('⚠ '+((err&&err.message)||'보내지 못했습니다'),'err');
      b.disabled=false; b.textContent='피드백 보내기';
    }finally{ st.busy=false; }
  }
  return { open: open, close: close, codeOf: codeOf };
}

/* ── 💬 고객 피드백 (PC) — DW 2026-12-03 ─────────────────────────
 *  샘플 의뢰서 창 제목 옆 「💬 고객 피드백」 · J-PRO 문의 패널의 「대화 전체」에서 연다.
 *  공통 코드 __ekFeedback(위) + PC 어댑터. 체크리스트 추가는 의뢰서 창이 열려 있으면 그 창에(저장 시 반영), 아니면 바로 저장. */
(function(){
  'use strict';
  var MSG_DB = '7ca0d97e78b64790ba802b7e2c0544f5';
  function toast(m, k){ try { showToast(m, k === 'err' ? 'var(--red)' : k === 'warn' ? 'var(--org)' : 'var(--grn)', k === 'err' ? 5000 : 3500); } catch (_) {} }
  function iniOf(s){
    var m = String((s && s.manager) || '').trim(); if (!m) return '';
    var cl = null; try { cl = (typeof findClientByVendor === 'function') ? findClientByVendor(m) : null; } catch (_) {}
    if (!cl){ try { cl = (clients || []).find(function(c){ return c && (String(c.initials || '').trim().toUpperCase() === m.toUpperCase() || String(c.name || '').trim() === m); }); } catch (_) {} }
    var ini = cl ? String(cl.initials || '').trim().toUpperCase() : '';
    if (!ini && /^[A-Za-z0-9]{2,4}$/.test(m)) ini = m.toUpperCase();
    return ini;
  }
  var FB = __ekFeedback({
    z: 9500, mobile: false,
    call: function(m, p, b){ return notionCall(m, p, b, { bypassCircuit: true }); },
    create: function(props){ return nCreate(MSG_DB, props); },
    upload: async function(f){ var r = await uploadFileToR2(f); return r && r.publicUrl || ''; },
    toast: toast, iniOf: iniOf,
    addShare: async function(s, lines){
      var at = (typeof toLocalDateStr === 'function') ? toLocalDateStr(new Date()) : new Date().toISOString().slice(0, 10);
      var add = lines.map(function(t){ return { text: t, checked: false, by: 'ek', at: at, isNew: false }; });
      var modal = document.getElementById('mSmp'), sid = document.getElementById('s_id');
      if (modal && modal.classList.contains('open') && sid && String(sid.value) === String(s.id) && typeof smpShareBuf !== 'undefined'){
        add.forEach(function(n){ if (!smpShareBuf.some(function(x){ return x.text === n.text; })) smpShareBuf.push(n); });
        try { renderSmpShare(); } catch (_) {} try { _markModalDirty('mSmp'); } catch (_) {}
        return '체크리스트 ' + add.length + '줄은 의뢰서 「저장」을 눌러야 고객 화면에 반영됩니다';
      }
      s.shareNotes = Array.isArray(s.shareNotes) ? s.shareNotes : [];
      add.forEach(function(n){ if (!s.shareNotes.some(function(x){ return x && x.text === n.text; })) s.shareNotes.push(n); });
      try { debouncedSync('sample', s, true); } catch (e) { try { realtimePublish('sample', s); } catch (_) {} }
      try { save(); } catch (_) {}
    },
    afterSend: function(){ try { if (window.jproSyncNow) window.jproSyncNow(); } catch (_) {} }
  });
  window.ekFeedbackOpen = function(id){
    var s = null; try { s = (samples || []).find(function(x){ return String(x.id) === String(id) || x._notionId === id; }); } catch (_) {}
    if (!s){ toast('샘플을 찾지 못했습니다 — 먼저 저장해 주세요', 'warn'); return; }
    FB.open(s);
  };
  window.ekFeedbackByCode = function(code){
    code = String(code || '').split('-').pop().replace(/[^0-9a-z]/gi, '').toUpperCase(); if (code.length < 4) return false;
    var s = null; try { s = (samples || []).find(function(x){ return x && String(x._notionId || '').replace(/-/g, '').toUpperCase().slice(-code.length) === code; }); } catch (_) {}
    if (s){ FB.open(s); return true; } return false;
  };
  // 샘플 의뢰서 창 제목 옆 버튼 (새 샘플·저장 전엔 숨김)
  function inject(){
    var t = document.getElementById('mSmp_t'), sid = document.getElementById('s_id'); if (!t || !sid) return;
    var b = document.getElementById('ekFbBtnPC');
    if (!b){
      b = document.createElement('button'); b.id = 'ekFbBtnPC'; b.type = 'button';
      b.title = '고객 J-PRO 소통 기록에 피드백 보내기 (1차·2차…), 고객 답 보기';
      b.style.cssText = 'margin-left:10px;border:1px solid #f15a24;background:#fff4ef;color:#c2410c;border-radius:999px;padding:3px 12px;font-size:12px;font-weight:700;cursor:pointer;vertical-align:middle';
      b.textContent = '💬 고객 피드백';
      b.addEventListener('click', function(e){ e.stopPropagation(); window.ekFeedbackOpen(sid.value); });
      t.appendChild(b);
    }
    var s = null; try { s = sid.value ? (samples || []).find(function(x){ return String(x.id) === String(sid.value); }) : null; } catch (_) {}
    b.style.display = (s && s._notionId) ? '' : 'none';
  }
  setInterval(function(){ var m = document.getElementById('mSmp'); if (m && m.classList.contains('open')) inject(); }, 800);
})();
