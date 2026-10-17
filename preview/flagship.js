if(window.SpreekFlagshipData?.lessons?.length===0){document.querySelector('main').innerHTML='<header><a href="index.html#home">← 回練習室</a></header><h1>兩題完整預覽</h1><p>開口精練的換題課程收錄於完整包。</p>';}else{(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else { root.SpreekFlagship = api; if (root.SpreekFlagshipData) api.init(root.SpreekFlagshipData); }
})(typeof globalThis === 'object' ? globalThis : this, function () {
  'use strict';
  const PROGRESS_KEY = 'spreek.flagship.progress.web.v1', DB_NAME = 'spreek-flagship-recordings-v1';
  const phases = ['first', 'retry', 'transfer'];
  const validDate = v => typeof v === 'string' && v.length <= 40 && Number.isFinite(Date.parse(v));
  const uid = () => typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `take-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  function blank() { return {step:0, hint:'', helpSeen:false, answerSeen:false, promptSeen:false, transferHintSeen:false, transferAnswerSeen:false, transferPromptSeen:false, attempts:[], coverage:[], dueAtISO:null, completedAtISO:null, retestStartedAtISO:null, retestExcludedTakeIds:[]}; }
  function normalizeAttempt(a) {
    if (!a || typeof a !== 'object' || typeof a.takeId !== 'string' || !a.takeId || a.takeId.length > 200 || typeof a.questionId !== 'string' || !a.questionId || a.questionId.length > 200 || !phases.includes(a.phase) || !validDate(a.createdAtISO) || !Number.isFinite(a.seconds) || a.seconds < 1 || a.seconds > 181) return null;
    if (!['usedHint','answerSeen','promptSeen'].every(key => typeof a[key] === 'boolean')) return null;
    return {takeId:a.takeId, questionId:a.questionId, phase:a.phase, createdAtISO:new Date(a.createdAtISO).toISOString(), seconds:a.seconds, usedHint:a.usedHint, answerSeen:a.answerSeen, promptSeen:a.promptSeen};
  }
  function normalizeRow(value) {
    const row = blank(); if (!value || typeof value !== 'object') return row;
    row.step = Number.isInteger(value.step) ? Math.max(0, Math.min(4, value.step)) : 0;
    row.hint = ['listen','word','order'].includes(value.hint) ? value.hint : '';
    for (const key of ['helpSeen','answerSeen','promptSeen','transferHintSeen','transferAnswerSeen','transferPromptSeen']) row[key] = value[key] === true;
    for (const key of ['dueAtISO','completedAtISO','retestStartedAtISO']) row[key] = validDate(value[key]) ? new Date(value[key]).toISOString() : null;
    row.coverage = Array.isArray(value.coverage) ? value.coverage.slice(0,20).map(x => x === true) : [];
    row.retestExcludedTakeIds = Array.isArray(value.retestExcludedTakeIds) ? value.retestExcludedTakeIds.filter(x=>typeof x==='string'&&x.length<=200).slice(0,1000) : [];
    const ids = new Set();
    row.attempts = (Array.isArray(value.attempts) ? value.attempts : []).map(normalizeAttempt).filter(a => a && !ids.has(a.takeId) && ids.add(a.takeId)).slice(-1000);
    return row;
  }
  function normalizeProgress(value, lessons) {
    if (!value || value.schemaVersion !== 1 || !value.lessons || typeof value.lessons !== 'object' || Array.isArray(value.lessons)) throw new Error('先前的開口精練進度無法讀取；原錄音不會被刪除。');
    const records = {};
    for (const lesson of lessons) if (Object.hasOwn(value.lessons, lesson.id)) records[lesson.id] = normalizeRow(value.lessons[lesson.id]);
    return {schemaVersion:1, activeLessonId:lessons.some(l=>l.id===value.activeLessonId) ? value.activeLessonId : '', lessons:records};
  }
  function recorded(row, lesson, phase, available) {
    const qid = phase === 'transfer' ? lesson.transferQuestionId : lesson.questionId;
    return row.attempts.filter(a => a.phase === phase && a.questionId === qid && available.has(a.takeId) && (phase !== 'transfer' || !row.retestStartedAtISO || Date.parse(a.createdAtISO) >= Date.parse(row.retestStartedAtISO) && !(row.retestExcludedTakeIds || []).includes(a.takeId))).sort((a,b)=>Date.parse(a.createdAtISO)-Date.parse(b.createdAtISO)||a.takeId.localeCompare(b.takeId));
  }
  function canFinish(row, lesson, available) {
    return phases.every(phase => recorded(row,lesson,phase,available).length > 0) && row.coverage.length === lesson.transferChecks.length && row.coverage.every(x => x === true);
  }
  function beginRetest(row, now = new Date().toISOString()) {
    if (!validDate(now)) throw new Error('Invalid retest date');
    return {...row, step:3, transferHintSeen:false, transferAnswerSeen:false, transferPromptSeen:false, coverage:[], completedAtISO:null, dueAtISO:null, retestStartedAtISO:now, retestExcludedTakeIds:row.attempts.filter(a=>a.phase==='transfer').map(a=>a.takeId)};
  }
  function snapshot(row, phase) {
    return {usedHint:phase === 'transfer' ? row.transferHintSeen : row.helpSeen || !!row.hint || row.answerSeen, answerSeen:phase === 'transfer' ? row.transferAnswerSeen : row.answerSeen, promptSeen:phase === 'transfer' ? row.transferPromptSeen : row.promptSeen};
  }
  function validTake(take, lessons) {
    const attempt = normalizeAttempt(take), lesson = lessons.find(l => l.id === take?.lessonId);
    return !!(attempt && lesson && take.id === attempt.takeId && (attempt.phase === 'transfer' ? lesson.transferQuestionId : lesson.questionId) === attempt.questionId && take.blob instanceof Blob && take.blob.size > 0 && take.blob.size <= 12000000);
  }
  function finish(row, lesson, available, now = new Date().toISOString()) {
    if (!validDate(now) || !canFinish(row,lesson,available)) return null;
    return {...row, step:4, completedAtISO:now, dueAtISO:new Date(Date.parse(now)+24*3600000).toISOString()};
  }
  function init(data) {
    const $ = s => document.querySelector(s), lessons = data.lessons, takes = new Map();
    const settingsKey = 'duo-a2-flagship-settings-v1' + (new URLSearchParams(location.search).has('qa') ? '-qa' : '');
    let settings = {blindPractice:false,chinese:true}, progress = {schemaVersion:1,activeLessonId:'',lessons:{}}, progressBlocked = false, current = null, recorder = null, pending = false, saving = false, requestToken = 0, started = 0, ticker = null, autoStop = null, recordContext = null, discard = false, objectURLs = [], db = null, dbFailed = false, takesLoaded = false;
    const study=window.SpreekStudyItems,studySources=study?study.makeSources(data):[];
    if(study)for(const lesson of lessons){const q=data.questions[lesson.questionId];for(const term of [...lesson.knownWords.map(w=>({...w,kind:'word'})),...lesson.expressions.map(e=>({...e,kind:'sentence'}))]){const simple=q.minimal.includes(term.nl)&&!q.answer.includes(term.nl);studySources.push({kind:term.kind,text:term.nl,translation:term.zh||'',contextNl:simple?q.minimal:q.answer,contextZh:simple?q.minimalZh:q.translation,questionId:q.id,audio:term.audio||q.audio[simple?'simple':'natural'],audioLabel:term.audio?'播放這段既有錄音':term.kind==='word'?'播放整段上下文（非單字專屬錄音）':'播放整段上下文（非逐句對齊錄音）'});}}
    function decorateStudy(host,q){if(!study)return;study.decorate(host,{sources:studySources,questionId:q.id});host.querySelectorAll('.study-save-tools button').forEach(b=>b.dataset.lock='true');}
    const busy = () => pending || saving || recorder?.state === 'recording';
    const status = message => { $('#record-status').textContent = message; const local = $('#capture-feedback'); if (local) local.textContent = message; };
    const notice = message => { $('#storage-status').hidden = !message; $('#storage-status').textContent = message; };
    const row = () => progress.lessons[current.id] ||= blank();
    const available = durable => new Set([...takes.values()].filter(t => !durable || !t.unsaved).map(t=>t.id));
    const has = phase => current && recorded(row(),current,phase,available(false)).length > 0;
    function persist() {
      try { if (progressBlocked) throw new Error(); localStorage.setItem(PROGRESS_KEY, JSON.stringify(progress)); }
      catch { notice('本輪進度無法寫入瀏覽器，目前只留在此頁。錄音若顯示已保存，仍在本機錄音庫；請下載重要錄音，換頁或關頁可能遺失這次進度。'); }
    }
    try { const raw = localStorage.getItem(PROGRESS_KEY); if (raw) progress = normalizeProgress(JSON.parse(raw),lessons); }
    catch { progressBlocked = true; notice('先前的開口精練進度無法讀取，原資料未覆寫。錄音庫會另外載入；本次進度僅留在此頁，請下載錄音備份。'); }
    try { const saved = JSON.parse(localStorage.getItem(settingsKey) || '{}'); if (saved && typeof saved === 'object' && !Array.isArray(saved)) settings = {...saved, blindPractice:saved.blindPractice === true, chinese:saved.chinese !== false}; } catch {}
    function saveSettings() { try { const saved = JSON.parse(localStorage.getItem(settingsKey) || '{}'); if (!saved || typeof saved !== 'object' || Array.isArray(saved)) throw new Error(); localStorage.setItem(settingsKey,JSON.stringify({...saved,blindPractice:settings.blindPractice,chinese:settings.chinese})); } catch { notice('這次顯示設定無法保存，重新開頁後可能恢復原設定。'); } }
    const el = (tag,text,cls) => { const n=document.createElement(tag); if(text !== undefined)n.textContent=text; if(cls)n.className=cls; return n; };
    function button(text, action, disabled=false, cls='') { const b=el('button',text,cls); b.type='button'; b.disabled=disabled; b.dataset.lock='true'; b.onclick=()=>{ if(!busy())action(); }; return b; }
    const card = title => { const n=el('section',undefined,'card'); if(title)n.append(el('h2',title)); return n; };
    const pauseAll = () => document.querySelectorAll('audio').forEach(a=>a.pause());
    function releaseURLs() { objectURLs.forEach(URL.revokeObjectURL); objectURLs=[]; }
    function audio(src,label) { const n=el('audio'); n.controls=true; n.preload='none'; n.src=src; n.ariaLabel=label; n.onerror=()=>status('音檔未能載入。請確認完整教材資料夾仍在，或重新解壓縮離線包。'); return n; }
    function syncControls() {
      const locked=busy();
      document.querySelectorAll('[data-lock]').forEach(n=>{ if(locked){ if(!n.disabled)n.dataset.wasEnabled='true';n.disabled=true; }else if(n.dataset.wasEnabled){n.disabled=false;delete n.dataset.wasEnabled;} });
      document.querySelectorAll('audio').forEach(a=>a.controls=!locked);
      for(const id of ['back-library','previous-step','blind-mode','chinese-mode'])$('#'+id).disabled=locked || id==='previous-step' && (!current || row().step===0);
      document.querySelectorAll('header a').forEach(a=>a.setAttribute('aria-disabled',String(locked)));
      const main=$('#capture-record'),cancel=$('#capture-cancel');
      if(main){main.disabled=pending||saving||!takesLoaded;main.textContent=!takesLoaded?'正在載入錄音庫…':pending?'準備麥克風…':saving?'正在保存錄音…':recorder?.state==='recording'?'完成錄音 · '+Math.floor((performance.now()-started)/1000)+' 秒':'錄下自己的回答';}
      if(cancel){cancel.hidden=!(pending||recorder?.state==='recording');cancel.disabled=saving;}
      $('#record-panel')?.classList.toggle('recording',!!recorder&&recorder.state==='recording');
    }
    function kindName(id){return data.kinds.find(k=>k.id===id)?.title || '原創精練';}
    function library() {
      if(busy())return;
      pauseAll();releaseURLs();$('#library-view').hidden=false;$('#session-view').hidden=true;
      $('#blind-mode').checked=settings.blindPractice;$('#chinese-mode').checked=settings.chinese;
      $('#review-status').textContent='教學建議尚未經真人荷語教師全面審訂。示範不是唯一答案，也不是官方評分。';
      const host=$('#lesson-list');host.replaceChildren();
      const sorted=lessons.slice().sort((a,b)=>Number(Date.parse(progress.lessons[b.id]?.dueAtISO)<=Date.now())-Number(Date.parse(progress.lessons[a.id]?.dueAtISO)<=Date.now())||a.id.localeCompare(b.id));
      for(const lesson of sorted){
        const record=progress.lessons[lesson.id]||blank(),due=record.dueAtISO&&Date.parse(record.dueAtISO)<=Date.now(),complete=record.completedAtISO&&canFinish(record,lesson,available(true));
        const b=button('',()=>open(lesson.id),false,'lesson-button'+(due?' due':''));b.dataset.lock='true';
        b.append(el('span',`${String(lessons.indexOf(lesson)+1).padStart(2,'0')} · ${kindName(lesson.kind)}`,'tag'),el('strong',settings.blindPractice?'先聽這一題':lesson.title));
        b.append(el('span',!takesLoaded?'正在核對本機錄音…':complete?(due?'今天到期 · 收起示範重測':'本輪已核對 · 24 小時後重測'):record.completedAtISO?'進度曾完成，錄音證據目前不可用':record.attempts.length?`從第 ${record.step+1} 步接續 · ${record.attempts.length} 段作答紀錄`:'先自己答，再開提示'));
        host.append(b);
      }
      syncControls();
    }
    function setRoute(id) { const next=location.pathname+location.search+(id?'#'+encodeURIComponent(id):'');history.replaceState(null,'',next); }
    function open(id) { if(busy())return;const lesson=lessons.find(l=>l.id===id);if(!lesson)return;current=lesson;progress.activeLessonId=id;persist();setRoute(id);renderSession(true); }
    function move(step) { if(busy())return;pauseAll();row().step=Math.max(0,Math.min(4,step));if(row().step===1)row().helpSeen=true;persist();renderSession(true); }
    function mark(key) { if(!busy()&&!row()[key]){row()[key]=true;persist();} }
    function prompt(q,transfer=false) {
      const n=card('先聽提問');n.append(el('p','圖片題請保留全部圖片。先聽、先說，文字需要時才展開。','muted'),audio(q.audio.prompt,'播放提問'));
      if(q.images.length){const images=el('div',undefined,'question-images');q.images.forEach((src,i)=>{const f=el('figure'),image=el('img');image.src=src;image.alt=`作答圖片 ${i+1}／${q.images.length}`;image.loading='eager';f.append(image,el('figcaption',`圖片 ${i+1}／${q.images.length}`));images.append(f);});n.append(images);}
      const d=el('details'),s=el('summary','需要時才看題幹');d.append(s,el('p',q.prompt,'nl'));d.ontoggle=()=>{if(d.open)mark(transfer?'transferPromptSeen':'promptSeen');};n.append(d);return n;
    }
    function answer(q) {
      const n=el('div');
      for(const [stage,title,text,zh]of[['simple','簡單版',q.minimal,q.minimalZh],['natural','自然版',q.answer,q.translation]]){const part=el('div',undefined,'answer-block');part.append(el('h3',title),el('p',text,'nl'));if(settings.chinese)part.append(el('p',zh,'muted'));part.append(audio(q.audio[stage],title+'示範'));n.append(part);}decorateStudy(n,q);
      n.append(el('p','範例不是唯一答案。圖片題換說仍須保留可見動作與題目要求。','muted'));return n;
    }
    function answerDisclosure(q,transfer=false) {
      const d=el('details',undefined,'card');d.append(el('summary',transfer?'已回答，再看這題示範':'需要時才看雙版本示範'));
      // Build answer controls only on deliberate disclosure, then record exposure before playback.
      d.ontoggle=()=>{if(d.open){if(busy()){d.open=false;return;}mark(transfer?'transferAnswerSeen':'answerSeen');if(d.children.length===1)d.append(answer(q));}};return d;
    }
    function describeAttempt(attempt) {
      return (attempt.usedHint||attempt.answerSeen?'看過提示或示範後作答':'未看提示或示範作答')+(attempt.promptSeen?' · 曾看題幹':' · 先聽再答');
    }
    function takeView(attempt,title) {
      const take=takes.get(attempt.takeId),n=el('div',undefined,'take');if(!take)return n;
      n.append(el('h3',title),el('p',new Date(attempt.createdAtISO).toLocaleString('zh-TW')+` · ${attempt.seconds.toFixed(1)} 秒 · `+describeAttempt(attempt)));
      n.append(el('p',take.unsaved?'未保存於瀏覽器；只留此頁，請立即下載。':'已保存在此瀏覽器的本機錄音庫。',take.unsaved?'storage-only':'muted'));
      const url=URL.createObjectURL(take.blob);objectURLs.push(url);n.append(audio(url,title));
      const link=el('a','下載這段錄音');link.href=url;link.download=`Spreek-${take.questionId}-${take.phase}-${take.id}.${take.blob.type.includes('mp4')?'m4a':take.blob.type.includes('ogg')?'ogg':'webm'}`;
      const meta=el('a','下載這段的作答紀錄 JSON'),blob=new Blob([JSON.stringify({schemaVersion:1,kind:'spreek-flagship-attempt',lessonId:take.lessonId,...normalizeAttempt(take)},null,2)],{type:'application/json'}),metadataURL=URL.createObjectURL(blob);objectURLs.push(metadataURL);meta.href=metadataURL;meta.download=`Spreek-${take.id}-metadata.json`;n.append(link,meta);return n;
    }
    function phaseTakes(phase,title) {
      const n=card(title),found=recorded(row(),current,phase,available(false));
      if(!found.length)n.append(el('p',takesLoaded?'尚無可回聽錄音。':'正在核對本機錄音…','muted'));
      else n.append(takeView(found.at(-1),phase==='first'?'首次回答':phase==='retry'?'最新重答':'最新換情境回答'));
      return n;
    }
    function comparison() {
      const n=card('聽自己的前後差異');
      for(const [phase,title]of[['first','首次回答'],['retry','最新重答']]){const all=recorded(row(),current,phase,available(false)),attempt=phase==='first'?all[0]:all.at(-1);n.append(attempt?takeView(attempt,title):el('p',title+'：尚無可回聽錄音。','muted'));}
      n.append(el('p','先核對一件事：這次有沒有把題目要求說完整？這裡不把時長或跟讀換算成能力。','muted'));return n;
    }
    function recordPanel(q,phase) {
      const n=card(),b=el('button','錄下自己的回答','primary record-button');b.id='capture-record';n.id='record-panel';
      b.type='button';b.onclick=()=>record(q,phase);const cancel=el('button','取消準備／放棄這段');cancel.id='capture-cancel';cancel.type='button';cancel.hidden=true;cancel.onclick=cancelCapture;
      const local=el('p','按下後才會要求麥克風；至少錄 1 秒，最長 180 秒。','muted');local.id='capture-feedback';const controls=el('div',undefined,'row');controls.append(b,cancel);n.append(controls,local,el('p','只保留真實麥克風錄音。開始錄音會停止其他聲音，錄音預設不會上傳。','muted'));
      if(has(phase))n.append(el('p','✓ 這一步已有可回聽錄音。','muted'));return n;
    }
    function next(text,step,enabled=true) { const b=button(text,()=>move(step),!enabled,'primary');b.dataset.lock='true';b.dataset.step=String(step);return b; }
    function favoriteExpression(expression,q) {
      const n=el('div',undefined,'expression');n.append(el('p',expression.nl,'nl'));if(settings.chinese)n.append(el('p',expression.zh,'muted'));if(expression.audio)n.append(audio(expression.audio,'表達示範'));
      const b=button('☆ 收藏這句表達',()=>{
        const stage=q.minimal.includes(expression.nl)&&!q.answer.includes(expression.nl)?'simple':'natural',chapter=data.book.chapters.find(c=>c.id===q.id);
        try{const result=window.SpreekListeningFavorites.storeExpression({chapter,questionId:q.id,stage,text:expression.nl,translation:expression.zh});
          feedback.textContent=result.saved?(result.duplicate?'這句已在聽題收藏中。':'已存入聽題收藏；重聽從本段開頭開始，沒有逐句時間對齊。'):'瀏覽器未能保存；請下載這句的收藏 JSON，再手動匯入。';
          if(!result.saved){const url=URL.createObjectURL(new Blob([JSON.stringify(window.SpreekListeningFavorites.envelope([result.item]),null,2)],{type:'application/json'}));objectURLs.push(url);const a=el('a','下載這句收藏 JSON');a.href=url;a.download='Spreek-expression-favorite.json';feedback.replaceChildren(el('span',feedback.textContent+' '),a);}
        }catch{feedback.textContent='這句目前無法加入收藏，請先保留文字。';}
      });b.dataset.lock='true';const feedback=el('p','','muted');feedback.setAttribute('role','status');n.append(b,feedback);return n;
    }
    function help() {
      const n=el('div');n.append(el('p','先選一個卡點。看過的提示與示範會留在作答紀錄，不會把提示後重答算成首次獨立回答。'));
      const choices=el('div',undefined,'row hint-choices');
      for(const [key,title]of[['listen','題目沒聽懂'],['word','字想不到'],['order','不會組句']]){const b=button(title,()=>{row().hint=key;row().helpSeen=true;persist();renderSession();});b.setAttribute('aria-pressed',String(row().hint===key));b.dataset.lock='true';choices.append(b);}n.append(choices);
      if(row().hint==='listen'){const c=card('抓住題目的要求');c.append(el('p',current.listenHint));for(const check of current.checks)c.append(el('p','• '+check));n.append(c);}
      if(row().hint==='word'){const c=card('會這些詞，就可以這樣組');for(const word of current.knownWords){const item=el('div'),label=el('span',word.nl+' · '+word.zh,'known-word');item.append(label);const source=studySources.find(s=>s.kind==='word'&&s.text===word.nl&&s.questionId===current.questionId);if(source)item.append(study.makeSaveButton(source));c.append(item);}const r=card('難字不會，保留意思換說');for(const rescue of current.rescue)r.append(el('h3',rescue.difficult+' → '+rescue.simple),el('p',rescue.why));n.append(c,r);}
      if(row().hint==='order')for(const grammar of current.grammar){const c=card('這一句怎麼組');c.append(el('p',grammar.quote,'nl'),el('p',grammar.explanation));n.append(c);}
      const q=data.questions[current.questionId];n.append(answerDisclosure(q));const e=card('想留下的表達');for(const expression of current.expressions)e.append(favoriteExpression(expression,q));n.append(e,next('收起提示，重新說一次',2));return n;
    }
    function renderSession(focus=false) {
      if(!current)return;pauseAll();releaseURLs();$('#library-view').hidden=true;$('#session-view').hidden=false;
      const record=row(),step=record.step,host=$('#session-content'),q=data.questions[current.questionId],transfer=data.questions[current.transferQuestionId];
      $('#step-count').textContent=`${settings.blindPractice?'原創精練':current.title} · 第 ${step+1}／5 步`;
      $('#step-title').textContent=['先試一次','只救一個卡點','蓋稿再說','換情境，自己回答','本輪練習紀錄'][step];$('#step-indicator').replaceChildren(...Array.from({length:5},(_,i)=>el('span','',i<=step?'active':'')));host.replaceChildren();
      if(step===0){host.append(prompt(q),recordPanel(q,'first'),phaseTakes('first','這次的首次作答'),next('我已錄好，找出卡點',1,has('first')));if(!has('first'))host.append(button('先看教學（不列為已作答）',()=>move(1)),el('p','麥克風暫時不能用也能預覽；完成紀錄仍需要真實錄音。','preview-note'));}
      if(step===1)host.append(help());
      if(step===2){host.append(el('p','示範與提示已收起。用自己的話說，不需要逐字背答案。'),prompt(q),recordPanel(q,'retry'),comparison(),next('換一個新情境',3,has('retry')));if(!has('retry'))host.append(button('先看新情境（不記為完成）',()=>move(3)));}
      if(step===3){
        host.append(el('p',record.retestStartedAtISO?'這一輪重測必須新增一段換情境錄音；上次的錄音不會通過這次門檻。':'另一道原創題，要求可能不同。先聽、先錄，參考答案保持收起。'),prompt(transfer,true),recordPanel(transfer,'transfer'),phaseTakes('transfer','換情境的回答'));
        if(has('transfer')){
          const checks=card(current.transferGoal);current.transferChecks.forEach((text,i)=>{const label=el('label',undefined,'self-check'),input=el('input');input.type='checkbox';input.checked=record.coverage[i]===true;input.dataset.lock='true';input.onchange=()=>{if(busy())return;record.coverage=current.transferChecks.map((_,j)=>i===j?input.checked:record.coverage[j]===true);persist();renderSession();};label.append(input,el('span',text));checks.append(label);});checks.append(el('p','逐項聽自己的錄音後自評；這不是 AI 或官方評分。','muted'));host.append(checks);
          const hints=el('details',undefined,'card');hints.append(el('summary','作答後，再核對這題的要求'));for(const hint of current.transferHints)hints.append(el('p',hint));hints.ontoggle=()=>{if(hints.open)mark('transferHintSeen');};host.append(hints,answerDisclosure(transfer,true));
        }
        const finishButton=button('錄音已留存，完成本輪核對',()=>{const finished=finish(row(),current,available(true));if(finished){progress.lessons[current.id]=finished;persist();renderSession(true);}},!canFinish(record,current,available(true)),'primary');finishButton.dataset.lock='true';host.append(finishButton);
        if(!has('first')||!has('retry'))host.append(el('p','尚缺首次或重答錄音，這次預覽不標成已完成。回上一個步驟可補錄。','notice'));
        if([...takes.values()].some(t=>t.lessonId===current.id&&t.unsaved))host.append(el('p','有錄音尚未保存於瀏覽器。仍可回聽與下載，但完成門檻需要三個階段都有已保存的錄音。','notice'));
      }
      if(step===4){const complete=canFinish(record,current,available(true)),c=card(complete?'本輪有留下回答':'完成證據目前未確認');c.append(el('p',complete?'不是及格判定。24 小時後，收起示範再回答換情境這題。':'部分錄音目前不可回聽。進度保留，但不把缺檔的紀錄當成可驗證完成。'));if(record.dueAtISO)c.append(el('p',(Date.parse(record.dueAtISO)<=Date.now()?'已到重測時間：':'下次重測：')+new Date(record.dueAtISO).toLocaleString('zh-TW'),'muted'));host.append(c,comparison(),phaseTakes('transfer','換情境的作答證據'));const b=button('開始一次無示範重測',()=>{progress.lessons[current.id]=beginRetest(row());persist();renderSession(true);},false,'primary');b.dataset.lock='true';host.append(b);const link=el('a','到連續聽題，整理我的收藏');link.href='listening.html#favorites';const p=el('p');p.append(link);host.append(p);}
      host.append(el('p','錄音只記錄自己的作答與提示使用情況，沒有自動辨識、雲端上傳或官方分數。','muted'));decorateStudy(host,step===3?transfer:q);syncControls();if(focus)$('#step-title').focus();
    }
    function saveTake(take) {
      if(!db)return Promise.reject(new Error('Recording database unavailable'));
      return new Promise((resolve,reject)=>{const tx=db.transaction('takes','readwrite');tx.objectStore('takes').put(take);tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error);});
    }
    function clearTimers(){clearInterval(ticker);clearTimeout(autoStop);ticker=null;autoStop=null;}
    function cancelCapture(){
      if(pending){requestToken++;pending=false;recordContext=null;status('已取消準備，尚未錄音。');syncControls();return;}
      if(recorder?.state==='recording'){discard=true;saving=true;recorder.stop();clearTimers();status('這段錄音已放棄，原有錄音仍保留。');syncControls();}
    }
    function stop(){if(recorder?.state==='recording'){saving=true;recorder.stop();clearTimers();status('正在保存這段錄音…');syncControls();}}
    async function record(q,phase){
      if(recorder?.state==='recording'){stop();return;}if(busy()||!current)return;
      if(!navigator.mediaDevices?.getUserMedia||!window.MediaRecorder){status('這個瀏覽器不能錄音。可在支援麥克風的 HTTPS／localhost 瀏覽器，或 iPhone App 練習；教學預覽不會算成已作答。');return;}
      pauseAll();const token=++requestToken,lesson=current,flags=snapshot(row(),phase);pending=true;discard=false;syncControls();status('等待允許麥克風；可取消準備，不會自動上傳。');let stream;
      try{
        stream=await navigator.mediaDevices.getUserMedia({audio:true});if(token!==requestToken){stream.getTracks().forEach(t=>t.stop());return;}
        const mime=['audio/mp4','audio/webm;codecs=opus','audio/webm'].find(type=>MediaRecorder.isTypeSupported?.(type)),r=new MediaRecorder(stream,mime?{mimeType:mime}:{}),chunks=[];
        recorder=r;pending=false;started=performance.now();recordContext={lessonId:lesson.id,questionId:q.id,phase,createdAtISO:new Date().toISOString(),...flags};
        r.ondataavailable=e=>{if(e.data.size)chunks.push(e.data);};
        r.onerror=()=>{discard=true;stream.getTracks().forEach(t=>t.stop());clearTimers();recorder=null;saving=false;recordContext=null;status('錄音未完成，請再試。原有錄音仍保留。');syncControls();};
        r.onstop=async()=>{
          stream.getTracks().forEach(t=>t.stop());clearTimers();const seconds=(performance.now()-started)/1000,context=recordContext;recorder=null;recordContext=null;
          if(discard||!context){discard=false;saving=false;status('這段錄音未保留；原有錄音仍保留。');syncControls();return;}
          if(seconds<1||seconds>181){saving=false;status(seconds<1?'錄音不到 1 秒，未保留。請完整說完再停止。':'錄音超過時間上限，未保留。請分成 180 秒內的一輪。');syncControls();return;}
          const blob=new Blob(chunks,{type:r.mimeType||'audio/webm'}),id=uid(),take={id,takeId:id,...context,seconds,blob};
          if(!validTake(take,lessons)){saving=false;status('錄音為空或太大，未保存。請錄較短的一輪。');syncControls();return;}
          saving=true;syncControls();
          try{await saveTake(take);takes.set(id,take);status('這段回答已保存在此瀏覽器；可回聽、下載與核對。');}
          catch{take.unsaved=true;takes.set(id,take);status('瀏覽器未能保存錄音；目前僅留此頁，請立即下載，重整後會消失。');}
          const target=progress.lessons[context.lessonId] ||= blank();target.attempts.push(normalizeAttempt(take));persist();saving=false;
          if(current?.id===context.lessonId)renderSession();else library();
        };
        r.start();status('正在錄下自己的回答，說完按「完成錄音」。');ticker=setInterval(()=>syncControls(),500);autoStop=setTimeout(stop,180000);syncControls();
      }catch{stream?.getTracks().forEach(t=>t.stop());if(token===requestToken){pending=false;recorder=null;recordContext=null;status('麥克風未開啟。請檢查網站權限，或先預覽教學；尚未記為已作答。');syncControls();}}
    }
    function loadTakes(){
      return new Promise((resolve,reject)=>{
        if(!window.indexedDB){reject(new Error('IndexedDB unavailable'));return;}
        const request=indexedDB.open(DB_NAME,1);request.onupgradeneeded=()=>{if(!request.result.objectStoreNames.contains('takes'))request.result.createObjectStore('takes',{keyPath:'id'});};
        request.onerror=()=>reject(request.error);request.onblocked=()=>reject(new Error('Recording database blocked'));
        request.onsuccess=()=>{db=request.result;db.onversionchange=()=>{db.close();db=null;};const tx=db.transaction('takes'),req=tx.objectStore('takes').getAll();req.onerror=()=>reject(req.error);req.onsuccess=()=>resolve(req.result);};
      });
    }
    $('#back-library').onclick=()=>{if(!busy()){current=null;progress.activeLessonId='';persist();setRoute('');library();}};
    $('#previous-step').onclick=()=>{if(current)move(row().step-1);};
    $('#blind-mode').onchange=e=>{if(busy())return;settings.blindPractice=e.target.checked;saveSettings();library();};$('#chinese-mode').onchange=e=>{if(busy())return;settings.chinese=e.target.checked;saveSettings();library();};
    document.addEventListener('play',event=>{if(busy()){event.target.pause();return;}document.querySelectorAll('audio').forEach(a=>{if(a!==event.target)a.pause();});},true);
    document.addEventListener('click',event=>{if(busy()&&event.target.closest('a,summary')){event.preventDefault();event.stopImmediatePropagation();status('錄音或保存中，請先完成或取消這一段，再換頁。');}},true);
    window.addEventListener('beforeunload',event=>{if(busy()){event.preventDefault();event.returnValue='';}});
    window.addEventListener('pagehide',()=>{requestToken++;pending=false;discard=true;if(recorder?.state==='recording')recorder.stop();recorder?.stream.getTracks().forEach(t=>t.stop());clearTimers();pauseAll();releaseURLs();});
    // Back/forward cache preserves the DOM, but pagehide revoked its temporary blob URLs.
    window.addEventListener('pageshow',event=>{if(event.persisted&&!busy()){if(current)renderSession();else library();}});
    window.addEventListener('hashchange',()=>{if(busy()){setRoute(current?.id||'');status('錄音或保存中，請先完成或取消。');return;}const id=decodeURIComponent(location.hash.slice(1));if(id)open(id);else{current=null;library();}});
    library();const requested=decodeURIComponent(location.hash.slice(1));if(lessons.some(l=>l.id===requested))open(requested);
    loadTakes().then(saved=>{
      let restored=0;
      for(const take of saved){if(!validTake(take,lessons))continue;takes.set(take.id,take);const target=progress.lessons[take.lessonId] ||= blank();if(!target.attempts.some(a=>a.takeId===take.id)){target.attempts.push(normalizeAttempt(take));restored++;}}
      if(restored)persist();
    }).catch(()=>{dbFailed=true;notice('這個瀏覽器目前無法讀寫本機錄音庫。仍可預覽教學、錄音與回聽，但錄完請立即下載；未保存的錄音不會通過「已留存完成」門檻。');}).finally(()=>{takesLoaded=true;if(!busy()){if(current)renderSession();else library();}});
    return {getProgress:()=>progress, getTakes:()=>takes, busy};
  }
  return {PROGRESS_KEY,DB_NAME,blank,normalizeAttempt,normalizeRow,normalizeProgress,recorded,canFinish,beginRetest,snapshot,validTake,finish,init};
});
}