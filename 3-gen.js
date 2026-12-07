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
function hasTopComma(s){
  let depth = 0, q = null;
  for(let i = 0; i < s.length; i++){
    const c = s[i];
    if(q){ if(c === '\\') i++; else if(c === q) q = null; continue; }
    if(c === '"' || c === "'") q = c; else if(c === '(' || c === '[' || c === '{') depth++; else if(c === ')' || c === ']' || c === '}') depth--; else if(c === ',' && depth === 0) return true;
  }
  return false;
}
// like stripParens, but keeps the parentheses when the result would contain a top-level comma (unsafe after "let x = ")
const stripInit = s => { const t = stripParens(s); return hasTopComma(t) ? s : t; };
const numStr = v => Number.isNaN(v) ? 'NaN' : v === Infinity ? 'Infinity' : v === -Infinity ? '(-Infinity)' : (v < 0 || Object.is(v,-0)) ? `(${v})` : String(v);

function walkAddr(n, set){
  if(Array.isArray(n)){ n.forEach(x => walkAddr(x, set)); return; }
  if(!n || typeof n !== 'object') return;
  if(n.e === 'un' && n.op === '&' && n.x.e === 'id') set.add(n.x.name);
  for(const k in n){ if(k === 'type' || k === 'ct') continue; walkAddr(n[k], set); }
}

class Gen {
  constructor(ctx, libNames, opts){
    this.ctx = ctx; this.libNames = libNames; this.ticks = !(opts && opts.ticks === false);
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
      return `${pad}let ${jn} = ${stripInit(code)};`;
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
    if(loop && this.ticks) lines.push('  '.repeat(ind + 1) + '$tick();');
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
    if(fs.callsUser && this.ticks) out += '  $tick();\n';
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
