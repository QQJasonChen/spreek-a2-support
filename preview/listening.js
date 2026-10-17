(function (root) {
  'use strict';
  function stageBounds(chapter, stage) {
    const points = [chapter.start, chapter.promptEnd, chapter.simpleStart, chapter.naturalStart, chapter.end];
    if (!points.every(Number.isFinite) || points.some((v, i) => i && v < points[i - 1])) return null;
    const i = ['prompt', 'pause', 'simple', 'natural'].indexOf(stage);
    return i < 0 ? null : {start: points[i], end: points[i + 1]};
  }
  function clipBounds(clip, duration) {
    let end = Number.isFinite(clip.end) ? clip.end : duration;
    if (Number.isFinite(duration) && duration > 0) end = Math.min(end, duration);
    if (!Number.isFinite(end) || end <= clip.start) return null;
    return {start: clip.start, end};
  }
  function clampClip(clip, seconds, duration) {
    const range = clipBounds(clip, duration);
    return range ? Math.max(range.start, Math.min(range.end, Number.isFinite(seconds) ? seconds : range.start)) : clip.start;
  }
  function boundaryAction(clip, seconds, duration) {
    const range = clipBounds(clip, duration);
    return !range || seconds < range.end - .015 ? 'none' : clip.loop ? 'loop' : 'pause';
  }
  function replayRange(item, chapter, exactPath) {
    const stage = item.kind === 'expression' ? item.stage : item.offsetSeconds + chapter.start < chapter.promptEnd ? 'prompt' : item.offsetSeconds + chapter.start < chapter.simpleStart ? 'pause' : item.offsetSeconds + chapter.start < chapter.naturalStart ? 'simple' : 'natural';
    const range = stageBounds(chapter, stage);
    if (!range || range.end <= range.start) return null;
    if (item.kind === 'expression' && exactPath) return {start: 0, end: null, exact: true, stage, path: exactPath, loop: false};
    const start = item.timing === 'stage' ? range.start : chapter.start + item.offsetSeconds;
    if (!Number.isFinite(start) || start < chapter.start || start > chapter.end + .05) return null;
    return {start: Math.max(range.start, Math.min(start, range.end - .001)), end: range.end, exact: false, stage, loop: false};
  }
  const splitSentences = text => String(text || '').split(/\n+/).flatMap(line => line.split(/(?<=[.!?])\s+/u)).map(line => line.trim()).filter(Boolean);
  function containingSentence(item) {
    const normalize = value => value.normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase();
    const needle = normalize(item.text || ''); if (!needle) return '';
    if (item.kind === 'sentence' && splitSentences(item.text).length === 1) return item.text;
    const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const boundary = new RegExp(`(^|[^\\p{L}\\p{M}\\p{N}'’\\-])${escaped}(?=$|[^\\p{L}\\p{M}\\p{N}'’\\-])`, 'u');
    return splitSentences(item.contextNl).find(line => boundary.test(normalize(line))) || '';
  }
  // A src setter may leave the old resource's metadata observable briefly.
  // Explicit load() resets it; both resource identity and request generation
  // must match before a pending seek can be consumed.
  function createSourceSeek(media, baseURI, onChange = () => {}) {
    let revision = 0, target = '', pending = null, metadataListener = null;
    const absolute = value => { try { return new URL(value, baseURI).href; } catch { return ''; } };
    function ownsSource() {
      return !!target && absolute(media.src) === target && (!media.currentSrc || absolute(media.currentSrc) === target);
    }
    function isReady() { return ownsSource() && !!media.currentSrc && media.readyState > 0; }
    function notify() { onChange(pending === null ? null : pending.seconds); }
    function commit(request = revision) {
      if (request !== revision || pending === null || pending.revision !== request || !isReady()) return false;
      try { media.currentTime = pending.seconds; } catch { return false; }
      pending = null; notify(); return true;
    }
    function activate(path) {
      const next = absolute(path);
      if (next === target && absolute(media.src) === next) return false;
      target = next; revision++; pending = null;
      if (metadataListener) media.removeEventListener('loadedmetadata', metadataListener);
      const request = revision;
      metadataListener = () => { if (request === revision) commit(request); };
      media.addEventListener('loadedmetadata', metadataListener);
      media.src = path;
      media.load();
      notify(); return true;
    }
    function requestSeek(seconds) {
      if (!Number.isFinite(seconds)) return false;
      pending = {revision, seconds}; notify(); return commit();
    }
    function cancel() { pending = null; notify(); }
    return {activate, seek: requestSeek, cancel, isReady, ownsSource, get pending() { return pending === null ? null : pending.seconds; }};
  }
  const api = {stageBounds, clipBounds, clampClip, boundaryAction, replayRange, splitSentences, containingSentence, createSourceSeek};
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.SpreekListeningSegments = api;
})(typeof globalThis === 'object' ? globalThis : this);
(() => {
  'use strict';
  if (typeof document === 'undefined') return;
  const $ = s => document.querySelector(s), book = JSON.parse($('#book').textContent), a = $('#audio');
  const transcriptData = JSON.parse($('#listening-transcripts')?.textContent || '{}');
  const imageData = JSON.parse($('#listening-images')?.textContent || '{}');
  let sentenceAudio = {clips: []};
  try { const data = JSON.parse($('#sentence-audio-index')?.textContent || '{}'); if (data.schemaVersion === 1 && Array.isArray(data.clips)) sentenceAudio = data; } catch {}
  let queue = [], index = 0, finished = false, transcriptId = '', transcriptStage = -1, showChinese = false, pendingSeek = null, favorites = null, wantsPlayback = false, playPending = false, playRequest = 0;
  let showImages = true, imageKey = '', imageReturnFocus = null, imageRequest = 0, previousMainInert = false;
  const segments = window.SpreekListeningSegments;
  let clip = null, boundaryTimer = null, favoritePage = 0, returnPoint = null, quickKey = '';
  const favoritePageSize = 5;
  const sourceSeek = segments.createSourceSeek(a, document.baseURI, value => { pendingSeek = value; show(); scheduleBoundary(); });
  try { showChinese = localStorage.getItem('spreek.listening.chinese') === 'true'; } catch {}
  try { showImages = localStorage.getItem('spreek.listening.images') !== 'false'; } catch {}
  const fmt = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
  function exactRecording(text, questionId, stage) {
    const rows = window.SpreekLearning?.library?.entries || [], normalize = s => s.trim().replace(/\s+/g, ' ').toLowerCase();
    const official = sentenceAudio.clips.find(e => e.questionId === questionId && e.stage === 'prompt' && e.path?.startsWith('media/sentences/official-prompt-v1/') && normalize(e.text) === normalize(text));
    const candidates = rows.filter(e => normalize(e.nl) === normalize(text));
    const entry = candidates.find(e => e.questionId === questionId && (e.audio1 || e.audio2)) || candidates.find(e => e.audio1 || e.audio2);
    const indexed = sentenceAudio.clips.find(e => e.questionId === questionId && (!stage || e.stage === stage) && normalize(e.text) === normalize(text)) || sentenceAudio.clips.find(e => e.questionId === questionId && normalize(e.text) === normalize(text));
    const path = official?.path || entry?.audio1 || entry?.audio2 || indexed?.path;
    return typeof path === 'string' && path.startsWith('media/') && !path.split('/').includes('..') ? path : '';
  }
  function quickItems() {
    if (favorites?.getItems) return favorites.getItems();
    try { return window.SpreekListeningFavorites.normalizeEnvelope(JSON.parse(localStorage.getItem(window.SpreekListeningFavorites.STORAGE_KEY) || '{}')).items; } catch { return []; }
  }
  function renderQuickFavorites() {
    const host = $('#quick-favorites'), section = $('#quick-favorites-section'); if (!host || !section) return;
    const c = queue[index], mode = $('#quick-favorite-filter')?.value || 'question';
    section.hidden = !c;
    const study = window.SpreekStudyItems?.getStore?.().list() || [];
    const all = [...quickItems().map(item => ({...item, quickSource: 'listening'})), ...study.map(item => ({...item, quickSource: 'study'}))];
    const rows = all.filter(item => mode === 'session' ? !!c && book.chapters.some(ch => ch.id === item.questionId && ch.exam === c.exam) : item.questionId === c?.id).sort((a,b) => b.createdAtISO.localeCompare(a.createdAtISO)).slice(0,3);
    const key = `${c?.id}|${mode}|` + rows.map(item => `${item.quickSource}:${item.id}:${item.note}`).join('|');
    if (quickKey === key) return; quickKey = key; host.replaceChildren();
    if (!rows.length) { const p = document.createElement('p'); p.className = 'hint'; p.textContent = mode === 'session' ? '這卷還沒有收藏；按「記住現在這一刻」或在逐字稿收藏。' : '這題還沒有收藏；收藏後會出現在這裡。'; host.append(p); return; }
    for (const item of rows) {
      const row = document.createElement('article'), title = document.createElement('p'), actions = document.createElement('div'); row.className = 'quick-favorite-row';
      const chapter = book.chapters.find(ch => ch.id === item.questionId); title.textContent = item.text || `${chapter?.title || item.questionId} · 題內 ${fmt(item.offsetSeconds)}`; if (item.text) title.lang = 'nl'; row.append(title);
      let target = item;
      if (item.quickSource === 'study') {
        const sentence = segments.containingSentence(item), q = window.SpreekLearning?.questions?.find(q => q.id === item.questionId);
        const stage = sentence && q?.prompt?.includes(sentence) ? 'prompt' : sentence && q?.minimal?.includes(sentence) && !q?.answer?.includes(sentence) ? 'simple' : 'natural';
        target = {questionId: item.questionId, kind: 'expression', timing: 'stage', stage, text: sentence, offsetSeconds: 0};
        if (item.kind === 'word' && sentence) { const context = document.createElement('p'); context.className = 'hint'; context.textContent = '原句：' + sentence; row.append(context); }
      }
      const path = target.text ? exactRecording(target.text, target.questionId, target.stage) : '';
      const add = (label, fn, disabled = false) => { const b = document.createElement('button'); b.type = 'button'; b.textContent = label; b.disabled = disabled; b.onclick = fn; actions.append(b); };
      if (target.kind === 'expression') {
        add(path ? item.kind === 'word' ? '▶ 聽含這個詞的原句' : '▶ 只聽這一句' : '此句獨立音檔尚未備妥', () => replayFavorite(target, {exactOnly: true}), !path);
        if (path) add('循環這一句', () => replayFavorite(target, {exactOnly: true, loop: true}));
        else if (chapter) add('聽所在段（非逐句）', () => replayFavorite(target, {stageOnly: true}));
      } else { add('▶ 聽此點到段尾', () => replayFavorite(item)); add('循環這個片段', () => replayFavorite(item, {loop: true})); }
      actions.className = 'row'; row.append(actions); host.append(row);
    }
  }
  function view(name, updateHash = true) {
    const saved = name === 'favorites';
    if ($('#favorites')) $('#favorites').hidden = !saved;
    if ($('#room-view')) $('#room-view').hidden = saved;
    for (const id of ['room-tab', 'favorites-tab']) if ($('#' + id)) $('#'+id).setAttribute('aria-selected', String(saved === (id === 'favorites-tab')));
    if (updateHash && typeof history !== 'undefined') history.replaceState(null, '', saved ? '#favorites' : '#room');
    if (saved) paginateFavorites();
  }
  function paginateFavorites() {
    const host = $('#favorite-list'); if (!host) return;
    const rows = Array.from(host.children).filter(n => n.className === 'favorite-item'), pages = Math.max(1, Math.ceil(rows.length / favoritePageSize));
    favoritePage = Math.max(0, Math.min(pages - 1, favoritePage));
    rows.forEach((node, i) => { node.hidden = i < favoritePage * favoritePageSize || i >= (favoritePage + 1) * favoritePageSize; });
    if ($('#favorite-page')) $('#favorite-page').textContent = `${favoritePage + 1}／${pages} 頁 · 每頁 ${favoritePageSize} 筆`;
    if ($('#favorite-page-prev')) $('#favorite-page-prev').disabled = favoritePage === 0;
    if ($('#favorite-page-next')) $('#favorite-page-next').disabled = favoritePage + 1 === pages;
  }
  function playbackRange() { return clip ? segments.clipBounds(clip, a.duration) || {start: clip.start, end: clip.start + 1} : queue[index]; }
  function clearBoundaryTimer() { if (boundaryTimer !== null) globalThis.clearTimeout?.(boundaryTimer); boundaryTimer = null; }
  function checkClipBoundary() {
    if (!clip || a.paused || pendingSeek !== null) return;
    const action = segments.boundaryAction(clip, a.currentTime, a.duration);
    if (action === 'loop') { finished = false; seek(clip.start); play(); }
    else if (action === 'pause') { const range = segments.clipBounds(clip, a.duration); finished = true; pausePlayback(); if (range) a.currentTime = range.end; show(); }
  }
  function scheduleBoundary() {
    clearBoundaryTimer();
    if (!clip || a.paused || pendingSeek !== null || !wantsPlayback) return;
    const range = segments.clipBounds(clip, a.duration);
    if (range) { boundaryTimer = setTimeout(() => { boundaryTimer = null; checkClipBoundary(); if (!a.paused) scheduleBoundary(); }, Math.max(15, (range.end - a.currentTime) / (a.playbackRate || 1) * 1000)); boundaryTimer?.unref?.(); }
  }
  function select(scope) {
    let rows = book.chapters.filter(c => scope === 'all' || scope === 'original' && c.isOriginal || scope === 'audio' && !c.hasImages || c.exam === +scope);
    let path = book.path;
    if (scope === 'original' || scope === 'audio') {
      path = scope === 'original' ? book.originalPath : book.audioPath;
      let t = 0;
      rows = rows.map(c => { const delta = t - c.start; t += c.end - c.start; return {...c, start: c.start + delta, promptEnd: c.promptEnd + delta, simpleStart: c.simpleStart + delta, naturalStart: c.naturalStart + delta, end: c.end + delta}; });
    }
    return {rows, path};
  }
  const FORMAL = [4]; const PUBLIC_EXAM_NUMBERS = {"4": 1};
  for (const e of [...FORMAL, 7, 6].filter(n => book.chapters.some(c => c.exam === n))) $('#scope').add(new Option(e === 6 ? '自編遷移' : e === 7 ? '原創生活情境 15 題' : e <= 3 ? `Speaking ${e}` : `模擬卷 ${PUBLIC_EXAM_NUMBERS[e] || e} · 原創`, String(e)));
  function info() {
    const {rows} = select($('#scope').value);
    $('#count').textContent = `${rows.length} 題 · 約 ${Math.round(rows.reduce((s, c) => s + c.end - c.start, 0) / 60)} 分鐘（1×）`;
  }
  function show() {
    const c = queue[index];
    const active = !a.paused || playPending && wantsPlayback;
    $('#toggle').textContent = active ? 'Ⅱ' : '▶';
    $('#toggle').ariaLabel = active ? '暫停播放' : '繼續播放';
    if ($('#mini-player')) $('#mini-player').hidden = !c;
    if ($('#mini-toggle')) { $('#mini-toggle').textContent = active ? 'Ⅱ 暫停' : '▶ 播放'; $('#mini-toggle').ariaLabel = active ? '暫停播放' : '繼續播放'; }
    if ($('#mini-title')) $('#mini-title').textContent = clip?.text || clip?.title || c?.title || '尚未開始';
    if ($('#mini-mode')) $('#mini-mode').textContent = clip ? (clip.loop ? clip.exact ? '只重複這一句 · 既有錄音' : '只重複這個片段 · 非逐句對齊' : clip.exact ? '播一次，結尾停止 · 既有錄音' : '播一次，段尾停止 · 非逐句對齊') + (finished ? ' · 片段已結束' : active ? ' · 播放中' : ' · 已暫停') : '連續聽題' + (active ? ' · 播放中' : ' · 已暫停');
    if ($('#clip-loop-label')) $('#clip-loop-label').hidden = !clip;
    if ($('#clip-loop')) $('#clip-loop').checked = clip?.loop === true;
    if ($('#resume-continuous')) $('#resume-continuous').hidden = !clip;
    if ($('#return-progress')) $('#return-progress').hidden = !returnPoint;
    renderQuickFavorites();
    favorites?.updateAvailability(); renderTranscript(c); renderImages(c);
    if (!c) return;
    const currentTime = pendingSeek === null ? a.currentTime : pendingSeek;
    $('#current').textContent = c.title;
    $('#position').textContent = `${index + 1}／${queue.length} · ${finished ? clip ? '片段結束' : '本輪完成' : playPending && wantsPlayback ? '準備播放中' : a.paused ? '已暫停' : '播放中'}`;
    $('#phase').textContent = clip ? (clip.loop ? clip.exact ? '只重複這一句，使用既有句子錄音。' : '只重複這個階段片段；沒有逐句時間，不會接播下一段。' : clip.exact ? '這句播一次，結尾停止。' : '這個階段片段播一次，結尾停止；沒有逐句時間。') : finished ? '回到題庫，錄一次自己的回答。' : currentTime < c.promptEnd ? '先聽題目' : currentTime < c.simpleStart ? '留一點時間，試著自己回答' : currentTime < c.naturalStart ? '簡單版示範' : '自然版示範';
    const range = playbackRange();
    $('#progress').max = range.end - range.start; $('#progress').value = Math.max(0, Math.min(range.end - range.start, currentTime - range.start));
    $('#elapsed').textContent = fmt(Math.max(0, currentTime - range.start)); $('#length').textContent = fmt(range.end - range.start);
    $('#prev').disabled = !!clip || index === 0; $('#next').disabled = !!clip || index === queue.length - 1;
    document.querySelectorAll('[data-chapter]').forEach(b => b.setAttribute('aria-current', +b.dataset.chapter === index ? 'true' : 'false'));
    if ('mediaSession' in navigator) {
      navigator.mediaSession.playbackState = a.paused ? 'paused' : 'playing';
      navigator.mediaSession.metadata = new MediaMetadata({title: c.title, artist: 'Spreek A2', album: clip ? '聽題收藏片段' : '連續聽題'});
      if (a.duration && navigator.mediaSession.setPositionState) try { navigator.mediaSession.setPositionState({duration: a.duration, position: Math.min(a.currentTime, a.duration), playbackRate: a.playbackRate}); } catch {}
    }
  }
  function scrollTranscript() {
    const host = $('#transcript-content'), active = host?.querySelector('[data-active=true]');
    if ($('#transcript-panel')?.open && host && active && !window.getSelection()?.toString()) host.scrollTop = Math.max(0, active.offsetTop - 8);
  }
  function closeImageDialog(restoreFocus = true) {
    const dialog = $('#image-dialog');
    if (!dialog?.open) return;
    imageRequest++;
    if (typeof dialog.close === 'function') dialog.close();
    else { dialog.removeAttribute('open'); dialog.open = false; }
    if (dialog.dataset.fallback === 'true') { const main = $('main'); if (main) main.inert = previousMainInert; delete dialog.dataset.fallback; }
    $('#image-dialog-image')?.removeAttribute('src');
    if (restoreFocus && imageReturnFocus?.isConnected) imageReturnFocus.focus({preventScroll: true});
    imageReturnFocus = null;
  }
  function enlargeImage(path, number, total, trigger) {
    const dialog = $('#image-dialog'), large = $('#image-dialog-image'), error = $('#image-dialog-error');
    if (!dialog || !large || !error) return;
    const request = ++imageRequest;
    imageReturnFocus = trigger;
    $('#image-dialog-title').textContent = `作答圖片 ${number}／${total}`;
    error.textContent = '';
    large.alt = `作答圖片 ${number}，共 ${total} 張`;
    large.onerror = () => { if (request === imageRequest && dialog.open) error.textContent = '圖片無法載入，請確認完整教材資料夾仍在，或重新解壓縮離線包。'; };
    large.src = path;
    if (!dialog.open) {
      if (typeof dialog.showModal === 'function') dialog.showModal();
      else { const main = $('main'); previousMainInert = main?.inert || false; if (main) main.inert = true; dialog.dataset.fallback = 'true'; dialog.setAttribute('open', ''); dialog.open = true; }
    }
    $('#image-dialog-close').focus({preventScroll: true});
  }
  function renderImages(c) {
    const panel = $('#question-images-panel'), host = $('#question-images'), hint = $('#question-images-hint');
    if (!panel || !host || !hint) return;
    const key = `${c?.id || ''}|${showImages}`;
    if (key === imageKey) return;
    closeImageDialog(false); imageKey = key;
    panel.hidden = !c; host.replaceChildren();
    if (!c) { hint.textContent = ''; return; }
    const paths = Array.isArray(imageData[c.id]) ? imageData[c.id].filter(path => typeof path === 'string' && path.startsWith('media/') && !path.split('/').includes('..')) : [];
    $('#question-images-toggle').checked = showImages;
    $('#question-images-toggle').disabled = !c.hasImages;
    host.hidden = !showImages || !paths.length;
    if (!c.hasImages) { hint.textContent = '這題不需要圖片，直接聽題即可。'; return; }
    if (!paths.length) { hint.textContent = '這題的圖片資料尚未安裝，請保留完整教材資料夾，或重新解壓縮離線包。'; return; }
    if (!showImages) { hint.textContent = '這題的圖片已收起；開啟「顯示圖片」即可查看。圖片題正式作答仍需搭配圖片。'; return; }
    hint.textContent = `${paths.length} 張作答圖片，依教材順序顯示。點圖片可放大；播放會繼續。`;
    paths.forEach((path, i) => {
      const figure = document.createElement('figure'), button = document.createElement('button'), image = document.createElement('img'), caption = document.createElement('figcaption'), error = document.createElement('p');
      button.type = 'button'; button.className = 'question-image-button'; button.ariaLabel = `放大作答圖片 ${i + 1}，共 ${paths.length} 張`; button.setAttribute('aria-haspopup', 'dialog');
      image.alt = `作答圖片 ${i + 1}，共 ${paths.length} 張`; image.loading = 'eager'; image.src = path;
      image.onerror = () => { button.disabled = true; error.textContent = `圖片 ${i + 1} 無法載入，請確認完整教材資料夾仍在。`; };
      caption.textContent = `圖片 ${i + 1}／${paths.length} · 點選放大`;
      error.className = 'hint image-load-error'; error.setAttribute('role', 'status');
      button.onclick = () => enlargeImage(path, i + 1, paths.length, button);
      button.append(image); figure.append(button, caption, error); host.append(figure);
    });
  }
  if ($('#question-images-toggle')) {
    $('#question-images-toggle').checked = showImages;
    $('#question-images-toggle').onchange = event => {
      showImages = event.target.checked;
      const status = $('#image-preference-status');
      try { localStorage.setItem('spreek.listening.images', String(showImages)); if (status) status.textContent = ''; }
      catch { if (status) status.textContent = '這次的圖片顯示設定無法保存，目前只留在此頁。'; }
      renderImages(queue[index]);
    };
  }
  if ($('#image-dialog')) {
    const dialog = $('#image-dialog');
    $('#image-dialog-close').onclick = () => closeImageDialog();
    dialog.addEventListener('cancel', event => { event.preventDefault(); closeImageDialog(); });
    dialog.addEventListener('click', event => { if (event.target === dialog) closeImageDialog(); });
    dialog.addEventListener('keydown', event => {
      if (event.key === 'Escape') { event.preventDefault(); closeImageDialog(); }
      else if (event.key === 'Tab') { event.preventDefault(); $('#image-dialog-close').focus({preventScroll: true}); }
    });
    document.addEventListener('focusin', event => { if (dialog.open && !dialog.contains(event.target)) $('#image-dialog-close').focus({preventScroll: true}); });
  }
  function stageStart(c, part) { return part === 0 ? c.start : part === 1 ? c.simpleStart : c.naturalStart; }
  // These are text boundaries only. Audio has stage timestamps, not sentence alignment.
  function splitLines(text) {
    return segments.splitSentences(text);
  }
  function renderTranscript(c) {
    const panel = $('#transcript-panel'), host = $('#transcript-content');
    if (!panel || !host) return;
    panel.hidden = !c;
    if (!c) return;
    const t = transcriptData[c.id];
    if (!t) { host.textContent = '這題的文字尚未安裝。'; return; }
    const currentTime = returnPoint ? returnPoint.seconds : pendingSeek === null ? a.currentTime : pendingSeek;
    const stage = clip && !returnPoint ? clip.stage === 'simple' ? 1 : clip.stage === 'natural' ? 2 : 0 : currentTime < c.simpleStart ? 0 : currentTime < c.naturalStart ? 1 : 2;
    if (transcriptId !== c.id) {
      transcriptId = c.id; transcriptStage = -1; host.replaceChildren();
      const texts = [t.officialRows.length ? t.officialRows.map(x => x.nl).join('\n') : t.prompt, t.simple, t.natural];
      const chinese = [t.officialRows.length ? t.officialRows.map(x => x.zh).join('\n') : t.promptZh, t.simpleZh, t.naturalZh];
      ['提問', '簡單版', '自然版'].forEach((title, i) => {
        const stageName = ['prompt', 'simple', 'natural'][i], section = document.createElement('section'), heading = document.createElement('h3'), label = document.createElement('span'), b = document.createElement('button'), zh = document.createElement('p');
        section.className = 'transcript-part'; section.dataset.part = String(i); label.textContent = title;
        b.type = 'button'; b.textContent = '重聽本段'; b.ariaLabel = '重聽' + title + '整段';
        b.onclick = () => replayFavorite({questionId: c.id, kind: 'expression', timing: 'stage', stage: stageName, offsetSeconds: 0, text: texts[i]}, {stageOnly: true});
        heading.append(label, b); section.append(heading);
        const q = window.SpreekLearning?.questions?.find(q => q.id === c.id);
        const lines = i === 1 && q?.minParts?.length ? q.minParts.flatMap(splitLines) : splitLines(texts[i]);
        for (const text of lines) {
          const line = document.createElement('div'), nl = document.createElement('p'), save = document.createElement('button');
          line.className = 'transcript-line'; nl.lang = 'nl'; nl.textContent = text;
          nl.dataset.favoriteText = 'true'; nl.dataset.questionId = c.id; nl.dataset.stage = stageName; nl.dataset.translation = chinese[i] || '';
          save.type = 'button'; save.textContent = '☆ 收藏'; save.ariaLabel = `收藏表達：${text}`;
          save.onclick = () => favorites?.expression({questionId: c.id, stage: stageName, text, translation: chinese[i] || ''});
          line.append(nl, save); section.append(line);
          const listen = document.createElement('button'), path = exactRecording(text, c.id, stageName);
          listen.type = 'button'; listen.textContent = path ? '▶ 只聽這一句' : '此句獨立音檔尚未備妥'; listen.disabled = !path;
          listen.ariaLabel = path ? `只重聽這一句：${text}` : `這句尚無獨立音檔：${text}`;
          listen.onclick = () => replayFavorite({questionId: c.id, kind: 'expression', timing: 'stage', stage: stageName, offsetSeconds: 0, text}, {exactOnly: true});
          line.append(listen);
          if (window.SpreekStudyItems) line.append(window.SpreekStudyItems.makeSaveButton({kind: 'sentence', text, translation: '', questionId: c.id, contextNl: texts[i], contextZh: chinese[i] || ''}));
        }
        zh.className = 'transcript-zh hint'; zh.textContent = chinese[i]; zh.hidden = !showChinese; section.append(zh);
        if (i === 0) { const note = document.createElement('p'); note.className = 'hint'; note.textContent = t.source; section.append(note); }
        host.append(section);
      });
      host.scrollTop = 0;
    }
    host.querySelectorAll('[data-part]').forEach(e => e.dataset.active = String(+e.dataset.part === stage));
    if (stage !== transcriptStage) { transcriptStage = stage; scrollTranscript(); }
  }
  if ($('#transcript-chinese')) {
    $('#transcript-chinese').checked = showChinese;
    $('#transcript-chinese').onchange = e => { showChinese = e.target.checked; document.querySelectorAll('.transcript-zh').forEach(p => p.hidden = !showChinese); try { localStorage.setItem('spreek.listening.chinese', String(showChinese)); } catch {} };
  }
  if ($('#transcript-panel')) $('#transcript-panel').ontoggle = scrollTranscript;
  function list() {
    $('#chapters').replaceChildren(...queue.map((c, i) => { const li = document.createElement('li'), b = document.createElement('button'); b.textContent = `${i + 1}. ${c.title}`; b.dataset.chapter = i; b.onclick = () => move(i); li.append(b); return li; }));
  }
  async function play() {
    wantsPlayback = true; playPending = true; const request = ++playRequest;
    try {
      const result = a.play(); show(); await result;
      if (request !== playRequest) { if (!wantsPlayback) a.pause(); return; }
      playPending = false;
      if (!wantsPlayback) { a.pause(); show(); return; }
      $('#message').textContent = ''; show();
      scheduleBoundary();
    } catch {
      if (request !== playRequest || !wantsPlayback) return;
      wantsPlayback = false; playPending = false;
      $('#message').textContent = '播放未能開始。請再按播放；也可下載 MP3 使用其他播放器。'; show();
    }
  }
  function pausePlayback() {
    clearBoundaryTimer(); wantsPlayback = false; playPending = false; playRequest++; a.pause(); show();
  }
  function seek(seconds) {
    if (clip) seconds = segments.clampClip(clip, seconds, sourceSeek.isReady() ? a.duration : undefined);
    sourceSeek.seek(seconds);
    show(); scheduleBoundary();
  }
  function beginAt(path, seconds, nextClip = null, shouldPlay = true) {
    closeImageDialog(false);
    pausePlayback();
    clip = nextClip;
    sourceSeek.activate(path);
    a.playbackRate = +$('#speed').value; seek(seconds); list(); if (shouldPlay) play(); else show();
  }
  function start() {
    returnPoint = null;
    const s = select($('#scope').value); queue = s.rows; index = 0; finished = false;
    if (queue.length) beginAt(s.path, queue[0].start);
  }
  function move(i) {
    if (!queue.length || clip) return;
    closeImageDialog(false);
    index = Math.max(0, Math.min(queue.length - 1, i)); finished = false; seek(queue[index].start); play();
  }
  function currentPlayback() {
    if (!queue.length || pendingSeek !== null || a.error || clip) return null;
    const seconds = a.currentTime;
    // Read the audio clock at the click, including a chapter boundary between timeupdate events.
    const chapter = queue.find(c => c.start <= seconds && seconds < c.end) || (seconds === queue.at(-1).end ? queue.at(-1) : null);
    return chapter ? {chapter, seconds} : null;
  }
  function replayFavorite(item, options = {}) {
    const target = window.SpreekListeningFavorites.resolvePlayback(item, book.chapters);
    if (!target.ok) { $('#favorite-status').textContent = target.reason; return; }
    const path = options.stageOnly ? '' : item.text ? exactRecording(item.text, item.questionId, item.stage) : '';
    if (item.kind === 'expression' && !options.stageOnly && !path) {
      $('#favorite-status').textContent = '這句獨立音檔尚未備妥；沒有開始播放。可另選「聽所在段（非逐句）」，不會把段落冒充逐句錄音。';
      const alternative = $('#favorite-stage-alternative');
      if (alternative) { alternative.hidden = false; alternative.onclick = () => replayFavorite(item, {stageOnly: true}); }
      return;
    }
    if ($('#favorite-stage-alternative')) $('#favorite-stage-alternative').hidden = true;
    const range = segments.replayRange(item, target.chapter, path);
    if (!range) { $('#favorite-status').textContent = '這筆收藏的片段範圍無法使用，原文字與筆記仍保留。'; return; }
    if (!clip && queue[index]) returnPoint = {queue: queue.slice(), index, questionId: queue[index].id, seconds: pendingSeek === null ? a.currentTime : pendingSeek, path: a.src, scope: $('#scope').value, speed: a.playbackRate, wasPlaying: !a.paused || playPending && wantsPlayback, finished};
    if (!returnPoint) { queue = book.chapters.slice(); index = target.index; $('#scope').value = 'all'; info(); }
    range.title = target.chapter.title; range.text = item.text || ''; range.questionId = item.questionId; range.loop = options.loop === true;
    finished = false;
    beginAt(range.path || book.path, range.start, range);
    $('#favorite-status').textContent = range.loop ? range.exact ? '只重複這一句的既有錄音。' : '只重複這個階段片段，非逐句對齊。' : range.exact ? '只重聽這句既有錄音，結尾停止；可在下方選擇重複此片段。' : '只重聽收藏所在階段，階段結尾停止，非逐句對齊。';
  }
  function returnToProgress() {
    if (!returnPoint) return;
    const saved = returnPoint; returnPoint = null; queue = saved.queue; index = saved.index; finished = saved.finished;
    $('#scope').value = saved.scope; $('#speed').value = String(saved.speed); info();
    beginAt(saved.path, saved.seconds, null, saved.wasPlaying); view('room');
    $('#message').textContent = '已回到剛才的題目、進度、速度與播放狀態。';
  }
  favorites = window.SpreekListeningFavorites?.create({book, getPlayback: currentPlayback, replay: replayFavorite});
  $('#start').onclick = start; $('#scope').onchange = () => { closeImageDialog(false); info(); }; $('#prev').onclick = () => move(index - 1); $('#next').onclick = () => move(index + 1);
  $('#toggle').onclick = () => { if (!queue.length) { start(); return; } if (playPending && wantsPlayback || !a.paused) { pausePlayback(); return; } if (finished) { finished = false; seek(clip ? clip.start : queue[index].start); } play(); };
  $('#stop').onclick = () => { pausePlayback(); clip = null; returnPoint = null; queue = []; sourceSeek.cancel(); finished = false; $('#current').textContent = '這一輪已停止'; $('#position').textContent = '準備開始'; $('#phase').textContent = '按全部播放，從選定範圍開始。'; $('#chapters').replaceChildren(); renderTranscript(null); renderImages(null); favorites?.updateAvailability(); show(); };
  $('#progress').oninput = () => { if (queue[index]) seek(playbackRange().start + Number($('#progress').value)); };
  $('#speed').onchange = () => { a.playbackRate = +$('#speed').value; show(); scheduleBoundary(); };
  a.addEventListener('loadedmetadata', () => { if (!sourceSeek.isReady()) return; show(); scheduleBoundary(); });
  a.addEventListener('timeupdate', () => {
    const c = queue[index]; if (!c || pendingSeek !== null || !sourceSeek.isReady()) return;
    if (clip) { checkClipBoundary(); show(); scheduleBoundary(); return; }
    if (!a.paused && !finished && a.currentTime >= c.end - .025) {
      if (index + 1 < queue.length) { index++; if (Math.abs(a.currentTime - queue[index].start) > .3) seek(queue[index].start); }
      else { finished = true; pausePlayback(); a.currentTime = Math.min(c.end, a.duration || c.end); }
    }
    show();
  });
  for (const e of ['play', 'pause']) a.addEventListener(e, () => { show(); scheduleBoundary(); });
  a.addEventListener('ended', () => { if (!sourceSeek.isReady() || pendingSeek !== null || !a.ended) return; if (clip?.loop) { finished = false; seek(clip.start); play(); return; } clearBoundaryTimer(); wantsPlayback = false; playPending = false; playRequest++; if (queue.length) { finished = true; show(); } });
  a.addEventListener('error', () => { if (!a.error || !sourceSeek.ownsSource()) return; wantsPlayback = false; playPending = false; playRequest++; sourceSeek.cancel(); favorites?.updateAvailability(); $('#message').textContent = '音軌無法載入，請確認完整教材資料夾仍在，或重新解壓縮離線包。'; show(); });
  if ('mediaSession' in navigator) for (const [name, fn] of Object.entries({play: () => { if (a.paused && !playPending) $('#toggle').onclick(); }, pause: pausePlayback, nexttrack: () => move(index + 1), previoustrack: () => move(index - 1), seekto: e => { if (Number.isFinite(e.seekTime)) { seek(e.seekTime); if (!clip) { const i = queue.findIndex(c => c.start <= e.seekTime && e.seekTime < c.end); if (i >= 0) index = i; } show(); } }})) try { navigator.mediaSession.setActionHandler(name, fn); } catch {}
  if ($('#mini-toggle')) $('#mini-toggle').onclick = () => $('#toggle').onclick();
  if ($('#mini-stop')) $('#mini-stop').onclick = () => $('#stop').onclick();
  if ($('#clip-loop')) $('#clip-loop').onchange = e => { if (clip) { clip.loop = e.target.checked; $('#favorite-status').textContent = clip.loop ? clip.exact ? '已開啟：只重複這一句。' : '已開啟：只重複這個片段。' : '已關閉重複：播一次，結尾停止。'; scheduleBoundary(); show(); } };
  if ($('#resume-continuous')) $('#resume-continuous').onclick = () => { const c = book.chapters.find(c => c.id === clip?.questionId); if (!c) return; returnPoint = null; queue = book.chapters.slice(); index = queue.findIndex(row => row.id === c.id); $('#scope').value = 'all'; info(); finished = false; beginAt(book.path, c.start); view('room'); };
  if ($('#return-progress')) $('#return-progress').onclick = returnToProgress;
  if ($('#quick-favorite-filter')) $('#quick-favorite-filter').onchange = () => { quickKey = ''; renderQuickFavorites(); };
  if ($('#quick-all-favorites')) $('#quick-all-favorites').onclick = () => view('favorites');
  if ($('#room-tab')) $('#room-tab').onclick = () => view('room');
  if ($('#favorites-tab')) $('#favorites-tab').onclick = () => view('favorites');
  if ($('#favorite-page-prev')) $('#favorite-page-prev').onclick = () => { favoritePage--; paginateFavorites(); };
  if ($('#favorite-page-next')) $('#favorite-page-next').onclick = () => { favoritePage++; paginateFavorites(); };
  const originalFilter = $('#favorite-filter')?.onchange;
  if ($('#favorite-filter')) $('#favorite-filter').onchange = e => { favoritePage = 0; originalFilter?.(e); paginateFavorites(); };
  if (typeof MutationObserver === 'function' && $('#favorite-list')) new MutationObserver(() => { paginateFavorites(); renderQuickFavorites(); }).observe($('#favorite-list'), {childList: true});
  window.SpreekStudyItems?.getStore?.().subscribe?.(() => { quickKey = ''; renderQuickFavorites(); });
  if (typeof location !== 'undefined') view(location.hash === '#favorites' ? 'favorites' : 'room', false);
  if (typeof window.addEventListener === 'function') window.addEventListener('hashchange', () => view(location.hash === '#favorites' ? 'favorites' : 'room', false));
  info(); favorites?.updateAvailability(); renderImages(null);
})();
