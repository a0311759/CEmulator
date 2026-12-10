// UI logic for index.html. Needs cc.js (the compiler) loaded first.
const $ = id => document.getElementById(id), code = $('code'), out = $('out'), hlc = $('hlc');
const EX = {
"Hello World": `#include <stdio.h>\n\nint main(void) {\n    printf("Hello, World!\\n");\n    return 0;\n}\n`,
"Read input (scanf)": `#include <stdio.h>\n\nint main(void) {\n    int a, b;\n    char name[32];\n    printf("Your name: ");\n    scanf("%31s", name);\n    printf("Enter two numbers: ");\n    scanf("%d %d", &a, &b);\n    printf("Hi %s! Sum = %d, Product = %d\\n", name, a + b, a * b);\n    return 0;\n}\n`,
"Factorial & Fibonacci": `#include <stdio.h>\n\nlong long fact(int n) { return n <= 1 ? 1 : n * fact(n - 1); }\n\nint main(void) {\n    for (int i = 1; i <= 20; i += 5)\n        printf("%d! = %lld\\n", i, fact(i));\n    int a = 0, b = 1;\n    for (int i = 0; i < 10; i++) { printf("%d ", a); int t = a + b; a = b; b = t; }\n    printf("\\n");\n    return 0;\n}\n`,
"Pointers & structs": `#include <stdio.h>\n#include <stdlib.h>\n\ntypedef struct Node { int val; struct Node *next; } Node;\n\nint main(void) {\n    Node *head = NULL;\n    for (int i = 1; i <= 5; i++) {\n        Node *n = malloc(sizeof(Node));\n        n->val = i * i; n->next = head; head = n;\n    }\n    for (Node *p = head; p; p = p->next) printf("%d -> ", p->val);\n    printf("NULL\\n");\n    return 0;\n}\n`,
"Sorting with qsort": `#include <stdio.h>\n#include <stdlib.h>\n\nint cmp(const void *a, const void *b) { return *(int *)a - *(int *)b; }\n\nint main(void) {\n    int v[] = {42, 7, 19, 3, 88, 1};\n    int n = sizeof v / sizeof v[0];\n    qsort(v, n, sizeof(int), cmp);\n    for (int i = 0; i < n; i++) printf("%d ", v[i]);\n    printf("\\n");\n    return 0;\n}\n`
};

