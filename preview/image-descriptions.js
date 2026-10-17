/* Original transfer-scene descriptions. No playback, saved-state or routing changes. */
(()=>{ 'use strict';
const descriptions = {};
const english = () => window.SpreekI18n?.language === 'en' || document.documentElement.lang === 'en';
function describe(image) {
  const match = (image.getAttribute('src') || '').match(/(?:^|\/)original-transfer-v1\/(n\d+-\d+\.png)(?:[?#]|$)/);
  const item = match && descriptions[match[1]];
  if (!item) return;
  // This script owns these bilingual attributes; avoid treating an English alt
  // as source Chinese when the general language observer runs afterwards.
  image.setAttribute('data-i18n-skip', '');
  const next = english() ? item.en : item.zh;
  if (image.alt !== next) image.alt = next;
}
function refresh(root=document) {
  if (root.matches?.('img')) describe(root);
  root.querySelectorAll?.('img').forEach(describe);
}
function start() {
  refresh();
  new MutationObserver(records=>{
    for (const record of records) {
      if (record.type === 'attributes') describe(record.target);
      else for (const node of record.addedNodes) if (node.nodeType === 1) refresh(node);
    }
  }).observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:['src']});
}
document.addEventListener('spreek-language-changed',()=>refresh());
if(document.readyState==='loading') document.addEventListener('DOMContentLoaded',start,{once:true});else start();
})();
