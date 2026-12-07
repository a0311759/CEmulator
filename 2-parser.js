// Use the following to include this JavaScript file 
// <script src="script1.js"></script>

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
