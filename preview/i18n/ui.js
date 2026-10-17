(function (global) {
  'use strict';
  if (global.SpreekI18n) return;
  var KEY = 'spreek.ui.language.v1';
  var chinese = /[\u3400-\u9fff]/;
  var originals = new WeakMap();
  var attrs = new WeakMap();
  var missing = new Set();
  var dictionary = global.SpreekEnglishMap || {};
  var language = 'zh-Hant';
  var observer, scheduled = false, picker;
  var skip = 'script,style,textarea,input,[contenteditable], [data-i18n-skip], [data-user-content], [data-user-note], .user-note, .saved-note, .ai-result';
  try { if (localStorage.getItem(KEY) === 'en') language = 'en'; } catch (_) {}
  function canonical(value) { return value === 'en' ? 'en' : 'zh-Hant'; }
  function escapeRegex(value) { return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
  var patterns = [], pieces = Object.create(null), cache = new Map();
  function rebuildPatterns() {
    patterns = []; pieces = Object.create(null); cache.clear();
    Object.keys(dictionary).sort(function(a,b){return b.length-a.length;}).forEach(function (key) {
      var tokens = key.match(/\$\{[^}]+\}|\{\d+\}/g);
      if (!tokens) { if (chinese.test(key.charAt(0))) (pieces[key.charAt(0)] || (pieces[key.charAt(0)] = [])).push([key,dictionary[key]]); return; }
      var offset = 0, parts = [];
      tokens.forEach(function (token) {
        var pos = key.indexOf(token, offset);
        parts.push(escapeRegex(key.slice(offset, pos)), '(.+?)');
        offset = pos + token.length;
      });
      parts.push(escapeRegex(key.slice(offset)));
      patterns.push({ regex: new RegExp('^' + parts.join('') + '$'), tokens: tokens, text: dictionary[key] });
    });
  }
  function translate(source) {
    if (language !== 'en' || typeof source !== 'string' || !chinese.test(source)) return source;
    if (cache.has(source)) return cache.get(source);
    var result = translateUncached(source);
    if (cache.size > 1500) cache.clear();
    cache.set(source,result);
    return result;
  }
  function translateUncached(source) {
    if (language !== 'en' || typeof source !== 'string' || !chinese.test(source)) return source;
    if (typeof dictionary[source] === 'string' && dictionary[source]) return dictionary[source];
    var trimmed = source.trim();
    if (dictionary[trimmed]) return source.slice(0, source.indexOf(trimmed)) + dictionary[trimmed] + source.slice(source.indexOf(trimmed) + trimmed.length);
    for (var i = 0; i < patterns.length; i++) {
      var pattern = patterns[i], match = trimmed.match(pattern.regex);
      if (!match) continue;
      var result = pattern.text;
      pattern.tokens.forEach(function (token, n) { result = result.split(token).join(translate(match[n + 1])); });
      return source.slice(0, source.indexOf(trimmed)) + result + source.slice(source.indexOf(trimmed) + trimmed.length);
    }
    if (source.indexOf('\n') >= 0) {
      var lines = source.split('\n').map(translate).join('\n');
      if (lines !== source) return lines;
    }
    var composed = '', pos = 0;
    while (pos < source.length) {
      var candidates = pieces[source.charAt(pos)] || [], found = null;
      for (var j=0;j<candidates.length;j++) if (source.slice(pos,pos+candidates[j][0].length) === candidates[j][0]) {found=candidates[j];break;}
      if (found) {composed += found[1];pos += found[0].length;} else {composed += source.charAt(pos++);}
    }
    if (chinese.test(composed)) missing.add(trimmed);
    return composed;
  }
  function ignored(node) {
    var parent = node.nodeType === 1 ? node : node.parentElement;
    return !parent || !!parent.closest(skip) || !!parent.closest('#spreek-language-toolbar');
  }
  function translateNode(node) {
    if (ignored(node)) return;
    var record = originals.get(node);
    if (!record || node.data !== record.applied) record = { source: node.data, applied: node.data };
    var result = translate(record.source);
    record.applied = result;
    originals.set(node, record);
    if (node.data !== result) node.data = result;
  }
  var attributeNames = ['aria-label', 'aria-description', 'title', 'placeholder', 'alt'];
  function translateAttributes(node) {
    // Localize option labels without changing the values used by original filters.
    if (node.tagName === 'OPTION' && !node.hasAttribute('value')) node.setAttribute('value', node.textContent); 
    if (node.closest && node.closest('[data-i18n-skip], [data-user-content], #spreek-language-toolbar')) return;
    var records = attrs.get(node) || {};
    attributeNames.forEach(function (name) {
      var value = node.getAttribute(name);
      if (value === null) return;
      var record = records[name];
      if (!record || value !== record.applied) record = { source: value, applied: value };
      var result = translate(record.source);
      record.applied = result;
      records[name] = record;
      if (value !== result) node.setAttribute(name, result);
    });
    attrs.set(node, records);
  }
  function walk(root) {
    if (!root || !global.document) return;
    if (root.nodeType === 3) { translateNode(root); return; }
    if (root.nodeType !== 1 && root.nodeType !== 9) return;
    if (root.nodeType === 1) translateAttributes(root);
    var walker = document.createTreeWalker(root, 5);
    for (var node = walker.nextNode(); node; node = walker.nextNode()) {
      if (node.nodeType === 3) translateNode(node);
      else translateAttributes(node);
    }
  }
  function updateToolbar() {
    if (!picker) return;
    picker.value = language;
    picker.setAttribute('aria-label', language === 'en' ? 'Interface and explanation language' : '介面與解說語言');
    var label = document.querySelector('#spreek-language-toolbar label span');
    if (label) label.textContent = language === 'en' ? 'Language' : '語言';
  }
  function setLanguage(value, notifyNative) {
    language = canonical(value);
    missing.clear(); cache.clear();
    try { localStorage.setItem(KEY, language); } catch (_) {}
    if (global.document) {
      document.documentElement.lang = language;
      walk(document.documentElement);
      updateToolbar();
      document.dispatchEvent(new CustomEvent('spreek-language-changed', { detail: { language: language } }));
    }
    if (notifyNative && global.webkit && global.webkit.messageHandlers && global.webkit.messageHandlers.spreek) {
      global.webkit.messageHandlers.spreek.postMessage({ action: 'nativeLanguage', language: language });
    }
    return language;
  }
  function install() {
    if (!document.body) return;
    if (!document.getElementById('spreek-language-toolbar')) {
      var toolbar = document.createElement('div');
      toolbar.id = 'spreek-language-toolbar';
      toolbar.setAttribute('data-i18n-skip', '');
      toolbar.innerHTML = '<label><span>語言</span><select><option value="zh-Hant">繁體中文</option><option value="en">English</option></select></label>';
      document.body.insertBefore(toolbar, document.body.firstChild);
      picker = toolbar.querySelector('select');
      picker.addEventListener('change', function () { setLanguage(picker.value, true); });
      var style = document.createElement('style');
      style.textContent = '#spreek-language-toolbar{box-sizing:border-box;display:flex;justify-content:flex-end;align-items:center;min-height:48px;padding:4px 12px;gap:8px;background:var(--paper,#f7f5ef);color:var(--ink,#143f4b);font:inherit;border-bottom:1px solid #647e7e30}#spreek-language-toolbar label{display:flex;align-items:center;gap:8px;font-size:14px}#spreek-language-toolbar select{font:inherit;color:inherit;background:transparent;border:1px solid #647e7e70;border-radius:8px;min-height:40px;padding:6px 12px;max-width:190px}#spreek-language-toolbar select:focus-visible{outline:3px solid #147c86;outline-offset:3px}@media(max-width:540px){html[lang=en] #practice .toolbar>label{display:grid;min-width:0;max-width:100%;flex:1 1 220px}html[lang=en] #practice .toolbar select{width:100%;min-width:0;max-width:100%}}@media(prefers-color-scheme:dark){#spreek-language-toolbar{background:var(--paper,#17282c);color:var(--ink,#e5f1ee)}}';
      document.head.appendChild(style);
    }
    setLanguage(language, false);
    observer = new MutationObserver(function (events) {
      var targets = new Set();
      events.forEach(function (event) {
        if (event.type === 'characterData') {
          var record = originals.get(event.target);
          if (!record || event.target.data !== record.applied) targets.add(event.target);
        } else if (event.type === 'attributes') targets.add(event.target);
        else event.addedNodes.forEach(function (node) { targets.add(node); });
      });
      if (!targets.size) return;
      targets.forEach(walk);
    });
    observer.observe(document.documentElement, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: attributeNames });
  }
  rebuildPatterns();
  ['alert', 'confirm', 'prompt'].forEach(function (name) {
    if (typeof global[name] !== 'function') return;
    var original = global[name];
    global[name] = function () {
      var argumentsCopy = Array.prototype.slice.call(arguments);
      if (typeof argumentsCopy[0] === 'string') argumentsCopy[0] = translate(argumentsCopy[0]);
      return original.apply(global, argumentsCopy);
    };
  });
  global.SpreekI18n = {
    get language() { return language; },
    setLanguage: setLanguage,
    t: translate,
    refresh: function () { walk(document.documentElement); },
    updateDictionary: function (extra) { Object.assign(dictionary, extra); rebuildPatterns(); walk(document.documentElement); },
    getMissing: function () { return Array.from(missing); }
  };
  if (global.document) {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', install, { once: true });
    else install();
  }
})(typeof window !== 'undefined' ? window : globalThis);
