const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const assert = require('node:assert/strict');
const {chromium} = require(process.env.PW_MODULE || 'playwright');
const source = path.resolve(__dirname,'../DEV-2.5.0');
const url = 'https://music.yandex.ru/playlists/ed.6f6e95ff-b531-9b74-129e-08565c78506b';
(async () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(),'playlist-check-'));
  const ext = path.join(temp,'extension');
  let ctx;
  try {
    fs.cpSync(source,ext,{recursive:true,filter:f=>path.basename(f)!=='_metadata'});
    ctx = await chromium.launchPersistentContext('', {
      executablePath:process.env.CHROME_TEST || chromium.executablePath(),
      headless:true, viewport:{width:917,height:774},
      args:['--disable-extensions-except='+ext,'--load-extension='+ext,'--disable-background-networking']
    });
    ctx.setDefaultTimeout(5000);
    await ctx.route('**/*',route => route.request().isNavigationRequest()
      ? route.fulfill({contentType:'text/html',body:`<body style="background:#181818">
        <div class="PageHeaderPlaylist_controls__uSwwK" style="margin-left:110px;display:flex;gap:12px">
        <button style="width:118px">Слушать</button><button style="width:118px">Трейлер</button>
        <button style="width:104px">49 535</button><button>☆</button><button id="menu">…</button></div>`})
      : route.abort());
    const p = await ctx.newPage();
    await p.goto(url);
    const action = p.locator('#offline');
    await action.click();
    assert.equal(await action.count(),1);
    const box = await action.boundingBox(), menu = await p.locator('#menu').boundingBox();
    assert.ok(box.x > menu.x + menu.width && box.x + box.width <= 917);
    assert.equal(await p.locator('dialog input').inputValue(),url);
    assert.ok(await p.locator('dialog canvas').evaluate(c=>c.width===c.height && c.width>150));
    if(process.env.QR_TEST_OUT) await p.locator('dialog canvas').screenshot({path:process.env.QR_TEST_OUT});
    await p.keyboard.press('Escape');
    await p.evaluate(()=>history.pushState({},'','/playlists/second'));
    await action.click();
    assert.equal(await p.locator('dialog input').inputValue(),'https://music.yandex.ru/playlists/second');
    await p.locator('#close').click();
    await p.evaluate(()=>{
      const b = document.createElement('button');
      b.title='Скачать плейлист';
      b.onclick=()=>b.dataset.calls=String(Number(b.dataset.calls||0)+1);
      document.querySelector('#menu').after(b);
    });
    await action.click();
    assert.equal(await p.locator('button[title="Скачать плейлист"]').getAttribute('data-calls'),'1');
    await p.evaluate(()=>history.pushState({},'','/album/1'));
    await action.waitFor({state:'detached'});
    await p.goBack();
    await action.waitFor();
    assert.equal(await action.count(),1);
    console.log('PASS header geometry, mobile fallback, native action, SPA removal and return');
  } finally {
    await ctx?.close();
    fs.rmSync(temp,{recursive:true,force:true});
  }
})().catch(e=>{console.error(e);process.exitCode=1;});
