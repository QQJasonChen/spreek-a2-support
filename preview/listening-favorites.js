(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.SpreekListeningFavorites = api;
})(typeof globalThis === 'object' ? globalThis : this, function () {
  'use strict';
  const STORAGE_KEY = 'spreek.listening.favorites.v1';
  const KIND = 'spreek-listening-favorites';
  const MAX_ITEMS = 5000;
  const STAGES = ['prompt', 'pause', 'simple', 'natural'];
  const STAGE_LABELS = {prompt: '提問', pause: '自己回答的停頓', simple: '簡單版', natural: '自然版'};
  const clean = (value, max) => typeof value === 'string' && value.length <= max ? value.trim() : null;
  const normalizeText = text => text.trim().replace(/\s+/g, ' ').toLocaleLowerCase('nl');
  const makeId = () => typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `web-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  function normalizeItem(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    const questionId = clean(value.questionId, 200), id = clean(value.id, 200);
    const text = clean(value.text, 4000), translation = clean(value.translation, 4000), note = clean(value.note, 2000);
    if (!questionId || !id || !['moment', 'expression'].includes(value.kind) || !STAGES.includes(value.stage)) return null;
    if (typeof value.offsetSeconds !== 'number' || !Number.isFinite(value.offsetSeconds) || value.offsetSeconds < 0 || value.offsetSeconds > 86400) return null;
    if (text === null || translation === null || note === null || value.kind === 'expression' && !text) return null;
    if (typeof value.createdAtISO !== 'string' || value.createdAtISO.length > 40 || !Number.isFinite(Date.parse(value.createdAtISO))) return null;
    if (value.timing !== undefined && !['exact', 'stage'].includes(value.timing)) return null;
    const item = {id, questionId, offsetSeconds: value.offsetSeconds, kind: value.kind, stage: value.stage, text, translation, note, createdAtISO: new Date(value.createdAtISO).toISOString(), timing: value.timing || (value.kind === 'moment' ? 'exact' : 'stage')};
    if (value.translationScope === 'stage') item.translationScope = 'stage';
    return item;
  }
  function keyFor(item) {
    return item.kind === 'moment' ? `moment|${item.questionId}|${Math.round(item.offsetSeconds * 10)}` : `expression|${item.questionId}|${item.stage}|${normalizeText(item.text)}`;
  }
  function mergeItems(current, incoming) {
    const result = [...current], keys = new Set(result.map(keyFor)), ids = new Set(result.map(x => x.id));
    let added = 0, duplicates = 0;
    for (const item of incoming) {
      if (keys.has(keyFor(item))) { duplicates++; continue; }
      if (result.length >= MAX_ITEMS) throw new Error('收藏最多 5,000 筆。請先匯出備份，再整理收藏。');
      const copy = {...item};
      if (ids.has(copy.id)) copy.id = makeId();
      keys.add(keyFor(copy)); ids.add(copy.id); result.push(copy); added++;
    }
    return {items: result, added, duplicates};
  }
  function normalizeEnvelope(value) {
    if (!value || value.kind !== KIND || value.schemaVersion !== 1 || !Array.isArray(value.items)) throw new Error('檔案格式不符，請選擇 Spreek 聽題收藏 JSON。');
    if (value.items.length > MAX_ITEMS) throw new Error('檔案超過 5,000 筆收藏，未匯入。');
    const items = value.items.map(normalizeItem), invalid = items.filter(x => !x).length;
    const merged = mergeItems([], items.filter(Boolean));
    return {...merged, invalid};
  }
  const envelope = items => ({schemaVersion: 1, kind: KIND, items});
  function stageAt(chapter, seconds) {
    return seconds < chapter.promptEnd ? 'prompt' : seconds < chapter.simpleStart ? 'pause' : seconds < chapter.naturalStart ? 'simple' : 'natural';
  }
  function stageOffset(chapter, stage) {
    return Math.max(0, (stage === 'simple' ? chapter.simpleStart : stage === 'natural' ? chapter.naturalStart : stage === 'pause' ? chapter.promptEnd : chapter.start) - chapter.start);
  }
  function resolvePlayback(item, chapters) {
    const index = chapters.findIndex(c => c.id === item.questionId), chapter = chapters[index];
    if (!chapter) return {ok: false, reason: '這份教材沒有這個題號；已保留收藏文字與筆記。'};
    const duration = chapter.end - chapter.start;
    const offset = item.timing === 'stage' ? stageOffset(chapter, item.stage) : item.offsetSeconds;
    if (!Number.isFinite(offset) || offset < 0 || offset > duration + .05) return {ok: false, reason: '這個位置超出目前音軌的題目長度；收藏仍保留。'};
    return {ok: true, index, chapter, time: chapter.start + Math.min(offset, Math.max(0, duration - .001))};
  }
  function captureMoment(chapter, seconds, note = '') {
    if (!chapter || !Number.isFinite(seconds) || seconds < chapter.start || seconds > chapter.end + .05) return null;
    return normalizeItem({id: makeId(), questionId: chapter.id, offsetSeconds: Math.round(Math.min(seconds - chapter.start, Math.max(0, chapter.end - chapter.start - .001)) * 1000) / 1000, kind: 'moment', stage: stageAt(chapter, seconds), text: '', translation: '', note, createdAtISO: new Date().toISOString(), timing: 'exact'});
  }
  // Shared by the guided practice page. No listening-room DOM is required.
  function storeExpression({chapter, questionId, stage, text, translation = '', note = '', translationScope}, storage) {
    const item = normalizeItem({id: makeId(), questionId, offsetSeconds: stageOffset(chapter, stage), kind: 'expression', stage, text, translation, note, translationScope, createdAtISO: new Date().toISOString(), timing: 'stage'});
    if (!item) throw new Error('表達資料不完整，未收藏。');
    try {
      const target = storage || localStorage, raw = target.getItem(STORAGE_KEY), loaded = raw ? normalizeEnvelope(JSON.parse(raw)).items : [];
      const merged = mergeItems(loaded, [item]);
      if (!merged.added) return {saved: true, duplicate: true, item};
      target.setItem(STORAGE_KEY, JSON.stringify(envelope(merged.items)));
      return {saved: true, duplicate: false, item};
    } catch { return {saved: false, duplicate: false, item}; }
  }
  function create({book, getPlayback, replay}) {
    const $ = s => document.querySelector(s), list = $('#favorite-list'), status = $('#favorite-status');
    if (!list || !status) return null;
    let items = [], undo = null, blockedStorage = false, selection = null;
    const fmt = seconds => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}.${Math.floor(seconds * 10 % 10)}`;
    const say = message => { status.textContent = message; const feedback = $('#favorite-feedback'); if (feedback) feedback.textContent = message; };
    function persist(message) {
      try {
        if (blockedStorage) throw new Error('unreadable existing data');
        localStorage.setItem(STORAGE_KEY, JSON.stringify(envelope(items)));
        say(message + ' 已存於這個瀏覽器。');
      } catch {
        say(message + ' 但瀏覽器無法寫入本機儲存，目前僅留在此頁；請立即匯出 JSON，關頁會遺失本次變更。');
      }
    }
    function button(text, label, action) {
      const node = document.createElement('button'); node.type = 'button'; node.textContent = text; node.ariaLabel = label; node.onclick = action; return node;
    }
    function render() {
      const filter = $('#favorite-filter').value, visible = items.filter(x => filter === 'all' || x.kind === filter).slice().sort((a, b) => b.createdAtISO.localeCompare(a.createdAtISO));
      $('#favorite-count').textContent = `${items.length} 筆收藏`;
      list.replaceChildren();
      if (!visible.length) { const p = document.createElement('li'); p.className = 'hint'; p.textContent = items.length ? '這個分類還沒有收藏。' : '聽到卡住的地方，按「記住現在這一刻」。好用的荷蘭文可在逐字稿逐句收藏。'; list.append(p); }
      for (const item of visible) {
        const row = document.createElement('li'), heading = document.createElement('h3'), meta = document.createElement('p'), actions = document.createElement('div');
        const resolved = resolvePlayback(item, book.chapters), chapter = book.chapters.find(c => c.id === item.questionId);
        row.className = 'favorite-item'; heading.textContent = `${item.kind === 'moment' ? '卡住的時刻' : '好用表達'} · ${chapter?.title || item.questionId}`;
        meta.className = 'hint'; meta.textContent = `${STAGE_LABELS[item.stage]} · 題內 ${fmt(item.offsetSeconds)}${item.timing === 'stage' ? ' · 約略位置，從本段開頭重聽' : ' · 按下收藏時的位置'}`;
        row.append(heading, meta);
        if (item.text) { const p = document.createElement('p'); p.lang = 'nl'; p.className = 'favorite-expression'; p.textContent = item.text; row.append(p); }
        if (item.translation) { const p = document.createElement('p'); p.className = 'hint'; p.textContent = `${item.translationScope === 'stage' ? '本段中文（未逐句對齊）：' : '中文：'}${item.translation}`; row.append(p); }
        if (item.note) { const p = document.createElement('p'), label = document.createElement('span'), note = document.createElement('span'); p.className = 'favorite-note'; label.textContent = '我的筆記：'; note.dataset.userContent = ''; note.textContent = item.note; p.append(label, note); row.append(p); }
        actions.className = 'row';
        const play = button('▶ 從這裡重聽', `重聽 ${chapter?.title || item.questionId} 的收藏`, () => replay(item)); play.disabled = !resolved.ok; actions.append(play);
        actions.append(button('編輯筆記', '編輯這筆收藏的筆記', () => {
          const editor = document.createElement('div'), label = document.createElement('label'), input = document.createElement('textarea'), controls = document.createElement('div');
          input.maxLength = 2000; input.value = item.note; input.rows = 3; input.id = `note-${makeId()}`; label.htmlFor = input.id; label.textContent = '我的筆記（最多 2,000 字）'; controls.className = 'row';
          controls.append(button('儲存筆記', '儲存這筆收藏的筆記', () => { item.note = input.value.trim(); persist('筆記已更新。'); render(); }), button('取消', '取消編輯筆記', render));
          editor.className = 'favorite-editor'; editor.append(label, input, controls); actions.after(editor); input.focus();
        }));
        actions.append(button('移除', '移除這筆收藏，可復原', () => {
          undo = {item, index: items.findIndex(x => x.id === item.id)}; items = items.filter(x => x.id !== item.id); persist('已移除一筆收藏，可按「復原移除」。'); render(); $('#favorite-undo').focus();
        }));
        row.append(actions);
        if (!resolved.ok) { const p = document.createElement('p'); p.className = 'hint'; p.textContent = resolved.reason; row.append(p); }
        list.append(row);
      }
      $('#favorite-undo').hidden = !undo;
    }
    function add(item) {
      if (!item) { say('還沒有可收藏的播放位置，請先開始播放。'); return; }
      const result = mergeItems(items, [item]);
      if (!result.added) { say('這一筆已在收藏中；可在收藏清單編輯筆記。'); return; }
      items = result.items; persist(item.kind === 'moment' ? `已記住題內 ${fmt(item.offsetSeconds)}。` : '已收藏這句表達，重聽會從本段開頭開始。'); render();
    }
    function expression({questionId, stage, text, translation = ''}) {
      const chapter = book.chapters.find(c => c.id === questionId);
      if (!chapter) return;
      try { add(normalizeItem({id: makeId(), questionId, offsetSeconds: stageOffset(chapter, stage), kind: 'expression', stage, text, translation, translationScope: 'stage', note: '', createdAtISO: new Date().toISOString(), timing: 'stage'})); } catch (error) { say(error.message); }
    }
    $('#favorite-moment').onclick = () => {
      const current = getPlayback();
      try {
        const item = current && captureMoment(current.chapter, current.seconds, $('#favorite-note').value.trim());
        add(item); if (item) $('#favorite-note').value = '';
      } catch (error) { say(error.message); }
    };
    $('#favorite-filter').onchange = render;
    $('#favorite-undo').onclick = () => {
      if (!undo) return;
      if (items.some(item => keyFor(item) === keyFor(undo.item))) { undo = null; say('這筆收藏已經存在，無須重複復原。'); render(); return; }
      if (items.length >= MAX_ITEMS) { say('收藏已達 5,000 筆，請先整理後再復原。'); return; }
      const restored = {...undo.item};
      if (items.some(item => item.id === restored.id)) restored.id = makeId();
      items.splice(Math.min(undo.index, items.length), 0, restored); undo = null; persist('已復原收藏。'); render();
    };
    $('#favorite-export').onclick = () => {
      const blob = new Blob([JSON.stringify(envelope(items), null, 2)], {type: 'application/json'}), link = document.createElement('a'), url = URL.createObjectURL(blob);
      link.href = url; link.download = `Spreek-listening-favorites-${new Date().toISOString().slice(0, 10)}.json`; document.body.append(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
      say('已交給瀏覽器下載收藏 JSON；請確認下載檔案。網頁與 App 可手動匯入，沒有雲端同步。');
    };
    $('#favorite-import-button').onclick = () => $('#favorite-import').click();
    $('#favorite-import').onchange = async event => {
      const file = event.target.files[0]; event.target.value = ''; if (!file) return;
      try {
        if (file.size > 2 * 1024 * 1024) throw new Error('JSON 超過 2 MB，未匯入。');
        const parsed = normalizeEnvelope(JSON.parse(await file.text())), result = mergeItems(items, parsed.items);
        items = result.items; persist(`已合併 ${result.added} 筆；略過 ${result.duplicates + parsed.duplicates} 筆重複、${parsed.invalid} 筆無效資料。`); render();
      } catch (error) { say(error instanceof SyntaxError ? 'JSON 無法解析，未匯入。' : error.message); }
    };
    document.addEventListener('selectionchange', () => {
      const selected = window.getSelection(), text = selected?.toString().trim(); selection = null;
      if (text && text.length <= 4000 && selected.rangeCount) {
        const range = selected.getRangeAt(0), start = range.startContainer.nodeType === 1 ? range.startContainer : range.startContainer.parentElement, end = range.endContainer.nodeType === 1 ? range.endContainer : range.endContainer.parentElement;
        const line = start?.closest('[data-favorite-text]');
        if (line && line === end?.closest('[data-favorite-text]')) selection = {questionId: line.dataset.questionId, stage: line.dataset.stage, text, translation: line.dataset.translation || ''};
      }
      $('#favorite-selection').disabled = !selection;
    });
    $('#favorite-selection').onclick = () => { if (selection) expression(selection); };
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) { const loaded = normalizeEnvelope(JSON.parse(raw)); items = loaded.items; if (loaded.invalid) say(`已讀取收藏，略過 ${loaded.invalid} 筆無效資料。`); }
    } catch {
      blockedStorage = true; say('瀏覽器儲存無法讀取或內容損壞。原資料未覆寫；本次收藏僅留在此頁，請匯出 JSON 備份。');
    }
    render();
    return {expression, getItems() { return items.map(item => ({...item})); }, updateAvailability() { const current = getPlayback(); $('#favorite-moment').disabled = !current || !Number.isFinite(current.seconds) || current.seconds < current.chapter.start || current.seconds > current.chapter.end + .05; }};
  }
  return {STORAGE_KEY, normalizeItem, normalizeEnvelope, envelope, keyFor, mergeItems, stageAt, stageOffset, resolvePlayback, captureMoment, storeExpression, create};
});
