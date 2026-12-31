/* Explicit per-video recording. No screen/tab/microphone capture or page bridge. */
(function(scope){
  function create(env){
    const {send,MediaRecorder:Recorder}=env;let session=null,recent={state:'idle',text:''};
    const status=()=>session?{state:session.state,text:session.text,url:session.url}:recent;
    function cleanup(s){for(const [event,fn] of s.listeners||[])s.video.removeEventListener(event,fn);s.stream?.getTracks().forEach(t=>t.stop());if(s.rate!==undefined&&s.video.playbackRate===1)s.video.playbackRate=s.rate;}
    async function abort(text='Запись отменена'){
      const s=session;if(!s)return;s.discard=true;session=null;recent={state:'error',text};
      try{if(s.recorder?.state!=='inactive')s.recorder?.stop();}catch{}cleanup(s);
      try{await send({type:'yvd-record-abort',url:s.url});}catch{}
    }
    function finish(complete=false){const s=session;if(!s||s.state==='saving')return;s.complete=complete;s.state='saving';s.text=complete?'Сохраняю полную запись…':'Сохраняю фрагмент…';try{s.recorder.stop();}catch{abort('Не удалось завершить запись.');}}
    async function start(video,info){
      if(session)return {error:'Уже идёт запись просмотра.'};
      if(!Recorder||typeof video?.captureStream!=='function')return {error:'Браузер не поддерживает запись этого плеера.'};
      if(video.mediaKeys)return {error:'Защищённое видео нельзя записать этим способом.'};
      if(!Number.isFinite(video.duration)||video.duration<=0||video.readyState<2)return {error:'Дождитесь начала обычного ролика. Прямые эфиры не записываются.'};
      const mime=['video/webm;codecs=vp9,opus','video/webm;codecs=vp8,opus','video/webm'].find(x=>Recorder.isTypeSupported(x));
      if(!mime)return {error:'Поддерживаемый формат WebM не найден.'};
      const s={url:info.url,page:info.page,video,state:'starting',text:'Подготовка записи с начала…',rate:video.playbackRate,source:video.currentSrc||video.src,expected:video.duration,listeners:[],queue:Promise.resolve(),queued:0,sequence:0,complete:false,discard:false};session=s;
      try{
        s.stream=video.captureStream();if(!s.stream.getVideoTracks().length)throw Error('Плеер не предоставил изображение для записи.');
        const reply=await send({type:'yvd-record-begin',url:s.url,title:info.title,quality:'best'});
        if(reply?.alreadyDownloaded){cleanup(s);session=null;recent={state:'done',text:'Видео уже сохранено. Повторная запись не нужна.'};return reply;}
        if(!reply?.ok)throw Error(reply?.error||'Помощник не начал запись.');
        if(session!==s){await send({type:'yvd-record-abort',url:s.url});throw Error('Запись отменена.');}
        video.pause();video.playbackRate=1;
        if(video.currentTime>.05)await new Promise((resolve,reject)=>{
          const done=()=>{clearTimeout(timer);video.removeEventListener('seeked',done);resolve();};
          const timer=setTimeout(()=>{video.removeEventListener('seeked',done);reject(Error('Не удалось вернуться к началу ролика.'));},8000);video.addEventListener('seeked',done);video.currentTime=0;
        });
        if(session!==s)throw Error('Запись отменена.');
        const recorder=s.recorder=new Recorder(s.stream,{mimeType:mime,videoBitsPerSecond:8000000,audioBitsPerSecond:192000});
        recorder.ondataavailable=e=>{
          if(s.discard||!e.data?.size)return;s.queued+=e.data.size;
          if(s.queued>32*1024**2){abort('Запись остановлена: помощник не успевает сохранять данные.');return;}
          s.queue=s.queue.then(async()=>{
            if(s.discard)return;const bytes=new Uint8Array(await e.data.arrayBuffer());
            for(let offset=0;offset<bytes.length;offset+=8192){if(s.discard)return;let binary='';for(const b of bytes.subarray(offset,offset+8192))binary+=String.fromCharCode(b);
              const ack=await send({type:'yvd-record-data',url:s.url,sequence:s.sequence++,data:env.btoa(binary)});if(!ack?.ok)throw Error(ack?.error||'Данные не сохранены.');}
          }).catch(()=>abort('Запись прервана: не удалось сохранить данные.')).finally(()=>{s.queued-=e.data.size;});
        };
        recorder.onerror=()=>abort('Браузер прервал запись. Полный файл не сохранён.');
        recorder.onstop=()=>{
          cleanup(s);if(s.discard)return;
          s.queue.then(async()=>{if(s.discard)return;const reply=await send({type:'yvd-record-finish',url:s.url,complete:s.complete});if(!reply?.ok)await abort(reply?.error||'Запись не сохранена.');}).catch(()=>abort('Запись не сохранена.'));
        };
        const listen=(event,fn)=>{video.addEventListener(event,fn);s.listeners.push([event,fn]);};
        listen('ended',()=>finish(!s.invalid&&video.currentTime>=s.expected-.5));
        listen('seeking',()=>{s.invalid=true;finish(false);});
        listen('ratechange',()=>{if(video.playbackRate!==1){s.invalid=true;finish(false);}});
        listen('encrypted',()=>abort('Защищённое видео не записывается.'));
        recorder.start(1000);await video.play();
        if(session!==s)throw Error('Запись отменена.');
        s.state='recording';s.text='Записываю с начала. Оставьте ролик играть до конца'+(s.stream.getAudioTracks().length?' со звуком.':' (плеер не предоставил звук).');return {ok:true};
      }catch(error){if(session===s)await abort(error.message||'Плеер запретил запись.');return {error:error.message||'Плеер запретил запись.'};}
    }
    function tick(page,isAd){const s=session;if(!s||s.state!=='recording')return;
      if(page!==s.page||s.video.isConnected===false){abort('Запись отменена: страница или плеер сменились.');return;}
      if(isAd||env.isAd?.(s.video)||s.video.mediaKeys||(s.video.currentSrc||s.video.src)!==s.source||Math.abs(s.video.duration-s.expected)>1){s.invalid=true;finish(false);}
    }
    function accept(message){if(!session||message.url!==session.url)return;if(['done','partial','error','cancelled'].includes(message.status)){const s=session;s.discard=true;try{if(s.recorder?.state!=='inactive')s.recorder?.stop();}catch{}cleanup(s);session=null;recent={state:message.status,text:message.text||''};}}
    return {start,finish,abort,status,tick,accept};
  }
  scope.YVR={create};if(typeof module!=='undefined')module.exports=scope.YVR;
})(typeof globalThis!=='undefined'?globalThis:this);
