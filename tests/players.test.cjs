const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const YVD=require('../cards.js');
const dzen='https://dzen.ru/video/watch/60a95202b5c7ac20986b6ef6';
const vk='https://vkvideo.ru/video-234113842_456242445';
function details(url,visible=true){return {getClientRects:()=>visible?[{}]:[],querySelectorAll:()=>[{href:url}],querySelector:()=>({textContent:'Текущее видео'})};}
test('Yandex preview takes visible current player source, never a related card',()=>{
 const hidden=details('https://ok.ru/video/99',false),visible=details(dzen.replace('https:','http:'));
 const doc={querySelectorAll:s=>{assert.equal(s,'.VideoViewer-Details');return[hidden,visible]}};
 assert.equal(YVD.currentVideo(doc,'https://ya.ru/video/preview/1746664196934773455').url,dzen);
 assert.equal(YVD.currentVideo({querySelectorAll:()=>[]},'https://ya.ru/video/preview/1'),null);
 assert.equal(YVD.currentVideo(doc,'https://ya.ru/video/search'),null);
 assert.equal(YVD.currentVideo(doc,'https://example.com/video/preview/1').url,'https://example.com/video/preview/1');
});
test('VK uses current URL, ignores recommendation links, leaves non-video routes',()=>{
 const doc={title:'VK current',querySelector:()=>null,querySelectorAll:()=>{throw Error('must not inspect recommendations')}};
 assert.deepEqual(YVD.currentVideo(doc,vk),{url:vk,title:'VK current'});
 assert.equal(YVD.currentVideo(doc,'https://vkvideo.ru/'),null);
 assert.equal(YVD.currentVideo(doc,'https://vkvideo.ru/video-123_456').url,'https://vkvideo.ru/video-123_456');
 assert.equal(YVD.currentVideo(doc,'https://example.com/video-123_456').url,'https://example.com/video-123_456');
});
test('source checks and existing search extraction retained',()=>{
 for(const bad of ['file:///tmp/a','https://ok.ru:123/video/1','https://u:p@ok.ru/video/1','https://ok.ru.evil.test/video/1'])assert.equal(YVD.sourceURL(bad),null);
 assert.equal(YVD.extract(details('http://ok.ru/video/123')).url,'https://ok.ru/video/123');
});
const event=()=>({listeners:[],addListener(fn){this.listeners.push(fn)}});
test('worker accepts exact VK video and Yandex; rejects other senders; keeps progress/cancel',()=>{
 const ports=[],sent=[];
 const chrome={runtime:{onMessage:event(),lastError:null,connectNative(){const p={onMessage:event(),onDisconnect:event(),sent:[],postMessage(m){this.sent.push(m)},disconnect(){for(const f of this.onDisconnect.listeners)f()}};ports.push(p);return p}},tabs:{onRemoved:event(),sendMessage(tab,m){sent.push(m);return Promise.resolve()}}};
 vm.runInNewContext(fs.readFileSync(require.resolve('../background.js'),'utf8'),{chrome,URL,YVD,Map,importScripts(){}});
 const listener=chrome.runtime.onMessage.listeners[0];
 function send(type,url,senderURL=vk,quality='best'){let reply;listener({type,url,quality},{tab:{id:1},url:senderURL},x=>reply=x);return reply;}
 assert.equal(send('yvd-start',vk,'https://localhost/video-123_456'),undefined);
 assert.equal(send('yvd-start',vk,'file:///tmp/page'),undefined);
 assert.ok(Array.isArray(send('yvd-status',null,'https://vkvideo.ru/')));
 assert.equal(ports.length,0);
 assert.ok(send('yvd-start',vk).ok);assert.equal(ports.length,1);
 assert.ok(send('yvd-start',vk).error);assert.equal(ports.length,1);
 ports[0].onMessage.listeners[0]({status:'progress',percent:50,text:'50%'});assert.equal(sent.at(-1).percent,50);
 assert.ok(send('yvd-cancel',vk).ok);assert.equal(ports[0].sent.at(-1).action,'cancel');
 ports[0].onMessage.listeners[0]({status:'done',filename:'file.mp4'});assert.equal(sent.at(-1).status,'done');
 assert.ok(send('yvd-start',dzen,'https://ya.ru/video/preview/1','720').ok);assert.equal(ports.at(-1).sent[0].quality,'720');
});
function findUI(node,id){if(node.id===id)return node;for(const child of [...node.children,...(node.shadowRoot?[node.shadowRoot]:[])]){const found=findUI(child,id);if(found)return found;}return undefined;}
function cardControls(body){return body.children.flatMap(h=>h.shadowRoot?.children||[]).filter(x=>(x.className||'').split(' ').includes('card'));}
class El{
 constructor(tag){this.tag=tag;this.children=[];this.dataset={};this.listeners={};this.attrs={};this.parent=null;this.style={};}
 attachShadow(){this.shadowRoot=new El('shadow');return this.shadowRoot;}
 append(...items){for(const x of items){x.parent=this;this.children.push(x)}}
 replaceChildren(...items){this.children=[];this.append(...items)}
 setAttribute(k,v){this.attrs[k]=v}
 addEventListener(k,fn){this.listeners[k]=fn}
 remove(){if(this.parent)this.parent.children=this.parent.children.filter(x=>x!==this)}
}
test('current-video panel updates across SPA routes, sends exact URL, and removes on leaving video',async()=>{
 const body=new El('body'),requests=[],loc={href:vk};let interval,receive;
 const doc={body,title:'VK current',createElement:tag=>new El(tag),getElementById:id=>findUI(body,id),querySelector:()=>null,querySelectorAll:()=>[]};
 const chrome={runtime:{onMessage:{addListener:f=>receive=f},sendMessage:async m=>{requests.push(m);return m.type==='yvd-status'?[]:{ok:true}}}};
 let storageChanged;const prefs={placement:'top-left',showCurrentPanel:true,quality:'480'};chrome.storage={local:{get:async()=>prefs},onChanged:{addListener:f=>storageChanged=f}};
 const context={document:doc,location:loc,chrome,YVD,Element:El,Map,JSON,MutationObserver:class{observe(){}},window:{addEventListener(){}},setInterval:f=>interval=f,setTimeout,clearTimeout};
 vm.runInNewContext(fs.readFileSync(require.resolve('../content.js'),'utf8'),context);
 await Promise.resolve();
 let panel=doc.getElementById('yvd-current');assert.ok(panel);assert.equal(body.children.length,1);
 let button=panel.children.find(x=>x.tag==='button');assert.equal(button.textContent,'↓ Скачать текущее видео');
 await button.listeners.click({preventDefault(){},stopPropagation(){}});assert.equal(requests.at(-1).url,vk);assert.equal(requests.at(-1).quality,'480');
 receive({type:'yvd-state',url:vk,status:'progress',text:'50%'});
 button=panel.children.find(x=>x.tag==='button');assert.equal(button.textContent,'Отменить');
 await button.listeners.click({preventDefault(){},stopPropagation(){}});assert.equal(requests.at(-1).type,'yvd-cancel');
 loc.href='https://vkvideo.ru/video-123_456';interval();await new Promise(r=>setTimeout(r,450));panel=doc.getElementById('yvd-current');assert.equal(body.children.length,1);
 button=panel.children.find(x=>x.tag==='button');await button.listeners.click({preventDefault(){},stopPropagation(){}});assert.equal(requests.at(-1).url,loc.href);
 loc.href='https://vkvideo.ru/';interval();await new Promise(r=>setTimeout(r,450));assert.equal(doc.getElementById('yvd-current'),undefined);
 loc.href=vk;prefs.showCurrentPanel=false;storageChanged({showCurrentPanel:{newValue:false}},'local');await Promise.resolve();assert.equal(doc.getElementById('yvd-current'),undefined);
 prefs.showCurrentPanel=true;storageChanged({showCurrentPanel:{newValue:true}},'local');await Promise.resolve();assert.ok(doc.getElementById('yvd-current'));
});
test('manifest identity retained; code parses; exact requested video pages covered',()=>{
 const manifest=JSON.parse(fs.readFileSync(require.resolve('../manifest.json'),'utf8'));
 const crypto=require('node:crypto'),hex=crypto.createHash('sha256').update(Buffer.from(manifest.key,'base64')).digest('hex').slice(0,32);
 assert.equal([...hex].map(x=>String.fromCharCode(97+parseInt(x,16))).join(''),'hdokhbookocbnojobgeihfenlfgkfchh');
 assert.deepEqual(manifest.permissions,['nativeMessaging','storage','alarms','declarativeNetRequestWithHostAccess','downloads']);
 assert.deepEqual(manifest.host_permissions,['https://raw.githubusercontent.com/*','https://xvideos.com/*','https://www.xvideos.com/*','https://xv-ru.com/*','https://www.xv-ru.com/*']);
 assert.ok(manifest.content_scripts[0].matches.includes('https://*/*'));
 for(const file of ['cards.js','content.js','background.js'])new vm.Script(fs.readFileSync(require.resolve('../'+file),'utf8'));
});
test('VK sidebar controls use their own card, do not navigate player, and survive dynamic updates without duplicates',async()=>{
 const body=new El('body'),requests=[],cards=[];let changed,receive;
 function makeCard(url,title){
  const card=new El('div'),info=new El('div');card.url=url;card.videoTitle=title;
  card.querySelector=s=>s===':scope > .yvd-tools'?card.children.find(x=>x.className==='yvd-tools'):{textContent:card.videoTitle};
  card.querySelectorAll=()=>[{href:card.url}];
  info.querySelector=()=>info.children.find(x=>x.className==='yvd-tools');
  card.append(info);return {card,info};
 }
 const first=makeCard('https://vkvideo.ru/video-234113842_456242432','Боковой ролик');cards.push(first.card);
 const loc={href:vk};
 const doc={body,title:'Основной ролик',createElement:tag=>new El(tag),getElementById:id=>findUI(body,id),querySelector:()=>null,querySelectorAll:s=>s.includes('video_card_layout')?cards:[]};
 const chrome={runtime:{onMessage:{addListener:f=>receive=f},sendMessage:async m=>{requests.push(m);return m.type==='yvd-status'?[]:{ok:true}}}};
 vm.runInNewContext(fs.readFileSync(require.resolve('../content.js'),'utf8'),{document:doc,location:loc,chrome,YVD,Element:El,Map,JSON,MutationObserver:class{constructor(f){changed=f}observe(){}},window:{addEventListener(){}},setInterval(){},setTimeout(f){f();return 0},clearTimeout(){}});
 await Promise.resolve();
 assert.equal(first.card.children.length,1);assert.equal(cardControls(body).length,1);
 let ui=cardControls(body)[0],button=ui.children.find(x=>x.tag==='button');
 await button.listeners.click({preventDefault(){},stopPropagation(){}});
 assert.equal(requests.at(-1).url,first.card.url);assert.equal(loc.href,vk);
 receive({type:'yvd-state',url:first.card.url,status:'progress',text:'50%'});
 assert.equal(first.card.children.length,1);assert.equal(cardControls(body).length,1);assert.equal(cardControls(body)[0].children.find(x=>x.tag==='button').textContent,'Отменить');
 const second=makeCard('https://vkvideo.ru/video-123_999','Подгруженный ролик');cards.push(second.card);changed([{target:{}}]);
 assert.equal(first.card.children.length,1);assert.equal(second.card.children.length,1);assert.equal(cardControls(body).length,2);
 button=cardControls(body)[1].children.find(x=>x.tag==='button');await button.listeners.click({preventDefault(){},stopPropagation(){}});
 assert.equal(requests.at(-1).url,second.card.url);assert.equal(loc.href,vk);
});
test('popup native commands require exact own popup sender, never accept an input path',async()=>{
 const native=[],id='test-extension',chrome={runtime:{id,getURL:p=>'chrome-extension://'+id+'/'+p,onMessage:event(),sendNativeMessage:async(host,msg)=>{native.push(msg);return {status:'ready'}}},tabs:{onRemoved:event()}};
 vm.runInNewContext(fs.readFileSync(require.resolve('../background.js'),'utf8'),{chrome,URL,YVD,Map,importScripts(){}});
 const listener=chrome.runtime.onMessage.listeners[0];let result;
 const popup={id,url:chrome.runtime.getURL('popup.html')};
 listener({type:'yvd-open-folder',path:'/etc'},{id,url:'https://vkvideo.ru/video-123_456'},x=>result=x);assert.equal(native.length,0);
 listener({type:'yvd-open-folder',path:'/etc'},{id:'other',url:popup.url},x=>result=x);assert.equal(native.length,0);
 assert.equal(listener({type:'yvd-helper-status'},popup,x=>result=x),true);await Promise.resolve();assert.equal(native.at(-1).action,'ping');assert.equal(result.status,'ready');
 listener({type:'yvd-open-folder',path:'/etc'},popup,x=>result=x);await Promise.resolve();assert.equal(JSON.stringify(native.at(-1)),JSON.stringify({action:'open-folder'}));
});
test('popup shows current video, forwards download/cancel, probes helper and opens fixed folder',async()=>{
 const elements=new Map(),requests=[];let poll;
 for(const id of ['batch','search','filter','counts','video-title','download','status','page-hint','helper','check-helper','folder','folder-status','version','placement','show-current-panel','settings-status'])elements.set(id,new El('div'));
 elements.get('search').value='';elements.get('filter').value='';
 const doc={getElementById:id=>elements.get(id)},page={supported:true,current:{url:vk,title:'Текущий VK'},state:null};
 const chrome={runtime:{getManifest:()=>({version:'1.2.0'}),sendMessage:async msg=>{requests.push(msg);return {status:msg.type==='yvd-helper-status'?'ready':'done'}}},tabs:{query:async q=>{assert.deepEqual(JSON.parse(JSON.stringify(q)),{active:true,currentWindow:true});return[{id:9}]},sendMessage:async(id,msg)=>{assert.equal(id,9);requests.push(msg);if(msg.type==='yvd-page-info')return page;page.state={status:page.state?'cancelled':'progress',text:'Скачивание…'};return{ok:true}}}};
 chrome.storage={local:{get:async()=>({placement:'top-left',showCurrentPanel:false}),set:async value=>requests.push({settings:value})}};
 vm.runInNewContext(fs.readFileSync(require.resolve('../popup.js'),'utf8'),{document:doc,chrome,setInterval:f=>poll=f});
 await new Promise(r=>setImmediate(r));
 assert.equal(elements.get('video-title').textContent,'Текущий VK');assert.equal(elements.get('helper').textContent,'● Помощник готов');assert.equal(elements.get('download').disabled,false);
 await elements.get('download').listeners.click();assert.equal(elements.get('download').textContent,'Отменить скачивание');
 await elements.get('download').listeners.click();assert.equal(elements.get('download').textContent,'↓ Скачать видео');
 await elements.get('folder').listeners.click();assert.equal(elements.get('folder-status').textContent,'Папка открыта в Finder.');
 elements.get('placement').value='bottom-right';elements.get('show-current-panel').checked=true;await elements.get('placement').listeners.change();assert.equal(requests.at(-1).settings.placement,'bottom-right');assert.equal(requests.at(-1).settings.showCurrentPanel,true);
 page.current=null;page.cards=5;await poll();assert.equal(elements.get('download').disabled,true);assert.ok(elements.get('page-hint').textContent.includes('5'));
});
test('logo assets are valid PNGs at every Chrome size; popup scripts parse',()=>{
 for(const n of [16,32,48,128]){const b=fs.readFileSync(require.resolve('../icons/icon'+n+'.png'));assert.equal(b.readUInt32BE(16),n);assert.equal(b.readUInt32BE(20),n);}
 new vm.Script(fs.readFileSync(require.resolve('../popup.js'),'utf8'));
 const html=fs.readFileSync(require.resolve('../popup.html'),'utf8');assert.ok(html.includes('src="popup.js"'));assert.ok(!/<script(?![^>]*\bsrc=)/.test(html));
});
test('native protocol and helper commands',()=>{require('node:child_process').execFileSync('python3',[require.resolve('./native_test.py')],{stdio:'pipe'});});
test('generic cards work on an arbitrary host without a per-site selector',()=>{
 const image={alt:'Generic video'},card={tagName:'ARTICLE',parentElement:{tagName:'BODY'},querySelector:()=>image,getBoundingClientRect:()=>({width:320,height:200})};
 const anchor={href:'https://example.com/video/42',title:'Независимый ролик',getClientRects:()=>[{}],closest:()=>null,parentElement:card};card.querySelectorAll=()=>[anchor];
 const doc={querySelectorAll:s=>s==='a[href]'?[anchor]:[]};
 const result=YVD.genericCards(doc);assert.equal(result.length,1);assert.equal(result[0].element,card);assert.equal(result[0].info.url,anchor.href);
 card.querySelectorAll=()=>[anchor,{href:'https://example.com/video/43'}];assert.equal(YVD.genericCards(doc).length,0);
});
test('generic current video supports Mail, OK, direct HTML5 media and rejects local targets',()=>{
 const doc={title:'Любой сайт',querySelector:()=>null};
 for(const url of ['https://my.mail.ru/mail/person/video/_myvideo/26.html','https://ok.ru/video/222405395773','https://example.com/video/1'])assert.equal(YVD.currentVideo(doc,url).url,url);
 const media={currentSrc:'https://cdn.example.com/clip.mp4'};
 assert.equal(YVD.currentVideo({title:'HTML5',querySelector:s=>s==='video'?media:null},'https://example.com/article').url,'https://example.com/article');
 for(const url of ['file:///tmp/a','https://u:p@example.com/video/1','http://127.0.0.1/video/1','http://192.168.1.1/clip.mp4'])assert.equal(YVD.publicURL(url),null);
});
test('floating current panel is off by default while popup still receives current video',async()=>{
 const body=new El('body'),doc={body,title:'Current',createElement:tag=>new El(tag),getElementById:id=>findUI(body,id),querySelector:()=>null,querySelectorAll:()=>[]};let listener;
 const chrome={runtime:{id:'self',getURL:p=>'chrome-extension://self/'+p,onMessage:{addListener:f=>listener=f},sendMessage:async()=>[]}};
 vm.runInNewContext(fs.readFileSync(require.resolve('../content.js'),'utf8'),{document:doc,location:{href:vk},chrome,YVD,Element:El,Map,JSON,MutationObserver:class{observe(){}},window:{addEventListener(){}},setInterval(){},setTimeout,clearTimeout});await Promise.resolve();
 assert.equal(doc.getElementById('yvd-current'),undefined);let reply;
 listener({type:'yvd-page-info'},{id:'self',url:chrome.runtime.getURL('popup.html')},r=>reply=r);assert.equal(reply.current.url,vk);
});
test('generic detection skips off-screen cards, navigation and current-video links',()=>{
 const card={tagName:'ARTICLE',parentElement:{tagName:'BODY'},querySelector:()=>({alt:'thumb'}),getBoundingClientRect:()=>({width:320,height:200})};
 const a={href:'https://example.com/video/42',title:'Video',textContent:'Video',getClientRects:()=>[{}],getBoundingClientRect:()=>({top:4000,bottom:4200}),closest:()=>null,parentElement:card};card.querySelectorAll=()=>[a];
 const doc={URL:'https://example.com/video/1',querySelectorAll:s=>s==='a[href]'?[a]:[]};
 assert.equal(YVD.genericCards(doc).length,0);
 a.getBoundingClientRect=()=>({top:0,bottom:200});a.href=doc.URL;assert.equal(YVD.genericCards(doc).length,0);
 a.href='https://example.com/video/42';a.textContent='Войти';assert.equal(YVD.genericCards(doc).length,0);
 a.textContent='Video';a.closest=()=>({tagName:'NAV'});assert.equal(YVD.genericCards(doc).length,0);
});

