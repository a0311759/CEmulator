const CC = (function(){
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
const KW_TYPE = new Set(['void','char','short','int','long','float','double','signed','unsigned','_Bool','struct','union','enum','const','volatile','static','extern','typedef','register','auto','inline','restrict','_Noreturn']);
const KW_ALL = new Set([...KW_TYPE,'if','else','while','for','do','switch','case','default','break','continue','return','sizeof','goto']);
const ASSIGN_OPS = new Set(['=','+=','-=','*=','/=','%=','&=','|=','^=','<<=','>>=']);
const BINPREC = {'||':1,'&&':2,'|':3,'^':4,'&':5,'==':6,'!=':6,'<':7,'>':7,'<=':7,'>=':7,'<<':8,'>>':8,'+':9,'-':9,'*':10,'/':10,'%':10};

function constEval(n, ctx){
  const bad = () => { const e = new CError('expression is not a constant', n.line); e.notConst = true; throw e; };
  const B = BigInt;
  switch(n.e){
    case 'num': return typeof n.nv === 'bigint' ? Number(n.nv) : n.nv;
    case 'id': if(ctx.enums.has(n.name)) return ctx.enums.get(n.name); bad();
    case 'sizeof': if(n.type) return sizeOf(n.type); bad();
    case 'cast': { const v = constEval(n.x, ctx); return n.type.k === 'float' ? v : Math.trunc(v); }
    case 'un': { const v = constEval(n.x, ctx);
      switch(n.op){ case '-': return -v; case '+': return v; case '~': return Number(~B(Math.trunc(v))); case '!': return v ? 0 : 1; } bad(); }
    case 'bin': {
      const a = constEval(n.l, ctx);
      if(n.op === '&&') return a && constEval(n.r, ctx) ? 1 : 0;
      if(n.op === '||') return a || constEval(n.r, ctx) ? 1 : 0;
      const b = constEval(n.r, ctx);
      switch(n.op){
        case '+': return a + b; case '-': return a - b; case '*': return a * b;
        case '/': if(b === 0) throw new CError('division by zero in constant expression', n.line); return Math.trunc(a / b);
        case '%': if(b === 0) throw new CError('division by zero in constant expression', n.line); return a % b;
        case '<<': return Number(B(a) << B(b)); case '>>': return Number(B(a) >> B(b));
        case '&': return Number(B(a) & B(b)); case '|': return Number(B(a) | B(b)); case '^': return Number(B(a) ^ B(b));
        case '<': return a < b ? 1 : 0; case '>': return a > b ? 1 : 0; case '<=': return a <= b ? 1 : 0; case '>=': return a >= b ? 1 : 0;
        case '==': return a === b ? 1 : 0; case '!=': return a !== b ? 1 : 0;
      } bad(); }
    case 'cond': return constEval(n.c, ctx) ? constEval(n.a, ctx) : constEval(n.b, ctx);
    case 'comma': return constEval(n.r, ctx);
  }
  bad();
}

class Parser {
  constructor(toks, ctx){ this.toks = toks; this.p = 0; this.ctx = ctx; }
  get tok(){ return this.toks[this.p]; }
  peek(n = 1){ return this.toks[Math.min(this.p + n, this.toks.length - 1)]; }
  next(){ const t = this.toks[this.p]; if(t.t !== 'eof') this.p++; return t; }
  isOp(v){ const t = this.tok; return t.t === 'op' && t.v === v; }
  isKw(v){ const t = this.tok; return t.t === 'id' && t.v === v; }
  accept(v){ if(this.isOp(v)){ this.p++; return true; } return false; }
  err(msg, line){ throw new CError(msg, line || this.tok.line); }
  expect(v){
    if(this.accept(v)) return;
    const near = this.tok.t === 'eof' ? 'end of input' : `'${this.tok.raw}'`;
    const line = (v === ';' || v === ')' || v === '}') && this.p > 0 ? this.toks[this.p-1].line : this.tok.line;
    this.err(`expected '${v}' before ${near}`, line);
  }
  isTypeStart(t){ return t.t === 'id' && (KW_TYPE.has(t.v) || this.ctx.typedefs.has(t.v)); }
  constInt(node){ return constEval(node, this.ctx); }

  parseUnit(){
    const items = [];
    while(this.tok.t !== 'eof'){
      if(this.accept(';')) continue;
      const line = this.tok.line;
      const specs = this.declSpecs();
      if(this.accept(';')) continue;
      let first = true, wasFunc = false;
      for(;;){
        const d = this.declarator(specs.type);
        if(!d.name) this.err('expected identifier or \'(\'');
        if(specs.typedef){ this.ctx.typedefs.set(d.name, d.type); }
        else if(d.type.k === 'func'){
          if(first && this.isOp('{')){
            const body = this.compound();
            items.push({kind:'func', name:d.name, type:d.type, body, storage:specs.storage, line}); wasFunc = true; break;
          }
          items.push({kind:'proto', name:d.name, type:d.type, line});
        } else {
          const init = this.accept('=') ? this.initializer() : null;
          items.push({kind:'var', name:d.name, type:d.type, init, storage:specs.storage, line});
        }
        first = false;
        if(this.accept(',')) continue;
        this.expect(';'); break;
      }
    }
    return items;
  }

  declSpecs(){
    let storage = null, typedef = false, sign = null, shorts = 0, longs = 0, word = null, named = null, any = false;
    loop: for(;;){
      const t = this.tok; if(t.t !== 'id') break;
      switch(t.v){
        case 'typedef': typedef = true; break;
        case 'static': storage = 'static'; break;
        case 'extern': storage = 'extern'; break;
        case 'auto': case 'register': case 'inline': case 'const': case 'volatile': case 'restrict': case '_Noreturn': break;
        case 'signed': sign = 's'; any = true; break;
        case 'unsigned': sign = 'u'; any = true; break;
        case 'short': shorts++; any = true; break;
        case 'long': longs++; any = true; break;
        case 'int': case 'char': case 'float': case 'double': case 'void': case '_Bool': word = t.v; any = true; break;
        case 'struct': case 'union': named = this.structSpec(); any = true; continue loop;
        case 'enum': named = this.enumSpec(); any = true; continue loop;
        default:
          if(!any && !named && this.ctx.typedefs.has(t.v)){ named = this.ctx.typedefs.get(t.v); any = true; break; }
          break loop;
      }
      this.p++;
    }
    let type;
    if(named) type = named;
    else if(!any) this.err(`expected declaration specifiers before '${this.tok.raw || 'end of input'}'`);
    else if(word === 'void') type = T.void;
    else if(word === 'float') type = T.float;
    else if(word === 'double') type = T.double;
    else if(word === '_Bool') type = T.bool;
    else if(word === 'char') type = sign === 'u' ? T.uchar : T.char;
    else if(shorts) type = sign === 'u' ? T.ushort : T.short;
    else if(longs) type = sign === 'u' ? T.ulong : T.long;
    else type = sign === 'u' ? T.uint : T.int;
    return {type, storage, typedef};
  }

  structSpec(){
    const kw = this.next().v, union = kw === 'union'; let tag = null;
    if(this.tok.t === 'id' && !KW_ALL.has(this.tok.v)) tag = this.next().v;
    let def;
    if(tag){
      const key = kw + ' ' + tag; def = this.ctx.structs.get(key);
      if(!def){ def = {tag, union, fields:[], complete:false}; this.ctx.structs.set(key, def); }
    } else def = {tag:null, union, fields:[], complete:false};
    if(this.accept('{')){
      if(def.complete) this.err(`redefinition of '${kw} ${tag}'`);
      while(!this.isOp('}')){
        if(this.tok.t === 'eof') this.err('expected \'}\' at end of input');
        const specs = this.declSpecs();
        if(this.accept(';')){ if(specs.type.k === 'struct') def.fields.push({name:null, type:specs.type, anon:true}); continue; }
        do {
          const d = this.declarator(specs.type);
          if(this.isOp(':')) this.err('bit-fields are not supported');
          def.fields.push({name:d.name, type:d.type});
        } while(this.accept(','));
        this.expect(';');
      }
      this.expect('}');
      layoutStruct(def);
    }
    return {k:'struct', def};
  }

  enumSpec(){
    this.p++;
    if(this.tok.t === 'id' && !KW_ALL.has(this.tok.v)) this.p++;
    if(this.accept('{')){
      let v = 0;
      while(!this.isOp('}')){
        const nt = this.next(); if(nt.t !== 'id') this.err('expected identifier in enum', nt.line);
        if(this.accept('=')) v = this.constInt(this.condExpr());
        this.ctx.enums.set(nt.v, v++);
        if(!this.accept(',')) break;
      }
      this.expect('}');
    }
    return T.int;
  }

  isGrouped(){
    if(!this.isOp('(')) return false;
    const n = this.peek();
    if(n.t === 'op') return n.v === '*' || n.v === '(' || n.v === '[';
    return n.t === 'id' && !this.isTypeStart(n);
  }

  declarator(base){
    while(this.isOp('*')){
      this.p++;
      while(this.isKw('const') || this.isKw('volatile') || this.isKw('restrict')) this.p++;
      base = ptr(base);
    }
    if(this.isGrouped()){
      this.p++; const start = this.p; let depth = 1;
      while(depth > 0){
        const t = this.next(); if(t.t === 'eof') this.err('unbalanced parentheses in declarator');
        if(t.t === 'op'){ if(t.v === '(') depth++; else if(t.v === ')') depth--; }
      }
      const t2 = this.declSuffix(base); const endP = this.p;
      this.p = start; const inner = this.declarator(t2); this.expect(')');
      this.p = endP; return inner;
    }
    let name = null;
    if(this.tok.t === 'id' && !KW_ALL.has(this.tok.v)) name = this.next().v;
    return {name, type: this.declSuffix(base)};
  }

  declSuffix(base){
    if(this.isOp('[')){
      const dims = [];
      while(this.accept('[')){
        if(this.isOp(']')) dims.push({n:null});
        else {
          const e = this.assignExpr();
          try { dims.push({n: this.constInt(e)}); }
          catch(er){ if(er.notConst) dims.push({n:null, vla:e}); else throw er; }
        }
        this.expect(']');
      }
      let t = base;
      for(let i = dims.length - 1; i >= 0; i--){
        if(dims[i].vla && i > 0) this.err('only the first array dimension may be variable-length');
        t = arr(t, dims[i].n, dims[i].vla);
      }
      return t;
    }
    if(this.isOp('(')){
      this.p++;
      const ptypes = [], pnames = []; let variadic = false, unspec = false;
      if(this.accept(')')) unspec = true;
      else if(this.isKw('void') && this.peek().t === 'op' && this.peek().v === ')'){ this.p += 2; }
      else {
        for(;;){
          if(this.accept('...')){ variadic = true; break; }
          const specs = this.declSpecs(); const d = this.declarator(specs.type);
          let t = d.type; if(t.k === 'arr') t = ptr(t.of); if(t.k === 'func') t = ptr(t);
          ptypes.push(t); pnames.push(d.name);
          if(!this.accept(',')) break;
        }
        this.expect(')');
      }
      const f = fnT(base, ptypes, variadic, pnames); f.unspec = unspec; return f;
    }
    return base;
  }

  typeName(){ const s = this.declSpecs(); return this.declarator(s.type).type; }

  initializer(){
    if(!this.isOp('{')) return this.assignExpr();
    const line = this.next().line, items = [];
    while(!this.isOp('}')){
      let desig = null;
      if(this.isOp('.') && this.peek().t === 'id'){ this.p++; desig = {field: this.next().v}; this.expect('='); }
      else if(this.isOp('[')){ this.p++; desig = {index: this.constInt(this.condExpr())}; this.expect(']'); this.expect('='); }
      items.push({desig, value: this.initializer()});
      if(!this.accept(',')) break;
    }
    this.expect('}');
    return {e:'initlist', items, line};
  }

  // ---- statements ----
  compound(){
    const line = this.tok.line; this.expect('{');
    const items = [];
    while(!this.isOp('}')){
      if(this.tok.t === 'eof') this.err('expected \'}\' at end of input');
      items.push(this.statement());
    }
    this.p++;
    return {s:'block', items, line};
  }
  isDeclStart(){ return this.isTypeStart(this.tok) && !(this.peek().t === 'op' && this.peek().v === ':'); }
  declaration(){
    const line = this.tok.line, specs = this.declSpecs(), items = [];
    if(!this.accept(';')){
      for(;;){
        const d = this.declarator(specs.type);
        if(!d.name) this.err('expected identifier');
        if(specs.typedef) this.ctx.typedefs.set(d.name, d.type);
        else {
          const init = this.accept('=') ? this.initializer() : null;
          items.push({name:d.name, type:d.type, init, storage:specs.storage, line});
        }
        if(this.accept(',')) continue;
        this.expect(';'); break;
      }
    }
    return {s:'decl', items, line};
  }
  statement(){
    const t = this.tok, line = t.line;
    if(t.t === 'op'){
      if(t.v === '{') return this.compound();
      if(t.v === ';'){ this.p++; return {s:'empty', line}; }
    }
    if(t.t === 'id'){
      switch(t.v){
        case 'if': { this.p++; this.expect('('); const c = this.expr(); this.expect(')'); const a = this.statement(); let b = null; if(this.isKw('else')){ this.p++; b = this.statement(); } return {s:'if', c, a, b, line}; }
        case 'while': { this.p++; this.expect('('); const c = this.expr(); this.expect(')'); return {s:'while', c, body:this.statement(), line}; }
        case 'do': { this.p++; const body = this.statement(); if(!this.isKw('while')) this.err("expected 'while' before '" + this.tok.raw + "'"); this.p++; this.expect('('); const c = this.expr(); this.expect(')'); this.expect(';'); return {s:'do', c, body, line}; }
        case 'for': {
          this.p++; this.expect('('); let init = null;
          if(this.accept(';')) init = null;
          else if(this.isDeclStart()) init = this.declaration();
          else { init = {s:'expr', x:this.expr(), line}; this.expect(';'); }
          const c = this.isOp(';') ? null : this.expr(); this.expect(';');
          const step = this.isOp(')') ? null : this.expr(); this.expect(')');
          return {s:'for', init, c, step, body:this.statement(), line};
        }
        case 'switch': { this.p++; this.expect('('); const x = this.expr(); this.expect(')'); return {s:'switch', x, body:this.statement(), line}; }
        case 'case': { this.p++; const v = this.condExpr(); this.expect(':'); return {s:'case', v, line}; }
        case 'default': { this.p++; this.expect(':'); return {s:'default', line}; }
        case 'break': this.p++; this.expect(';'); return {s:'break', line};
        case 'continue': this.p++; this.expect(';'); return {s:'continue', line};
        case 'return': { this.p++; const x = this.isOp(';') ? null : this.expr(); this.expect(';'); return {s:'return', x, line}; }
        case 'goto': this.err('goto is not supported by this compiler');
      }
      if(this.peek().t === 'op' && this.peek().v === ':' && !KW_ALL.has(t.v)) this.err('labels and goto are not supported by this compiler');
      if(this.isDeclStart()) return this.declaration();
    }
    const x = this.expr(); this.expect(';');
    return {s:'expr', x, line};
  }

  // ---- expressions ----
  expr(){
    let l = this.assignExpr();
    while(this.isOp(',')){ const line = this.next().line; l = {e:'comma', l, r:this.assignExpr(), line}; }
    return l;
  }
  assignExpr(){
    const l = this.condExpr(), t = this.tok;
    if(t.t === 'op' && ASSIGN_OPS.has(t.v)){ this.p++; return {e:'assign', op:t.v, l, r:this.assignExpr(), line:t.line}; }
    return l;
  }
  condExpr(){
    const c = this.binExpr(1);
    if(this.isOp('?')){ const line = this.next().line; const a = this.expr(); this.expect(':'); const b = this.condExpr(); return {e:'cond', c, a, b, line}; }
    return c;
  }
  binExpr(min){
    let l = this.unary();
    for(;;){
      const t = this.tok; if(t.t !== 'op') break;
      const pr = BINPREC[t.v]; if(!pr || pr < min) break;
      this.p++; l = {e:'bin', op:t.v, l, r:this.binExpr(pr + 1), line:t.line};
    }
    return l;
  }
  unary(){
    const t = this.tok, line = t.line;
    if(t.t === 'op'){
      switch(t.v){
        case '+': case '-': case '!': case '~': case '*': case '&':
          this.p++; return {e:'un', op:t.v, x:this.unary(), line};
        case '++': case '--': this.p++; return {e:'incdec', op:t.v, prefix:true, x:this.unary(), line};
        case '(':
          if(this.isTypeStart(this.peek())){
            this.p++; const type = this.typeName(); this.expect(')');
            if(this.isOp('{')) return {e:'complit', type, init:this.initializer(), line};
            return {e:'cast', type, x:this.unary(), line};
          }
      }
    }
    if(t.t === 'id' && t.v === 'sizeof'){
      this.p++;
      if(this.isOp('(') && this.isTypeStart(this.peek())){ this.p++; const type = this.typeName(); this.expect(')'); return {e:'sizeof', type, line}; }
      return {e:'sizeof', x:this.unary(), line};
    }
    return this.postfix();
  }
  postfix(){
    let x = this.primary();
    for(;;){
      const t = this.tok;
      if(t.t !== 'op') break;
      if(t.v === '['){ this.p++; const i = this.expr(); this.expect(']'); x = {e:'index', a:x, i, line:t.line}; }
      else if(t.v === '('){
        this.p++; const args = [];
        if(!this.isOp(')')){ do args.push(this.assignExpr()); while(this.accept(',')); }
        this.expect(')'); x = {e:'call', f:x, args, line:t.line};
      }
      else if(t.v === '.' || t.v === '->'){
        this.p++; const nm = this.next(); if(nm.t !== 'id') this.err('expected member name', nm.line);
        x = {e:'member', x, name:nm.v, arrow:t.v === '->', line:t.line};
      }
      else if(t.v === '++' || t.v === '--'){ this.p++; x = {e:'incdec', op:t.v, prefix:false, x, line:t.line}; }
      else break;
    }
    return x;
  }
  primary(){
    const t = this.tok, line = t.line;
    if(t.t === 'num'){ this.p++; return {e:'num', ct:t.ct, nv:t.nv, line}; }
    if(t.t === 'str'){
      let bytes = [];
      while(this.tok.t === 'str') bytes = bytes.concat(this.next().bytes);
      return {e:'str', bytes, line};
    }
    if(t.t === 'id' && !KW_ALL.has(t.v)){ this.p++; return {e:'id', name:t.v, line}; }
    if(t.t === 'op' && t.v === '('){ this.p++; const x = this.expr(); this.expect(')'); return x; }
    this.err(`expected expression before ${t.t === 'eof' ? 'end of input' : "'" + t.raw + "'"}`);
  }
}
const JS_RESERVED = new Set('break case catch class const continue debugger default delete do else enum export extends false finally for function if import in instanceof new null return super switch this throw true try typeof var void while with yield let static implements interface package private protected public await async of arguments eval undefined NaN Infinity Math Number BigInt String Object Array Date JSON Symbol Error console Map Set Promise Function Boolean parseInt parseFloat isNaN isFinite globalThis window document self'.split(' '));
const jsn = n => JS_RESERVED.has(n) ? n + '_' : n;
const INLINE_STR = {printf:[0], scanf:[0], puts:[0], fprintf:[1], sprintf:[1], snprintf:[2], sscanf:[1], fputs:[0], perror:[0]};

function jsStr(bytes){
  let s = '"';
  for(const b of bytes){
    if(b === 34) s += '\\"'; else if(b === 92) s += '\\\\'; else if(b === 10) s += '\\n';
    else if(b === 13) s += '\\r'; else if(b === 9) s += '\\t';
    else if(b < 32 || b >= 127) s += '\\x' + b.toString(16).padStart(2,'0');
    else s += String.fromCharCode(b);
  }
  return s + '"';
}
function stripParens(s){
  for(;;){
    if(s[0] !== '(' || s[s.length-1] !== ')') return s;
    let depth = 0, q = null, ok = true;
    for(let i = 0; i < s.length; i++){
      const c = s[i];
      if(q){ if(c === '\\') i++; else if(c === q) q = null; continue; }
      if(c === '"' || c === "'") { q = c; continue; }
      if(c === '(') depth++; else if(c === ')'){ depth--; if(depth === 0 && i < s.length - 1){ ok = false; break; } }
    }
    if(!ok) return s;
    s = s.slice(1, -1);
  }
}
const numStr = v => Number.isNaN(v) ? 'NaN' : v === Infinity ? 'Infinity' : v === -Infinity ? '(-Infinity)' : (v < 0 || Object.is(v,-0)) ? `(${v})` : String(v);

function walkAddr(n, set){
  if(Array.isArray(n)){ n.forEach(x => walkAddr(x, set)); return; }
  if(!n || typeof n !== 'object') return;
  if(n.e === 'un' && n.op === '&' && n.x.e === 'id') set.add(n.x.name);
  for(const k in n){ if(k === 'type' || k === 'ct') continue; walkAddr(n[k], set); }
}

class Gen {
  constructor(ctx, libNames){
    this.ctx = ctx; this.libNames = libNames;
    this.globals = new Map(); this.dataTop = 1024;
    this.strings = new Map(); this.header = []; this.dataInit = []; this.initLines = [];
    this.fnTable = [null]; this.fnIds = new Map(); this.funcs = []; this.gtemps = [];
    this.fs = null; this.line = 0; this.statics = 0;
  }
  err(msg, line){ return new CError(msg, line || this.line); }
  allocStatic(size, align){ this.dataTop = alignUp(this.dataTop, Math.max(align, 1)); const a = this.dataTop; this.dataTop += Math.max(size, 1); return a; }
  pushScope(){ this.fs.scopes.push(new Map()); }
  popScope(){ this.fs.scopes.pop(); }
  declare(name, sym){ this.fs.scopes[this.fs.scopes.length-1].set(name, sym); }
  lookup(name){
    if(this.fs) for(let i = this.fs.scopes.length - 1; i >= 0; i--){ const s = this.fs.scopes[i].get(name); if(s) return s; }
    const g = this.globals.get(name); if(g) return g;
    if(this.ctx.enums.has(name)) return {kind:'enum', v:this.ctx.enums.get(name)};
    return null;
  }
  temp(){
    if(this.fs){ const n = '$t' + (++this.fs.temps); this.fs.tempNames.push(n); return n; }
    const n = '$g' + (this.gtemps.length + 1); this.gtemps.push(n); return n;
  }
  allocTemp(type){
    const size = sizeOf(type), al = Math.max(alignOf(type), 1);
    if(!this.fs) return String(this.allocStatic(size, al));
    this.fs.frame = alignUp(this.fs.frame, al); const off = this.fs.frame; this.fs.frame += size;
    return off ? `($fp + ${off})` : '$fp';
  }
  addOff(code, off){
    if(!off) return code;
    if(/^\d+$/.test(code)) return String(+code + off);
    let m = /^\(\$fp \+ (\d+)\)$/.exec(code); if(m) return `($fp + ${+m[1] + off})`;
    if(code === '$fp') return `($fp + ${off})`;
    return `(${code} + ${off})`;
  }
  isSimple(c){ return /^(\$?\w+|\(\$fp \+ \d+\))$/.test(c); }

  // ---------- types / conversion ----------
  usual(a, b, op){
    if(!isArith(a) || !isArith(b)) throw this.err(`invalid operands to binary ${op} (have '${tn(a)}' and '${tn(b)}')`);
    if(isFlt(a) || isFlt(b)) return (isFlt(a) && a.size === 4 && (!isFlt(b) || b.size === 4)) || (isFlt(b) && b.size === 4 && !isFlt(a)) ? T.float : T.double;
    return this.intUsual(a, b);
  }
  promote(t){ return t.k === 'int' && t.size < 4 ? T.int : t; }
  intUsual(a, b){
    a = this.promote(a); b = this.promote(b);
    if(a.size !== b.size) return a.size > b.size ? a : b;
    if(!a.signed) return a; if(!b.signed) return b; return a;
  }
  load(addr, t){
    switch(t.k){
      case 'int': return t.size === 1 ? `$ld8${t.signed ? 's' : 'u'}(${addr})` : t.size === 2 ? `$ld16${t.signed ? 's' : 'u'}(${addr})` : t.size === 4 ? `$ld32${t.signed ? 's' : 'u'}(${addr})` : `$ld64${t.signed ? 's' : 'u'}(${addr})`;
      case 'float': return t.size === 4 ? `$ldf32(${addr})` : `$ldf64(${addr})`;
      case 'ptr': return `$ldp(${addr})`;
    }
    throw this.err(`cannot load value of type '${tn(t)}'`);
  }
  store(addr, t, v){
    switch(t.k){
      case 'int': return `$st${t.size * 8}(${addr}, ${v})`;
      case 'float': return t.size === 4 ? `$stf32(${addr}, ${v})` : `$stf64(${addr}, ${v})`;
      case 'ptr': return `$stp(${addr}, ${v})`;
    }
    throw this.err(`cannot store value of type '${tn(t)}'`);
  }
  conv(c, from, to){
    if(to.k === 'void') return c;
    if(to.k === 'struct' || to.k === 'arr') return c;
    if(from.k === 'struct') throw this.err(`incompatible types: cannot convert '${tn(from)}' to '${tn(to)}'`);
    if(from.k === 'void') throw this.err('void value not ignored as it ought to be');
    if(from.k === 'arr') from = ptr(from.of);
    if(from.k === 'func') from = ptr(from);
    if(to.k === 'int'){
      if(to.bool) return from.k === 'int' && from.bool ? c : `(${c} ? 1 : 0)`;
      if(to.size === 8){
        if(from.k === 'int'){
          if(from.size === 8) return from.signed === to.signed ? c : to.signed ? `BigInt.asIntN(64, ${c})` : `BigInt.asUintN(64, ${c})`;
          return from.signed && !to.signed ? `BigInt.asUintN(64, BigInt(${c}))` : /^\d+$/.test(c) ? c + 'n' : `BigInt(${c})`;
        }
        if(from.k === 'float') return to.signed ? `$d2l(${c})` : `$d2ul(${c})`;
        return `BigInt(${c})`;
      }
      let n = c;
      if(from.k === 'int'){
        if(from.size === 8) n = `Number(BigInt.asUintN(32, ${c}))`;
        else if(from.signed === to.signed && from.size <= to.size) return c;
        else if(!from.signed && from.size < to.size) return c;
      }
      if(from.k === 'float' && to.size === 4 && !to.signed) return `(${c} >>> 0)`;
      if(to.size === 4) return to.signed ? `(${n} | 0)` : `(${n} >>> 0)`;
      if(to.size === 2) return to.signed ? `(${n} << 16 >> 16)` : `(${n} & 65535)`;
      return to.signed ? `(${n} << 24 >> 24)` : `(${n} & 255)`;
    }
    if(to.k === 'float'){
      const n = from.k === 'int' && from.size === 8 ? `Number(${c})` : c;
      if(to.size === 4 && !(from.k === 'float' && from.size === 4)) return `Math.fround(${n})`;
      return n;
    }
    if(to.k === 'ptr'){
      if(from.k === 'ptr') return c;
      if(from.k === 'float') throw this.err('cannot convert floating-point value to pointer');
      if(c === '0') return c;
      if(from.size === 8) return `Number(BigInt.asUintN(32, ${c}))`;
      return from.signed ? `(${c} >>> 0)` : c;
    }
    return c;
  }
  rv(R){
    const t = R.t;
    if(R.k === 'val' || R.k === 'var') return {c:R.c, t};
    if(t.k === 'arr') return {c:R.c, t:ptr(t.of)};
    if(t.k === 'struct') return {c:R.c, t};
    return {c:this.load(R.c, t), t};
  }
  cond(n){
    const R = this.expr(n); if(R.bool) return R.bool;
    const v = this.rv(R);
    if(v.t.k === 'struct' || v.t.k === 'void') throw this.err('used ' + (v.t.k === 'struct' ? 'struct' : 'void') + ' value where scalar is required', n.line);
    return v.c;
  }
  idx(v){
    if(v.t.k === 'float') throw this.err('array subscript is not an integer');
    return this.conv(v.c, v.t, T.int);
  }
  ptrAdd(p, i, op){
    const to = p.t.to, size = to.k === 'void' || to.k === 'func' ? 1 : sizeOf(to);
    const ic = this.idx(i); let sc;
    if(/^\d+$/.test(ic)) sc = String(+ic * size); else sc = size === 1 ? ic : `${ic} * ${size}`;
    if(sc === '0') return {k:'val', c:p.c, t:p.t};
    return {k:'val', c:`(${p.c} ${op} ${sc})`, t:p.t};
  }

  arith(op, a, b, t){
    const mk = c => ({k:'val', c, t});
    if(t.k === 'float'){
      if(op === '%' || '&|^'.includes(op)) throw this.err(`invalid operands to binary ${op} (have floating-point type)`);
      const c = `(${a} ${op} ${b})`; return mk(t.size === 4 ? `Math.fround${c}` : c);
    }
    if(t.size === 8){
      const w = c => t.signed ? `BigInt.asIntN(64, ${c})` : `BigInt.asUintN(64, ${c})`;
      switch(op){
        case '+': case '-': case '*': return mk(w(`${a} ${op} ${b}`));
        case '/': return mk(w(`$div64(${a}, ${b})`));
        case '%': return mk(`$mod64(${a}, ${b})`);
        case '&': case '|': case '^': return mk(w(`${a} ${op} ${b}`));
      }
    } else {
      const s = t.signed;
      switch(op){
        case '+': case '-': return mk(s ? `(${a} ${op} ${b} | 0)` : `(${a} ${op} ${b} >>> 0)`);
        case '*': return mk(s ? `Math.imul(${a}, ${b})` : `(Math.imul(${a}, ${b}) >>> 0)`);
        case '/': return mk(s ? `$div(${a}, ${b})` : `$divu(${a}, ${b})`);
        case '%': return mk(s ? `$mod(${a}, ${b})` : `$modu(${a}, ${b})`);
        case '&': case '|': case '^': return mk(s ? `(${a} ${op} ${b})` : `((${a} ${op} ${b}) >>> 0)`);
      }
    }
    throw this.err(`unsupported operator ${op}`);
  }
  binop(op, a, b){
    const ta = a.t, tb = b.t, pa = ta.k === 'ptr', pb = tb.k === 'ptr';
    if(op === '+' || op === '-'){
      if(pa && isInt(tb)) return this.ptrAdd(a, b, op);
      if(pb && isInt(ta) && op === '+') return this.ptrAdd(b, a, '+');
      if(pa && pb && op === '-'){
        const sz = ta.to.k === 'void' ? 1 : sizeOf(ta.to);
        return {k:'val', c: sz === 1 ? `(${a.c} - ${b.c} | 0)` : `((${a.c} - ${b.c}) / ${sz} | 0)`, t:T.int};
      }
    }
    const cmp = {'==':'===','!=':'!==','<':'<','>':'>','<=':'<=','>=':'>='}[op];
    if(cmp){
      let ca, cb;
      if(pa || pb){ ca = this.conv(a.c, ta, ptr(T.void)); cb = this.conv(b.c, tb, ptr(T.void)); }
      else { const t = this.usual(ta, tb, op); ca = this.conv(a.c, ta, t); cb = this.conv(b.c, tb, t); }
      const bool = `(${ca} ${cmp} ${cb})`;
      return {k:'val', c:`(${bool} ? 1 : 0)`, t:T.int, bool};
    }
    if(op === '<<' || op === '>>'){
      if(!isInt(ta) || !isInt(tb)) throw this.err(`invalid operands to binary ${op}`);
      const t = this.promote(ta), ca = this.conv(a.c, ta, t), n = this.idx(b);
      if(t.size === 8){
        const sh = `${ca} ${op} BigInt(${n})`;
        return {k:'val', c: op === '<<' ? (t.signed ? `BigInt.asIntN(64, ${sh})` : `BigInt.asUintN(64, ${sh})`) : `(${sh})`, t};
      }
      if(op === '<<') return {k:'val', c: t.signed ? `(${ca} << ${n})` : `((${ca} << ${n}) >>> 0)`, t};
      return {k:'val', c: t.signed ? `(${ca} >> ${n})` : `(${ca} >>> ${n})`, t};
    }
    if(pa || pb) throw this.err(`invalid operands to binary ${op} (have '${tn(ta)}' and '${tn(tb)}')`);
    const t = this.usual(ta, tb, op);
    return this.arith(op, this.conv(a.c, ta, t), this.conv(b.c, tb, t), t);
  }

  // ---------- expressions ----------
  strAddr(bytes){
    const key = bytes.join(',');
    let s = this.strings.get(key);
    if(!s){
      const name = '$s' + this.strings.size, addr = this.allocStatic(bytes.length + 1, 1);
      s = {name, addr}; this.strings.set(key, s);
      let shown = String.fromCharCode(...bytes.slice(0, 40)).replace(/[^\x20-\x7e]/g, c => c === '\n' ? '\\n' : '?');
      this.header.push(`const ${name} = ${addr}; // "${shown}${bytes.length > 40 ? '...' : ''}"`);
      this.dataInit.push(`$data(${name}, ${jsStr(bytes)});`);
    }
    return s.name;
  }
  fnId(sym){
    let id = this.fnIds.get(sym.name);
    if(!id){ id = this.fnTable.length; this.fnTable.push(sym); this.fnIds.set(sym.name, id); }
    return id;
  }
  useFn(sym, line){
    if(!sym.defined && !this.libNames.has(sym.name)) throw this.err(`undefined reference to '${sym.name}'`, line);
    if(sym.defined && this.fs) this.fs.callsUser = true;
  }
  exprVoid(n){ const R = this.expr(n, true); return this.rv(R).c; }

  expr(n, discard){
    if(n.line) this.line = n.line;
    switch(n.e){
      case 'num': {
        const t = n.ct, v = n.nv;
        if(t.k === 'float') return {k:'val', c:numStr(v), t};
        if(t.size === 8) return {k:'val', c:`${v}n`, t};
        return {k:'val', c:String(v), t};
      }
      case 'str': return {k:'mem', c:this.strAddr(n.bytes), t:arr(T.char, n.bytes.length + 1)};
      case 'id': {
        const s = this.lookup(n.name);
        if(!s) throw this.err(`'${n.name}' undeclared (first use in this function)`);
        switch(s.kind){
          case 'var': return {k:'var', c:s.js, t:s.type};
          case 'mem': return {k:'mem', c:s.addr, t:s.type};
          case 'enum': return {k:'val', c:String(s.v), t:T.int};
          case 'func': this.useFn(s, n.line); return {k:'val', c:String(this.fnId(s)), t:ptr(s.type), fn:s};
        }
        break;
      }
      case 'comma': { const l = this.exprVoid(n.l); const r = this.rv(this.expr(n.r, discard)); return {k:'val', c:`(${l}, ${r.c})`, t:r.t}; }
      case 'assign': return this.assign(n);
      case 'incdec': return this.incdec(n, discard);
      case 'un': return this.unary(n);
      case 'bin': {
        if(n.op === '&&' || n.op === '||'){
          const bool = `(${this.cond(n.l)} ${n.op} ${this.cond(n.r)})`;
          return {k:'val', c:`(${bool} ? 1 : 0)`, t:T.int, bool};
        }
        const a = this.rv(this.expr(n.l)), b = this.rv(this.expr(n.r));
        return this.binop(n.op, a, b);
      }
      case 'cond': {
        const c = this.cond(n.c), A = this.rv(this.expr(n.a)), B = this.rv(this.expr(n.b));
        let t;
        if(isArith(A.t) && isArith(B.t)) t = this.usual(A.t, B.t, '?:');
        else if(A.t.k === 'ptr') t = A.t; else if(B.t.k === 'ptr') t = B.t; else t = A.t;
        return {k:'val', c:`(${c} ? ${this.conv(A.c, A.t, t)} : ${this.conv(B.c, B.t, t)})`, t};
      }
      case 'cast': {
        const R = this.rv(this.expr(n.x)), t = n.type;
        if(t.k === 'struct' && R.t.k === 'struct') return {k:'val', c:R.c, t};
        if(t.k === 'void') return {k:'val', c:R.c, t};
        return {k:'val', c:this.conv(R.c, R.t, t), t};
      }
      case 'sizeof': {
        let t = n.type;
        if(!t){ const save = this.fs && {f:this.fs.frame, t:this.fs.temps}; t = this.expr(n.x).t; }
        if(t.k === 'arr' && t.n == null) throw this.err('sizeof of a variable-length array is not supported');
        return {k:'val', c:String(sizeOf(t)), t:T.uint};
      }
      case 'index': {
        let A = this.rv(this.expr(n.a)), I = this.rv(this.expr(n.i));
        if(A.t.k !== 'ptr' && I.t.k === 'ptr'){ const x = A; A = I; I = x; }
        if(A.t.k !== 'ptr') throw this.err('subscripted value is neither array nor pointer');
        if(A.t.to.k === 'void') throw this.err("dereferencing 'void *' pointer");
        const r = this.ptrAdd(A, I, '+');
        return {k:'mem', c:r.c, t:A.t.to};
      }
      case 'member': return this.member(n);
      case 'call': return this.call(n);
      case 'complit': {
        const t = this.completeArray(n.type, n.init), addr = this.allocTemp(t);
        const inits = this.initCode(addr, t, n.init);
        return {k:'mem', c:`(${inits.join(', ')}, ${addr})`, t};
      }
      case 'initlist': throw this.err('braced initializer is not allowed here');
    }
    throw this.err('unsupported expression');
  }

  findField(def, name){
    for(const f of def.fields){
      if(f.name === name) return {off:f.off, type:f.type};
      if(f.anon){ const r = this.findField(f.type.def, name); if(r) return {off:f.off + r.off, type:r.type}; }
    }
    return null;
  }
  member(n){
    let addr, st;
    if(n.arrow){
      const p = this.rv(this.expr(n.x));
      if(p.t.k !== 'ptr' || p.t.to.k !== 'struct') throw this.err(`invalid type argument of '->' (have '${tn(p.t)}')`);
      addr = p.c; st = p.t.to;
    } else {
      const R = this.expr(n.x);
      if(R.t.k !== 'struct') throw this.err(`request for member '${n.name}' in something not a structure or union`);
      addr = R.c; st = R.t;
    }
    if(!st.def.complete) throw this.err(`invalid use of incomplete type '${tn(st)}'`);
    const f = this.findField(st.def, n.name);
    if(!f) throw this.err(`'${tn(st)}' has no member named '${n.name}'`);
    return {k:'mem', c:this.addOff(addr, f.off), t:f.type};
  }
  unary(n){
    switch(n.op){
      case '&': {
        const R = this.expr(n.x);
        if(R.fn) return {k:'val', c:R.c, t:R.t};
        if(R.k !== 'mem') throw this.err("lvalue required as unary '&' operand");
        return {k:'val', c:R.c, t:ptr(R.t)};
      }
      case '*': {
        const v = this.rv(this.expr(n.x));
        if(v.t.k !== 'ptr') throw this.err(`invalid type argument of unary '*' (have '${tn(v.t)}')`);
        const to = v.t.to;
        if(to.k === 'func') return {k:'val', c:v.c, t:v.t};
        if(to.k === 'void') throw this.err("dereferencing 'void *' pointer");
        return {k:'mem', c:v.c, t:to};
      }
      case '!': {
        const c = this.cond(n.x), bool = `!${c.startsWith('(') || /^[\w$.]+$/.test(c) ? c : '(' + c + ')'}`;
        return {k:'val', c:`(${bool} ? 1 : 0)`, t:T.int, bool};
      }
    }
    const v = this.rv(this.expr(n.x));
    if(!isArith(v.t)) throw this.err(`wrong type argument to unary '${n.op}' (have '${tn(v.t)}')`);
    if(n.op === '~' && isFlt(v.t)) throw this.err("wrong type argument to bit-complement");
    if(isFlt(v.t)) return {k:'val', c: n.op === '-' ? `(-${v.c})` : v.c, t:v.t};
    const t = this.promote(v.t), c = this.conv(v.c, v.t, t);
    if(n.op === '+') return {k:'val', c, t};
    if(n.op === '-'){
      if(/^\d+$/.test(c) && t.signed) return {k:'val', c:`(-${c})`, t};
      if(t.size === 8) return {k:'val', c: t.signed ? `BigInt.asIntN(64, -${c})` : `BigInt.asUintN(64, -${c})`, t};
      return {k:'val', c: t.signed ? `(-${c} | 0)` : `(-${c} >>> 0)`, t};
    }
    if(t.size === 8) return {k:'val', c: t.signed ? `BigInt.asIntN(64, ~${c})` : `BigInt.asUintN(64, ~${c})`, t};
    return {k:'val', c: t.signed ? `(~${c})` : `(~${c} >>> 0)`, t};
  }
  needLvalue(L, what){
    if(L.k === 'val') throw this.err(`lvalue required as ${what}`);
    if(L.t.k === 'arr') throw this.err('assignment to expression with array type');
  }
  assign(n){
    const L = this.expr(n.l); this.needLvalue(L, 'left operand of assignment');
    if(n.op === '='){
      const R = this.rv(this.expr(n.r));
      if(L.t.k === 'struct'){
        if(R.t.k !== 'struct') throw this.err(`incompatible types when assigning to type '${tn(L.t)}' from type '${tn(R.t)}'`);
        return {k:'val', c:`$memcpy(${L.c}, ${R.c}, ${sizeOf(L.t)})`, t:L.t};
      }
      const cv = this.conv(R.c, R.t, L.t);
      if(L.k === 'var') return {k:'val', c:`(${L.c} = ${cv})`, t:L.t};
      return {k:'val', c:this.store(L.c, L.t, cv), t:L.t};
    }
    if(L.t.k === 'struct') throw this.err('invalid operands to compound assignment');
    const op = n.op.slice(0, -1);
    if(L.k === 'var'){
      const rhs = this.rv(this.expr(n.r)), res = this.binop(op, {c:L.c, t:L.t}, rhs);
      return {k:'val', c:`(${L.c} = ${this.conv(res.c, res.t, L.t)})`, t:L.t};
    }
    let addr = L.c, pre = '';
    if(!this.isSimple(addr)){ const tmp = this.temp(); pre = `${tmp} = ${addr}, `; addr = tmp; }
    const rhs = this.rv(this.expr(n.r)), res = this.binop(op, {c:this.load(addr, L.t), t:L.t}, rhs);
    return {k:'val', c:`(${pre}${this.store(addr, L.t, this.conv(res.c, res.t, L.t))})`, t:L.t};
  }
  incdec(n, discard){
    const L = this.expr(n.x); this.needLvalue(L, `${n.prefix ? 'increment' : 'decrement'} operand`);
    if(!isScalar(L.t)) throw this.err(`wrong type argument to ${n.op === '++' ? 'increment' : 'decrement'}`);
    const op = n.op === '++' ? '+' : '-', one = {c:'1', t:T.int};
    const post = !n.prefix && !discard;
    if(L.k === 'var'){
      const res = this.binop(op, {c:L.c, t:L.t}, one), nv = this.conv(res.c, res.t, L.t);
      if(!post) return {k:'val', c:`(${L.c} = ${nv})`, t:L.t};
      const tmp = this.temp();
      return {k:'val', c:`(${tmp} = ${L.c}, ${L.c} = ${nv}, ${tmp})`, t:L.t};
    }
    let addr = L.c, pre = '';
    if(!this.isSimple(addr)){ const tmp = this.temp(); pre = `${tmp} = ${addr}, `; addr = tmp; }
    if(!post){
      const res = this.binop(op, {c:this.load(addr, L.t), t:L.t}, one);
      return {k:'val', c:`(${pre}${this.store(addr, L.t, this.conv(res.c, res.t, L.t))})`, t:L.t};
    }
    const t2 = this.temp();
    const res = this.binop(op, {c:t2, t:L.t}, one);
    return {k:'val', c:`(${pre}${t2} = ${this.load(addr, L.t)}, ${this.store(addr, L.t, this.conv(res.c, res.t, L.t))}, ${t2})`, t:L.t};
  }
  call(n){
    let ft, callee, name = null, sym = null;
    if(n.f.e === 'id'){
      const s = this.lookup(n.f.name);
      if(!s) throw this.err(`implicit declaration of function '${n.f.name}'`);
      if(s.kind === 'func'){ sym = s; ft = s.type; name = s.name; this.useFn(s, n.line); callee = s.js; }
    }
    if(!ft){
      const R = this.rv(this.expr(n.f));
      if(R.t.k === 'ptr' && R.t.to.k === 'func'){ ft = R.t.to; callee = `$fnt[${R.c}]`; if(this.fs) this.fs.callsUser = true; }
      else throw this.err('called object is not a function or function pointer');
    }
    const np = ft.params.length;
    if(!ft.unspec){
      if(n.args.length < np) throw this.err(`too few arguments to function '${name || 'pointer'}'`);
      if(n.args.length > np && !ft.variadic) throw this.err(`too many arguments to function '${name || 'pointer'}'`);
    }
    const inl = sym && !sym.defined ? INLINE_STR[sym.name] : null;
    const args = [];
    let tmpRet = null;
    if(ft.ret.k === 'struct'){ tmpRet = this.allocTemp(ft.ret); args.push(tmpRet); }
    n.args.forEach((a, i) => {
      if(inl && inl.includes(i) && a.e === 'str'){ args.push(jsStr(a.bytes)); return; }
      const R = this.rv(this.expr(a));
      if(i < np){
        const pt = ft.params[i];
        if(pt.k === 'struct'){ if(R.t.k !== 'struct') throw this.err(`incompatible type for argument ${i+1}`); args.push(R.c); }
        else args.push(this.conv(R.c, R.t, pt));
      } else {
        if(R.t.k === 'struct') throw this.err('passing a struct to a variadic function is not supported');
        args.push(R.c);
      }
    });
    return {k:'val', c:`${callee}(${args.join(', ')})`, t:ft.ret};
  }

  // ---------- initializers ----------
  completeArray(type, init){
    if(type.k !== 'arr' || type.n != null || type.vla) return type;
    if(!init) throw this.err('array size missing in declaration');
    let n;
    if(init.e === 'str') n = init.bytes.length + 1;
    else if(init.e === 'initlist'){
      const et = type.of; let idx = 0, max = 0;
      if(isAgg(et) && init.items.length && init.items.every(i => i.value.e !== 'initlist' && !(i.value.e === 'str'))){
        const sc = this.scalarCount(et); n = Math.ceil(init.items.length / sc);
      } else {
        for(const it of init.items){ if(it.desig && it.desig.index !== undefined) idx = it.desig.index; idx++; max = Math.max(max, idx); }
        n = max;
      }
    } else throw this.err('invalid initializer');
    return arr(type.of, n);
  }
  scalarCount(t){ if(t.k === 'arr') return t.n * this.scalarCount(t.of); if(t.k === 'struct') return t.def.fields.reduce((s, f) => s + this.scalarCount(f.type), 0) || 1; return 1; }
  isCharArr(t){ return t.k === 'arr' && t.of.k === 'int' && t.of.size === 1; }
  initCode(addr, type, init){
    const out = [];
    if(isAgg(type)){
      if(init.e === 'str' && this.isCharArr(type)){ out.push(`$strinit(${addr}, ${jsStr(init.bytes)}, ${sizeOf(type)})`); return out; }
      if(init.e === 'initlist'){
        out.push(`$memset(${addr}, 0, ${sizeOf(type)})`);
        this.fill(addr, type, init.items, 0, out); return out;
      }
      if(type.k === 'struct'){
        const v = this.rv(this.expr(init));
        if(v.t.k !== 'struct') throw this.err('invalid initializer for struct');
        out.push(`$memcpy(${addr}, ${v.c}, ${sizeOf(type)})`); return out;
      }
      throw this.err('invalid initializer for array');
    }
    const e = init.e === 'initlist' ? (init.items[0] ? init.items[0].value : {e:'num', ct:T.int, nv:0}) : init;
    const v = this.rv(this.expr(e));
    out.push(this.store(addr, type, this.conv(v.c, v.t, type)));
    return out;
  }
  fill(addr, type, items, i, out){
    if(type.k === 'arr'){
      const et = type.of, esz = sizeOf(et); let idx = 0;
      while(i < items.length && (type.n == null || idx < type.n || (items[i].desig && items[i].desig.index !== undefined))){
        const it = items[i];
        if(it.desig && it.desig.index !== undefined) idx = it.desig.index;
        if(type.n != null && idx >= type.n) throw this.err('array index in initializer exceeds array bounds');
        i = this.fillElem(this.addOff(addr, idx * esz), et, items, i, out); idx++;
      }
      return i;
    }
    const fields = type.def.fields; let fi = 0;
    while(i < items.length && fi < fields.length){
      const it = items[i];
      if(it.desig && it.desig.field){
        fi = fields.findIndex(f => f.name === it.desig.field);
        if(fi < 0) throw this.err(`unknown field '${it.desig.field}' specified in initializer`);
      }
      const f = fields[fi];
      i = this.fillElem(this.addOff(addr, f.off), f.type, items, i, out); fi++;
      if(type.def.union) break;
    }
    return i;
  }
  fillElem(addr, et, items, i, out){
    const v = items[i].value;
    if(v.e === 'initlist'){
      if(isAgg(et)) this.fill(addr, et, v.items, 0, out);
      else out.push(...this.initCode(addr, et, v));
      return i + 1;
    }
    if(isAgg(et)){
      if(v.e === 'str' && this.isCharArr(et)){ out.push(`$strinit(${addr}, ${jsStr(v.bytes)}, ${sizeOf(et)})`); return i + 1; }
      if(et.k === 'struct' && this.expr(v).t.k === 'struct'){ out.push(`$memcpy(${addr}, ${this.rv(this.expr(v)).c}, ${sizeOf(et)})`); return i + 1; }
      return this.fill(addr, et, items, i, out);
    }
    out.push(...this.initCode(addr, et, v));
    return i + 1;
  }

  // ---------- declarations ----------
  declLocal(it, ind){
    this.line = it.line || this.line;
    let {name, type, init, storage} = it;
    if(storage === 'extern' || type.k === 'func') return '';
    const pad = '  '.repeat(ind);
    if(storage === 'static'){
      type = this.completeArray(type, init);
      const addr = this.allocStatic(sizeOf(type), alignOf(type)), jn = `${this.fs.name}$${name}`;
      this.header.push(`const ${jn} = ${addr}; // static ${tn(type)} ${name}`);
      this.declare(name, {kind:'mem', addr:jn, type});
      if(init){ const save = this.fs; this.fs = null; this.initLines.push(...this.initCode(jn, type, init).map(s => s + ';')); this.fs = save; }
      return '';
    }
    if(type.k === 'arr' && type.vla){
      const cnt = this.rv(this.expr(type.vla)), jn = jsn(name);
      const esz = sizeOf(type.of);
      this.fs.vla = true;
      this.declare(name, {kind:'mem', addr:jn, type:arr(type.of, null)});
      return `${pad}const ${jn} = $sp; $sp += (${this.conv(cnt.c, cnt.t, T.int)}) * ${esz} + 15 & -16;`;
    }
    type = this.completeArray(type, init);
    if(isScalar(type) && !this.fs.addrTaken.has(name)){
      let code;
      const jn = jsn(name);
      this.declare(name, {kind:'var', js:jn, type});
      if(init){ const v = this.rv(this.expr(init.e === 'initlist' ? (init.items[0] ? init.items[0].value : {e:'num', ct:T.int, nv:0}) : init)); code = this.conv(v.c, v.t, type); }
      else code = type.k === 'int' && type.size === 8 ? '0n' : '0';
      return `${pad}let ${jn} = ${stripParens(code)};`;
    }
    const addr = this.allocTemp(type);
    this.declare(name, {kind:'mem', addr, type});
    if(!init) return '';
    return this.initCode(addr, type, init).map(s => `${pad}${stripParens(s)};`).join('\n');
  }

  // ---------- statements ----------
  stmt(n, ind){
    const pad = '  '.repeat(ind);
    if(n.line) this.line = n.line;
    switch(n.s){
      case 'empty': return '';
      case 'block': return `${pad}${this.body(n, ind)}`;
      case 'decl': return n.items.map(it => this.declLocal(it, ind)).filter(Boolean).join('\n');
      case 'expr': return `${pad}${stripParens(this.exprVoid(n.x))};`;
      case 'if': return `${pad}${this.ifText(n, ind)}`;
      case 'while': return `${pad}while (${this.cond(n.c)}) ${this.body(n.body, ind, true)}`;
      case 'do': { const b = this.body(n.body, ind, true); return `${pad}do ${b} while (${this.cond(n.c)});`; }
      case 'for': return this.forStmt(n, ind);
      case 'switch': return this.switchStmt(n, ind);
      case 'break': return `${pad}break;`;
      case 'continue': return `${pad}continue;`;
      case 'return': return this.retStmt(n, pad);
      case 'case': case 'default': throw this.err(`'${n.s}' label not within a switch statement`);
    }
    throw this.err('unsupported statement');
  }
  ifText(n, ind){
    let s = `if (${this.cond(n.c)}) ${this.body(n.a, ind)}`;
    if(n.b) s += n.b.s === 'if' ? ` else ${this.ifText(n.b, ind)}` : ` else ${this.body(n.b, ind)}`;
    return s;
  }
  body(n, ind, loop){
    const items = n.s === 'block' ? n.items : [n];
    this.pushScope();
    const lines = [];
    if(loop) lines.push('  '.repeat(ind + 1) + '$tick();');
    for(const it of items){ const l = this.stmt(it, ind + 1); if(l) lines.push(l); }
    this.popScope();
    if(!lines.length) return '{}';
    return `{\n${lines.join('\n')}\n${'  '.repeat(ind)}}`;
  }
  forStmt(n, ind){
    const pad = '  '.repeat(ind);
    this.pushScope();
    let pre = '', init = '';
    if(n.init){
      if(n.init.s === 'decl'){
        const simple = n.init.items.every(it => !it.storage && isScalar(it.type) && !this.fs.addrTaken.has(it.name));
        if(simple && n.init.items.length){
          const parts = n.init.items.map(it => this.declLocal(it, 0).replace(/^let /, '').replace(/;$/, ''));
          init = 'let ' + parts.join(', ');
        } else pre = this.stmt(n.init, ind + 1);
      } else init = stripParens(this.exprVoid(n.init.x));
    }
    const c = n.c ? this.cond(n.c) : '';
    const step = n.step ? stripParens(this.exprVoid(n.step)) : '';
    const bodyText = this.body(n.body, pre ? ind + 1 : ind, true);
    this.popScope();
    const head = `for (${init}; ${c}; ${step}) ${bodyText}`.replace('(; ;', '(;;').replace('; ; )', ';;)');
    if(pre) return `${pad}{\n${pre}\n${'  '.repeat(ind + 1)}${head}\n${pad}}`;
    return pad + head;
  }
  switchStmt(n, ind){
    const pad = '  '.repeat(ind), R = this.rv(this.expr(n.x));
    if(!isInt(R.t)) throw this.err('switch quantity not an integer');
    const sel = this.conv(R.c, R.t, T.int);
    if(n.body.s !== 'block') throw this.err('switch body must be a block');
    this.pushScope();
    const lines = [];
    for(const it of n.body.items){
      if(it.s === 'case'){
        let v; try { v = constEval(it.v, this.ctx); } catch(e){ throw this.err('case label does not reduce to an integer constant', it.line); }
        lines.push(`${pad}  case ${v}:`);
      } else if(it.s === 'default') lines.push(`${pad}  default:`);
      else { const l = this.stmt(it, ind + 2); if(l) lines.push(l); }
    }
    this.popScope();
    return `${pad}switch (${stripParens(sel)}) {\n${lines.join('\n')}\n${pad}}`;
  }
  retStmt(n, pad){
    const rt = this.fs.ret;
    if(!n.x){
      if(rt.k !== 'void' && this.fs.name !== 'main') {}
      return `${pad}return${rt.k === 'struct' ? ' $ret' : rt.k === 'void' ? '' : ' ' + (rt.k === 'int' && rt.size === 8 ? '0n' : '0')};`;
    }
    const R = this.rv(this.expr(n.x));
    if(rt.k === 'void') return `${pad}return ${R.c};`;
    if(rt.k === 'struct'){
      if(R.t.k !== 'struct') throw this.err('incompatible types in return');
      return `${pad}return $memcpy($ret, ${R.c}, ${sizeOf(rt)});`;
    }
    return `${pad}return ${stripParens(this.conv(R.c, R.t, rt))};`;
  }

  genFunc(item){
    const ft = item.type;
    if(ft.variadic) throw this.err('defining variadic functions is not supported', item.line);
    const fs = this.fs = {ret:ft.ret, frame:0, temps:0, tempNames:[], vla:false, addrTaken:new Set(), name:item.name, scopes:[], callsUser:false};
    walkAddr(item.body, fs.addrTaken);
    this.pushScope();
    const params = [], pro = [];
    if(ft.ret.k === 'struct') params.push('$ret');
    ft.params.forEach((pt, i) => {
      const pn = ft.pnames[i];
      if(!pn){ params.push('$p' + i); return; }
      const jn = jsn(pn);
      if(pt.k === 'struct'){
        params.push(jn + '$a'); const slot = this.allocTemp(pt);
        pro.push(`$memcpy(${slot}, ${jn}$a, ${sizeOf(pt)});`); this.declare(pn, {kind:'mem', addr:slot, type:pt});
      } else if(!fs.addrTaken.has(pn)){ params.push(jn); this.declare(pn, {kind:'var', js:jn, type:pt}); }
      else {
        params.push(jn + '$p'); const slot = this.allocTemp(pt);
        pro.push(this.store(slot, pt, jn + '$p') + ';'); this.declare(pn, {kind:'mem', addr:slot, type:pt});
      }
    });
    const lines = [];
    for(const it of item.body.items){ const l = this.stmt(it, 1); if(l) lines.push(l); }
    this.popScope();
    const rt = ft.ret;
    if(rt.k !== 'void') lines.push(`  return ${rt.k === 'struct' ? '$ret' : rt.k === 'int' && rt.size === 8 ? '0n' : '0'};`);
    let out = `function ${jsn(item.name)}(${params.join(', ')}) {\n`;
    if(fs.tempNames.length) out += `  let ${fs.tempNames.join(', ')};\n`;
    if(fs.callsUser) out += '  $tick();\n';
    const bodyLines = pro.map(s => '  ' + s).concat(lines);
    if(fs.frame > 0 || fs.vla){
      out += `  const $fp = $sp;\n  $sp += ${alignUp(fs.frame, 16)};\n  if ($sp > $STACK_END) $overflow();\n  try {\n`;
      out += bodyLines.map(l => l.split('\n').map(x => '  ' + x).join('\n')).join('\n') + '\n  } finally {\n    $sp = $fp;\n  }\n';
    } else out += bodyLines.join('\n') + '\n';
    out += '}';
    this.fs = null;
    return out;
  }

  compile(items, userStart){
    // pass 1: symbols
    for(const it of items){
      if(it.kind === 'func' || it.kind === 'proto'){
        const prev = this.globals.get(it.name);
        if(it.kind === 'func'){
          if(prev && prev.kind === 'func' && prev.defined && !prev.lib) throw this.err(`redefinition of '${it.name}'`, it.line);
          if(prev && prev.kind !== 'func' && !prev.lib) throw this.err(`'${it.name}' redeclared as different kind of symbol`, it.line);
          this.globals.set(it.name, {kind:'func', name:it.name, js:jsn(it.name), type:it.type, defined:true});
        } else if(!prev || prev.kind !== 'func' || (!prev.defined && it.type.pnames.length >= prev.type.pnames.length)){
          if(!(prev && prev.defined)) this.globals.set(it.name, {kind:'func', name:it.name, js:jsn(it.name), type:it.type, defined:false, lib:it.lib});
        }
      } else if(it.kind === 'var'){
        const prev = this.globals.get(it.name);
        if(prev && prev.kind === 'mem'){ if(it.init) it.sym = prev; else continue; if(prev.hasInit) throw this.err(`redefinition of '${it.name}'`, it.line); }
        this.line = it.line;
        const type = this.completeArray(it.type, it.init);
        if(isAgg(type) || type.k !== 'func'){
          if(!prev){
            const addr = this.allocStatic(sizeOf(type), alignOf(type)), jn = jsn(it.name);
            const sym = {kind:'mem', addr:jn, type, hasInit:!!it.init};
            this.globals.set(it.name, sym);
            this.header.push(`const ${jn} = ${addr}; // ${tn(type)} ${it.name}`);
          } else prev.hasInit = true;
        }
        it.ctype = type;
      }
    }
    // pass 2: code
    for(const it of items){
      this.line = it.line || this.line;
      if(it.kind === 'func') this.funcs.push(this.genFunc(it));
      else if(it.kind === 'var' && it.init){
        this.initLines.push(...this.initCode(jsn(it.name), it.ctype, it.init).map(s => s + ';'));
      }
    }
  }
}
const PRELUDE = `
#define NULL ((void*)0)
#define EOF (-1)
#define INT_MAX 2147483647
#define INT_MIN (-2147483647-1)
#define UINT_MAX 4294967295u
#define LONG_MAX 9223372036854775807L
#define LONG_MIN (-9223372036854775807L-1)
#define LLONG_MAX 9223372036854775807LL
#define LLONG_MIN (-9223372036854775807LL-1)
#define ULONG_MAX 18446744073709551615UL
#define ULLONG_MAX 18446744073709551615ULL
#define SHRT_MAX 32767
#define SHRT_MIN (-32768)
#define USHRT_MAX 65535
#define CHAR_BIT 8
#define CHAR_MAX 127
#define CHAR_MIN (-128)
#define SCHAR_MAX 127
#define UCHAR_MAX 255
#define INT32_MAX 2147483647
#define INT32_MIN (-2147483647-1)
#define UINT32_MAX 4294967295u
#define INT64_MAX 9223372036854775807LL
#define INT64_MIN (-9223372036854775807LL-1)
#define UINT64_MAX 18446744073709551615ULL
#define SIZE_MAX 4294967295u
#define RAND_MAX 2147483647
#define true 1
#define false 0
#define bool _Bool
#define M_PI 3.14159265358979323846
#define M_E 2.7182818284590452354
#define M_SQRT2 1.41421356237309504880
#define M_LN2 0.69314718055994530942
#define HUGE_VAL (1.0/0.0)
#define INFINITY (1.0/0.0)
#define NAN (0.0/0.0)
#define DBL_MAX 1.7976931348623157e308
#define DBL_MIN 2.2250738585072014e-308
#define DBL_EPSILON 2.220446049250313e-16
#define FLT_MAX 3.40282347e+38F
#define FLT_EPSILON 1.1920929e-07F
#define EXIT_SUCCESS 0
#define EXIT_FAILURE 1
#define BUFSIZ 8192
#define CLOCKS_PER_SEC 1000000
#define stdin ((FILE*)1)
#define stdout ((FILE*)2)
#define stderr ((FILE*)3)
#define assert(c) ((c) ? (void)0 : __assert_fail(#c, __FILE__, __LINE__))
typedef unsigned int size_t; typedef int ssize_t; typedef long long time_t; typedef long long clock_t;
typedef int FILE; typedef signed char int8_t; typedef unsigned char uint8_t; typedef short int16_t;
typedef unsigned short uint16_t; typedef int int32_t; typedef unsigned int uint32_t;
typedef long long int64_t; typedef unsigned long long uint64_t; typedef unsigned int uintptr_t;
typedef int intptr_t; typedef int ptrdiff_t; typedef int wchar_t;
int printf(const char *f, ...); int scanf(const char *f, ...); int sprintf(char *b, const char *f, ...);
int snprintf(char *b, size_t n, const char *f, ...); int sscanf(const char *s, const char *f, ...);
int fprintf(FILE *o, const char *f, ...); int fscanf(FILE *o, const char *f, ...);
int puts(const char *s); int putchar(int c); int getchar(void);
int fputs(const char *s, FILE *o); int fputc(int c, FILE *o); int putc(int c, FILE *o);
int fgetc(FILE *o); int getc(FILE *o); char *fgets(char *s, int n, FILE *o); char *gets(char *s);
int fflush(FILE *o); FILE *fopen(const char *p, const char *m); int fclose(FILE *o); void perror(const char *s); int feof(FILE *o);
void *malloc(size_t n); void *calloc(size_t n, size_t s); void *realloc(void *p, size_t n); void free(void *p);
void *memset(void *p, int c, size_t n); void *memcpy(void *d, const void *s, size_t n);
void *memmove(void *d, const void *s, size_t n); int memcmp(const void *a, const void *b, size_t n);
size_t strlen(const char *s); char *strcpy(char *d, const char *s); char *strncpy(char *d, const char *s, size_t n);
char *strcat(char *d, const char *s); char *strncat(char *d, const char *s, size_t n);
int strcmp(const char *a, const char *b); int strncmp(const char *a, const char *b, size_t n);
char *strchr(const char *s, int c); char *strrchr(const char *s, int c); char *strstr(const char *a, const char *b);
char *strdup(const char *s); char *strtok(char *s, const char *d);
int atoi(const char *s); long atol(const char *s); double atof(const char *s);
long strtol(const char *s, char **e, int b); double strtod(const char *s, char **e);
int abs(int x); long labs(long x); long long llabs(long long x);
int rand(void); void srand(unsigned int s); void exit(int c); void abort(void);
int toupper(int c); int tolower(int c); int isalpha(int c); int isdigit(int c); int isalnum(int c);
int isspace(int c); int isupper(int c); int islower(int c); int ispunct(int c); int isxdigit(int c); int isprint(int c);
double sqrt(double x); double pow(double x, double y); double sin(double x); double cos(double x); double tan(double x);
double asin(double x); double acos(double x); double atan(double x); double atan2(double y, double x);
double sinh(double x); double cosh(double x); double tanh(double x);
double exp(double x); double log(double x); double log10(double x); double log2(double x);
double floor(double x); double ceil(double x); double fabs(double x); double fmod(double x, double y);
double round(double x); double trunc(double x); double cbrt(double x); double hypot(double x, double y);
double fmin(double x, double y); double fmax(double x, double y);
float sqrtf(float x); float powf(float x, float y); float fabsf(float x); float floorf(float x); float ceilf(float x);
float sinf(float x); float cosf(float x);
int isnan(double x); int isinf(double x);
time_t time(time_t *t); clock_t clock(void); int usleep(unsigned int u); unsigned int sleep(unsigned int s);
void qsort(void *b, size_t n, size_t s, int (*c)(const void *, const void *));
void __assert_fail(const char *e, const char *f, int l);
`;

class ExitSignal { constructor(code){ this.code = code; } }
class NeedInput { }
class Fault extends Error { constructor(msg, code){ super(msg); this.fault = true; this.code = code || 139; } }

function createRuntime(layout, o){
  const stdinText = o.stdin || '', timeoutMs = o.timeoutMs || 8000, eofFlag = !!o.eof, runStart = Date.now(), baseTime = o.startTime || runStart;
  const mem = new ArrayBuffer(layout.memSize), dv = new DataView(mem), u8 = new Uint8Array(mem);
  const chunks = []; let outTotal = 0;
  const stdinBuf = Array.from(new TextEncoder().encode(stdinText || '')); let inPos = 0;
  let deadline = Date.now() + timeoutMs;
  let fnt = [null];
  const segv = a => { throw new Fault(`Segmentation fault (invalid memory access at address 0x${(a >>> 0).toString(16)})`); };
  const chk = (a, n) => { if(!(a >= 1024) || a + n > u8.length) segv(a); };
  function write(stream, s){
    outTotal += s.length;
    if(outTotal > 4e6) throw new Fault('Output limit exceeded (4 MB). Is there an infinite loop?', 1);
    const last = chunks[chunks.length-1];
    if(last && last.s === stream) last.t += s; else chunks.push({s:stream, t:s});
  }
  const fpe = () => { throw new Fault('Floating point exception (integer division by zero)', 136); };
  const L = {};
  // --- memory ---
  L.$ld8s = a => { if(!(a >= 1024)) segv(a); return dv.getInt8(a); };
  L.$ld8u = a => { if(!(a >= 1024)) segv(a); return dv.getUint8(a); };
  L.$ld16s = a => { if(!(a >= 1024)) segv(a); return dv.getInt16(a, true); };
  L.$ld16u = a => { if(!(a >= 1024)) segv(a); return dv.getUint16(a, true); };
  L.$ld32s = a => { if(!(a >= 1024)) segv(a); return dv.getInt32(a, true); };
  L.$ld32u = a => { if(!(a >= 1024)) segv(a); return dv.getUint32(a, true); };
  L.$ld64s = a => { if(!(a >= 1024)) segv(a); return dv.getBigInt64(a, true); };
  L.$ld64u = a => { if(!(a >= 1024)) segv(a); return dv.getBigUint64(a, true); };
  L.$ldf32 = a => { if(!(a >= 1024)) segv(a); return dv.getFloat32(a, true); };
  L.$ldf64 = a => { if(!(a >= 1024)) segv(a); return dv.getFloat64(a, true); };
  L.$ldp = L.$ld32u;
  L.$st8 = (a, v) => { if(!(a >= 1024)) segv(a); dv.setInt8(a, v); return v; };
  L.$st16 = (a, v) => { if(!(a >= 1024)) segv(a); dv.setInt16(a, v, true); return v; };
  L.$st32 = (a, v) => { if(!(a >= 1024)) segv(a); dv.setInt32(a, v, true); return v; };
  L.$st64 = (a, v) => { if(!(a >= 1024)) segv(a); dv.setBigInt64(a, BigInt.asIntN(64, v), true); return v; };
  L.$stf32 = (a, v) => { if(!(a >= 1024)) segv(a); dv.setFloat32(a, v, true); return v; };
  L.$stf64 = (a, v) => { if(!(a >= 1024)) segv(a); dv.setFloat64(a, v, true); return v; };
  L.$stp = (a, v) => { if(!(a >= 1024)) segv(a); dv.setUint32(a, v, true); dv.setUint32(a + 4, 0, true); return v; };
  L.$memcpy = (d, s, n) => { if(n > 0){ chk(d, n); chk(s, n); u8.copyWithin(d, s, s + n); } return d; };
  L.$memset = (d, c, n) => { if(n > 0){ chk(d, n); u8.fill(c & 255, d, d + n); } return d; };
  L.$data = (a, bin) => { for(let i = 0; i < bin.length; i++) u8[a + i] = bin.charCodeAt(i); u8[a + bin.length] = 0; };
  L.$strinit = (a, bin, total) => { for(let i = 0; i < total; i++) u8[a + i] = i < bin.length ? bin.charCodeAt(i) : 0; };
  L.$div = (a, b) => b === 0 ? fpe() : (a / b) | 0;
  L.$mod = (a, b) => b === 0 ? fpe() : (a % b) | 0;
  L.$divu = (a, b) => b === 0 ? fpe() : (a / b) >>> 0;
  L.$modu = (a, b) => b === 0 ? fpe() : a % b;
  L.$div64 = (a, b) => b === 0n ? fpe() : a / b;
  L.$mod64 = (a, b) => b === 0n ? fpe() : a % b;
  L.$d2l = x => Number.isFinite(x) ? BigInt.asIntN(64, BigInt(Math.trunc(x))) : -(2n ** 63n);
  L.$d2ul = x => Number.isFinite(x) && x >= 0 ? BigInt.asUintN(64, BigInt(Math.trunc(x))) : 0n;
  L.$chk = () => { if(Date.now() > deadline) throw new Fault(`Execution timed out after ${timeoutMs / 1000} s (infinite loop?)`, 124); };
  L.$overflow = () => { throw new Fault('Segmentation fault (stack overflow: infinite or too deep recursion?)'); };
  L.$setfnt = f => { fnt = f; };

  const cstr = p => {
    if(typeof p === 'string') return p;
    if(!(p >= 1024)) segv(p);
    let s = '', i = p;
    for(;;){ if(i >= u8.length) segv(i); const c = u8[i++]; if(c === 0) break; s += String.fromCharCode(c); }
    return s;
  };
  const putstr = (a, s) => { chk(a, s.length + 1); for(let i = 0; i < s.length; i++) u8[a + i] = s.charCodeAt(i) & 255; u8[a + s.length] = 0; };
  const strlen = p => { if(!(p >= 1024)) segv(p); let i = p; while(u8[i] !== 0){ if(i >= u8.length) segv(i); i++; } return i - p; };

  // --- heap ---
  let heapTop = layout.heapBase, free = [];
  const MAGIC_A = 0xA110CA7E, MAGIC_F = 0xF4EEF4EE;
  function malloc(n){
    const sz = Math.max(8, (n + 7) & ~7);
    for(let k = 0; k < free.length; k++){
      const b = free[k];
      if(b.size >= sz && b.size <= sz * 2 + 32){ free.splice(k, 1); dv.setUint32(b.a - 4, MAGIC_A, true); return b.a; }
    }
    if(heapTop + 8 + sz > u8.length) return 0;
    const a = heapTop + 8; heapTop = a + sz;
    dv.setUint32(a - 8, sz, true); dv.setUint32(a - 4, MAGIC_A, true);
    return a;
  }
  function freeMem(p){
    if(p === 0) return;
    if(!(p >= layout.heapBase + 8 && p < heapTop) || p % 8) throw new Fault('free(): invalid pointer', 134);
    const m = dv.getUint32(p - 4, true);
    if(m === MAGIC_F) throw new Fault('free(): double free detected in tcache 2', 134);
    if(m !== MAGIC_A) throw new Fault('free(): invalid pointer', 134);
    dv.setUint32(p - 4, MAGIC_F, true); free.push({a:p, size:dv.getUint32(p - 8, true)});
  }

  // --- printf ---
  function fixed(x, p){
    if(x >= 1e21){ const s = BigInt(x).toString(); return p > 0 ? s + '.' + '0'.repeat(p) : s; }
    p = Math.min(p, 100);
    let s = x.toFixed(p);
    if(p <= 70){
      const ext = x.toFixed(p + 30), tail = ext.slice(ext.length - 30);
      if(/^50*$/.test(tail)){
        let t = ext.slice(0, ext.length - 30); if(t.endsWith('.')) t = t.slice(0, -1);
        if(+t[t.length - 1] % 2 === 0) s = t;
      }
    }
    return s;
  }
  const expo = (x, p) => (x === 0 ? (0).toExponential(p) : x.toExponential(Math.min(p, 100))).replace(/e([+-])(\d)$/, 'e$10$2');
  function fmtFloat(x, c, prec, alt){
    const lc = c.toLowerCase(); let body;
    if(lc === 'f'){ body = fixed(x, prec === null ? 6 : prec); if(alt && !body.includes('.')) body += '.'; }
    else if(lc === 'e') body = expo(x, prec === null ? 6 : prec);
    else {
      let P = prec === null ? 6 : prec === 0 ? 1 : prec;
      const X = x === 0 ? 0 : parseInt(expo(x, P - 1).split('e')[1], 10);
      if(P > X && X >= -4) body = fixed(x, P - 1 - X); else body = expo(x, P - 1);
      if(!alt){
        if(body.includes('e')){ let [m, e] = body.split('e'); if(m.includes('.')) m = m.replace(/0+$/, '').replace(/\.$/, ''); body = m + 'e' + e; }
        else if(body.includes('.')) body = body.replace(/0+$/, '').replace(/\.$/, '');
      }
    }
    return c === lc ? body : body.toUpperCase();
  }
  function format(fmt, args){
    let out = '', ai = 0;
    for(let i = 0; i < fmt.length; i++){
      const ch = fmt[i];
      if(ch !== '%'){ out += ch; continue; }
      i++;
      if(fmt[i] === '%'){ out += '%'; continue; }
      let flags = '', width = null, prec = null, len = '';
      while(i < fmt.length && '-+ #0'.includes(fmt[i])) flags += fmt[i++];
      if(fmt[i] === '*'){ width = Number(args[ai++]); if(width < 0){ flags += '-'; width = -width; } i++; }
      else { let w = ''; while(/[0-9]/.test(fmt[i] || '')) w += fmt[i++]; if(w) width = parseInt(w, 10); }
      if(fmt[i] === '.'){ i++; if(fmt[i] === '*'){ prec = Number(args[ai++]); i++; } else { let p = ''; while(/[0-9]/.test(fmt[i] || '')) p += fmt[i++]; prec = p ? parseInt(p, 10) : 0; } }
      while(i < fmt.length && 'hlLqjzt'.includes(fmt[i])) len += fmt[i++];
      const c = fmt[i]; let s = '', numeric = false;
      const big = len.includes('l') || len.includes('z') || len.includes('j') || len.includes('t') || len.includes('q');
      switch(c){
        case 'd': case 'i': {
          let v = args[ai++]; numeric = true;
          if(typeof v === 'bigint') v = big ? v : BigInt.asIntN(32, v); else v = len === 'hh' ? (v << 24 >> 24) : len === 'h' ? (v << 16 >> 16) : big ? v : v | 0;
          const neg = v < 0; let d = (neg ? -v : v).toString();
          if(prec !== null){ d = d.padStart(prec, '0'); if(prec === 0 && v == 0) d = ''; }
          s = (neg ? '-' : flags.includes('+') ? '+' : flags.includes(' ') ? ' ' : '') + d; break;
        }
        case 'u': case 'x': case 'X': case 'o': {
          let v = args[ai++]; numeric = true;
          if(typeof v === 'bigint') v = big ? BigInt.asUintN(64, v) : BigInt.asUintN(32, v);
          else v = len === 'hh' ? v & 255 : len === 'h' ? v & 65535 : v >>> 0;
          let d = v.toString(c === 'u' ? 10 : c === 'o' ? 8 : 16); if(c === 'X') d = d.toUpperCase();
          if(prec !== null){ d = d.padStart(prec, '0'); if(prec === 0 && v == 0) d = ''; }
          if(flags.includes('#') && v != 0) d = (c === 'x' ? '0x' : c === 'X' ? '0X' : c === 'o' ? '0' : '') + d;
          s = d; break;
        }
        case 'c': s = String.fromCharCode(Number(args[ai++]) & 255); break;
        case 's': { const v = args[ai++]; s = (v === 0 || v === undefined) ? '(null)' : cstr(v); if(prec !== null) s = s.slice(0, prec); break; }
        case 'p': { const v = args[ai++]; s = v === 0 ? '(nil)' : '0x' + Number(v).toString(16); break; }
        case 'f': case 'F': case 'e': case 'E': case 'g': case 'G': {
          const x = Number(args[ai++]); numeric = true;
          const neg = x < 0 || Object.is(x, -0), sign = neg ? '-' : flags.includes('+') ? '+' : flags.includes(' ') ? ' ' : '';
          if(!Number.isFinite(x)){ s = sign + (Number.isNaN(x) ? 'nan' : 'inf'); if(c === c.toUpperCase()) s = s.toUpperCase(); numeric = false; }
          else s = sign + fmtFloat(Math.abs(x), c, prec, flags.includes('#'));
          break;
        }
        case 'n': ai++; break;
        default: s = '%' + flags + (c || '');
      }
      if(width !== null && s.length < width){
        if(flags.includes('-')) s = s.padEnd(width, ' ');
        else if(flags.includes('0') && numeric && !(prec !== null && 'diuxXo'.includes(c))){
          const m = /^([+\- ]?(?:0[xX])?)(.*)$/.exec(s); s = m[1] + m[2].padStart(width - m[1].length, '0');
        } else s = s.padStart(width, ' ');
      }
      out += s;
    }
    return out;
  }

  // --- scanf ---
  const isSp = c => c === 32 || (c >= 9 && c <= 13);
  function doScan(src, fmt, ptrs){
    let pi = 0, assigned = 0, i = 0;
    const skipWs = () => { while(isSp(src.peek())) src.get(); };
    while(i < fmt.length){
      const c = fmt[i];
      if(isSp(c.charCodeAt(0))){ skipWs(); i++; continue; }
      if(c !== '%'){ if(src.peek() === c.charCodeAt(0)){ src.get(); i++; continue; } break; }
      i++;
      let suppress = false; if(fmt[i] === '*'){ suppress = true; i++; }
      let w = ''; while(/[0-9]/.test(fmt[i] || '')) w += fmt[i++];
      const width = w ? parseInt(w, 10) : Infinity;
      let len = ''; while(i < fmt.length && 'hlLzjt'.includes(fmt[i])) len += fmt[i++];
      const cv = fmt[i++];
      if(cv === '%'){ skipWs(); if(src.peek() === 37) src.get(); else break; continue; }
      if(cv !== 'c' && cv !== '[') skipWs();
      if(src.peek() === -1) return assigned === 0 ? -1 : assigned;
      const big = len.includes('l') || len.includes('z') || len.includes('j') || len.includes('t');
      let ok = true;
      if('diuxXo'.includes(cv)){
        const base = cv === 'x' || cv === 'X' ? 16 : cv === 'o' ? 8 : 10;
        let s = '', n = 0; const p = src.peek();
        if(p === 45 || p === 43){ s += String.fromCharCode(src.get()); n++; }
        if(base === 16 && src.peek() === 48){ src.get(); n++; if(src.peek() === 120 || src.peek() === 88){ src.get(); n++; } else s += '0'; }
        let digits = 0;
        for(;;){
          const q = src.peek(); if(q === -1 || n >= width) break;
          const ch = String.fromCharCode(q);
          if(base === 16 ? /[0-9a-fA-F]/.test(ch) : base === 8 ? /[0-7]/.test(ch) : /[0-9]/.test(ch)){ s += ch; src.get(); n++; digits++; } else break;
        }
        if(!digits && !/0$/.test(s)){ ok = false; }
        else if(!suppress){
          const pt = ptrs[pi++]; let v = BigInt((base === 16 ? '0x' : base === 8 ? '0o' : '') + s.replace(/^([+-]?)/, '').replace(/^$/, '0')); if(s[0] === '-') v = -v;
          if(big) L.$st64(pt, BigInt.asIntN(64, v)); else if(len === 'hh') L.$st8(pt, Number(BigInt.asIntN(8, v))); else if(len === 'h') L.$st16(pt, Number(BigInt.asIntN(16, v))); else L.$st32(pt, Number(BigInt.asIntN(32, v)));
        }
      } else if('feEgGa'.includes(cv)){
        let s = '', n = 0;
        const take = re => { const q = src.peek(); if(q !== -1 && n < width && re.test(String.fromCharCode(q))){ s += String.fromCharCode(src.get()); n++; return true; } return false; };
        take(/[+-]/);
        let d = 0; while(take(/[0-9]/)) d++;
        if(take(/\./)) while(take(/[0-9]/)) d++;
        if(d && take(/[eE]/)){ take(/[+-]/); while(take(/[0-9]/)); }
        if(!d){
          const rest = s.toLowerCase();
          ok = false; void rest;
        } else if(!suppress){
          const v = parseFloat(s), pt = ptrs[pi++];
          if(big || len === 'L') L.$stf64(pt, v); else L.$stf32(pt, Math.fround(v));
        }
      } else if(cv === 's'){
        let s = '', n = 0;
        while(src.peek() !== -1 && !isSp(src.peek()) && n < width){ s += String.fromCharCode(src.get()); n++; }
        if(!suppress) putstr(ptrs[pi++], s);
      } else if(cv === 'c'){
        const n = width === Infinity ? 1 : width; let s = '';
        for(let k = 0; k < n && src.peek() !== -1; k++) s += String.fromCharCode(src.get());
        if(!suppress){ const pt = ptrs[pi++]; for(let k = 0; k < s.length; k++) L.$st8(pt + k, s.charCodeAt(k)); }
      } else if(cv === '['){
        let neg = false; if(fmt[i] === '^'){ neg = true; i++; }
        let set = ''; if(fmt[i] === ']'){ set += ']'; i++; }
        while(i < fmt.length && fmt[i] !== ']') set += fmt[i++]; i++;
        const inSet = ch => { for(let k = 0; k < set.length; k++){ if(set[k+1] === '-' && k + 2 < set.length){ if(ch >= set[k] && ch <= set[k+2]) return true; k += 2; } else if(set[k] === ch) return true; } return false; };
        let s = '';
        while(src.peek() !== -1 && s.length < width && (inSet(String.fromCharCode(src.peek())) !== neg)) s += String.fromCharCode(src.get());
        if(!s) ok = false; else if(!suppress) putstr(ptrs[pi++], s);
      } else ok = false;
      if(!ok) break;
      if(!suppress) assigned++;
    }
    return assigned;
  }
  const atEnd = () => { if(eofFlag) return -1; throw new NeedInput(); };
  const stdinSrc = {peek: () => inPos < stdinBuf.length ? stdinBuf[inPos] : atEnd(), get: () => inPos < stdinBuf.length ? stdinBuf[inPos++] : atEnd()};
  const strSrc = s => { let k = 0; return {peek: () => k < s.length ? s.charCodeAt(k) : -1, get: () => k < s.length ? s.charCodeAt(k++) : -1}; };
  const outTo = (f, s) => { write(f === 3 ? 2 : 1, s); return s.length; };

  // --- libc ---
  L.printf = (f, ...a) => outTo(2, format(cstr(f), a));
  L.fprintf = (o, f, ...a) => outTo(o, format(cstr(f), a));
  L.sprintf = (b, f, ...a) => { const s = format(cstr(f), a); putstr(b, s); return s.length; };
  L.snprintf = (b, n, f, ...a) => { const s = format(cstr(f), a); if(n > 0) putstr(b, s.slice(0, n - 1)); return s.length; };
  L.scanf = (f, ...p) => doScan(stdinSrc, cstr(f), p);
  L.fscanf = (o, f, ...p) => doScan(stdinSrc, cstr(f), p);
  L.sscanf = (s, f, ...p) => doScan(strSrc(cstr(s)), cstr(f), p);
  L.puts = s => { write(1, cstr(s) + '\n'); return 1; };
  L.putchar = c => { write(1, String.fromCharCode(c & 255)); return c & 255; };
  L.fputc = (c, o) => { outTo(o, String.fromCharCode(c & 255)); return c & 255; };
  L.putc = L.fputc;
  L.fputs = (s, o) => { outTo(o, cstr(s)); return 1; };
  L.getchar = () => stdinSrc.get();
  L.fgetc = () => stdinSrc.get(); L.getc = L.fgetc;
  L.fgets = (s, n, o) => {
    let r = '';
    while(r.length < n - 1 && stdinSrc.peek() !== -1){ const c = stdinSrc.get(); r += String.fromCharCode(c); if(c === 10) break; }
    if(!r) return 0; putstr(s, r); return s;
  };
  L.gets = s => { let r = ''; if(stdinSrc.peek() === -1) return 0; while(stdinSrc.peek() !== -1 && stdinSrc.peek() !== 10) r += String.fromCharCode(stdinSrc.get()); stdinSrc.get(); putstr(s, r); return s; };
  L.feof = () => stdinSrc.peek() === -1 ? 1 : 0;
  L.fflush = () => 0; L.fopen = () => 0; L.fclose = () => 0;
  L.perror = s => { write(2, cstr(s) + ': error\n'); };
  L.malloc = n => malloc(n);
  L.calloc = (n, s) => { const t = n * s, p = malloc(t); if(p) u8.fill(0, p, p + t); return p; };
  L.realloc = (p, n) => {
    if(p === 0) return malloc(n);
    const old = dv.getUint32(p - 8, true); if(n <= old) return p;
    const q = malloc(n); if(!q) return 0; u8.copyWithin(q, p, p + old); freeMem(p); return q;
  };
  L.free = freeMem;
  L.memset = L.$memset; L.memcpy = L.$memcpy; L.memmove = L.$memcpy;
  L.memcmp = (a, b, n) => { chk(a, n); chk(b, n); for(let i = 0; i < n; i++){ const d = u8[a + i] - u8[b + i]; if(d) return d; } return 0; };
  L.strlen = p => strlen(p);
  L.strcpy = (d, s) => { putstr(d, cstr(s)); return d; };
  L.strncpy = (d, s, n) => { const t = cstr(s); chk(d, n); for(let i = 0; i < n; i++) u8[d + i] = i < t.length ? t.charCodeAt(i) : 0; return d; };
  L.strcat = (d, s) => { putstr(d + strlen(d), cstr(s)); return d; };
  L.strncat = (d, s, n) => { putstr(d + strlen(d), cstr(s).slice(0, n)); return d; };
  const cmp = (a, b) => a < b ? -1 : a > b ? 1 : 0;
  L.strcmp = (a, b) => { const x = cstr(a), y = cstr(b); for(let i = 0; i <= x.length; i++){ const d = (x.charCodeAt(i) || 0) - (y.charCodeAt(i) || 0); if(d) return d; } return 0; };
  L.strncmp = (a, b, n) => { const x = cstr(a).slice(0, n), y = cstr(b).slice(0, n); for(let i = 0; i <= x.length; i++){ const d = (x.charCodeAt(i) || 0) - (y.charCodeAt(i) || 0); if(d) return d; } return 0; };
  void cmp;
  L.strchr = (s, c) => { const t = cstr(s); c &= 255; if(c === 0) return s + t.length; const i = t.indexOf(String.fromCharCode(c)); return i < 0 ? 0 : s + i; };
  L.strrchr = (s, c) => { const t = cstr(s); c &= 255; if(c === 0) return s + t.length; const i = t.lastIndexOf(String.fromCharCode(c)); return i < 0 ? 0 : s + i; };
  L.strstr = (a, b) => { const i = cstr(a).indexOf(cstr(b)); return i < 0 ? 0 : a + i; };
  L.strdup = s => { const t = cstr(s), p = malloc(t.length + 1); if(p) putstr(p, t); return p; };
  let tokSave = 0;
  L.strtok = (s, d) => {
    const delim = cstr(d); if(s !== 0) tokSave = s; if(!tokSave) return 0;
    let p = tokSave; while(u8[p] && delim.includes(String.fromCharCode(u8[p]))) p++;
    if(!u8[p]){ tokSave = 0; return 0; }
    const start = p; while(u8[p] && !delim.includes(String.fromCharCode(u8[p]))) p++;
    if(u8[p]){ u8[p] = 0; tokSave = p + 1; } else tokSave = 0;
    return start;
  };
  const numPrefix = (t, base) => {
    const m = base === 16 ? /^\s*([+-]?)(?:0[xX])?([0-9a-fA-F]+)/.exec(t) : base === 10 || !base ? /^\s*([+-]?)(\d+)/.exec(t) : /^\s*([+-]?)([0-9a-zA-Z]+)/.exec(t);
    return m;
  };
  L.atoi = s => { const m = /^\s*[+-]?\d+/.exec(cstr(s)); return m ? Number(BigInt.asIntN(32, BigInt(m[0].trim().replace(/^\+/, '')))) : 0; };
  L.atol = s => { const m = /^\s*[+-]?\d+/.exec(cstr(s)); return m ? BigInt.asIntN(64, BigInt(m[0].trim().replace(/^\+/, ''))) : 0n; };
  L.atof = s => { const m = /^\s*[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?/.exec(cstr(s)); return m ? parseFloat(m[0]) : 0; };
  L.strtol = (s, e, base) => {
    const t = cstr(s), m = numPrefix(t, base); let v = 0n, used = 0;
    if(m){ const b = base || 10; let acc = 0n; for(const ch of m[2]){ const dgt = parseInt(ch, 36); if(dgt >= b) break; acc = acc * BigInt(b) + BigInt(dgt); used++; } v = m[1] === '-' ? -acc : acc; used = used ? t.indexOf(m[2]) + used : 0; }
    if(e) L.$stp(e, s + used);
    return BigInt.asIntN(64, v);
  };
  L.strtod = (s, e) => { const t = cstr(s), m = /^\s*[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?/.exec(t); if(e) L.$stp(e, s + (m ? m[0].length : 0)); return m ? parseFloat(m[0]) : 0; };
  L.abs = x => Math.abs(x) | 0; L.labs = x => x < 0n ? -x : x; L.llabs = L.labs;
  // glibc-compatible rand()
  let rr = [], rk = 0;
  function srand(seed){
    seed |= 0; if(seed === 0) seed = 1;
    const r = new Array(34); r[0] = seed;
    for(let i = 1; i < 31; i++){ const hi = Math.trunc(r[i-1] / 127773), lo = r[i-1] % 127773; let w = 16807 * lo - 2836 * hi; if(w < 0) w += 2147483647; r[i] = w; }
    for(let i = 31; i < 34; i++) r[i] = r[i-31];
    rr = new Array(34); const all = r.slice();
    for(let i = 34; i < 344; i++){ all[i] = (all[i-31] + all[i-3]) >>> 0; }
    for(let i = 0; i < 34; i++) rr[(310 + i) % 34] = all[310 + i];
    rk = 344;
  }
  L.srand = srand; srand(1);
  L.rand = () => { const v = (rr[(rk - 31) % 34] + rr[(rk - 3) % 34]) >>> 0; rr[rk % 34] = v; rk++; return v >>> 1; };
  L.exit = c => { throw new ExitSignal(c); };
  L.abort = () => { throw new Fault('Aborted (core dumped)', 134); };
  L.__assert_fail = (e, f, l) => { write(2, `main: ${cstr(f)}:${l}: Assertion \`${cstr(e)}' failed.\n`); throw new Fault('Aborted (core dumped)', 134); };
  const ch = c => String.fromCharCode(c);
  L.toupper = c => c >= 97 && c <= 122 ? c - 32 : c; L.tolower = c => c >= 65 && c <= 90 ? c + 32 : c;
  L.isalpha = c => /[A-Za-z]/.test(ch(c)) && c < 128 ? 1 : 0; L.isdigit = c => c >= 48 && c <= 57 ? 1 : 0;
  L.isalnum = c => c < 128 && /[A-Za-z0-9]/.test(ch(c)) ? 1 : 0; L.isspace = c => isSp(c) ? 1 : 0;
  L.isupper = c => c >= 65 && c <= 90 ? 1 : 0; L.islower = c => c >= 97 && c <= 122 ? 1 : 0;
  L.ispunct = c => c > 32 && c < 127 && !/[A-Za-z0-9]/.test(ch(c)) ? 1 : 0; L.isxdigit = c => c < 128 && /[0-9a-fA-F]/.test(ch(c)) ? 1 : 0;
  L.isprint = c => c >= 32 && c < 127 ? 1 : 0;
  Object.assign(L, {sqrt:Math.sqrt, pow:Math.pow, sin:Math.sin, cos:Math.cos, tan:Math.tan, asin:Math.asin, acos:Math.acos, atan:Math.atan, atan2:Math.atan2,
    sinh:Math.sinh, cosh:Math.cosh, tanh:Math.tanh, exp:Math.exp, log:Math.log, log10:Math.log10, log2:Math.log2, floor:Math.floor, ceil:Math.ceil,
    fabs:Math.abs, fmod:(a, b) => a % b, trunc:Math.trunc, cbrt:Math.cbrt, hypot:Math.hypot, fmin:Math.min, fmax:Math.max,
    round:x => x < 0 ? -Math.round(-x) : Math.round(x),
    sqrtf:x => Math.fround(Math.sqrt(x)), powf:(a, b) => Math.fround(Math.pow(a, b)), fabsf:Math.abs, floorf:Math.floor, ceilf:Math.ceil,
    sinf:x => Math.fround(Math.sin(x)), cosf:x => Math.fround(Math.cos(x)),
    isnan:x => Number.isNaN(x) ? 1 : 0, isinf:x => (x === Infinity || x === -Infinity) ? 1 : 0});
  L.time = t => { const v = BigInt(Math.floor((baseTime + (Date.now() - runStart)) / 1000)); if(t) L.$st64(t, v); return v; };
  L.clock = () => BigInt(Math.floor(performance.now() * 1000));
  L.usleep = () => 0; L.sleep = () => 0;
  L.qsort = (base, n, sz, cmpf) => {
    if(n < 2) return;
    chk(base, n * sz);
    const A = malloc(sz), B = malloc(sz);
    const items = []; for(let i = 0; i < n; i++) items.push(u8.slice(base + i * sz, base + (i + 1) * sz));
    const f = fnt[cmpf];
    const less = (x, y) => { u8.set(x, A); u8.set(y, B); return f(A, B); };
    const sort = a => {
      if(a.length < 2) return a;
      const m = a.length >> 1, l = sort(a.slice(0, m)), r = sort(a.slice(m)), o = [];
      let i = 0, j = 0;
      while(i < l.length && j < r.length) o.push(less(l[i], r[j]) <= 0 ? l[i++] : r[j++]);
      while(i < l.length) o.push(l[i++]); while(j < r.length) o.push(r[j++]);
      return o;
    };
    const sorted = sort(items);
    sorted.forEach((it, i) => u8.set(it, base + i * sz));
    freeMem(A); freeMem(B);
  };

  return {
    lib: L,
    output: () => chunks,
    outLen: () => outTotal,
    stdinConsumed: () => inPos,
    restartClock: () => { deadline = Date.now() + timeoutMs; },
  };
}
function compile(src){
  const macros = new Map(), ctx = {typedefs:new Map(), structs:new Map(), enums:new Map()};
  const pre = preprocess(PRELUDE, macros);
  const pitems = new Parser(expandTokens(lex(pre), macros, new Set()), ctx).parseUnit();
  pitems.forEach(i => { i.lib = true; });
  const toks = expandTokens(lex(preprocess(src, macros)), macros, new Set());
  const items = new Parser(toks, ctx).parseUnit();
  const libNames = new Set(pitems.filter(i => i.kind === 'proto').map(i => i.name));
  const g = new Gen(ctx, libNames);
  g.compile(pitems.concat(items));
  const main = g.globals.get('main');
  if(!main || !main.defined) throw new CError("undefined reference to 'main'", 0);
  const stackBase = alignUp(g.dataTop + 64, 16), stackEnd = stackBase + (1 << 20);
  const layout = {stackBase, stackEnd, heapBase: alignUp(stackEnd, 16), memSize: 32 << 20};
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
  return {code, error, needInput, outLen: rt.outLen(), ms: Date.now() - t0, chunks: buildChunks(rt.output(), o.marks || [])};
}
return {compile, run, CError};})();
if(typeof module!=='undefined') module.exports = CC;
