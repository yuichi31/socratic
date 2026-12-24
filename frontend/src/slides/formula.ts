// The small formula language of slides: enough to compute a bond price or a Bayes posterior, and nothing that
// can reach outside. Used for curves, values on a figure, and numbers inside sentences.
//
//   price(r) = sum(t, 1, n, c/(1+r/100)^t) + 100/(1+r/100)^n
//
// Comparisons give 1 or 0; `cond ? a : b` and if(cond, a, b) choose.

export type Scope = Readonly<Record<string, number>>;
type Fn = (scope: Scope) => number;

export class FormulaError extends Error {}

const choose = (n: number, k: number) => {
  let out = 1;
  for (let i = 1; i <= k; i++) out = (out * (n - k + i)) / i;
  return out;
};
const factorial = (n: number) => {
  let out = 1;
  for (let i = 2; i <= Math.min(n, 170); i++) out *= i;
  return out;
};
const erf = (x: number) => {
  // Abramowitz and Stegun 7.1.26 loses digits in the tails; this series and continued fraction pair does not.
  const a = Math.abs(x);
  if (a < 2.5) {
    let term = a, total = a;
    for (let n = 1; n < 60; n++) total += (term *= (-a * a) / n) / (2 * n + 1);
    return Math.sign(x) * (2 / Math.sqrt(Math.PI)) * total;
  }
  let f = 0;
  for (let n = 40; n > 0; n--) f = n / 2 / (a + f);
  return Math.sign(x) * (1 - Math.exp(-a * a) / (Math.sqrt(Math.PI) * (a + f)));
};

const BUILT_IN: Record<string, (...a: number[]) => number> = {
  exp: Math.exp, ln: Math.log, log: Math.log, log2: Math.log2, log10: Math.log10, sqrt: Math.sqrt, abs: Math.abs,
  min: Math.min, max: Math.max, round: (x, d = 0) => Math.round(x * 10 ** d) / 10 ** d, floor: Math.floor, ceil: Math.ceil,
  sin: Math.sin, cos: Math.cos, tan: Math.tan, tanh: Math.tanh, atan: Math.atan, pow: Math.pow, sign: Math.sign,
  mod: (a, b) => ((a % b) + b) % b, choose, fact: factorial,
  ncdf: (x) => 0.5 * (1 + erf(x / Math.SQRT2)), npdf: (x) => Math.exp((-x * x) / 2) / Math.sqrt(2 * Math.PI),
  sigmoid: (x) => 1 / (1 + Math.exp(-x)),
};
const CONSTANTS: Record<string, number> = { pi: Math.PI, e: Math.E };
const MAX_SUM_TERMS = 5000;
const MAX_DEPTH = 40;

const TOKEN = /\s*(?:(\d+\.?\d*(?:[eE][-+]?\d+)?|\.\d+)|([A-Za-z_]\w*)|(\*\*|<=|>=|==|!=|&&|\|\||[-+*/^(),?:<>%]))/y;

interface Def { args: string[]; body: Fn }

export class Formulas {
  private defs = new Map<string, Def>();
  private cache = new Map<string, Fn>();
  private depth = 0;