test('explicit search source supports legacy Mail and arbitrary publisher paths without selecting channel links',()=>{
 for(const url of ['http://video.mail.ru/mail/vitalik_67_2010/_myvideo/49.html','https://publisher.example/articles/42.html']){
  const card={querySelector:s=>s==='a.VideoHostExtended-Host[href]'?{href:url}:{textContent:'Source title'},querySelectorAll:()=>[{href:'https://yandex.ru/video/search?text=channel'}]};
  assert.deepEqual(YVD.extract(card),{url,title:'Source title'});
 }
 const bad={querySelector:s=>s==='a.VideoHostExtended-Host[href]'?{href:'http://localhost/private'}:{textContent:'x'},querySelectorAll:()=>[]};
 assert.equal(YVD.extract(bad),null);
});

test('overlay clears before route rescan and hides cards covered by a player at the same URL',()=>{
 const body=new El('body'),loc={href:vk},events={},timers=[];let tick,mutation,covered=false;
 const card=new El('div');card.isConnected=true;card.contains=e=>e===card;
 card.getBoundingClientRect=()=>({left:10,top:10,right:210,bottom:130,width:200,height:120});
 card.querySelectorAll=()=>[];
 const doc={body,title:'test',createElement:t=>new El(t),querySelectorAll:()=>[],querySelector:()=>null,elementsFromPoint:()=>covered?[{}]:[card]};
 const chrome={runtime:{onMessage:{addListener(){}},sendMessage:async()=>[]}};
 const shared={...YVD,genericCards:()=>[{element:card,info:{url:'https://ok.ru/video/99',title:'Card'}}]};
 vm.runInNewContext(fs.readFileSync(require.resolve('../content.js'),'utf8'),{document:doc,location:loc,chrome,YVD:shared,innerWidth:1000,innerHeight:800,MutationObserver:class{constructor(f){mutation=f}observe(){}},window:{addEventListener:(k,f)=>events[k]=f},setTimeout:f=>{timers.push(f);return timers.length},clearTimeout(){},setInterval:f=>tick=f});
 assert.equal(cardControls(body).length,1);assert.equal(cardControls(body)[0].style.display,'flex');
 covered=true;tick();assert.equal(cardControls(body)[0].style.display,'none');
 covered=false;tick();assert.equal(cardControls(body)[0].style.display,'flex');
 loc.href='https://vkvideo.ru/video-123_456';tick();assert.equal(cardControls(body).length,0);
 timers.shift()();assert.equal(cardControls(body).length,1);
 card.isConnected=false;mutation();assert.equal(cardControls(body).length,0);
 card.isConnected=true;timers.shift()();assert.equal(cardControls(body).length,1);
 events.pagehide();assert.equal(cardControls(body).length,0);
 events.pageshow();timers.shift()();assert.equal(cardControls(body).length,1);
});

