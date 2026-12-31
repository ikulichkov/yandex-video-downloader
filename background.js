const jobs=new Map();
const downloaded=new Map();
let maxConcurrentDownloads=5,limitChanged=false;
const validLimit=value=>Number.isInteger(value)&&value>=1&&value<=20;
const HOST='ru.local.yandex_video_downloader';
importScripts('cards.js','updates.js');
const allowedPage=value=>Boolean(YVD.publicURL(value))&&!YVD.isYouTubePage?.(value);
const historyStatus=item=>{
  const value=item.status||item.state?.status;
  if(['complete','completed','success','finished','downloaded'].includes(value)||!value&&item.downloaded===true)return 'done';
  if(['failed','failure','interrupted'].includes(value))return 'error';
  return value;
};
let historyWrites=Promise.resolve();
function writeHistory(action){
  const next=historyWrites.then(action);
  historyWrites=next.catch(()=>{});
  return next;
}
const terminal=s=>['done','partial','error','cancelled','removed'].includes(s);
const keyOf=url=>YVD.downloadKey?YVD.downloadKey(url):url;
const findJob=url=>jobs.get(url)||[...jobs.values()].find(j=>keyOf(j.url)===keyOf(url));
const findSaved=url=>downloaded.get(url)||[...downloaded.values()].find(j=>keyOf(j.url)===keyOf(url));
const snapshot=j=>({url:j.url,title:j.title||'Видео',quality:j.quality||'best',kind:j.kind||'download',attempts:j.attempts||1,createdAt:j.createdAt,...j.state});
function persist(){historyReady.then(()=>writeHistory(()=>chrome.storage?.local?.set({downloadHistory:[...jobs.values()].map(snapshot),downloadedVideos:[...downloaded.values()].slice(-1000)}))).catch(()=>{});}
const historyReady=(chrome.storage?.local?.get(['downloadHistory','downloadedVideos','maxConcurrentDownloads'])||Promise.resolve({})).then(data=>{
  if(!limitChanged)maxConcurrentDownloads=validLimit(data.maxConcurrentDownloads)?data.maxConcurrentDownloads:5;
  for(const item of (Array.isArray(data.downloadedVideos)?data.downloadedVideos:[]).slice(-1000))if(item&&YVD.publicURL(item.url))downloaded.set(item.url,{url:item.url,status:'done',downloaded:true,filename:typeof item.filename==='string'?item.filename:undefined,quality:item.quality});
  for(const item of (Array.isArray(data.downloadHistory)?data.downloadHistory:[])){
    if(!item||!YVD.publicURL(item.url))continue;
    const status=historyStatus(item),saved=item.state||item;
    const state={url:item.url,status:terminal(status)?status:'error',text:terminal(status)?String(saved.text||'').slice(0,300):'Загрузка прервана перезапуском браузера. Можно повторить.',filename:typeof saved.filename==='string'?saved.filename:undefined};
    if(state.status==='done')downloaded.set(item.url,{...state,downloaded:true,quality:item.quality});
    if(!jobs.has(item.url))jobs.set(item.url,{url:item.url,title:String(item.title||'Видео').slice(0,200),quality:item.quality,kind:item.kind||'download',attempts:item.attempts||1,createdAt:item.createdAt,active:false,tab:null,state});
  }
  while(downloaded.size>1000)downloaded.delete(downloaded.keys().next().value);
}).catch(()=>{});
chrome.storage?.onChanged?.addListener((changes,area)=>{if(area==='local'&&changes.maxConcurrentDownloads){limitChanged=true;maxConcurrentDownloads=validLimit(changes.maxConcurrentDownloads.newValue)?changes.maxConcurrentDownloads.newValue:5;}});
function notify(job,state){
  if(state.status==='done'){
    downloaded.delete(job.url);downloaded.set(job.url,{url:job.url,status:'done',downloaded:true,filename:state.filename,quality:job.quality});
    while(downloaded.size>1000)downloaded.delete(downloaded.keys().next().value);
  }
  job.state={url:job.url,...state,downloaded:downloaded.has(job.url)};
  if(job.tab!=null)chrome.tabs.sendMessage(job.tab,{type:'yvd-state',...job.state}).catch(()=>{});
  if(terminal(state.status)||state.status==='starting')persist();
}
function helperError(error){
  const text=String(error?.message||error||'').toLowerCase();
  if(/forbidden|access.*denied/.test(text))return 'Браузер не разрешил доступ к помощнику. Проверьте регистрацию ID расширения.';
  if(/not found|not registered|specified native/.test(text))return 'Помощник не установлен для этого браузера. Windows: запустите install-windows.cmd из архива расширения; macOS: install.command.';
  return 'Помощник завершился до окончания загрузки. Проверьте связь в окне расширения и установку помощника.';
}
function start(msg,tab,reply){
  if(chrome.storage){historyReady.then(async()=>{
    const saved=findSaved(msg.url),quality=msg.quality||'best';
    if(saved?.filename&&(!saved.quality||saved.quality===quality||msg.kind==='recording')){
      const check=await chrome.runtime.sendNativeMessage(HOST,{action:'file-status',filename:saved.filename});
      if(check?.status!=='done'||typeof check.exists!=='boolean'){reply({error:'Не удалось проверить готовый файл. Обновите помощник до 2.4.0.'});return;}
      if(check.exists){reply({ok:true,alreadyDownloaded:true,filename:saved.filename});return;}
      downloaded.delete(saved.url);persist();
    }
    startReady(msg,tab,reply);
  }).catch(()=>reply({error:'Не удалось проверить загрузки или связь с помощником.'}));return true;}
  return startReady(msg,tab,reply);
}
function startReady(msg,tab,reply){
  const url=YVD.publicURL(msg.url);
  if(!url){reply({error:'Не найден поддерживаемый исходный ролик.'});return;}
  if(findJob(url)?.active){reply({error:'Это видео уже скачивается.'});return;}
  if([...jobs.values()].filter(j=>j.active).length>=maxConcurrentDownloads){reply({error:`Достигнут лимит одновременных загрузок (${maxConcurrentDownloads}). Дождитесь завершения или измените лимит в окне расширения.`});return;}
  if(jobs.size>=100)for(const [key,j] of jobs)if(!j.active){jobs.delete(key);break;}
  const quality=['best','1080','720','480','360'].includes(msg.quality)?msg.quality:'best';
  const previous=findJob(url);if(previous)jobs.delete(previous.url);
  const job={url,tab,title:String(msg.title||'Видео').slice(0,200),quality,kind:msg.kind==='recording'?'recording':'download',documentId:msg.documentId,attempts:(previous?.attempts||0)+1,createdAt:previous?.createdAt||Date.now(),active:true,port:null,state:{}};jobs.set(url,job);
  notify(job,{status:'starting',text:'Соединение…'});
  try{
    const port=chrome.runtime.connectNative(HOST);job.port=port;
    port.onMessage.addListener(m=>{
      if(job.kind==='recording'&&m.status==='record-ready'){if(job.initTimer&&typeof clearTimeout==='function')clearTimeout(job.initTimer);job.readyReply?.({ok:true});job.readyReply=null;notify(job,{status:'progress',text:'Записываю просмотр…'});return;}
      if(job.kind==='recording'&&m.status==='record-ack'){const pending=job.pending;if(pending&&pending.sequence===m.sequence){if(pending.timer&&typeof clearTimeout==='function')clearTimeout(pending.timer);job.pending=null;pending.reply({ok:true,bytes:m.bytes});if(!job.lastRecordAt||Date.now()-job.lastRecordAt>=1000){job.lastRecordAt=Date.now();notify(job,{status:'progress',text:'Запись просмотра: '+(Number(m.bytes||0)/1024**2).toFixed(1)+' МБ'});}}return;}
      if(!['progress','processing','done','partial','error','cancelled'].includes(m.status))return;
      if(m.status==='progress'&&/^https:\/\/music\.yandex\.ru\/album\/\d+\/track\/\d+$/.test(m.completedUrl||'')&&/^https?:\/\/music\.yandex\./.test(job.url)){
        downloaded.set(m.completedUrl,{url:m.completedUrl,status:'done',downloaded:true,filename:m.completedFilename});
        if(m.completedUrl!==job.url&&!jobs.get(m.completedUrl)?.active){
          if(jobs.size>=100)for(const [key,j] of jobs)if(!j.active){jobs.delete(key);break;}
          const child={url:m.completedUrl,title:String(m.completedTitle||'Трек').slice(0,200),quality:'best',createdAt:Date.now(),tab:job.tab,active:false,state:{}};jobs.set(child.url,child);
          notify(child,{status:'done',text:'Трек сохранён',filename:m.completedFilename});
        }
        while(downloaded.size>1000)downloaded.delete(downloaded.keys().next().value);persist();
      }
      if(terminal(m.status)){if(job.initTimer&&typeof clearTimeout==='function')clearTimeout(job.initTimer);job.active=false;job.readyReply?.({error:m.text||'Запись прервана.'});job.readyReply=null;if(job.pending){if(job.pending.timer&&typeof clearTimeout==='function')clearTimeout(job.pending.timer);job.pending.reply({error:m.text||'Запись прервана.'});job.pending=null;}}
      notify(job,{status:m.status,text:String(m.text||'').slice(0,300),percent:m.percent,filename:m.filename,retryable:m.retryable===true});
      if(!job.active)port.disconnect();
    });
    port.onDisconnect.addListener(()=>{const error=chrome.runtime.lastError;if(job.active){if(job.initTimer&&typeof clearTimeout==='function')clearTimeout(job.initTimer);job.active=false;job.readyReply?.({error:helperError(error)});job.readyReply=null;if(job.pending){if(job.pending.timer&&typeof clearTimeout==='function')clearTimeout(job.pending.timer);job.pending.reply({error:helperError(error)});job.pending=null;}notify(job,{status:'error',text:helperError(error)});}});
    const mediaUrl=typeof msg.mediaUrl==='string'&&msg.mediaUrl.length<=4096?YVD.publicURL(msg.mediaUrl):null;
    if(job.kind==='recording'){job.readyReply=reply;if(typeof setTimeout==='function')job.initTimer=setTimeout(()=>{if(job.readyReply){job.readyReply({error:'Помощник не начал запись за 15 секунд.'});job.readyReply=null;job.active=false;notify(job,{status:'error',text:'Помощник не начал запись за 15 секунд.'});port.disconnect();}},15000);port.postMessage({action:'record-start',url:keyOf(url),title:job.title});}
    else{port.postMessage({action:'download',url,quality,...(mediaUrl?{mediaUrl}:{})});reply({ok:true});}
  }catch(error){if(job.initTimer&&typeof clearTimeout==='function')clearTimeout(job.initTimer);job.readyReply=null;job.active=false;notify(job,{status:'error',text:helperError(error)});reply({error:helperError(error)});}
}
chrome.runtime.onMessage.addListener((msg,sender,reply)=>{
  if(sender.id!==chrome.runtime.id)return;
  const popup=sender.url===chrome.runtime.getURL?.('popup.html');
  if(['yvd-helper-status','yvd-open-folder'].includes(msg.type)){
    if(!popup)return;
    chrome.runtime.sendNativeMessage(HOST,{action:msg.type==='yvd-helper-status'?'ping':'open-folder'}).then(reply).catch(error=>reply({status:'error',text:helperError(error)}));return true;
  }
  if(['yvd-downloads','yvd-clear-history','yvd-cancel-job','yvd-remove-job','yvd-retry-job','yvd-open-job','yvd-reveal-job'].includes(msg.type)){
    if(!popup)return;
    historyReady.then(async()=>{
      if(msg.type==='yvd-downloads'){reply([...jobs.values()].map(snapshot).reverse());return;}
      if(msg.type==='yvd-clear-history'){
        const statuses=msg.group==='completed'?['done']:msg.group==='errors'?['error']:null;
        if(!statuses){reply({error:'Неизвестная группа истории.'});return;}
        await writeHistory(async()=>{
          const removed=[];
          for(const [key,job] of jobs)if(!job.active&&statuses.includes(job.state.status)){removed.push([key,job]);jobs.delete(key);}
          try{
            if(chrome.storage)await chrome.storage.local.set({downloadHistory:[...jobs.values()].map(snapshot)});
            reply({ok:true,removed:removed.length,historyVersion:1});
          }catch{
            for(const [key,job] of removed)if(!jobs.has(key))jobs.set(key,job);
            reply({error:'Не удалось сохранить историю. Попробуйте ещё раз.'});
          }
        });
        return;
      }
      const job=findJob(msg.url);if(!job){reply({error:'Загрузка не найдена.'});return;}
      if(['yvd-open-job','yvd-reveal-job'].includes(msg.type)){
        if(!['done','partial'].includes(job.state.status)||!job.state.filename){reply({error:'Файл ещё не сохранён.'});return;}
        const result=await chrome.runtime.sendNativeMessage(HOST,{action:msg.type==='yvd-open-job'?'open-file':'reveal-file',filename:job.state.filename});
        reply(result?.status==='done'?{ok:true}:{error:result?.text||'Не удалось открыть файл. Обновите помощник до 2.2.5.'});return;
      }
      if(msg.type==='yvd-cancel-job'){if(job.active)job.port?.postMessage({action:'cancel'});reply({ok:true});return;}
      if(msg.type==='yvd-retry-job'){if(job.kind==='recording'){reply({error:'Запись просмотра запустите на открытой вкладке кнопкой «Записать с начала».'});return;}start({url:job.url,title:job.title,quality:job.quality},job.tab,reply);return;}
      if(job.active){reply({error:'Сначала остановите загрузку.'});return;}
      if(msg.trashFile){
        if(!['done','partial'].includes(job.state.status)||!job.state.filename){reply({error:'Нет сохранённого файла.'});return;}
        const result=await chrome.runtime.sendNativeMessage(HOST,{action:'trash-file',filename:job.state.filename});
        if(result?.status!=='done'){reply({error:result?.text||'Не удалось переместить файл в корзину.'});return;}
        downloaded.delete(job.url);
      }
      jobs.delete(job.url);persist();reply({ok:true});
    }).catch(()=>reply({error:'Не удалось выполнить действие.'}));return true;
  }
  if(sender.tab&&YVD.isYouTubePage?.(sender.url)&&msg.type==='yvd-start'){reply({error:'На страницах YouTube скачивание отключено.'});return;}
  if(!sender.tab||!allowedPage(sender.url))return;
  const tab=sender.tab.id;
  if(msg.type==='yvd-status'){
    const respond=()=>{const values=new Map(downloaded);for(const j of jobs.values())if(j.tab===tab)values.set(j.url,{...j.state,downloaded:downloaded.has(j.url)});reply([...values.values()]);};
    if(!chrome.storage){respond();return;}historyReady.then(respond);return true;
  }
  if(msg.type==='yvd-record-begin')return start({...msg,kind:'recording',documentId:sender.documentId},tab,reply);
  if(['yvd-record-data','yvd-record-finish','yvd-record-abort'].includes(msg.type)){
    const job=findJob(msg.url);if(!job||job.kind!=='recording'||!job.active||job.tab!==tab||(job.documentId&&job.documentId!==sender.documentId)){reply({error:'Запись не найдена для этой страницы.'});return;}
    if(msg.type==='yvd-record-abort'){job.port.postMessage({action:'cancel'});reply({ok:true});return;}
    if(msg.type==='yvd-record-finish'){if(job.finalizing){reply({error:'Запись уже сохраняется.'});return;}if(job.pending){reply({error:'Дождитесь отправки данных.'});return;}job.finalizing=true;notify(job,{status:'processing',text:'Сохраняю запись просмотра…'});job.port.postMessage({action:'record-finish',complete:msg.complete===true});reply({ok:true});return;}
    if(job.finalizing||job.pending||!Number.isInteger(msg.sequence)||typeof msg.data!=='string'||msg.data.length>12000){reply({error:'Нарушен порядок данных записи.'});return;}
    job.pending={sequence:msg.sequence,reply};
    if(typeof setTimeout==='function')job.pending.timer=setTimeout(()=>{if(job.pending?.reply===reply){job.pending=null;reply({error:'Помощник не подтвердил данные за 30 секунд.'});job.active=false;notify(job,{status:'error',text:'Запись прервана: нет подтверждения от помощника.'});job.port.disconnect();}},30000);
    job.port.postMessage({action:'record-data',sequence:msg.sequence,data:msg.data});return true;
  }
  if(msg.type==='yvd-cancel'){const job=findJob(msg.url);if(job?.tab===tab&&job.active){job.port?.postMessage({action:'cancel'});reply({ok:true});}return;}
  if(msg.type==='yvd-start')return start(msg,tab,reply);
});
// Closing a source tab must not cancel a download managed in the popup.
chrome.tabs.onRemoved.addListener(tab=>{for(const job of jobs.values())if(job.tab===tab){if(job.kind==='recording'&&job.active)job.port?.postMessage({action:'cancel'});job.tab=null;}});

