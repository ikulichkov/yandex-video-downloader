const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const YVD=require('../cards.js'),YVR=require('../recording.js');
const event=()=>({listeners:[],addListener(f){this.listeners.push(f)}}),page='https://example.com/watch/1';
const flush=()=>new Promise(r=>setImmediate(r));
function client(reply={ok:true}){
 let recorder;const sent=[];
 class Video extends EventTarget{
  constructor(){super();this._time=2;this.duration=4;this.readyState=4;this.playbackRate=2;this.currentSrc='https://cdn.example/main.mp4';this.isConnected=true;this.pauses=0;}
  get currentTime(){return this._time} set currentTime(v){this._time=v;this.dispatchEvent(new Event('seeked'));}
  pause(){this.pauses++} async play(){} captureStream(){return {getTracks:()=>[{stop(){}}],getVideoTracks:()=>[{}],getAudioTracks:()=>[{}]};}
 }
 class Recorder{
  static isTypeSupported(){return true} constructor(){recorder=this;this.state='inactive'}
  start(){this.state='recording'} stop(){this.state='inactive';this.onstop?.()}
 }
 const api=YVR.create({MediaRecorder:Recorder,btoa:s=>Buffer.from(s,'binary').toString('base64'),send:async m=>{sent.push(m);return m.type==='yvd-record-begin'?reply:{ok:true};}});
 return {api,video:new Video(),sent,recorder:()=>recorder};
}
test('recording starts at zero, streams ordered chunks, and completes only on natural end',async()=>{
 const h=client();assert.ok((await h.api.start(h.video,{url:page,page,title:'Video'})).ok);assert.equal(h.video.currentTime,0);assert.equal(h.video.playbackRate,1);
 h.recorder().ondataavailable({data:new Blob([new Uint8Array(20000)])});h.video._time=4;h.video.dispatchEvent(new Event('ended'));await flush();await flush();
 const chunks=h.sent.filter(x=>x.type==='yvd-record-data');assert.equal(chunks.length,3);assert.deepEqual(chunks.map(x=>x.sequence),[0,1,2]);assert.ok(chunks.every(x=>x.data.length<=12000));
 assert.equal(h.sent.at(-1).type,'yvd-record-finish');assert.equal(h.sent.at(-1).complete,true);
 h.api.accept({url:page,status:'done',text:'Saved'});assert.equal(h.api.status().state,'done');assert.equal(h.video.playbackRate,2);
});
test('manual stop and seek produce partial; route/DRM abort, duplicates do not rewind playback',async()=>{
 for(const mode of ['manual','seek']){
  const h=client();await h.api.start(h.video,{url:page,page,title:'V'});h.recorder().ondataavailable({data:new Blob([new Uint8Array(128)])});
  if(mode==='manual')h.api.finish(false);else h.video.dispatchEvent(new Event('seeking'));await flush();assert.equal(h.sent.at(-1).complete,false);
 }
 const h=client();await h.api.start(h.video,{url:page,page,title:'V'});h.api.tick(page+'/next',false);await flush();assert.equal(h.sent.at(-1).type,'yvd-record-abort');assert.ok(!h.sent.some(x=>x.type==='yvd-record-finish'));
 const duplicate=client({ok:true,alreadyDownloaded:true});assert.ok((await duplicate.api.start(duplicate.video,{url:page,page})).alreadyDownloaded);assert.equal(duplicate.video.currentTime,2);assert.equal(duplicate.video.pauses,0);
 const protectedVideo=client();protectedVideo.video.mediaKeys={};assert.ok((await protectedVideo.api.start(protectedVideo.video,{url:page,page})).error);assert.equal(protectedVideo.sent.length,0);
});
test('capture queue is bounded and error cannot report full completion',async()=>{
 const h=client();await h.api.start(h.video,{url:page,page});h.recorder().ondataavailable({data:{size:33*1024**2}});await flush();assert.equal(h.sent.at(-1).type,'yvd-record-abort');assert.ok(!h.sent.some(x=>x.type==='yvd-record-finish'));
});
function manager(saved={}){
 const id='record-tests',ports=[],writes=[];const chrome={runtime:{id,getURL:p=>'chrome-extension://'+id+'/'+p,onMessage:event(),sendNativeMessage:async()=>({status:'done',exists:saved.exists!==false}),connectNative(){const p={onMessage:event(),onDisconnect:event(),sent:[],postMessage(m){this.sent.push(m)},disconnect(){}};ports.push(p);return p}},tabs:{onRemoved:event(),sendMessage:async()=>{}},storage:{local:{get:async()=>saved,set:async value=>writes.push(value)}}};
 vm.runInNewContext(fs.readFileSync(require.resolve('../background.js'),'utf8'),{chrome,YVD,Map,Date,importScripts(){}});
 const send=(msg,tab=1,doc='doc1',popup=false)=>new Promise(resolve=>chrome.runtime.onMessage.listeners[0](msg,popup?{id,url:chrome.runtime.getURL('popup.html')}:{id,url:page,tab:{id:tab},documentId:doc},resolve));
 return {send,ports,writes,chrome};
}
test('saved existing file skips download, deleted file restarts; failed tracking aliases reuse one job identity',async()=>{
 const record={url:page,status:'done',filename:'/fixed/video.mp4',quality:'best',createdAt:1};let h=manager({downloadHistory:[record],downloadedVideos:[record]});
 assert.ok((await h.send({type:'yvd-start',url:page+'?utm_source=chat'})).alreadyDownloaded);assert.equal(h.ports.length,0);
 h=manager({downloadHistory:[{...record,status:'error'}],downloadedVideos:[],exists:false});assert.ok((await h.send({type:'yvd-start',url:page+'?utm_source=chat'})).ok);
 h.ports[0].onMessage.listeners[0]({status:'error',text:'retry'});await h.send({type:'yvd-start',url:page+'?utm_source=next'});
 const list=await h.send({type:'yvd-downloads'},1,'doc1',true);assert.equal(list.length,1);assert.equal(list[0].createdAt,1);assert.equal(list[0].attempts,3);
 h=manager({downloadHistory:[record],downloadedVideos:[record],exists:false});assert.ok((await h.send({type:'yvd-start',url:page})).ok);assert.equal(h.ports.length,1);
});
test('recording manager ACK transport is bound to tab/document; partial is terminal without green mark',async()=>{
 const h=manager();const begin=h.send({type:'yvd-record-begin',url:page,title:'V'});await flush();assert.equal(h.ports[0].sent[0].action,'record-start');h.ports[0].onMessage.listeners[0]({status:'record-ready'});assert.ok((await begin).ok);
 assert.ok((await h.send({type:'yvd-record-data',url:page,sequence:0,data:'aaa'},2)).error);
 assert.ok((await h.send({type:'yvd-record-data',url:page,sequence:0,data:'aaa'},1,'other-doc')).error);
 const ack=h.send({type:'yvd-record-data',url:page,sequence:0,data:'aaa'});h.ports[0].onMessage.listeners[0]({status:'record-ack',sequence:0,bytes:3});assert.ok((await ack).ok);
 await h.send({type:'yvd-record-finish',url:page,complete:false});h.ports[0].onMessage.listeners[0]({status:'partial',filename:'/fixed/fragment.webm'});
 const states=await h.send({type:'yvd-status'});assert.equal(states[0].status,'partial');assert.equal(states[0].downloaded,false);
});