test('version checks compare numeric components, cache safely, reject invalid metadata and restrict popup caller',async()=>{
 const {newer}=require('../updates.js');assert.ok(newer('2.10.0','2.9.0'));assert.ok(!newer('2.1','2.1.0'));assert.ok(!newer('<script>','2.0'));assert.ok(!newer('1.9','2.0'));
 const id='update-test',calls=[],messages=event(),alarms=event();let saved,body='{"version":"2.10.0","download":"https://evil.example/"}',fail=false;
 const chrome={runtime:{id,getURL:p=>'chrome-extension://'+id+'/'+p,getManifest:()=>({version:'2.1.0'}),onMessage:messages},storage:{local:{get:async()=>({updateCheck:saved}),set:async x=>saved=x.updateCheck}},alarms:{onAlarm:alarms,get:async()=>null,create:async(...args)=>calls.push({alarm:args})}};
 const fetch=async(url,opts)=>{calls.push({url,opts});if(fail)throw Error('offline');return {ok:true,text:async()=>body}};
 vm.runInNewContext(fs.readFileSync(require.resolve('../updates.js'),'utf8'),{chrome,fetch,AbortSignal,Date,JSON,module:{exports:{}}});
 await new Promise(r=>setImmediate(r));assert.equal(saved.latest,'2.10.0');assert.equal(calls.filter(x=>x.url).length,1);
 const listener=messages.listeners[0];let reply;
 assert.equal(listener({type:'yvd-check-update'},{id,url:'https://example.com/'},r=>reply=r),undefined);
 const popup={id,url:chrome.runtime.getURL('popup.html')};
 listener({type:'yvd-check-update'},popup,r=>reply=r);await new Promise(r=>setImmediate(r));assert.equal(calls.filter(x=>x.url).length,1);assert.ok(reply.available);assert.equal(reply.archive,'https://github.com/ikulichkov/yandex-video-downloader/archive/refs/heads/main.zip');
 body='{"version":"not-a-version"}';listener({type:'yvd-check-update',force:true},popup,r=>reply=r);await new Promise(r=>setImmediate(r));assert.equal(reply.status,'error');assert.equal(reply.latest,'2.10.0');
 fail=true;listener({type:'yvd-check-update',force:true},popup,r=>reply=r);await new Promise(r=>setImmediate(r));assert.equal(reply.status,'error');assert.ok(reply.available);
 for(const c of calls.filter(x=>x.url)){assert.equal(c.url,'https://raw.githubusercontent.com/ikulichkov/yandex-video-downloader/main/manifest.json');assert.equal(c.opts.credentials,'omit');assert.equal(c.opts.redirect,'error');}
 assert.equal(calls.find(x=>x.alarm).alarm[1].periodInMinutes,360);
});

test('popup offers update archive and persists user quality',async()=>{
 const elements=new Map(),requests=[];
 for(const id of ['batch','search','filter','counts','video-title','download','status','page-hint','helper','check-helper','folder','folder-status','version','placement','show-current-panel','settings-status','quality','helper-hint','update-status','check-update','download-update'])elements.set(id,new El('div'));
 elements.get('search').value='';elements.get('filter').value='';
 const chrome={runtime:{getManifest:()=>({version:'2.1.0'}),sendMessage:async m=>{requests.push(m);return m.type==='yvd-check-update'?{status:'ok',available:true,current:'2.1.0',latest:'2.2.0',archive:'https://evil.example/'}:{status:'ready',version:'2.2.1'}}},tabs:{query:async()=>[],sendMessage:async()=>null},storage:{local:{get:async()=>({placement:'top-left',showCurrentPanel:false,quality:'720'}),set:async m=>requests.push(m)}}};
 vm.runInNewContext(fs.readFileSync(require.resolve('../popup.js'),'utf8'),{document:{getElementById:id=>elements.get(id)},chrome,setInterval(){}});
 await new Promise(r=>setImmediate(r));assert.equal(elements.get('quality').value,'720');assert.ok(elements.get('helper-hint').textContent.includes('2.2.1'));assert.ok(elements.get('helper-hint').textContent.includes('install-windows.cmd'));assert.equal(elements.get('download-update').hidden,false);assert.equal(elements.get('download-update').href,'https://github.com/ikulichkov/yandex-video-downloader/archive/refs/heads/main.zip');
 elements.get('quality').value='best';await elements.get('quality').listeners.change();assert.equal(requests.at(-1).quality,'best');
 await elements.get('check-update').listeners.click();assert.equal(requests.at(-1).force,true);
});

test('download manager controls jobs across tabs, preserves downloads after tab close, gates history deletion',async()=>{
 const id='manager',ports=[],native=[],saved=[];
 const chrome={runtime:{id,getURL:p=>'chrome-extension://'+id+'/'+p,onMessage:event(),lastError:null,sendNativeMessage:async(h,m)=>{native.push(m);return{status:'done'}},connectNative(){const p={onMessage:event(),onDisconnect:event(),sent:[],postMessage(m){this.sent.push(m)},disconnect(){}};ports.push(p);return p}},tabs:{onRemoved:event(),sendMessage:async()=>{}},storage:{local:{get:async()=>({}),set:async x=>saved.push(x)}}};
 vm.runInNewContext(fs.readFileSync(require.resolve('../background.js'),'utf8'),{chrome,URL,YVD,Map,Date,importScripts(){}});
 const listener=chrome.runtime.onMessage.listeners[0],popup={id,url:chrome.runtime.getURL('popup.html')},page={id,url:vk,tab:{id:4}};
 const call=(m,sender=popup)=>new Promise(resolve=>listener(m,sender,resolve));
 let response;listener({type:'yvd-downloads'},page,r=>response=r);assert.equal(response,undefined);
 assert.ok((await call({type:'yvd-start',url:vk,title:'Title',quality:'720'},page)).ok);
 chrome.tabs.onRemoved.listeners[0](4);assert.equal(ports[0].sent.length,1);
 let jobs=await call({type:'yvd-downloads'});assert.equal(jobs[0].title,'Title');assert.equal(jobs[0].quality,'720');
 assert.ok((await call({type:'yvd-remove-job',url:vk})).error);
 await call({type:'yvd-cancel-job',url:vk});assert.equal(ports[0].sent.at(-1).action,'cancel');
 ports[0].onMessage.listeners[0]({status:'cancelled'});await call({type:'yvd-retry-job',url:vk});assert.equal(ports[1].sent[0].quality,'720');
 ports[1].onMessage.listeners[0]({status:'done',filename:'/fixed/download/video.mp4'});
 await call({type:'yvd-remove-job',url:vk,trashFile:true});assert.equal(native[0].action,'trash-file');assert.equal(native[0].filename,'/fixed/download/video.mp4');
 assert.equal((await call({type:'yvd-downloads'})).length,0);assert.ok(saved.length);
});

test('persisted active downloads become interrupted rather than claiming to run after worker restart',async()=>{
 const id='restore',chrome={runtime:{id,getURL:p=>'chrome-extension://'+id+'/'+p,onMessage:event()},tabs:{onRemoved:event()},storage:{local:{get:async()=>({downloadHistory:[{url:vk,title:'Restored',status:'progress'}]})}}};
 vm.runInNewContext(fs.readFileSync(require.resolve('../background.js'),'utf8'),{chrome,URL,YVD,Map,Date,importScripts(){}});
 const jobs=await new Promise(resolve=>chrome.runtime.onMessage.listeners[0]({type:'yvd-downloads'},{id,url:chrome.runtime.getURL('popup.html')},resolve));
 assert.equal(jobs[0].status,'error');assert.ok(jobs[0].text.includes('перезапуском'));
});

test('downloaded memory survives restart/new tabs and history removal; trash clears the mark',async()=>{
 const id='memory';let saved={downloadHistory:[{url:vk,title:'Saved',status:'done',filename:'/fixed/video.mp4'}]};
 function boot(){
  const chrome={runtime:{id,getURL:p=>'chrome-extension://'+id+'/'+p,onMessage:event(),sendNativeMessage:async()=>({status:'done'})},tabs:{onRemoved:event()},storage:{local:{get:async()=>JSON.parse(JSON.stringify(saved)),set:async x=>saved={...saved,...JSON.parse(JSON.stringify(x))}}}};
  vm.runInNewContext(fs.readFileSync(require.resolve('../background.js'),'utf8'),{chrome,YVD,Map,Date,importScripts(){}});
  return (msg,popup=false)=>new Promise(resolve=>chrome.runtime.onMessage.listeners[0](msg,popup?{id,url:chrome.runtime.getURL('popup.html')}:{id,url:'https://yandex.ru/video/search?text=test',tab:{id:99}},resolve));
 }
 let call=boot();let states=await call({type:'yvd-status'});assert.equal(states[0].downloaded,true);
 await call({type:'yvd-remove-job',url:vk},true);assert.equal((await call({type:'yvd-status'}))[0].downloaded,true);
 call=boot();states=await call({type:'yvd-status'});assert.equal(states[0].url,vk);assert.equal(states[0].downloaded,true);
 saved.downloadHistory=[{url:vk,title:'Saved',status:'done',filename:'/fixed/video.mp4'}];call=boot();
 await call({type:'yvd-remove-job',url:vk,trashFile:true},true);assert.equal((await call({type:'yvd-status'})).length,0);
 call=boot();assert.equal((await call({type:'yvd-status'})).length,0);
});

test('saved card has a compact green check and still permits another download',async()=>{
 const body=new El('body'),requests=[],url='https://ok.ru/video/99';let receive,storageChanged,list=[{url,status:'done',downloaded:true}];
 const card=new El('div');card.querySelectorAll=()=>[];
 const doc={body,title:'test',createElement:t=>new El(t),querySelectorAll:()=>[],querySelector:()=>null};
 const chrome={runtime:{onMessage:{addListener:f=>receive=f},sendMessage:async m=>{requests.push(m);return m.type==='yvd-status'?list:{ok:true}}},storage:{local:{get:async()=>({placement:'top-left',showCurrentPanel:false})},onChanged:{addListener:f=>storageChanged=f}}};
 vm.runInNewContext(fs.readFileSync(require.resolve('../content.js'),'utf8'),{document:doc,location:{href:vk},chrome,YVD:{...YVD,genericCards:()=>[{element:card,info:{url,title:'Saved card'}}]},Map,JSON,MutationObserver:class{observe(){}},window:{addEventListener(){}},setInterval(){},setTimeout,clearTimeout});
 await new Promise(r=>setImmediate(r));let button=cardControls(body)[0].children.find(x=>x.tag==='button');assert.equal(button.textContent,'✓');assert.equal(button.className,'downloaded');assert.ok(button.attrs['aria-label'].includes('Скачать ещё'));
 await button.listeners.click({preventDefault(){},stopPropagation(){}});assert.equal(requests.at(-1).type,'yvd-start');
 list=[];storageChanged({downloadedVideos:{newValue:[]}},'local');await new Promise(r=>setImmediate(r));button=cardControls(body)[0].children.find(x=>x.tag==='button');assert.equal(button.textContent,'↓');assert.notEqual(button.className,'downloaded');
});

