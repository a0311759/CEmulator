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
  const stdinText = o.stdin || '', timeoutMs = o.timeoutMs || 0, eofFlag = !!o.eof, runStart = Date.now(), baseTime = o.startTime || runStart;
  let memSize = layout.memSize, mem;
  for(;;){
    try { mem = new ArrayBuffer(memSize); break; }
    catch(e){ memSize = Math.floor(memSize / 2); if(memSize < layout.heapBase + (1 << 20)) throw new Fault('Cannot allocate memory for the program', 1); }
  }
  const dv = new DataView(mem), u8 = new Uint8Array(mem);
  const chunks = []; let outTotal = 0;
  const stdinBuf = Array.from(new TextEncoder().encode(stdinText || '')); let inPos = 0;
  let deadline = Date.now() + timeoutMs;
  let fnt = [null];
  const segv = a => { throw new Fault(`Segmentation fault (invalid memory access at address 0x${(a >>> 0).toString(16)})`); };
  const chk = (a, n) => { if(!(a >= 1024) || a + n > u8.length) segv(a); };
  let pend = [], lastFlush = 0, dropped = false;
  const MAX_OUT = o.maxOutput || 400 * 1024;   // 400 KB
  function write(stream, s){
    let over = false;
    if(outTotal + s.length > MAX_OUT){ s = s.slice(0, Math.max(0, MAX_OUT - outTotal)); over = true; }
    outTotal += s.length;
    if(!dropped){
      const last = chunks[chunks.length-1];
      if(last && last.s === stream) last.t += s; else chunks.push({s:stream, t:s});
      // huge output is only streamed to the page, never kept in memory a second time
      if(o.onOutput && outTotal > 2e6){ dropped = true; chunks.length = 0; }
    }
    if(o.onOutput){
      const pl = pend[pend.length-1];
      if(pl && pl.s === stream) pl.t += s; else pend.push({s:stream, t:s});
      const now = Date.now();
      if(now - lastFlush > 50){ lastFlush = now; o.onOutput(pend); pend = []; }
    }
    if(over){ if(o.onOutput && pend.length){ o.onOutput(pend); pend = []; } throw new Fault('Output limit reached (400 KB). The program was stopped.', 1); }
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
  L.$chk = () => { if(timeoutMs && Date.now() > deadline) throw new Fault(`Execution timed out after ${timeoutMs / 1000} s (infinite loop?)`, 124); };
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
    dropped: () => dropped,
    flush: () => { if(o.onOutput && pend.length){ o.onOutput(pend); pend = []; } },
    stdinConsumed: () => inPos,
    restartClock: () => { deadline = Date.now() + timeoutMs; },
  };
}
