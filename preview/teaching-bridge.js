// Local teaching companion. Opening a lesson does not modify progress or send data.
(()=>{
 const dialog=document.createElement('dialog');dialog.setAttribute('aria-label','逐題文法微課');
 dialog.style.cssText='border:0;border-radius:20px;padding:0;width:min(1120px,96vw);height:94svh;max-height:94svh;max-width:96vw;overflow:hidden;background:#f6f5ef;box-shadow:0 12px 80px #0006';
 const bar=document.createElement('div');bar.style.cssText='display:flex;justify-content:space-between;align-items:center;padding:10px 18px;background:#fff;color:#154752;border-bottom:1px solid #cad7d0';
 const title=document.createElement('strong');title.textContent='四節微課 · 看完回來自己說';
 const close=document.createElement('button');close.textContent='回到練習';close.style.cssText='min-height:44px;padding:8px 16px';bar.append(title,close);
 const frame=document.createElement('iframe');frame.title='答題思路、文法、單字與遷移練習';frame.style.cssText='border:0;width:100%;height:calc(100% - 66px);display:block';dialog.append(bar,frame);document.body.append(dialog);let returnTo;
 function shut(){frame.contentWindow?.postMessage({type:'spreek-pause-lesson'},'*');dialog.close();returnTo?.focus();}
 close.onclick=shut;dialog.addEventListener('cancel',e=>{e.preventDefault();shut()});
 document.addEventListener('click',e=>{const button=e.target.closest('[data-teaching-open]');if(!button)return;e.preventDefault();e.stopPropagation();if(typeof recordBusy!=='undefined'&&(recordBusy||typeof recorder!=='undefined'&&recorder?.state==='recording')){toast('先完成錄音，再開啟教學。');return}pauseAll();returnTo=button;frame.src=`teaching.html#${encodeURIComponent(button.dataset.teachingOpen)}/0`;dialog.showModal();close.focus();},true);
 window.addEventListener('message',e=>{if(e.source===frame.contentWindow&&e.data?.type==='spreek-close-lesson')shut()});
 // Large horizontal gestures on the question area skip one question; controls keep their own gestures.
 let start;
 const blocked=t=>t.closest('audio,video,input,textarea,select,button,a,summary,dialog,.picture-grid,.pictures,.prompt-pictures');
 document.addEventListener('touchstart',e=>{start=undefined;if(e.touches.length!==1||typeof currentView==='undefined'||currentView!=='practice'||exam?.active||blocked(e.target))return;start={x:e.touches[0].clientX,y:e.touches[0].clientY};},{passive:true});
 document.addEventListener('touchend',e=>{if(!start)return;const previous=start;start=undefined;const t=e.changedTouches[0];if(!t)return;const dx=t.clientX-previous.x,dy=t.clientY-previous.y;if(Math.abs(dx)<90||Math.abs(dy)>45||Math.abs(dx)<Math.abs(dy)*2)return;if(recordBusy||recorder?.state==='recording'){toast('先完成錄音，再換題。');return}moveQuestion(dx>0?1:-1);},{passive:true});
 document.addEventListener('keydown',e=>{if(!e.metaKey||!['ArrowRight','ArrowLeft'].includes(e.key)||dialog.open||currentView!=='practice'||exam?.active||e.target.closest('input,textarea,select'))return;e.preventDefault();if(recordBusy||recorder?.state==='recording'){toast('先完成錄音，再換題。');return}moveQuestion(e.key==='ArrowRight'?1:-1);});
})();