test('ad-first players never select ad src as current content; explicitly marked ad cards are excluded',()=>{
 const ad={currentSrc:'https://cdn.example/advert.mp4',closest:()=>({})};
 const main={currentSrc:'https://cdn.example/main.mp4',closest:()=>null};
 const page='https://publisher.example/articles/42';
 const doc={title:'Main content',querySelector:()=>null,querySelectorAll:s=>s==='video'?[ad,main]:[]};
 assert.equal(YVD.currentVideo(doc,page).url,page);
 main.currentSrc='https://cdn.example/preroll.mp4';assert.equal(YVD.currentVideo(doc,page).url,page);
 doc.querySelectorAll=s=>s==='video'?[ad]:[];assert.equal(YVD.currentVideo(doc,page),null);
 assert.equal(YVD.isAd({name:'google_ads_iframe_42',closest:()=>null}),true);
 assert.equal(YVD.extract({closest:()=>({}),querySelector:()=>{throw Error('must not extract ad')}}),null);
 const anchor={href:'https://publisher.example/video/42',closest:()=>({}),getClientRects:()=>[{}]};
 assert.equal(YVD.genericCards({querySelectorAll:s=>s==='a[href]'?[anchor]:[]}).length,0);
});

test('concurrency defaults to five; saved/live limits gate starts atomically without stopping existing jobs',async()=>{
 function boot(value,delayed=false){
  let hydrate;const ports=[],changes=event(),chrome={runtime:{id:'limit',getURL:p=>'chrome-extension://limit/'+p,onMessage:event(),connectNative(){const p={onMessage:event(),onDisconnect:event(),sent:[],postMessage(m){this.sent.push(m)},disconnect(){}};ports.push(p);return p}},tabs:{onRemoved:event(),sendMessage:async()=>{}},storage:{onChanged:changes,local:{get:()=>delayed?new Promise(r=>hydrate=r):Promise.resolve({maxConcurrentDownloads:value}),set:async()=>{}}}};
  vm.runInNewContext(fs.readFileSync(require.resolve('../background.js'),'utf8'),{chrome,YVD,Map,Date,importScripts(){}});
  const start=n=>new Promise(resolve=>{assert.equal(chrome.runtime.onMessage.listeners[0]({type:'yvd-start',url:'https://example.com/video/'+n},{id:'limit',url:vk,tab:{id:n}},resolve),true)});
  return {ports,start,change:v=>changes.listeners[0]({maxConcurrentDownloads:{newValue:v}},'local'),hydrate:()=>hydrate({maxConcurrentDownloads:value})};
 }
 let h=boot(undefined);const replies=await Promise.all(Array.from({length:6},(_,n)=>h.start(n)));
 assert.equal(replies.filter(x=>x.ok).length,5);assert.ok(replies[5].error.includes('(5)'));assert.equal(h.ports.length,5);
 h.change(1);assert.ok((await h.start(7)).error.includes('(1)'));assert.equal(h.ports.flatMap(p=>p.sent).filter(x=>x.action==='cancel').length,0);
 h.change(6);assert.ok((await h.start(7)).ok);assert.equal(h.ports.length,6);
 h=boot(2,true);const pending=h.start(1);assert.equal(h.ports.length,0);h.hydrate();assert.ok((await pending).ok);assert.ok((await h.start(2)).ok);assert.ok((await h.start(3)).error.includes('(2)'));
 h=boot(1,true);h.change(3);h.hydrate();assert.ok((await h.start(1)).ok);assert.ok((await h.start(2)).ok);assert.ok((await h.start(3)).ok);assert.ok((await h.start(4)).error.includes('(3)'));
 h=boot(-9);for(let n=0;n<5;n++)assert.ok((await h.start(n)).ok);assert.ok((await h.start(8)).error.includes('(5)'));
});

test('popup loads default-five concurrency and saves only valid whole values',async()=>{
 const elements=new Map(),writes=[];
 for(const id of ['batch','search','filter','counts','video-title','download','status','page-hint','helper','check-helper','folder','folder-status','version','max-concurrent-downloads','concurrency-status'])elements.set(id,new El('div'));
 elements.get('search').value='';elements.get('filter').value='';
 const chrome={runtime:{getManifest:()=>({version:'2.2.5'}),sendMessage:async()=>({status:'ready'})},tabs:{query:async()=>[]},storage:{local:{get:async defaults=>defaults,set:async v=>writes.push(v)}}};
 vm.runInNewContext(fs.readFileSync(require.resolve('../popup.js'),'utf8'),{document:{getElementById:id=>elements.get(id)},chrome,setInterval(){}});
 await new Promise(r=>setImmediate(r));const input=elements.get('max-concurrent-downloads');assert.equal(Number(input.value),5);
 for(const bad of ['',0,21,2.5,'abc']){input.value=bad;await input.listeners.change();assert.equal(writes.length,0);assert.equal(input.attrs['aria-invalid'],'true');}
 input.value='7';await input.listeners.change();assert.equal(writes[0].maxConcurrentDownloads,7);assert.equal(input.attrs['aria-invalid'],'false');
});

test('open/reveal job actions are popup-only and use saved output path, never caller input',async()=>{
 const id='file-actions',calls=[],chrome={runtime:{id,getURL:p=>'chrome-extension://'+id+'/'+p,onMessage:event(),sendNativeMessage:async(h,msg)=>{calls.push(msg);return{status:'done'}}},tabs:{onRemoved:event()},storage:{local:{get:async()=>({downloadHistory:[{url:vk,title:'Saved',status:'done',filename:'/fixed/video.mp4'}]})}}};
 vm.runInNewContext(fs.readFileSync(require.resolve('../background.js'),'utf8'),{chrome,YVD,Map,Date,importScripts(){}});
 const listener=chrome.runtime.onMessage.listeners[0];let response;
 listener({type:'yvd-open-job',url:vk},{id,url:vk,tab:{id:1}},r=>response=r);assert.equal(response,undefined);assert.equal(calls.length,0);
 const send=type=>new Promise(resolve=>listener({type,url:vk,filename:'/etc/passwords'},{id,url:chrome.runtime.getURL('popup.html')},resolve));
 assert.ok((await send('yvd-open-job')).ok);assert.equal(calls[0].action,'open-file');assert.equal(calls[0].filename,'/fixed/video.mp4');
 assert.ok((await send('yvd-reveal-job')).ok);assert.equal(calls[1].action,'reveal-file');
});

test('Yandex Music uses exact row/player links and album control, rejects wrong hosts',()=>{
 const M=require('../music.js'),a=href=>({getAttribute:k=>k==='href'?href:null,textContent:'Трек'});
 const row={querySelectorAll:()=>[a('/album/1750287/track/15608804')]};
 const player={querySelectorAll:()=>[a('/album/1750287/track/15495541')]},header={};
 const doc={querySelector:()=>({textContent:'Apero Lounge'}),querySelectorAll:s=>s.includes('CommonTrack_root')?[row]:s.includes('PageHeaderBase_controls')?[header]:[player]};
 const controls=M.controls(doc,'https://music.yandex.ru/album/1750287');
 assert.equal(controls.length,3);assert.equal(controls[0].info.url,'https://music.yandex.ru/album/1750287/track/15608804');
 assert.equal(controls[1].info.url,'https://music.yandex.ru/album/1750287/track/15495541');assert.equal(controls[2].info.media,'album');
 assert.equal(M.current(doc,'https://music.yandex.ru/').url,controls[1].info.url);
 for(const bad of ['https://music.yandex.ru.evil/album/1','https://u:p@music.yandex.ru/album/1','https://music.yandex.ru:12/album/1','file:///album/1'])assert.equal(M.url(bad),null);
 assert.equal(M.controls(doc,'https://example.com/album/1750287').length,0);
});

test('music row download/stop and album progress use existing isolated controls',async()=>{
 const body=new El('body'),row=new El('div'),requests=[];let receive;
 row.getBoundingClientRect=()=>({left:110,top:220,right:820,bottom:276,width:710,height:56});row.querySelectorAll=()=>[];
 const info={url:'https://music.yandex.ru/album/1750287',title:'Album',media:'album',musicPosition:'album'};
 const doc={body,title:'Music',createElement:t=>new El(t),querySelectorAll:()=>[],querySelector:()=>null};
 const chrome={runtime:{onMessage:{addListener:f=>receive=f},sendMessage:async m=>{requests.push(m);return m.type==='yvd-status'?[]:{ok:true}}}};
 vm.runInNewContext(fs.readFileSync(require.resolve('../content.js'),'utf8'),{document:doc,chrome,location:{href:info.url},window:{addEventListener(){}},MutationObserver:class{observe(){}},setTimeout(){},setInterval(){},YVD:{genericCards:()=>[],currentVideo:()=>null},YVM:{controls:()=>[{element:row,info}],current:()=>null}});
 const ui=body.children[0].shadowRoot.children.find(e=>e.dataset.signature);
 assert.equal(ui.children[0].textContent,'↓ Скачать альбом');await ui.children[0].listeners.click({preventDefault(){},stopPropagation(){}});assert.equal(requests.at(-1).url,info.url);
 receive({type:'yvd-state',url:info.url,status:'progress',percent:40,text:'Сохранено 2 из 5'});
 assert.equal(ui.children[0].textContent,'■ Остановить альбом 40%');await ui.children[0].listeners.click({preventDefault(){},stopPropagation(){}});assert.equal(requests.at(-1).type,'yvd-cancel');assert.equal(row.children.length,0);
});