  /** `lines` are definitions, "name(args) = expression" or "name = expression". */
  constructor(lines: readonly string[] = []) {
    for (const line of lines) {
      const m = /^\s*([A-Za-z_]\w*)\s*(?:\(([^)]*)\))?\s*=(?!=)\s*(.+)$/s.exec(line);
      if (!m) throw new FormulaError(`"${line}" is not a formula: write name(x) = expression`);
      const args = (m[2] ?? "").split(",").map((a) => a.trim()).filter(Boolean);
      const def: Def = { args, body: () => NaN };
      this.defs.set(m[1], def);
      def.body = this.parse(m[3]);
    }
  }

  compile(expr: string): Fn {
    const known = this.cache.get(expr);
    if (known) return known;
    const fn = this.parse(expr);
    this.cache.set(expr, fn);
    return fn;
  }

  /** The value of a number or a formula. Throws FormulaError when it names something unknown. */
  value(v: number | string, scope: Scope): number {
    return typeof v === "number" ? v : this.compile(v)(scope);
  }

  private parse(source: string): Fn {
    const text = source.replace(/[−–]/g, "-").replace(/[×·]/g, "*").replace(/÷/g, "/");
    const tokens: string[] = [];
    TOKEN.lastIndex = 0;
    while (TOKEN.lastIndex < text.trimEnd().length) {
      const at = TOKEN.lastIndex;
      const m = TOKEN.exec(text);
      if (!m) throw new FormulaError(`can't read "${text.slice(at).trim().slice(0, 20)}" in "${source}"`);
      tokens.push(m[1] ?? m[2] ?? (m[3] === "**" ? "^" : m[3]));
    }
    let i = 0;
    const peek = () => tokens[i];
    const take = (t: string) => {
      if (tokens[i] !== t) throw new FormulaError(`expected "${t}" in "${source}"`);
      i++;
    };
    const binary = (next: () => Fn, ops: Record<string, (a: number, b: number) => number>) => (): Fn => {
      let left = next();
      while (peek() !== undefined && Object.hasOwn(ops, peek())) {
        const op = ops[tokens[i++]], a = left, b = next();
        left = (s) => op(a(s), b(s));
      }
      return left;
    };
    const atom = (): Fn => {
      const t = tokens[i++];
      if (t === undefined) throw new FormulaError(`"${source}" ends too soon`);
      if (t === "(") {
        const inner = ternary();
        take(")");
        return inner;
      }
      if (/^[\d.]/.test(t)) {
        const n = Number(t);
        if (peek() === "(" || /^[A-Za-z_]/.test(peek() ?? "")) { // 2x, 3(a+b)
          const rest = power();
          return (s) => n * rest(s);
        }
        return () => n;
      }
      if (!/^[A-Za-z_]/.test(t)) throw new FormulaError(`unexpected "${t}" in "${source}"`);
      if (peek() !== "(") return this.name(t, source);
      i++;
      if (t === "sum" || t === "prod") return series(t);
      const args: Fn[] = [];
      while (peek() !== ")") {
        args.push(ternary());
        if (peek() === ",") i++;
        else if (peek() !== ")") throw new FormulaError(`expected ")" in "${source}"`);
      }
      take(")");
      return this.call(t, args, source);
    };
    const series = (kind: "sum" | "prod"): Fn => {
      const name = tokens[i++];
      take(",");
      const from = ternary();
      take(",");
      const to = ternary();
      take(",");
      const term = ternary();
      take(")");
      return (s) => {
        const a = Math.round(from(s)), b = Math.round(to(s));
        let out = kind === "sum" ? 0 : 1;
        for (let k = a; k <= Math.min(b, a + MAX_SUM_TERMS); k++) {
          const v = term({ ...s, [name]: k });
          out = kind === "sum" ? out + v : out * v;
        }
        return out;
      };
    };
    const power = (): Fn => {
      const base = atom();
      if (peek() !== "^") return base;
      i++;
      const exponent = unary();
      return (s) => Math.pow(base(s), exponent(s));
    };
    const unary = (): Fn => {
      if (peek() === "-") {
        i++;
        const v = unary();
        return (s) => -v(s);
      }
      if (peek() === "+") i++;
      return power();
    };
    const product = binary(unary, { "*": (a, b) => a * b, "/": (a, b) => a / b, "%": (a, b) => a % b });
    const total = binary(product, { "+": (a, b) => a + b, "-": (a, b) => a - b });
    const compare = binary(total, {
      "<": (a, b) => +(a < b), ">": (a, b) => +(a > b), "<=": (a, b) => +(a <= b), ">=": (a, b) => +(a >= b),
      "==": (a, b) => +(Math.abs(a - b) < 1e-9), "!=": (a, b) => +(Math.abs(a - b) >= 1e-9),
    });
    const logic = binary(compare, { "&&": (a, b) => +(!!a && !!b), "||": (a, b) => +(!!a || !!b) });
    const ternary = (): Fn => {
      const cond = logic();
      if (peek() !== "?") return cond;
      i++;
      const yes = ternary();
      take(":");
      const no = ternary();
      return (s) => (cond(s) ? yes(s) : no(s));
    };
    const out = ternary();
    if (i < tokens.length) throw new FormulaError(`unexpected "${tokens[i]}" in "${source}"`);
    return out;
  }

  private name(id: string, source: string): Fn {
    return (s) => {
      if (Object.hasOwn(s, id)) return s[id];
      const def = this.defs.get(id);
      if (def && def.args.length === 0) return this.enter(() => def.body(s), id);
      if (Object.hasOwn(CONSTANTS, id)) return CONSTANTS[id];
      throw new FormulaError(`"${id}" in "${source}" has no value: add it to values or formulas`);
    };
  }

  private call(id: string, args: Fn[], source: string): Fn {
    if (id === "if") return (s) => (args[0](s) ? args[1](s) : args[2](s));
    return (s) => {
      const def = this.defs.get(id);
      if (def) {
        const inner: Record<string, number> = { ...s };
        def.args.forEach((name, k) => (inner[name] = args[k] ? args[k](s) : s[name]));
        return this.enter(() => def.body(inner), id);
      }
      if (!Object.hasOwn(BUILT_IN, id)) throw new FormulaError(`"${id}(...)" in "${source}" is not defined`);
      return BUILT_IN[id](...args.map((a) => a(s)));
    };
  }

  private enter(run: () => number, id: string): number {
    if (this.depth > MAX_DEPTH) throw new FormulaError(`"${id}" refers to itself`);
    this.depth++;
    try {
      return run();
    } finally {
      this.depth--;
    }
  }
}