// ---------- syntax highlighting ----------
const CTL = new Set('if else for while do switch case default break continue return goto sizeof'.split(' '));
const TYPES = new Set('int char short long float double void signed unsigned struct union enum typedef static const extern volatile register inline auto bool _Bool size_t ssize_t FILE time_t clock_t ptrdiff_t uintptr_t intptr_t int8_t int16_t int32_t int64_t uint8_t uint16_t uint32_t uint64_t'.split(' '));
const CONSTS = new Set('NULL true false EOF stdin stdout stderr M_PI M_E RAND_MAX'.split(' '));
const TOKEN = /(\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$))|("(?:\\.|[^"\\\n])*"?|'(?:\\.|[^'\\\n])*'?)|(^[ \t]*#[ \t]*\w+)|(<[A-Za-z_][\w.\/]*>)|(\b0[xX][0-9a-fA-F]+[uUlL]*\b|\b\d+\.?\d*(?:[eE][+-]?\d+)?[fFuUlL]*\b|\.\d+\b)|([A-Za-z_]\w*)|([\s\S])/gm;
const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
function highlight(src){
  let html = '';
  TOKEN.lastIndex = 0;
  let m, afterInclude = false;
  while((m = TOKEN.exec(src)) !== null){
    const t = m[0];
    if(m[1]) html += `<span class="k-com">${esc(t)}</span>`;
    else if(m[2]) html += `<span class="k-str">${esc(t)}</span>`;
    else if(m[3]){ html += `<span class="k-pre">${esc(t)}</span>`; afterInclude = /include/.test(t); continue; }
    else if(m[4]) html += afterInclude ? `<span class="k-str">${esc(t)}</span>` : esc(t);
    else if(m[5]) html += `<span class="k-num">${esc(t)}</span>`;
    else if(m[6]){
      let cls = '';
      if(CTL.has(t)) cls = 'k-ctl';
      else if(TYPES.has(t)) cls = 'k-type';
      else if(CONSTS.has(t) || (/^[A-Z][A-Z0-9_]{2,}$/.test(t))) cls = 'k-const';
      else if(/^\s*\(/.test(src.slice(TOKEN.lastIndex, TOKEN.lastIndex + 40))) cls = 'k-fn';
      html += cls ? `<span class="${cls}">${esc(t)}</span>` : esc(t);
    } else html += esc(t);
    if(!/^\s*$/.test(t)) afterInclude = false;
  }
  return html + '\n ';
}
const SAVE_KEY = 'c-code';   // sessionStorage: survives page reloads in this tab, cleared when the tab is closed
function paint(){ hlc.innerHTML = highlight(code.value); syncScroll(); try { sessionStorage.setItem(SAVE_KEY, code.value); } catch(e){} }
function syncScroll(){ hlc.style.transform = `translate(${-code.scrollLeft}px, ${-code.scrollTop}px)`; }
code.addEventListener('input', paint);
code.addEventListener('scroll', syncScroll);
code.addEventListener('keydown', e => {
  if(e.key === 'Tab'){ e.preventDefault(); code.setRangeText('    ', code.selectionStart, code.selectionEnd, 'end'); paint(); }
  else if(e.key === 'Enter' && (e.ctrlKey || e.metaKey)){ e.preventDefault(); run(); }
  else if(e.key === 'Enter' && !e.shiftKey && !e.altKey){
    const s = code.selectionStart, v = code.value, ls = v.lastIndexOf('\n', s - 1) + 1;
    let ind = /^[ \t]*/.exec(v.slice(ls, s))[0];
    if(/\{\s*$/.test(v.slice(ls, s))) ind += '    ';
    e.preventDefault(); code.setRangeText('\n' + ind, s, code.selectionEnd, 'end'); paint();
  }
});
for(const k in EX){ const o = document.createElement('option'); o.textContent = k; $('ex').appendChild(o); }
$('ex').onchange = () => { code.value = EX[$('ex').value]; code.scrollTop = 0; paint(); };
let saved = null; try { saved = sessionStorage.getItem(SAVE_KEY); } catch(e){}
code.value = saved !== null ? saved : EX["Hello World"]; paint();

// ---------- run / interactive console ----------
let sess = null, worker = null, runId = 0, workerBroken = false, pending = null, live = null;
const FALLBACK_TIMEOUT = 20000;   // only used when Web Workers are unavailable (e.g. opened from file://)
function span(cls, text){ const s = document.createElement('span'); if(cls) s.className = cls; s.textContent = text; return s; }

// --- live (streamed) output while a program is still running ---
function showLive(){
  if(!live || live.shown) return;
  live.shown = true; out.textContent = '';
  $('stop').style.display = ''; $('hint').textContent = 'Running... press Stop to cancel.';
  const buf = live.buf; live.buf = []; appendLive(buf);
}
function pushLive(chunks){ if(!live) return; if(live.shown) appendLive(chunks); else live.buf.push(...chunks); }
function appendLive(chunks){
  const near = out.scrollHeight - out.scrollTop - out.clientHeight < 40;
  for(const c of chunks){
    const dec = live.decs[c.s] || (live.decs[c.s] = new TextDecoder('utf-8'));
    const text = dec.decode(Uint8Array.from(c.t, ch => ch.charCodeAt(0)), {stream: true});
    if(!text) continue;
    if(!live.cur || live.cur.s !== c.s){
      const sp = document.createElement('span');
      if(c.s === 2) sp.className = 'e'; out.appendChild(sp); live.cur = {s: c.s, sp};
    }
    live.cur.sp.appendChild(document.createTextNode(text));   // many small nodes: appending to one huge node copies it every time
  }
  if(near) out.scrollTop = out.scrollHeight;
}
function endLive(){ if(live){ clearTimeout(live.timer); live = null; } $('stop').style.display = 'none'; }

function showPrompt(r){
    const inp = document.createElement('input');
    inp.setAttribute('aria-label', 'Program input'); inp.autocomplete = 'off'; inp.spellcheck = false;
    inp.oninput = () => { inp.style.width = Math.max(6, inp.value.length + 1) + 'ch'; };
    inp.onkeydown = e => {
      if(e.key === 'Enter'){ e.preventDefault(); submit(); }
      else if(e.ctrlKey && e.key.toLowerCase() === 'd'){ e.preventDefault(); sendEOF(); }
    };
    pending = {inp, outLen: r.outLen};
    out.appendChild(inp); inp.focus();
    $('send').style.display = ''; $('eof').style.display = '';
    $('hint').textContent = 'Waiting for input. Type it, then press Enter or Send.';
}

// --- final render (adds the echoed input lines) ---
function render(r){
  endLive();
  out.textContent = '';
  const names = {1: '', 2: 'e', 3: 'in'};
  for(const c of r.chunks) out.appendChild(span(names[c.stream], c.text));
  $('eof').style.display = 'none'; $('send').style.display = 'none'; $('hint').textContent = ''; pending = null;
  if(r.needInput) showPrompt(r);
  else {
    if(r.error) out.appendChild(span('e', '\n' + r.error + '\n'));
    out.appendChild(span('m', `\n[Program exited with code ${r.code} after ${r.ms} ms]`));
  }
  out.scrollTop = out.scrollHeight;
}

function finishStreamed(r){
  endLive(); $('hint').textContent = '';
  if(r.needInput){ showPrompt(r); return; }
  if(r.error) out.appendChild(span('e', '\n' + r.error + '\n'));
  out.appendChild(span('m', `\n[Program exited with code ${r.code} after ${r.ms} ms]`));
  out.scrollTop = out.scrollHeight;
}
// --- running: worker first, main thread as fallback ---
function makeWorker(){
  if(workerBroken) return null;
  try { return new Worker('worker.js'); } catch(e){ workerBroken = true; return null; }
}
(function probe(){
  const w = makeWorker(); if(!w) return;
  const t = setTimeout(() => { workerBroken = true; w.terminate(); }, 2500);
  w.onmessage = e => { if(e.data && e.data.t === 'pong'){ clearTimeout(t); w.terminate(); } };
  w.onerror = ev => { clearTimeout(t); workerBroken = true; if(ev.preventDefault) ev.preventDefault(); };
  w.postMessage({ping: 1});
})();
const runOpts = () => ({stdin: sess.input, eof: sess.eof, marks: sess.marks, startTime: sess.t0});
function stepMain(){
  endLive(); $('hint').textContent = 'Running...';
  const id = runId;
  setTimeout(() => {
    if(id !== runId || !sess) return;
    const o = runOpts(); o.timeoutMs = sess.ticks ? FALLBACK_TIMEOUT : 0;
    render(CC.run(sess.comp, o));
  }, 20);
}
function fallBackToMain(){
  endLive(); sess.useWorker = false;
  if(!sess.ticks){ sess.comp = CC.compile(sess.src, {ticks: true}); sess.ticks = true; }
  stepMain();
}
function step(){
  const id = ++runId;
  if(worker){ worker.terminate(); worker = null; }
  endLive();
  if(sess.deep || !sess.useWorker){ stepMain(); return; }
  const w = makeWorker();
  if(!w){ fallBackToMain(); return; }
  worker = w;
  live = {buf: [], shown: false, decs: {}, cur: null, timer: setTimeout(showLive, 150)};
  w.onmessage = e => {
    if(id !== runId) return;
    const m = e.data;
    if(m.t === 'out') pushLive(m.chunks);
    else if(m.t === 'done'){
      w.terminate(); worker = null;
      if(m.r.error && /stack overflow/i.test(m.r.error) && !sess.deep){
        sess.deep = true; stepMain(); return;   // the page's own thread has a deeper JS stack than a worker
      }
      if(m.r.streamed){ showLive(); finishStreamed(m.r); return; }
      render(m.r);
    }
  };
  w.onerror = ev => { if(id !== runId) return; if(ev.preventDefault) ev.preventDefault(); w.terminate(); worker = null; workerBroken = true; fallBackToMain(); };
  w.postMessage({comp: sess.comp, opts: runOpts()});
}

// --- input handling ---
function commit(){
  if(!pending) return false;
  const v = pending.inp.value;
  sess.marks.push({pos: pending.outLen, text: v + '\n'}); sess.input += v + '\n';
  return true;
}
function submit(){ if(commit()) step(); }
function sendEOF(){
  if(!pending) return;
  if(pending.inp.value !== '') commit();   // keep text typed but not yet sent
  sess.eof = true; step();
}
$('send').onclick = submit;
$('eof').onclick = sendEOF;
$('stop').onclick = () => {
  runId++; if(worker){ worker.terminate(); worker = null; }
  if(live && !live.shown) showLive();
  endLive(); sess = null; pending = null;
  out.appendChild(span('m', '\n[Stopped]')); $('hint').textContent = '';
};
out.addEventListener('click', () => { const i = out.querySelector('input'); if(i && !getSelection().toString()) i.focus(); });

function run(){
  endLive(); runId++; if(worker){ worker.terminate(); worker = null; }
  out.textContent = ''; $('hint').textContent = 'Compiling...'; $('send').style.display = $('eof').style.display = 'none';
  setTimeout(() => {
    const useWorker = !workerBroken;
    let comp;
    try { comp = CC.compile(code.value, {ticks: !useWorker}); }
    catch(e){
      $('hint').textContent = '';
      out.appendChild(span('e', e.line !== undefined ? `main.c:${e.line}: error: ${e.message}\n` : 'Compiler error: ' + e.message + '\n'));
      return;
    }
    sess = {comp, src: code.value, ticks: !useWorker, useWorker, input: '', eof: false, marks: [], t0: Date.now(), deep: false};
    step();
  }, 15);
}
$('run').onclick = run;

// ---------- download / open ----------
function download(name, text){
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], {type: 'text/plain'})); a.download = name;
  document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}
$('dl-c').onclick = () => download('main.c', code.value);
$('dl-out').onclick = () => download('output.txt', [...out.childNodes].filter(n => n.nodeName !== 'INPUT').map(n => n.textContent).join(''));
$('open').onchange = e => {
  const f = e.target.files[0]; if(!f) return;
  const rd = new FileReader(); rd.onload = () => { code.value = String(rd.result); code.scrollTop = 0; paint(); }; rd.readAsText(f); e.target.value = '';
};


// Remote C compiler listener
window.addEventListener("message", function(event) {

    if (event.origin !== "https://YOUR-STATIC-SITE.com") return;

    const data = event.data;

    if (!data || data.type !== "COMPILE") return;

    // Save remote request details
    window.remoteRequest = {
        id: data.id,
        origin: event.origin
    };

    // Load code into existing editor
    code.value = data.code;
    paint();

    // Execute using existing compiler
    run();

});