test('album completions persist individual tracks with file actions; cancellation keeps saved children',async()=>{
 const ports=[],id='music-history',saved={};const chrome={runtime:{id,getURL:p=>'chrome-extension://'+id+'/'+p,onMessage:event(),connectNative(){const p={onMessage:event(),onDisconnect:event(),sent:[],postMessage(m){this.sent.push(m)},disconnect(){}};ports.push(p);return p}},tabs:{onRemoved:event(),sendMessage:async()=>{}},storage:{local:{get:async()=>({}),set:async x=>Object.assign(saved,x)}}};
 vm.runInNewContext(fs.readFileSync(require.resolve('../background.js'),'utf8'),{chrome,YVD,Map,Date,importScripts(){}});
 const listener=chrome.runtime.onMessage.listeners[0],album='https://music.yandex.ru/album/1',track=album+'/track/2';
 const send=(msg,popup=false)=>new Promise(resolve=>listener(msg,popup?{id,url:chrome.runtime.getURL('popup.html')}:{id,url:album,tab:{id:1}},resolve));
 assert.ok((await send({type:'yvd-start',url:album})).ok);
 ports[0].onMessage.listeners[0]({status:'progress',completedUrl:track,completedTitle:'Artist — Track',completedFilename:'/fixed/track.mp3'});
 let list=await send({type:'yvd-downloads'},true);assert.equal(list.find(j=>j.url===track).filename,'/fixed/track.mp3');assert.equal(list.find(j=>j.url===track).status,'done');
 await send({type:'yvd-cancel',url:album});assert.equal(ports[0].sent.at(-1).action,'cancel');ports[0].onMessage.listeners[0]({status:'cancelled'});
 list=await send({type:'yvd-downloads'},true);assert.equal(list.find(j=>j.url===track).status,'done');assert.equal(list.find(j=>j.url===album).status,'cancelled');
 assert.equal((await send({type:'yvd-status'})).find(j=>j.url===track).downloaded,true);
});

test('wave player resolves a unique visible track in its own meta region, never an ambiguous list',()=>{
 const M=require('../music.js'),link=id=>({getAttribute:k=>k==='href'?'/album/1/track/'+id:null,textContent:'Track '+id,getClientRects:()=>[{}]});
 let links=[link(2)];const region={querySelectorAll:()=>links};const wave={className:'VibePlayerBar_root__hash',querySelectorAll:()=>[],closest:()=>region};
 const doc={querySelectorAll:s=>s.includes('CommonTrack')||s.includes('PageHeader')?[]:[wave]};
 assert.equal(M.current(doc,'https://music.yandex.ru/').url,'https://music.yandex.ru/album/1/track/2');
 assert.equal(M.controls(doc,'https://music.yandex.ru/')[0].info.musicPosition,'wave');
 links=[link(2),link(3)];assert.equal(M.current(doc,'https://music.yandex.ru/'),null);
 links=[link(3)];assert.equal(M.matches(wave,{url:'https://music.yandex.ru/album/1/track/2',musicPosition:'wave'},doc,'https://music.yandex.ru/'),false);
 links[0].getClientRects=()=>[];assert.equal(M.current(doc,'https://music.yandex.ru/'),null);
});

test('nested scroll updates geometry in one frame, hides reused rows and rejects stale clicks',async()=>{
 const body=new El('body'),row=new El('div'),events={},requests=[],frames=[];let top=200,binding='https://music.yandex.ru/album/1/track/2';
 row.querySelectorAll=()=>[];row.getBoundingClientRect=()=>({left:110,right:810,top,bottom:top+56,width:700,height:56});
 const info={url:binding,title:'Track',media:'audio',musicPosition:'track'};
 const doc={body,title:'Music',createElement:t=>new El(t),createElementNS:(ns,t)=>new El(t),querySelectorAll:()=>[],querySelector:()=>null,addEventListener:(type,fn,opts)=>events[type]={fn,opts}};
 const chrome={runtime:{onMessage:{addListener(){}},sendMessage:async m=>{requests.push(m);return m.type==='yvd-status'?[]:{ok:true}}}};
 vm.runInNewContext(fs.readFileSync(require.resolve('../content.js'),'utf8'),{document:doc,chrome,location:{href:'https://music.yandex.ru/album/1'},window:{addEventListener(){}},MutationObserver:class{observe(){}},setTimeout(){return 1},setInterval(){},requestAnimationFrame:f=>{frames.push(f);return frames.length},YVD:{genericCards:()=>[],currentVideo:()=>null},YVM:{controls:()=>[{element:row,info}],current:()=>null,matches:()=>binding===info.url}});
 const ui=cardControls(body)[0],button=ui.children[0];assert.equal(ui.style.top,'214px');assert.equal(events.scroll.opts.capture,true);assert.equal(events.scroll.opts.passive,true);
 assert.equal(button.children[0].tag,'svg');assert.equal(button.children[0].children[0].attrs.d,'M12 3v15m-6-6 6 6 6-6M5 21h14');
 top=120;events.scroll.fn();events.scroll.fn();assert.equal(frames.length,1);frames.shift()();assert.equal(ui.style.top,'134px');
 binding='https://music.yandex.ru/album/1/track/3';events.scroll.fn();frames.shift()();assert.equal(ui.style.display,'none');
 await button.listeners.click({preventDefault(){},stopPropagation(){}});assert.equal(requests.filter(m=>m.type==='yvd-start').length,0);
 const css=body.children[0].shadowRoot.children[0].textContent;assert.ok(css.includes('background:#ffdf00'));assert.ok(css.includes('stroke-width:3.5'));
});

test('player download sits within both player rectangles instead of dangling above them',()=>{
 for(const kind of ['player','wave']){
  const body=new El('body'),player=new El('section');player.querySelectorAll=()=>[];player.getBoundingClientRect=()=>({left:100,right:800,top:600,bottom:700,width:700,height:100});
  const doc={body,createElement:t=>new El(t),querySelectorAll:()=>[],querySelector:()=>null};
  vm.runInNewContext(fs.readFileSync(require.resolve('../content.js'),'utf8'),{document:doc,chrome:{runtime:{onMessage:{addListener(){}},sendMessage:async()=>[]}},location:{href:'https://music.yandex.ru/'},window:{addEventListener(){}},MutationObserver:class{observe(){}},setTimeout(){},setInterval(){},YVD:{genericCards:()=>[],currentVideo:()=>null},YVM:{controls:()=>[{element:player,info:{url:'https://music.yandex.ru/album/1/track/2',title:'Track',musicPosition:kind}}],current:()=>null}});
  const ui=cardControls(body)[0],x=parseFloat(ui.style.left),y=parseFloat(ui.style.top);assert.ok(x>=100&&x+30<=800);assert.ok(y>=600&&y+30<=700);
 }
});

test('deferred download requires explicit ad then sustained content playback; never guesses from ended or src',()=>{
 const A=require('../adwait.js'),w=A.create(),ctx={page:'https://example.com/watch/1',url:'https://example.com/watch/1',quality:'720'};
 const sample={page:ctx.page,source:ctx.url,connected:true,ad:false,playing:true,time:10,now:100,media:'https://cdn.example/main.mp4'};
 w.arm(ctx,0);assert.equal(w.observe(sample),null);assert.equal(w.observe({...sample,time:50,now:10000}),null);assert.equal(w.view().sawAd,false);
 w.observe({...sample,ad:true,now:11000});assert.equal(w.view().sawAd,true);
 assert.equal(w.observe({...sample,now:12000,time:0}),null);assert.equal(w.observe({...sample,now:13000,time:1}),null);
 const request=w.observe({...sample,now:14000,time:2});assert.equal(request.url,ctx.url);assert.equal(request.quality,'720');assert.equal(w.observe({...sample,now:15000,time:3}),null);
 w.arm(ctx,0);w.observe({...sample,ad:true});w.observe({...sample,now:1000});w.observe({...sample,now:2000,ad:true});assert.equal(w.observe({...sample,now:3000,time:12}),null);
 w.cancel();assert.equal(w.observe({...sample,now:5000,time:14}),null);assert.equal(w.start(),null);
 for(const change of [{page:'https://example.com/watch/2'},{source:'https://example.com/watch/2'},{connected:false}]){w.arm(ctx,0);assert.equal(w.observe({...sample,...change}),null);assert.equal(w.view().state,'changed');}
 w.arm(ctx,0);assert.equal(w.observe({...sample,now:300000}),null);assert.equal(w.view().state,'expired');
 w.arm(ctx,0);assert.equal(w.start().url,ctx.url);assert.equal(w.start(),null);
});

test('on-player after-ad button defers native start, preserves webpage source and permits cancellation',async()=>{
 const A=require('../adwait.js'),body=new El('body'),video=new El('video'),requests=[];let interval,clock=0,ad=true;
 video.getBoundingClientRect=()=>({left:20,top:100,right:660,bottom:460,width:640,height:360});video.closest=s=>s.includes('.vjs-ad-playing')&&ad?{}:null;video.paused=false;video.readyState=4;video.currentTime=1;video.currentSrc='https://cdn.example/ad.mp4';
 const page='https://example.com/watch/1',doc={body,title:'Content',createElement:t=>new El(t),querySelectorAll:s=>s==='video'?[video]:[],querySelector:()=>null,addEventListener(){}};
 const chrome={runtime:{onMessage:{addListener(){}},sendMessage:async m=>{requests.push(m);return m.type==='yvd-status'?[]:{ok:true}}}};
 vm.runInNewContext(fs.readFileSync(require.resolve('../content.js'),'utf8'),{document:doc,chrome,Date:{now:()=>clock},location:{href:page},window:{addEventListener(){}},MutationObserver:class{observe(){}},setTimeout(){},setInterval:f=>interval=f,YVD:{publicURL:x=>x,genericCards:()=>[],currentVideo:()=>({url:page,title:'Content'})},YVA:A});
 const ui=body.children[0].shadowRoot.children.find(e=>e.className==='control video-actions');assert.ok(ui);
 const click=button=>button.listeners.click({preventDefault(){},stopPropagation(){}});
 await click(ui.children[0].children[0]);assert.equal(requests.filter(m=>m.type==='yvd-start').length,0);assert.equal(ui.children[0].children.length,1);assert.equal(ui.children[0].children[0].textContent,'Отменить ожидание');
 ad=false;video.currentSrc='https://cdn.example/main.mp4';clock=1000;video.currentTime=0;interval();clock=2000;video.currentTime=1;interval();assert.equal(requests.filter(m=>m.type==='yvd-start').length,0);
 clock=3000;video.currentTime=2;interval();await Promise.resolve();assert.equal(requests.filter(m=>m.type==='yvd-start').length,1);assert.equal(requests.at(-1).url,page);assert.equal(requests.at(-1).mediaUrl,'https://cdn.example/main.mp4');
 // Re-arming and cancelling never schedules another download.
 ad=true;await click(ui.children[0].children[0]);await click(ui.children[0].children[0]);ad=false;clock=8000;video.currentTime=10;interval();assert.equal(requests.filter(m=>m.type==='yvd-start').length,1);
});

test('late post-ad URL must appear and stay stable; blob and ad URLs never become media fallback',()=>{
 const A=require('../adwait.js'),ctx={page:'https://example.com/watch/1',url:'https://example.com/watch/1',requireAd:false},w=A.create();
 const base={page:ctx.page,source:ctx.url,connected:true,ad:true,playing:true,time:0,now:0,media:'https://cdn.example/ad.mp4'};
 w.arm(ctx,0);w.observe(base);
 assert.equal(w.observe({...base,ad:false,media:'',now:2000,time:2}),null);
 assert.equal(w.observe({...base,ad:false,media:'https://cdn.example/main.m3u8',now:3000,time:3}),null);
 assert.equal(w.observe({...base,ad:false,media:'https://cdn.example/main2.m3u8',now:4000,time:4}),null);
 assert.equal(w.observe({...base,ad:false,media:'https://cdn.example/main2.m3u8',now:5000,time:5}),null);
 assert.equal(w.observe({...base,ad:false,media:'https://cdn.example/main2.m3u8',now:6000,time:6}).mediaUrl,'https://cdn.example/main2.m3u8');
 for(const media of ['blob:https://example.com/stream','https://cdn.example/ad.mp4']){
  w.arm(ctx,0);w.observe(base);w.observe({...base,ad:false,media,now:1000,time:1});const request=w.observe({...base,ad:false,media,now:3000,time:3});assert.equal(request.url,ctx.url);assert.equal(request.mediaUrl,undefined);
 }
 w.arm(ctx,0);w.observe({...base,ad:false});const noAd=w.observe({...base,ad:false,now:2000,time:2});assert.equal(noAd.mediaUrl,undefined);
});

