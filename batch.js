const el=id=>document.getElementById(id);
const jobs=[];
let running=false;
function refresh(){
  const total=jobs.length, selected=jobs.filter(j=>j.box.checked&&!j.box.disabled).length;
  el('save').disabled=running||!selected;
  el('save').textContent=running?'Загружаю…':'Скачать выбранные · '+selected;
  for(const id of ['all','none'])el(id).disabled=running||!jobs.some(j=>!j.box.disabled);
  if(total)el('summary').textContent='Всего '+total+' · Сохранено '+jobs.filter(j=>j.done).length+' · Ошибки '+jobs.filter(j=>j.failed).length;
}
for(const id of ['all','none'])el(id).onclick=()=>{
  for(const {box} of jobs)if(!box.disabled)box.checked=id==='all';
  refresh();
};
async function download(j){
  j.failed=false;j.retry=false;
  j.state.textContent='Загрузка…';
  let id;
  try{
    id=await chrome.downloads.download({url:j.url,filename:'Media Downloader/'+j.name,conflictAction:'uniquify',saveAs:false});
    for(;;){
      const [item]=await chrome.downloads.search({id});
      if(!item)throw Error();
      if(item.state==='interrupted')throw Error();
      if(item.state==='complete'){
        if(!item.exists||item.fileSize<=0||/^(text\/|application\/json)/i.test(item.mime))throw Error();
        j.done=true;
        j.box.checked=false;
        j.state.textContent='✓ '+item.fileSize.toLocaleString('ru')+' Б';
        return;
      }
      j.state.textContent=item.paused?'Пауза':item.totalBytes>0?Math.floor(100*item.bytesReceived/item.totalBytes)+'%':'Загрузка…';
      await new Promise(resolve=>setTimeout(resolve,400));
    }
  }catch{
    j.failed=true;
    j.state.textContent='Проверьте загрузки';
    if(id===undefined)j.retry=true;
    else{
      const [item]=await chrome.downloads.search({id}).catch(()=>[]);
      if(item?.state==='interrupted')j.retry=true;
    }
  }finally{refresh();}
}
el('save').onclick=async()=>{
  if(running)return;
  running=true;
  const queue=jobs.filter(j=>j.box.checked&&!j.box.disabled);
  for(const j of jobs)j.box.disabled=true;
  for(const j of queue)j.state.textContent='В очереди';
  refresh();
  async function worker(){while(queue.length)await download(queue.shift());}
  try{await Promise.all([worker(),worker()]);}
  finally{
    running=false;
    for(const j of jobs)if(!j.done&&(!j.box.checked||j.retry))j.box.disabled=false;
    refresh();
  }
};
async function scan(){
  const tab=Number(new URLSearchParams(location.search).get('tab'));
  const {origin,links}=await chrome.tabs.sendMessage(tab,{type:'md-links'});
  el('origin').textContent=origin;
  for(const url of links){
    const row=document.createElement('label'),box=document.createElement('input'),title=document.createElement('b'),state=document.createElement('span');
    let name=new URL(url).pathname.split('/').pop();
    try{name=decodeURIComponent(name);}catch{}
    name=name.replace(/[^\p{L}\p{N}_. -]/gu,'_').replace(/^[. ]+/,'').slice(-80);
    if(!name||name.startsWith('.'))name='media'+name;
    title.textContent=name;
    box.type='checkbox';box.checked=true;box.onchange=refresh;
    row.append(box,title,state);el('rows').append(row);
    jobs.push({url,name,box,state});
  }
  if(!jobs.length)el('summary').textContent='Подходящих ссылок нет. Для загрузки нужна прямая ссылка с атрибутом download.';
}
scan().catch(()=>{el('summary').textContent='Страница недоступна. Обновите исходную вкладку и повторите выбор.';}).finally(refresh);