/** Other ways people write a format: "0.00", "$#,##0", ".1f", "{:.1f}%". */
export const usual = (format: string) => format.trim().replace(/[{}:]/g, "").replace(/\.(\d)f/, "$1").replace(/[#0,]*[#0]\.([0#]+)/, (_m, d: string) => String(d.length)).replace(/[#0],[#0]+|#/g, "0");

/** Print a number. `format` is what stands around it and how many decimals: "$2" gives $918.00, "1%" gives 7.0%,
 *  "0" gives 1,000, "x" gives 3.2x. Without decimals the number keeps about three significant figures. */
export function show(n: number, format = ""): string {
  if (!Number.isFinite(n)) return Number.isNaN(n) ? "–" : n > 0 ? "∞" : "−∞";
  const m = /^([^\d]*)(\d*)(.*)$/.exec(usual(format))!;
  let before = m[1], after = m[3];
  if (!m[2] && before && !/[$€£¥₹]|^S\$|^US\$/.test(before.trim())) [before, after] = ["", before]; // "%", "x", " ms" go behind
  if (/^[a-z]{2,}/i.test(after)) after = ` ${after}`; // 120 ms, but 7% and 3x
  const size = Math.abs(n);
  const auto = size === 0 || size >= 100 || Math.abs(n - Math.round(n)) < 1e-9 ? 0 : size >= 10 ? 1 : size >= 0.1 ? 2 : 3 - Math.floor(Math.log10(size)) - 1;
  const digits = m[2] ? Math.min(8, Number(m[2])) : Math.min(8, auto);
  if (!m[2] && (size >= 1e6 || (size > 0 && size < 1e-4))) {
    if (size >= 1e6 && size < 1e15) {
      const [k, name] = size >= 1e12 ? [1e12, "T"] : size >= 1e9 ? [1e9, "B"] : [1e6, "M"];
      return `${n < 0 ? "−" : ""}${before}${trim((size / k).toFixed(size / k >= 100 ? 0 : 1))}${name}${after}`;
    }
    const e = Math.floor(Math.log10(size));
    return `${n < 0 ? "−" : ""}${before}${trim((size / 10 ** e).toFixed(1))}×10${sup(e)}${after}`;
  }
  const rounded = size.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
  return `${n < 0 && Number(rounded.replace(/,/g, "")) !== 0 ? "−" : ""}${before}${rounded}${after}`;
}
const trim = (s: string) => s.replace(/\.0+$/, "");
const sup = (n: number) => [...String(n)].map((c) => "⁰¹²³⁴⁵⁶⁷⁸⁹"[Number(c)] ?? "⁻").join("");