test('post-ad fallback is ephemeral: background forwards it but persists/retries only the page identity',async()=>{
 const ports=[],writes=[],id='ephemeral-media',page='https://example.com/watch/1',media='https://cdn.example/main.m3u8?temporary=example';
 const chrome={runtime:{id,getURL:p=>'chrome-extension://'+id+'/'+p,onMessage:event(),connectNative(){const p={onMessage:event(),onDisconnect:event(),sent:[],postMessage(m){this.sent.push(m)},disconnect(){}};ports.push(p);return p}},tabs:{onRemoved:event(),sendMessage:async()=>{}},storage:{local:{get:async()=>({}),set:async x=>writes.push(x)}}};
 vm.runInNewContext(fs.readFileSync(require.resolve('../background.js'),'utf8'),{chrome,YVD,Map,Date,importScripts(){}});
 const send=(msg,popup=false)=>new Promise(resolve=>chrome.runtime.onMessage.listeners[0](msg,popup?{id,url:chrome.runtime.getURL('popup.html')}:{id,url:page,tab:{id:1}},resolve));
 assert.ok((await send({type:'yvd-start',url:page,mediaUrl:media})).ok);assert.equal(ports[0].sent[0].mediaUrl,media);
 ports[0].onMessage.listeners[0]({status:'error',text:'Source error'});await Promise.resolve();assert.ok(!JSON.stringify(writes).includes('temporary='));
 await send({type:'yvd-retry-job',url:page},true);assert.equal(ports[1].sent[0].mediaUrl,undefined);
});

test('one current-player control replaces duplicate card/panel and follows unique same-root post-ad video replacement',async()=>{
 const A=require('../adwait.js'),body=new El('body'),root=new El('div'),old=new El('video'),next=new El('video'),requests=[];let interval,clock=0,replaced=false;
 const rect=()=>({left:20,top:100,right:660,bottom:460,width:640,height:360});root.getBoundingClientRect=rect;root.isConnected=true;root.contains=e=>e===old||e===next;
 for(const v of [old,next]){v.getBoundingClientRect=rect;v.paused=false;v.readyState=4;v.currentTime=1;v.closest=s=>s.includes('.video-js,')?root:s.includes('.vjs-ad-playing')&&v===old?root:null;}
 old.currentSrc='https://cdn.example/ad.mp4';old.isConnected=true;next.currentSrc='https://cdn.example/main.mp4';next.isConnected=true;root.querySelectorAll=s=>s==='video'?(replaced?[next]:[old]):[];
 const page='https://example.com/watch/1',doc={body,title:'Content',createElement:t=>new El(t),querySelectorAll:s=>s==='video'?[old]:[],querySelector:()=>null,addEventListener(){}};
 const chrome={runtime:{onMessage:{addListener(){}},sendMessage:async m=>{requests.push(m);return m.type==='yvd-status'?[]:{ok:true}}},storage:{local:{get:async()=>({placement:'top-left',showCurrentPanel:true,quality:'720'})}}};
 vm.runInNewContext(fs.readFileSync(require.resolve('../content.js'),'utf8'),{document:doc,chrome,Date:{now:()=>clock},location:{href:page},window:{addEventListener(){}},MutationObserver:class{observe(){}},setTimeout(){},setInterval:f=>interval=f,YVD:{publicURL:x=>x,genericCards:()=>[{element:root,info:{url:page,title:'Content'}}],currentVideo:()=>({url:page,title:'Content'})},YVA:A});
 await Promise.resolve();const shadow=body.children[0].shadowRoot,ui=shadow.children.find(e=>(e.className||'').includes('video-actions'));
 assert.equal(ui.children[0].children.length,1);assert.ok(ui.className.includes('panel'));assert.equal(findUI(body,'yvd-current'),undefined);assert.equal(cardControls(body)[0].style.display,'none');
 await ui.children[0].children[0].listeners.click({preventDefault(){},stopPropagation(){}});
 replaced=true;old.isConnected=false;clock=1000;next.currentTime=0;interval();clock=3000;next.currentTime=2;interval();await Promise.resolve();
 assert.equal(requests.filter(m=>m.type==='yvd-start').length,1);assert.equal(requests.at(-1).mediaUrl,next.currentSrc);
});

test('ordinary YouTube pages are excluded and cannot create controls or native jobs; other-site sources remain valid',()=>{
 for(const url of ['https://youtube.com/watch?v=abcdefghijk','https://www.youtube.com/','https://m.youtube.com/shorts/abcdefghijk','https://youtu.be/abcdefghijk']){
  assert.equal(YVD.isYouTubePage(url),true);
  vm.runInNewContext(fs.readFileSync(require.resolve('../content.js'),'utf8'),{YVD,location:{href:url}});
 }
 for(const url of ['https://youtube.com.evil.example/','https://example.com/watch/1','https://www.youtube-nocookie.com/embed/abcdefghijk'])assert.equal(YVD.isYouTubePage(url),false);
 assert.equal(YVD.sourceURL('https://www.youtube.com/watch?v=abcdefghijk'),'https://www.youtube.com/watch?v=abcdefghijk');
 const manifest=JSON.parse(fs.readFileSync(require.resolve('../manifest.json'),'utf8'));assert.ok(manifest.content_scripts[0].exclude_matches.includes('*://*.youtube.com/*'));
 let response,starts=0;const chrome={runtime:{id:'off',onMessage:event(),connectNative(){starts++;throw Error('must not start')}},tabs:{onRemoved:event()}};
 vm.runInNewContext(fs.readFileSync(require.resolve('../background.js'),'utf8'),{chrome,YVD,Map,importScripts(){}});
 chrome.runtime.onMessage.listeners[0]({type:'yvd-start',url:'https://www.youtube.com/watch?v=abcdefghijk'},{id:'off',url:'https://www.youtube.com/watch?v=abcdefghijk',tab:{id:1}},r=>response=r);
 assert.equal(starts,0);assert.ok(response.error.includes('отключено'));
});

require("./recording.test.cjs");

test('source-not-ready retries once only after a fresh source or ad transition',async()=>{
 const A=require('../adwait.js'),body=new El('body'),video=new El('video'),requests=[];let interval,receive,clock=0,ad=true;
 const page='https://example.com/watch/1';video.currentSrc='https://cdn.example/ad.mp4';video.currentTime=1;video.paused=false;video.readyState=4;
 video.getBoundingClientRect=()=>({left:20,top:100,right:660,bottom:460,width:640,height:360});video.closest=s=>s.includes('.vjs-ad-playing')&&ad?{}:null;
 const doc={body,title:'Content',createElement:t=>new El(t),querySelectorAll:s=>s==='video'?[video]:[],querySelector:()=>null,addEventListener(){}};
 const chrome={runtime:{onMessage:{addListener:f=>receive=f},sendMessage:async m=>{requests.push(m);return m.type==='yvd-status'?[]:{ok:true}}}};
 vm.runInNewContext(fs.readFileSync(require.resolve('../content.js'),'utf8'),{document:doc,chrome,Date:{now:()=>clock},location:{href:page},window:{addEventListener(){}},MutationObserver:class{observe(){}},setTimeout(){},setInterval:f=>interval=f,YVD:{publicURL:x=>x,genericCards:()=>[],currentVideo:()=>({url:page,title:'C'})},YVA:A});
 await Promise.resolve();const ui=body.children[0].shadowRoot.children.find(e=>e.className==='control video-actions');await ui.children[0].children[0].listeners.click({preventDefault(){},stopPropagation(){}});
 ad=false;video.currentSrc='https://cdn.example/main1.mp4';clock=1000;video.currentTime=0;interval();clock=3000;video.currentTime=2;interval();await Promise.resolve();
 assert.equal(requests.filter(m=>m.type==='yvd-start').length,1);
 receive({type:'yvd-state',url:page,status:'error',retryable:true,text:'Source not ready'});clock=4000;video.currentTime=3;interval();assert.equal(requests.filter(m=>m.type==='yvd-start').length,1);
 video.currentSrc='https://cdn.example/main2.mp4';clock=5000;video.currentTime=0;interval();clock=7000;video.currentTime=2;interval();await Promise.resolve();assert.equal(requests.filter(m=>m.type==='yvd-start').length,2);assert.equal(requests.at(-1).mediaUrl,video.currentSrc);
 receive({type:'yvd-state',url:page,status:'error',retryable:true,text:'Again'});video.currentSrc='https://cdn.example/main3.mp4';clock=9000;interval();clock=11000;video.currentTime=4;interval();assert.equal(requests.filter(m=>m.type==='yvd-start').length,2);
});

test('gallery watch links retain exact key and produce one control per preview',()=>{
 const url='https://video.example/view_video.php?viewkey=sample_123';
 assert.equal(YVD.videoURL(url),url);
 for(const value of ['https://video.example/view_video.php','https://video.example/view_video.php?viewkey=','https://video.example/view_video.php?viewkey=a%20b','https://video.example/not_view_video.php?viewkey=a'])assert.equal(YVD.videoURL(value),null);
 const rect={top:20,bottom:180,width:300,height:160};
 const anchor={href:url,title:'Example',textContent:'Example',getClientRects:()=>[rect],getBoundingClientRect:()=>rect,closest:()=>null};
 const card={tagName:'LI',querySelector:()=>({}),querySelectorAll:()=>[anchor],getBoundingClientRect:()=>rect,parentElement:{tagName:'BODY'}};anchor.parentElement=card;
 const doc={URL:'https://video.example/gallery',querySelectorAll:s=>s==='a[href]'?[anchor]:[]};
 const found=YVD.genericCards(doc);assert.equal(found.length,1);assert.equal(found[0].element,card);assert.equal(found[0].info.url,url);
});

