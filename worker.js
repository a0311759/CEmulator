

// Runs compiled C programs off the main thread so the page never freezes (and Stop works).
importScripts('cc.js');
onmessage = e => {
  const m = e.data;
  if (m.ping) { postMessage({t: 'pong'}); return; }
  const r = CC.run(m.comp, Object.assign({}, m.opts, {onOutput: ch => postMessage({t: 'out', chunks: ch})}));
  postMessage({t: 'done', r});
};
