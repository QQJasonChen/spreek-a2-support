(()=>{'use strict';
const S=window.SpreekStudyItems,D=window.SpreekLearning;if(!S||!D)return;
const sources=S.makeSources(D),questionId=()=>document.getElementById('question')?.value||location.hash.match(/(?:practice|studio)\/([^/]+)/)?.[1]||location.hash.match(/^#((?:o|m)\d+-\d+)/)?.[1]||'';
S.autoDecorate({container:document.querySelector('main')||document.body,sources,questionId});
const decorateWords=()=>{const qid=questionId();document.querySelectorAll('[data-study-word]').forEach(node=>{if(node.dataset.studyWordReady)return;const source=sources.find(s=>s.kind==='word'&&s.text===node.dataset.studyWord&&s.questionId===qid);if(source){node.after(S.makeSaveButton(source));node.dataset.studyWordReady='true';}});};
let timer;new MutationObserver(()=>{clearTimeout(timer);timer=setTimeout(decorateWords,60);}).observe(document.querySelector('main')||document.body,{childList:true,subtree:true});decorateWords();
})();