test('history cleanup retains active and other statuses, saved file memory and native isolation',async()=>{
 const id='cleanup',writes=[],native=[],ports=[];
 const done={url:'https://example.com/watch/done',status:'done',filename:'/fixed/saved.mp4'},error={url:'https://example.com/watch/error',status:'error'},partial={url:'https://example.com/watch/partial',status:'partial'},cancelled={url:'https://example.com/watch/cancelled',status:'cancelled'};
 const chrome={runtime:{id,getURL:p=>'chrome-extension://'+id+'/'+p,onMessage:event(),sendNativeMessage:async(h,m)=>{native.push(m);return {status:'done',exists:true}},connectNative(){const p={onMessage:event(),onDisconnect:event(),postMessage(){},disconnect(){}};ports.push(p);return p}},tabs:{onRemoved:event(),sendMessage:async()=>{}},storage:{local:{get:async()=>({downloadHistory:[done,error,partial,cancelled],downloadedVideos:[done]}),set:async x=>writes.push(x)}}};
 vm.runInNewContext(fs.readFileSync(require.resolve('../background.js'),'utf8'),{chrome,URL,YVD,Map,Date,importScripts(){}});
 const listener=chrome.runtime.onMessage.listeners[0],popup={id,url:chrome.runtime.getURL('popup.html')},page={id,url:vk,tab:{id:1}};
 const call=(m,sender=popup)=>new Promise(resolve=>listener(m,sender,resolve));
 let unauthorized=false;assert.equal(listener({type:'yvd-clear-history',group:'completed'},page,()=>unauthorized=true),undefined);assert.equal(unauthorized,false);
 assert.ok((await call({type:'yvd-start',url:'https://example.com/watch/active'},page)).ok);
 assert.equal((await call({type:'yvd-clear-history',group:'completed'})).removed,1);
 assert.equal((await call({type:'yvd-clear-history',group:'errors'})).removed,1);
 const list=await call({type:'yvd-downloads'});assert.deepEqual(Array.from(list,x=>x.status).sort(),['cancelled','partial','starting']);
 assert.equal(native.length,0);assert.equal((await call({type:'yvd-status'},page)).some(x=>x.url===done.url&&x.downloaded),true);
 assert.ok((await call({type:'yvd-start',url:done.url},page)).alreadyDownloaded);assert.equal(ports.length,1);
 assert.ok((await call({type:'yvd-clear-history',group:'all'})).error);
});

test('popup history actions are compact labeled icons and bulk cleanup sends only selected group',async()=>{
 const elements=new Map(),requests=[];
 for(const id of ['batch','search','filter','counts','video-title','download','status','page-hint','helper','check-helper','folder','folder-status','version','downloads','downloads-status','clear-completed','clear-errors'])elements.set(id,new El('div'));
 elements.get('search').value='';elements.get('filter').value='';
 let jobs=[{url:vk,title:'Saved',status:'done',filename:'/fixed/file.mp4'},{url:dzen,title:'Failed',status:'error'}];
 const chrome={runtime:{getManifest:()=>({version:'2.4.0'}),sendMessage:async m=>{requests.push(m);return m.type==='yvd-downloads'?jobs:m.type==='yvd-clear-history'?{ok:true,removed:1,historyVersion:1}:{status:'ready'}}},tabs:{query:async()=>[],sendMessage:async()=>null}};
 vm.runInNewContext(fs.readFileSync(require.resolve('../popup.js'),'utf8'),{document:{getElementById:id=>elements.get(id),createElement:tag=>new El(tag)},chrome,setInterval(){}});
 await new Promise(r=>setImmediate(r));
 const buttons=elements.get('downloads').children[0].children.at(-1).children;
 assert.deepEqual(buttons.map(b=>b.attrs['aria-label']),['Открыть','Показать в папке','Убрать из списка','Файл в корзину']);
 assert.ok(buttons.every(b=>b.className==='icon-action'&&b.innerHTML.includes('<svg')&&b.title===b.attrs['aria-label']));
 jobs=jobs.filter(job=>job.status!=='done');await elements.get('clear-completed').listeners.click();assert.equal(elements.get('clear-completed').disabled,true);assert.equal(elements.get('clear-errors').disabled,false);assert.ok(requests.some(m=>m.type==='yvd-clear-history'&&m.group==='completed'));assert.ok(!requests.some(m=>m.trashFile));
});

test('legacy history beyond 100 rows clears durably and retains explicit cancellation and dedup',async()=>{
 const id='legacy-history',native=[],original=[];
 for(let i=0;i<130;i++)original.push({url:'https://example.com/watch/'+i,title:'Old '+i,status:i%2?'completed':'failed',filename:i%2?'/fixed/'+i+'.mp4':undefined});
 original.push({url:'https://example.com/watch/nested',state:{status:'success',filename:'/fixed/nested.mp4'}});
 original.push({url:'https://example.com/watch/interrupted',status:'interrupted'});
 original.push({url:'https://example.com/watch/cancelled',status:'cancelled'});
 original.push({url:'https://example.com/watch/partial',status:'partial'});
 let data={downloadHistory:original,downloadedVideos:[{url:'https://example.com/watch/1',filename:'/fixed/1.mp4'}]};
 function boot(){
  const chrome={runtime:{id,getURL:p=>'chrome-extension://'+id+'/'+p,onMessage:event(),sendNativeMessage:async(h,m)=>{native.push(m);return {status:'done',exists:true}}},tabs:{onRemoved:event()},storage:{local:{get:async()=>structuredClone(data),set:async values=>{data={...data,...structuredClone(values)}}}}};
  vm.runInNewContext(fs.readFileSync(require.resolve('../background.js'),'utf8'),{chrome,URL,YVD,Map,Date,importScripts(){}});
  const receive=chrome.runtime.onMessage.listeners[0],popup={id,url:chrome.runtime.getURL('popup.html')};
  return m=>new Promise(resolve=>receive(m,popup,resolve));
 }
 let call=boot();
 assert.equal((await call({type:'yvd-downloads'})).length,134);
 const done=await call({type:'yvd-clear-history',group:'completed'});assert.equal(done.removed,66);assert.equal(done.historyVersion,1);
 const errors=await call({type:'yvd-clear-history',group:'errors'});assert.equal(errors.removed,66);
 assert.deepEqual(data.downloadHistory.map(x=>x.status).sort(),['cancelled','partial']);
 assert.equal(data.downloadedVideos.length,1);assert.equal(native.length,0);
 call=boot();assert.deepEqual(Array.from(await call({type:'yvd-downloads'}),x=>x.status).sort(),['cancelled','partial']);
});

test('popup reports stale worker cleanup response instead of success',async()=>{
 const elements=new Map();
 for(const id of ['batch','search','filter','counts','video-title','download','status','page-hint','helper','check-helper','folder','folder-status','version','downloads','downloads-status','clear-completed','clear-errors'])elements.set(id,new El('div'));
 elements.get('search').value='';elements.get('filter').value='';
 const chrome={runtime:{getManifest:()=>({version:'2.4.1'}),sendMessage:async m=>m.type==='yvd-downloads'?[{url:vk,status:'done'}]:undefined},tabs:{query:async()=>[],sendMessage:async()=>null}};
 vm.runInNewContext(fs.readFileSync(require.resolve('../popup.js'),'utf8'),{document:{getElementById:id=>elements.get(id),createElement:tag=>new El(tag)},chrome,setInterval(){}});
 await new Promise(r=>setImmediate(r));
 await elements.get('clear-completed').listeners.click();
 assert.match(elements.get('downloads-status').textContent,/Очистка не подтверждена/);
});

test('failed history storage restores removed records for retry',async()=>{
 const id='history-failure';let fail=true,data={downloadHistory:[{url:vk,status:'done'},{url:dzen,status:'error'}]};
 const chrome={runtime:{id,getURL:p=>'chrome-extension://'+id+'/'+p,onMessage:event()},tabs:{onRemoved:event()},storage:{local:{get:async()=>structuredClone(data),set:async value=>{if(fail)throw new Error('disk');data={...data,...structuredClone(value)}}}}};
 vm.runInNewContext(fs.readFileSync(require.resolve('../background.js'),'utf8'),{chrome,URL,YVD,Map,Date,importScripts(){}});
 const receive=chrome.runtime.onMessage.listeners[0],sender={id,url:chrome.runtime.getURL('popup.html')},call=m=>new Promise(resolve=>receive(m,sender,resolve));
 assert.ok((await call({type:'yvd-clear-history',group:'completed'})).error);
 assert.equal((await call({type:'yvd-downloads'})).length,2);
 fail=false;assert.equal((await call({type:'yvd-clear-history',group:'completed'})).removed,1);
 assert.equal(data.downloadHistory.length,1);
});

test('gallery thumbnail and title tracking variants create one per-card control',()=>{
 const image={alt:'Example card'},box={top:20,bottom:180,left:10,right:310,width:300,height:160};
 const card={tagName:'LI',parentElement:{tagName:'BODY'},getBoundingClientRect:()=>box,querySelector:()=>image};
 const links=['https://video.example/view_video.php?viewkey=key123&utm_source=thumbnail','https://video.example/view_video.php?viewkey=key123&tracking=title'].map((href,i)=>({href,title:i?'Title':'',textContent:i?'Title':'',parentElement:card,getClientRects:()=>[box],getBoundingClientRect:()=>box,querySelector:()=>i?null:image,closest:selector=>selector.includes('li.pcVideoListItem')?card:null}));
 card.querySelectorAll=()=>links;
 const result=YVD.genericCards({URL:'https://video.example/model/example',querySelectorAll:selector=>selector==='a[href]'?links:[]});
 assert.equal(result.length,1);assert.equal(result[0].element,card);assert.equal(result[0].info.url,links[0].href);
});

test('thumbnail anchor fallback survives wrappers and related watch pages compare viewkey',()=>{
 const box={top:20,bottom:180,width:300,height:160},image={alt:'Related'};
 const anchor={href:'https://video.example/view_video.php?viewkey=other123',title:'Related',getClientRects:()=>[box],getBoundingClientRect:()=>box,querySelector:()=>image,closest:()=>null,parentElement:{tagName:'BODY'}};
 const result=YVD.genericCards({URL:'https://video.example/view_video.php?viewkey=current123',querySelectorAll:selector=>selector==='a[href]'?[anchor]:[]});
 assert.equal(result.length,1);assert.equal(result[0].element,anchor);
 anchor.href='https://video.example/view_video.php?viewkey=current123';assert.equal(YVD.genericCards({URL:anchor.href,querySelectorAll:selector=>selector==='a[href]'?[anchor]:[]}).length,0);
 anchor.href='https://video.example/view_video.php?viewkey=other123';anchor.closest=selector=>selector.includes('[data-ad=')?{}:null;
 assert.equal(YVD.genericCards({URL:'https://video.example/gallery',querySelectorAll:selector=>selector==='a[href]'?[anchor]:[]}).length,0);
});

