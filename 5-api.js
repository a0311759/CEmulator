
// Use the following to include this JavaScript file 
// <script src="script1.js"></script>

function compile(src, opts){
  const macros = new Map(), ctx = {typedefs:new Map(), structs:new Map(), enums:new Map()};
  const pre = preprocess(PRELUDE, macros);
  const pitems = new Parser(expandTokens(lex(pre), macros, new Set()), ctx).parseUnit();
  pitems.forEach(i => { i.lib = true; });
  const toks = expandTokens(lex(preprocess(src, macros)), macros, new Set());
  const items = new Parser(toks, ctx).parseUnit();
  const libNames = new Set(pitems.filter(i => i.kind === 'proto').map(i => i.name));
  const g = new Gen(ctx, libNames, opts);
  g.compile(pitems.concat(items));
  const main = g.globals.get('main');
  if(!main || !main.defined) throw new CError("undefined reference to 'main'", 0);
  const stackBase = alignUp(g.dataTop + 64, 16), stackEnd = stackBase + (32 << 20);
  const layout = {stackBase, stackEnd, heapBase: alignUp(stackEnd, 16), memSize: 256 << 20};
  let js = `// ---- C program translated to JavaScript ----\n// memory: static data from 1024, stack ${stackBase}..${stackEnd}, heap after\n`;
  js += `let $sp = ${stackBase}, $k = 0;\nconst $STACK_END = ${stackEnd};\nfunction $tick(){ if (!(++$k & 1048575)) $chk(); }\n`;
  if(g.gtemps.length) js += `let ${g.gtemps.join(', ')};\n`;
  js += '\n// ---- static data ----\n' + g.header.join('\n') + '\n' + g.dataInit.join('\n') + '\n\n// ---- functions ----\n' + g.funcs.join('\n\n') + '\n\n';
  js += `const $fnt = [null${g.fnTable.slice(1).map(s => ', ' + s.js).join('')}];\n$setfnt($fnt);\n`;
  js += g.initLines.join('\n') + '\n';
  js += `return ${main.js}(${main.type.params.length ? '1, 0' : ''});\n`;
  return {js, layout};
}
function buildChunks(raw, marks){
  const dec = b => new TextDecoder().decode(Uint8Array.from(b, ch => ch.charCodeAt(0)));
  const out = []; let pos = 0, mi = 0;
  const push = (stream, bin) => { if(bin) out.push({stream, text: dec(bin)}); };
  marks = marks.slice().sort((a, b) => a.pos - b.pos);
  for(const c of raw){
    let t = c.t;
    while(mi < marks.length && marks[mi].pos <= pos + t.length){
      const cut = marks[mi].pos - pos;
      push(c.s, t.slice(0, cut)); out.push({stream: 3, text: marks[mi].text});
      t = t.slice(cut); pos += cut; mi++;
    }
    push(c.s, t); pos += t.length;
  }
  while(mi < marks.length) out.push({stream: 3, text: marks[mi++].text});
  return out;
}
// o: {stdin, eof, marks:[{pos,text}], timeoutMs, startTime}
function run(comp, o, legacyTimeout){
  // legacy call: run(comp, stdinString, timeoutMs) -> whole stdin up front, EOF afterwards
  if(typeof o === 'string') o = {stdin: o, eof: true, timeoutMs: legacyTimeout};
  o = o || {};
  const rt = createRuntime(comp.layout, o);
  const names = Object.keys(rt.lib);
  let code = 0, error = null, needInput = false;
  const t0 = Date.now();
  try {
    const fn = new Function('$rt', `"use strict"; const {${names.join(',')}} = $rt;\n` + comp.js);
    code = Number(fn(rt.lib)) | 0;
  } catch(e){
    if(e instanceof NeedInput) needInput = true;
    else if(e instanceof ExitSignal) code = e.code;
    else if(e && e.fault){ error = e.message; code = e.code; }
    else if(e instanceof RangeError) { error = /call stack/i.test(e.message) ? 'Segmentation fault (stack overflow)' : 'Segmentation fault (invalid memory access)'; code = 139; }
    else { error = 'Internal error: ' + (e && e.message); code = 1; }
  }
  rt.flush();
  // very large output was already streamed to the page: don't send it a second time
  const streamed = !!o.onOutput && rt.dropped();
  return {code, error, needInput, streamed, outLen: rt.outLen(), ms: Date.now() - t0, chunks: streamed ? [] : buildChunks(rt.output(), o.marks || [])};
}
