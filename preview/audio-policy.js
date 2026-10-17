(()=>{'use strict';
 const en=()=>window.SpreekI18n?.language==='en';
 const say=(zh,eng)=>{let box=document.getElementById('sale-audio-policy-status');if(!box){box=document.createElement('p');box.id='sale-audio-policy-status';box.setAttribute('role','status');box.style.cssText='padding:14px;border:1px solid #b4c8c1;border-radius:12px;max-width:900px;margin:14px auto';(document.querySelector('main')||document.body).prepend(box)}box.textContent=en()?eng:zh};
 function init(){
  const attach=()=>{for(const line of document.querySelectorAll('#transcript-content .transcript-line')){const text=line.querySelector('[data-favorite-text]');if(!text||line.querySelector('[data-sale-device-speak]'))continue;const missing=[...line.querySelectorAll('button')].some(b=>b.disabled&&(/尚未|not.*available|not.*ready/i.test(b.textContent)));if(!missing)continue;const button=document.createElement('button');button.type='button';button.dataset.saleDeviceSpeak=text.textContent;button.textContent=en()?'Local device reading':'裝置朗讀此句';line.append(button)}};attach();const host=document.getElementById('transcript-content');if(host)new MutationObserver(attach).observe(host,{childList:true,subtree:true});
  const node=document.getElementById('book');let book;try{book=JSON.parse(node?.textContent||'null')}catch{}
  if(book&&!book.path){
   for(const id of ['start','toggle','prev','next','stop','progress','speed','favorite-moment']){const element=document.getElementById(id);if(element)element.disabled=true}
   for(const anchor of document.querySelectorAll('.downloads a'))anchor.removeAttribute('href');
   const note=()=>say('本版本沒有完整已核對來源的連續音軌。請回題庫使用個別可用錄音；缺音不會假裝播放。','This version has no complete cleared continuous track. Use the available individual recordings in the question bank; missing audio is not presented as playable.');note();document.addEventListener('spreek-language-changed',note);
  }
 }
 document.addEventListener('click',event=>{const button=event.target.closest?.('[data-sale-device-speak]');if(!button)return;event.preventDefault();const synthesizer=window.speechSynthesis,voice=synthesizer?.getVoices().find(v=>v.localService&&/^nl(?:-|_)/i.test(v.lang));if(!voice){say('此裝置沒有可用的荷蘭語本機聲線，請自行朗讀。','No local Dutch voice is available on this device. Please read the sentence yourself.');return}document.querySelectorAll('audio').forEach(a=>a.pause());synthesizer.cancel();const utterance=new SpeechSynthesisUtterance(button.dataset.saleDeviceSpeak);utterance.voice=voice;utterance.lang=voice.lang;utterance.rate=.85;synthesizer.speak(utterance);say('正在使用裝置本機聲線；不是預錄自然語音。','Using this device’s local voice; this is not a prerecorded natural-voice clip.');});
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init,{once:true});else init();
})();
