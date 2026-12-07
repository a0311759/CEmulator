class CError extends Error {
  constructor(msg, line){ super(msg); this.line = line || 0; this.isCError = true; }
}
const alignUp = (n, a) => Math.ceil(n / a) * a;
const mkInt = (size, signed, extra) => Object.assign({k:'int', size, signed}, extra);
const T = {
  void:{k:'void'},
  char: mkInt(1,true), uchar: mkInt(1,false), short: mkInt(2,true), ushort: mkInt(2,false),
  int: mkInt(4,true), uint: mkInt(4,false), long: mkInt(8,true), ulong: mkInt(8,false),
  bool: mkInt(1,false,{bool:true}),
  float:{k:'float',size:4}, double:{k:'float',size:8},
};
const ptr = to => ({k:'ptr', to});
const arr = (of, n, vla) => ({k:'arr', of, n, vla});
const fnT = (ret, params, variadic, pnames) => ({k:'func', ret, params, variadic, pnames: pnames||[]});
const isInt = t => t.k === 'int';
const isFlt = t => t.k === 'float';
const isPtr = t => t.k === 'ptr';
const isArith = t => t.k === 'int' || t.k === 'float';
const isScalar = t => t.k === 'int' || t.k === 'float' || t.k === 'ptr';
const isAgg = t => t.k === 'arr' || t.k === 'struct';

function sizeOf(t){
  switch(t.k){
    case 'int': case 'float': return t.size;
    case 'ptr': return 8;
    case 'arr': if(t.n == null) throw new CError('array has unknown size'); return t.n * sizeOf(t.of);
    case 'struct': if(!t.def.complete) throw new CError(`invalid use of incomplete type 'struct ${t.def.tag||''}'`); return t.def.size;
    default: return 1;
  }
}
function alignOf(t){
  switch(t.k){
    case 'int': case 'float': return t.size;
    case 'ptr': return 8;
    case 'arr': return alignOf(t.of);
    case 'struct': return t.def.align;
    default: return 1;
  }
}
function tn(t){
  switch(t.k){
    case 'void': return 'void';
    case 'int': return t.bool ? '_Bool' : (t.signed ? '' : 'unsigned ') + (t.size===1?'char':t.size===2?'short':t.size===4?'int':'long');
    case 'float': return t.size===4 ? 'float' : 'double';
    case 'ptr': return tn(t.to) + ' *';
    case 'arr': return tn(t.of) + '[' + (t.n == null ? '' : t.n) + ']';
    case 'struct': return (t.def.union?'union ':'struct ') + (t.def.tag || '<anonymous>');
    case 'func': return tn(t.ret) + ' (...)';
  }
}
function layoutStruct(def){
  let off = 0, align = 1;
  for(const f of def.fields){
    const sz = sizeOf(f.type), al = alignOf(f.type);
    if(def.union){ f.off = 0; off = Math.max(off, sz); }
    else { off = alignUp(off, al); f.off = off; off += sz; }
    align = Math.max(align, al);
  }
  def.size = alignUp(off || 1, align); def.align = align; def.complete = true;
}

const utf8bytes = s => Array.from(new TextEncoder().encode(s));

function stripComments(src){
  let out = '', i = 0; const n = src.length;
  while(i < n){
    const c = src[i], d = src[i+1];
    if(c === '/' && d === '/'){ while(i < n && src[i] !== '\n') i++; }
    else if(c === '/' && d === '*'){
      i += 2; let nl = '';
      while(i < n && !(src[i] === '*' && src[i+1] === '/')){ if(src[i] === '\n') nl += '\n'; i++; }
      i += 2; out += ' ' + nl;
    }
    else if(c === '"' || c === "'"){
      out += c; i++;
      while(i < n && src[i] !== c && src[i] !== '\n'){ if(src[i] === '\\' && i+1 < n){ out += src[i++]; } out += src[i++]; }
      if(i < n && src[i] === c){ out += c; i++; }
    }
    else { out += c; i++; }
  }
  return out;
}

const ESC = {n:10,t:9,r:13,'0':0,a:7,b:8,f:12,v:11,'\\':92,"'":39,'"':34,'?':63};
function readEscape(src, j){
  const ch = src[j];
  if(ch === 'x'){ let h = ''; j++; while(/[0-9a-fA-F]/.test(src[j]||'') && h.length < 2) h += src[j++]; return {v: parseInt(h||'0',16), next: j}; }
  if(/[0-7]/.test(ch)){ let o = ''; while(/[0-7]/.test(src[j]||'') && o.length < 3) o += src[j++]; return {v: parseInt(o,8) & 255, next: j}; }
  if(ch in ESC) return {v: ESC[ch], next: j+1};
  return {v: ch.charCodeAt(0), next: j+1};
}

