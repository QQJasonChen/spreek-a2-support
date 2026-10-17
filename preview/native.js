// Loaded only in the iOS bundle. No remote requests or generated speech.
(()=>{
 const bridge=window.webkit?.messageHandlers?.spreek;if(!bridge || location.protocol !== 'file:' || !location.pathname.includes('/SpreekA2.app/'))return;
 document.documentElement.classList.add('ios-native');
 const send=(action,payload={})=>bridge.postMessage({action,...payload});
 let nativeRecording=false;
 const stop=()=>{if(nativeRecording||recordBusy){nativeRecording=false;recordBusy=false;send('stopRecording')}};
 const originalStop=stopRecording;
 stopRecording=()=>{stop();originalStop()};
 record=async()=>{if(nativeRecording){stop();return}if(recordBusy)return;pauseAll();recordBusy=true;updateRecordUI();send('record',{question:currentQuestion()?.id||'practice'})};
 window.spreekRecordingStarted=()=>{recordBusy=false;nativeRecording=true;document.querySelectorAll('[data-action=record]').forEach(b=>{b.disabled=false;b.textContent='停止錄音'});if($('record-message'))$('record-message').textContent='正在本機錄音；按停止後回聽。聲音不會上傳。'};
 window.spreekRecordingFinished=(payload)=>{recordBusy=false;nativeRecording=false;if(payload.error){if($('record-message'))$('record-message').textContent=payload.error;updateRecordUI();return}lastRecording={id:payload.question,url:payload.url,name:payload.name};updateRecordUI()};
 window.spreekSuspend=()=>{stopRecording();pauseAll()};
 document.addEventListener('click',async e=>{
  const a=e.target.closest('a');if(!a)return;
  const target=new URL(a.href,location.href);
  if(target.protocol==='file:'&&/\.(pdf|zip|md)$/i.test(target.pathname)){e.preventDefault();e.stopImmediatePropagation();send('openFile',{name:decodeURIComponent(target.pathname.split('/').pop())});return}
  if(!a.hasAttribute('download'))return;e.preventDefault();e.stopImmediatePropagation();
  try{const blob=await (await fetch(a.href)).blob();if(blob.size>25*1024*1024){toast('檔案太大，請用桌面離線包下載。');return}const reader=new FileReader();reader.onload=()=>send('shareData',{name:a.download||'Spreek-export',data:String(reader.result).split(',')[1]});reader.readAsDataURL(blob)}catch{toast('無法分享檔案，請使用備份文字。')}
 },true);
})();