// Recover one mirror navigation using XVideos' own language selector.
{
  const english='https://www.xvideos.com';
  const selection=english+'/change-language/en';
  const recovery=new Map();
  const parse=value=>{try{return new URL(value)}catch{return null}};
  const mirror=u=>u?.protocol==='https:'&&!u.port&&!u.username&&!u.password&&['xv-ru.com','www.xv-ru.com'].includes(u.hostname);
  const toEnglish=u=>english+u.pathname+u.search+u.hash;
  const go=(id,url,state)=>chrome.tabs.update(id,{url}).catch(()=>{
    if(recovery.get(id)===state)state.phase='returned';
  });
  chrome.tabs.onUpdated?.addListener((id,change,tab)=>{
    if(!change.url&&change.status!=='complete')return;
    const current=parse(change.url||tab.url);
    const isMirror=mirror(current);
    const url=current?.href;
    const pending=tab.pendingUrl;
    const state=recovery.get(id);
    if(state){
      const sameMirror=isMirror&&toEnglish(current)===state.target;
      if(state.phase==='returned'||Date.now()-state.started>20000){
        if(!sameMirror&&url!==state.target&&url!==selection&&url!==english+'/')recovery.delete(id);
        return;
      }
      // Never override a different user navigation that began while the selector loaded.
      if((pending&&pending!==selection&&pending!==english+'/'&&pending!==state.target&&pending!==url)||
         (url&&url!==selection&&url!==english+'/'&&url!==state.target&&!sameMirror)){
        recovery.delete(id);return;
      }
      if(change.status==='complete'&&(!pending||pending===url)&&(url===english+'/'||url===state.target)){
        state.phase='returned';
        if(url!==state.target)go(id,state.target,state);
      }
      return;
    }
    if(!isMirror||/^\/change-language(?:\/|$)/.test(current.pathname)||(pending&&pending!==url))return;
    const stateNew={target:toEnglish(current),phase:'selecting',started:Date.now()};
    recovery.set(id,stateNew);
    go(id,selection,stateNew);
  });
  chrome.tabs.onRemoved.addListener(id=>recovery.delete(id));
}