const PUNCT3 = ['<<=','>>=','...'];
const PUNCT2 = ['->','++','--','<<','>>','<=','>=','==','!=','&&','||','+=','-=','*=','/=','%=','&=','|=','^=','##'];
function lex(src, startLine){
  const toks = []; let i = 0, line = startLine || 1; const n = src.length;
  while(i < n){
    const c = src[i];
    if(c === '\n'){ line++; i++; continue; }
    if(c === ' ' || c === '\t' || c === '\r' || c === '\f' || c === '\v'){ i++; continue; }
    if(/[A-Za-z_]/.test(c)){
      let j = i+1; while(j < n && /[A-Za-z0-9_]/.test(src[j])) j++;
      toks.push({t:'id', v:src.slice(i,j), raw:src.slice(i,j), line}); i = j; continue;
    }
    if(/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(src[i+1]||''))){
      const m = /^(0[xX][0-9a-fA-F]+|0[bB][01]+|(?:\d+\.\d*|\.\d+|\d+)(?:[eE][+-]?\d+)?)([uUlLfF]*)/.exec(src.slice(i, i+80));
      if(!m) throw new CError('invalid number', line);
      if(/[A-Za-z0-9_]/.test(src[i+m[0].length]||'')) throw new CError(`invalid suffix on numeric constant '${src.slice(i, i+m[0].length+1)}'`, line);
      const text = m[1], suf = m[2].toLowerCase();
      const isHex = /^0[xXbB]/.test(text);
      let tok;
      if(!isHex && /[.eE]/.test(text)){
        let v = parseFloat(text); let ct = suf.includes('f') ? T.float : T.double;
        if(ct === T.float) v = Math.fround(v);
        tok = {t:'num', ct, nv:v};
      } else {
        let v;
        if(isHex) v = BigInt(text);
        else if(text.length > 1 && text[0] === '0') v = BigInt('0o' + text.slice(1));
        else v = BigInt(text);
        const u = suf.includes('u'), l = suf.includes('l');
        let ct;
        if(l) ct = u ? T.ulong : T.long;
        else if(u) ct = v <= 0xFFFFFFFFn ? T.uint : T.ulong;
        else if(v <= 0x7FFFFFFFn) ct = T.int;
        else if(isHex && v <= 0xFFFFFFFFn) ct = T.uint;
        else ct = v > 0x7FFFFFFFFFFFFFFFn ? T.ulong : T.long;
        tok = {t:'num', ct, nv: ct.size === 8 ? v : Number(v)};
      }
      tok.raw = src.slice(i, i+m[0].length); tok.line = line; toks.push(tok); i += m[0].length; continue;
    }
    if(c === '"'){
      let j = i+1; const bytes = [];
      while(j < n && src[j] !== '"'){
        if(src[j] === '\n') throw new CError('missing terminating " character', line);
        if(src[j] === '\\'){ const r = readEscape(src, j+1); bytes.push(r.v); j = r.next; }
        else { const s = String.fromCodePoint(src.codePointAt(j)); for(const b of utf8bytes(s)) bytes.push(b); j += s.length; }
      }
      if(j >= n) throw new CError('missing terminating " character', line);
      toks.push({t:'str', bytes, raw:src.slice(i,j+1), line}); i = j+1; continue;
    }
    if(c === "'"){
      let j = i+1, v;
      if(src[j] === '\\'){ const r = readEscape(src, j+1); v = r.v; j = r.next; }
      else { const s = String.fromCodePoint(src.codePointAt(j)); v = utf8bytes(s)[0]; j += s.length; }
      while(j < n && src[j] !== "'" && src[j] !== '\n') j++;
      if(src[j] !== "'") throw new CError('missing terminating \' character', line);
      if(v > 127) v -= 256;
      toks.push({t:'num', ct:T.int, nv:v, raw:src.slice(i,j+1), line}); i = j+1; continue;
    }
    let op = null;
    const s3 = src.substr(i,3), s2 = src.substr(i,2);
    if(PUNCT3.includes(s3)) op = s3; else if(PUNCT2.includes(s2)) op = s2;
    else if('+-*/%&|^~!<>=?:;,.(){}[]#'.includes(c)) op = c;
    if(!op) throw new CError(`stray '${c}' in program`, line);
    toks.push({t:'op', v:op, raw:op, line}); i += op.length;
  }
  toks.push({t:'eof', v:'', raw:'', line});
  return toks;
}

