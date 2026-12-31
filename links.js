chrome.runtime.onMessage.addListener((message,sender,reply)=>{
  if(message.type!=='md-links'||sender.id!==chrome.runtime.id||
     sender.url?.split('?')[0]!==chrome.runtime.getURL('batch.html'))return;
  const links=new Set();
  if(!/(^|\.)(yandex|ya|spotify|deezer|soundcloud|apple)\./i.test(location.hostname)){
    for(const a of document.querySelectorAll('a[href][download]')){
      let u;
      try{u=new URL(a.href);}catch{continue;}
      if(!/^https?:$/.test(u.protocol)||u.origin!==location.origin||u.username||u.password||
         !/\.(mp4|webm|mov|m4v|mp3|wav|flac|ogg|m4a)$/i.test(u.pathname))continue;
      u.hash='';
      links.add(u.href);
    }
  }
  reply({origin:location.origin,links:[...links]});
});
