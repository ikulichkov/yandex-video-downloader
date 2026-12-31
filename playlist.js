(() => {
  const selector = '[class*="PageHeaderPlaylist_controls"]';
  const playlist = () => /^\/playlists\/[\w.-]{1,160}\/?$/.test(location.pathname)
    ? location.origin + location.pathname : null;

  const host = document.createElement('span');
  host.style.cssText = 'display:inline-flex;align-self:center;flex:none;max-width:100%';
  const root = host.attachShadow({mode:'open'});
  root.innerHTML = `
    <style>
      button,dialog {font:600 14px/1.4 system-ui,sans-serif;color:white}
      button {display:inline-flex;align-items:center;justify-content:center;gap:7px;
        border:0;border-radius:24px;padding:0 16px;height:40px;white-space:nowrap;
        cursor:pointer;background:#ffffff20}
      button:hover {background:#ffffff35}
      button:focus-visible {outline:2px solid #ffdf00;outline-offset:2px}
      svg {width:19px;height:19px;flex:none}
      dialog {margin:auto;padding:24px;max-width:min(310px,80vw);border:0;
        border-radius:22px;background:#202124;text-align:center;white-space:normal}
      dialog::backdrop {background:#000a}
      strong {font-size:19px}
      p {font-weight:400;color:#ddd;margin:12px 0}
      canvas {display:block;margin:16px auto;border-radius:10px;max-width:100%;height:auto}
      input {box-sizing:border-box;width:100%;padding:8px;margin-bottom:12px}
      #copy {background:#ffdf00;color:#111}
      @media(max-width:820px) {#offline {padding:0;width:40px} #offline span {display:none}}
    </style>
    <button id="offline" type="button" aria-label="Скачать плейлист" title="Скачать плейлист для офлайн-прослушивания">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4"/>
      </svg><span>Скачать плейлист</span>
    </button>
    <dialog aria-labelledby="heading">
      <strong id="heading">Скачать на телефон</strong>
      <p>Наведите камеру на QR-код, откройте плейлист в Яндекс Музыке и нажмите «Скачать».</p>
      <canvas aria-label="QR-код плейлиста"></canvas>
      <p>На компьютере целиком можно скачать только «Мне нравится».</p>
      <input hidden readonly aria-label="Ссылка на плейлист">
      <button id="copy">Скопировать ссылку</button>
      <button id="close">Закрыть</button>
    </dialog>`;
  const dialog = root.querySelector('dialog');
  const copy = root.querySelector('#copy');
  const input = root.querySelector('input');
  let current;
  root.querySelector('#close').onclick = () => dialog.close();
  copy.onclick = async () => {
    const url = current;
    if (!url || playlist() !== url) return;
    try {
      await navigator.clipboard.writeText(url);
      if (current === url) copy.textContent = 'Скопировано';
    } catch {
      input.hidden = false;
      input.select();
    }
  };

  function showMobile(url) {
    const qr = qrcode(0, 'M');
    qr.addData(url);
    qr.make();
    const canvas = root.querySelector('canvas');
    const size = qr.getModuleCount();
    const scale = 5;
    canvas.width = canvas.height = (size + 8) * scale;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#000';
    for (let y = 0; y < size; y++)
      for (let x = 0; x < size; x++)
        if (qr.isDark(y, x)) ctx.fillRect((x + 4)*scale, (y + 4)*scale, scale, scale);
    input.value = url;
    input.hidden = true;
    copy.textContent = 'Скопировать ссылку';
    dialog.showModal();
  }

  root.querySelector('#offline').onclick = () => {
    if (!current || current !== playlist()) return;
    const native = host.parentElement.querySelector(
      'button[aria-label="Скачать плейлист"],button[title="Скачать плейлист"]');
    if (native && native.getClientRects().length && !native.disabled &&
        !native.matches('[aria-disabled="true"],[aria-pressed="true"]')) native.click();
    else showMobile(current);
  };

  function sync() {
    const url = playlist();
    const controls = url && [...document.querySelectorAll(selector)].find(e => e.getClientRects().length);
    if (url !== current || host.parentElement !== controls) dialog.close();
    current = url;
    if (!controls) host.remove();
    else if (host.parentElement !== controls) controls.append(host);
  }
  let frame;
  function schedule() {
    if (!frame) frame = requestAnimationFrame(() => { frame = 0; sync(); });
  }
  new MutationObserver(schedule).observe(document.documentElement, {subtree:true, childList:true});
  window.navigation?.addEventListener('currententrychange', schedule);
  window.addEventListener('popstate', schedule);
  window.addEventListener('resize', schedule);
  sync();
})();