function expandTokens(list, macros, hide){
  const out = [];
  for(let i = 0; i < list.length; i++){
    const t = list[i];
    if(t.t !== 'id'){ out.push(t); continue; }
    if(t.v === '__LINE__'){ out.push({t:'num', ct:T.int, nv:t.line, raw:String(t.line), line:t.line}); continue; }
    if(t.v === '__FILE__'){ out.push({t:'str', bytes:utf8bytes('main.c'), raw:'"main.c"', line:t.line}); continue; }
    const m = macros.get(t.v);
    if(!m || hide.has(t.v)){ out.push(t); continue; }
    const hide2 = new Set(hide); hide2.add(t.v);
    if(!m.params){
      out.push(...expandTokens(m.body.map(x => ({...x, line:t.line})), macros, hide2));
      continue;
    }
    const nx = list[i+1];
    if(!(nx && nx.t === 'op' && nx.v === '(')){ out.push(t); continue; }
    let depth = 0, j, args = [[]];
    for(j = i+2; j < list.length; j++){
      const x = list[j];
      if(x.t === 'op' && x.v === '('){ depth++; args[args.length-1].push(x); }
      else if(x.t === 'op' && x.v === ')'){ if(depth === 0) break; depth--; args[args.length-1].push(x); }
      else if(x.t === 'op' && x.v === ',' && depth === 0) args.push([]);
      else if(x.t === 'eof') { j = list.length; break; }
      else args[args.length-1].push(x);
    }
    if(j >= list.length) throw new CError(`unterminated argument list invoking macro '${t.v}'`, t.line);
    if(m.params.length === 0 && args.length === 1 && args[0].length === 0) args = [];
    if(args.length !== m.params.length) throw new CError(`macro '${t.v}' requires ${m.params.length} arguments, but ${args.length} given`, t.line);
    const res = [], b = m.body;
    for(let k = 0; k < b.length; k++){
      const bt = b[k];
      const pidx = bt.t === 'id' ? m.params.indexOf(bt.v) : -1;
      if(bt.t === 'op' && bt.v === '#' && b[k+1] && b[k+1].t === 'id' && m.params.includes(b[k+1].v)){
        const a = args[m.params.indexOf(b[k+1].v)];
        const text = a.map(x => x.raw).join(' ');
        res.push({t:'str', bytes:utf8bytes(text), raw:JSON.stringify(text), line:t.line}); k++; continue;
      }
      if(bt.t === 'op' && bt.v === '##' && b[k+1]){
        const right = b[++k]; const ri = right.t === 'id' ? m.params.indexOf(right.v) : -1;
        const rtoks = ri >= 0 ? args[ri] : [right];
        const left = res.pop();
        const joined = (left ? left.raw : '') + (rtoks[0] ? rtoks[0].raw : '');
        res.push(...lex(joined, t.line).slice(0,-1)); res.push(...rtoks.slice(1)); continue;
      }
      if(pidx >= 0){ res.push(...expandTokens(args[pidx], macros, hide)); continue; }
      res.push({...bt, line:t.line});
    }
    out.push(...expandTokens(res, macros, hide2));
    i = j;
  }
  return out;
}

function evalPP(expr, macros, line){
  expr = expr.replace(/defined\s*\(\s*(\w+)\s*\)|defined\s+(\w+)/g, (_, a, b) => macros.has(a||b) ? '1' : '0');
  const toks = expandTokens(lex(expr, line), macros, new Set()).filter(t => t.t !== 'eof');
  const s = toks.map(t => t.t === 'id' ? '0' : t.t === 'num' ? t.raw.replace(/[uUlL]+$/, '') : t.raw).join(' ');
  if(!/^[\d\s+\-*\/%<>=!&|()^~?:xXa-fA-F]*$/.test(s)) throw new CError('invalid preprocessor expression', line);
  try { return !!Function('"use strict";return (' + (s || '0') + ')')(); }
  catch(e){ throw new CError('invalid preprocessor expression', line); }
}

function preprocess(src, macros){
  src = stripComments(src);
  const lines = src.split('\n'), out = [], stack = [];
  let active = true;
  for(let li = 0; li < lines.length; li++){
    let line = lines[li], extra = 0; const lno = li + 1;
    while(line.endsWith('\\') && li + 1 < lines.length){ line = line.slice(0,-1) + ' ' + lines[++li]; extra++; }
    const m = /^\s*#\s*(\w*)\s*(.*)$/.exec(line);
    if(!m){ out.push(active ? line : ''); }
    else {
      const d = m[1], rest = m[2].trim();
      if(d === 'if' || d === 'ifdef' || d === 'ifndef'){
        let v = false;
        if(active){
          if(d === 'ifdef') v = macros.has(rest); else if(d === 'ifndef') v = !macros.has(rest); else v = evalPP(rest, macros, lno);
        }
        stack.push({parent: active, taken: v}); active = active && v;
      } else if(d === 'elif'){
        const s = stack[stack.length-1]; if(!s) throw new CError('#elif without #if', lno);
        if(s.parent && !s.taken){ const v = evalPP(rest, macros, lno); s.taken = v; active = v; } else active = false;
      } else if(d === 'else'){
        const s = stack[stack.length-1]; if(!s) throw new CError('#else without #if', lno);
        active = s.parent && !s.taken; s.taken = true;
      } else if(d === 'endif'){
        if(!stack.length) throw new CError('#endif without #if', lno);
        active = stack.pop().parent;
      } else if(active){
        if(d === 'define'){
          const dm = /^([A-Za-z_]\w*)(?:\(([^)]*)\))?\s*(.*)$/.exec(rest);
          if(!dm) throw new CError('macro names must be identifiers', lno);
          const params = dm[2] !== undefined ? dm[2].split(',').map(s => s.trim()).filter(Boolean) : null;
          macros.set(dm[1], {params, body: lex(dm[3], lno).slice(0,-1)});
        } else if(d === 'undef') macros.delete(rest);
        else if(d === 'error') throw new CError('#error ' + rest, lno);
      }
      out.push('');
    }
    for(let k = 0; k < extra; k++) out.push('');
  }
  if(stack.length) throw new CError('unterminated #if', lines.length);
  return out.join('\n');
}