test('Numeric catalog links resolve to full item pages only on the intended host',()=>{
 const url='https://poebyshki.cc/novideo/123-456.html';
 assert.equal(YVD.videoURL(url+'?lang=ru'),url+'?lang=ru');
 assert.equal(YVD.videoURL(url.replace('://','://www.')),url.replace('://','://www.'));
 for(const x of ['https://poebyshki.cc/category/',url.replace('123','ad'),url.replace('.html','.html/more'),url.replace('.cc/','.cc.example/'),url.replace('://','://user@')])assert.equal(YVD.videoURL(x),null);
 assert.equal(YVD.currentVideo({title:'Item'},url),null);
 const player='https://vwfastdelivery.com/embed/123';
 const frame=(src,name='')=>({getAttribute:()=>src,name});
 const frames=[frame(player+'.example'),frame(player+'4','google_ads_iframe_1'),frame(player.replace('.com','.com.evil'))];
 const doc={title:'Item',querySelectorAll:s=>s==='iframe[src]'?frames:[]};
 assert.equal(YVD.currentVideo(doc,url),null);
 frames.push(frame(player));
 assert.deepEqual(YVD.currentVideo(doc,url),{url:player,title:'Item'});
 frames.push(frame(player+'5'));
 assert.equal(YVD.currentVideo(doc,url),null);
});
test('Catalog cards keep separate targets, ignore tags, ads and hover clips',()=>{
 const page='https://poebyshki.cc/category/';
 const card=id=>({href:'https://poebyshki.cc/novideo/'+id+'-456.html',matches:s=>s==='a.thumb__link',closest:()=>null,
  getClientRects:()=>[{}],getBoundingClientRect:()=>({top:20,bottom:200}),
  querySelector:s=>s==='img'?{alt:'Item '+id}:s==='.thumb__preview'?{}:null});
 const a=card(123),b=card(456),ad=card(789);
 ad.closest=s=>s.includes('data-ad=')?{}:null;
 const clip={closest:s=>s==='a.thumb__link[href]'?a:null,src:'https://cdn.example/preview.webm'};
 const doc={URL:page,querySelectorAll:s=>s==='a[href]'?[a,{...b,href:page},ad,b]:s==='video'?[clip]:[]};
 assert.deepEqual(YVD.genericCards(doc).map(x=>x.info),[{url:a.href,title:'Item 123'},{url:b.href,title:'Item 456'}]);
 assert.equal(YVD.isCatalogPreview(clip),true);
 assert.equal(YVD.currentVideo(doc,page),null);
 b.href=a.href;
 assert.equal(YVD.genericCards({...doc,URL:a.href}).length,0);
});

test('XVideos and RedTube catalogs target the full videos once per card',()=>{
 const samples=[
  ['https://www.xvideos.com/pornstars/example','https://www.xvideos.com/video.sample123/synthetic','thumb-block'],
  ['https://ru.redtube.com/pornstar/example?page=6','https://ru.redtube.com/123456789','video-box'],
 ];
 for(const [page,watch,cls] of samples){
  const box={top:10,bottom:160,width:300,height:150},img={alt:'Synthetic video'};
  const body={tagName:'BODY'},card={tagName:'DIV',parentElement:body,getBoundingClientRect:()=>box,querySelector:()=>img};
  const anchors=['?from=thumbnail','?from=title'].map((q,i)=>({href:watch+q,title:i?'Title':'',parentElement:card,querySelector:()=>i?null:img,getClientRects:()=>[box],getBoundingClientRect:()=>box,closest:s=>s.includes(cls)?card:null}));
  card.querySelectorAll=()=>anchors;
  const previews=[1,2].map(i=>({src:'https://cdn.example/preview'+i+'.mp4',getClientRects:()=>[box],parentElement:card,closest:s=>s.includes(cls)?card:null}));
  const doc={URL:page,title:'Catalog',querySelectorAll:s=>s==='video'?previews:s==='a[href]'?anchors:[]};
  assert.equal(YVD.videoURL(page),null);
  assert.equal(YVD.videoURL(watch),watch);
  assert.equal(YVD.currentVideo(doc,page),null);
  assert.equal(YVD.isCatalogPreview(previews[0]),true);
  assert.deepEqual(YVD.genericCards(doc),[{element:card,info:{url:anchors[0].href,title:'Synthetic video'}}]);
  assert.deepEqual(YVD.currentVideo({title:'Video'},watch),{url:watch,title:'Video'});
 }
 for(const url of ['https://www.xvideos.com.example/video.sample123/title','https://ru.redtube.com.example/123456789','https://www.xvideos.com/tag/example','https://ru.redtube.com/channels/123456789','https://ru.redtube.com:8443/123456789','https://user@xvideos.com/video.sample123/title']){
  assert.equal(YVD.videoURL(url),null);
 }
});

test('XVideos and RedTube use a compact title control even with floating panel enabled and ads playing',async()=>{
 for(const page of ['https://www.xvideos.com/video.sample123/synthetic','https://ru.redtube.com/123456789']){
  const A=require('../adwait.js'),body=new El('body'),video=new El('video'),title=new El('h2'),requests=[];
  const watchSelector=page.includes('xvideos')?'h2.page-title':'h1.video_page_title';
  const loc={href:page};let tick;
  body.append(title,video);
  video.getBoundingClientRect=()=>({left:20,top:100,right:660,bottom:460,width:640,height:360});
  video.closest=s=>s.includes('.vjs-ad-playing')?{}:null;
  const doc={URL:page,body,title:'Content',createElement:t=>new El(t),querySelectorAll:s=>s==='video'?[video]:[],querySelector:s=>s.includes(watchSelector)?title:null,addEventListener(){}};
  const chrome={runtime:{onMessage:{addListener(){}},sendMessage:async m=>{requests.push(m);return m.type==='yvd-status'?[]:{ok:true}}},storage:{local:{get:async()=>({showCurrentPanel:true})}}};
  vm.runInNewContext(fs.readFileSync(require.resolve('../content.js'),'utf8'),{document:doc,chrome,location:loc,window:{addEventListener(){}},MutationObserver:class{observe(){}},setTimeout(){},setInterval:f=>tick=f,YVD,YVA:A});
  await Promise.resolve();
  const slot=title.children[0],action=slot.shadowRoot.children[1],button=action.children[0].children[0];
  assert.equal(action.className,'inline-action');
  assert.equal(button.textContent,'↓ Скачать');
  assert.equal(action.style.top,undefined);
  assert.equal(findUI(body,'yvd-current'),undefined);
  await button.listeners.click({preventDefault(){},stopPropagation(){}});
  assert.equal(requests.some(m=>m.type==='yvd-start'),false);
  assert.equal(action.children[0].children[0].textContent,'Отменить ожидание');
  loc.href='https://example.com/elsewhere';
  tick();
  assert.equal(title.children.length,0);
 }
});

test('XVideos performer click-through cards normalize to direct watch pages, with no profile preview fallback',()=>{
 const page='https://www.xvideos.com/pornstars/example#_tabVideos,views';
 const redirect='https://www.xvideos.com/prof-video-click/pornstar/example/sample123/synthetic';
 const watch='https://www.xvideos.com/video.sample123/synthetic';
 const box={top:10,bottom:160,width:300,height:150},img={alt:'Synthetic video'};
 const card={tagName:'DIV',parentElement:{tagName:'BODY'},getBoundingClientRect:()=>box,querySelector:()=>img};
 const links=[redirect+'?from=thumb',watch].map(href=>({href,title:'Example',parentElement:card,querySelector:()=>img,getClientRects:()=>[box],getBoundingClientRect:()=>box,closest:s=>s.includes('thumb-block')?card:null}));
 card.querySelectorAll=()=>links;
 const previews=[1,2].map(i=>({src:'https://cdn.example/profile-preview'+i+'.mp4',getClientRects:()=>[box],parentElement:card,closest:()=>null}));
 const doc={URL:page,querySelector:()=>null,querySelectorAll:s=>s==='video'?previews:s==='a[href]'?links:[]};
 assert.deepEqual(YVD.genericCards(doc),[{element:card,info:{url:watch,title:'Example'}}]);
 assert.equal(YVD.currentVideo(doc,page),null);
 assert.equal(YVD.currentVideo(doc,'https://ru.redtube.com/pornstar/example?page=6'),null);
 for(const u of [redirect.replace('.com/','.com.example/'),redirect.replace('/pornstar/','/channel/'),redirect.replace('/sample123/','/../'),redirect+'/extra'])assert.equal(YVD.videoURL(u),null);
});

test('English navigation header is limited to top-level HTTPS XVideos main domains',()=>{
 const manifest=require('../manifest.json');
 const entry=manifest.declarative_net_request.rule_resources[0];
 assert.ok(entry.enabled);
 assert.ok(manifest.permissions.includes('declarativeNetRequestWithHostAccess'));
 assert.deepEqual(manifest.host_permissions.filter(p=>p.includes('xvideos')),['https://xvideos.com/*','https://www.xvideos.com/*']);
 const [rule,...other]=JSON.parse(fs.readFileSync(require('node:path').join(__dirname,'..',entry.path),'utf8'));
 assert.equal(other.length,0);
 assert.deepEqual(rule.condition.resourceTypes,['main_frame']);
 assert.deepEqual(rule.action,{type:'modifyHeaders',requestHeaders:[{header:'accept-language',operation:'set',value:'en-US,en;q=0.9'}]});
 const match=new RegExp(rule.condition.regexFilter);
 for(const host of ['xvideos.com','www.xvideos.com'])assert.ok(match.test('https://'+host+'/pornstars/example#_tabVideos,rating'));
 for(const u of ['http://www.xvideos.com/','https://fr.xvideos.com/','https://www.xv-ru.com/','https://ru.redtube.com/','https://www.xvideos.com.example/','https://www.xvideos.com:8443/','https://www.xvideos.com@example.org/','https://example.org/www.xvideos.com/'])assert.equal(match.test(u),false);
});

test('XVideos mirror recovery sets English once and restores path, query and hash without taking over other navigation',()=>{
 const onUpdated=event(),onRemoved=event(),updates=[];
 const chrome={runtime:{id:'recovery',getURL:p=>'chrome-extension://recovery/'+p,onMessage:event()},tabs:{onRemoved,onUpdated,update:async(id,opts)=>updates.push([id,opts.url])}};
 vm.runInNewContext(fs.readFileSync(require.resolve('../background.js'),'utf8'),{chrome,YVD,Map,Date,URL,importScripts(){}});
 const mirror='https://www.xv-ru.com/pornstars/example?view=all#_tabVideos,rating';
 const main=mirror.replace('www.xv-ru','www.xvideos');
 const home='https://www.xvideos.com/',selected=home+'change-language/en';
 const emit=(id,url,update={},pendingUrl)=>onUpdated.listeners[0](id,update,{url,pendingUrl});
 emit(10,mirror,{url:mirror});
 emit(10,mirror,{status:'complete'},selected);
 emit(10,selected,{url:selected});
 emit(10,home,{status:'complete'});
 emit(10,mirror,{status:'complete'});
 assert.deepEqual(updates,[[10,selected],[10,main]]);
 for(const url of ['https://www.xv-ru.com.example/','http://www.xv-ru.com/','https://www.xv-ru.com:8443/','https://ru.redtube.com/','https://www.xv-ru.com/change-language/ru'])emit(12,url,{url});
 assert.equal(updates.length,2);
 const apex=mirror.replace('www.xv-ru','xv-ru');emit(11,apex,{status:'complete'});
 emit(11,home,{status:'complete'},'https://example.org/new-user-navigation');
 emit(11,'https://example.org/new-user-navigation',{status:'complete'});
 assert.deepEqual(updates,[[10,selected],[10,main],[11,selected]]);
});
