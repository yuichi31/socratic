import { describe, expect, it } from "vitest";
import { FormulaError, Formulas, show } from "./formula";
import { fill } from "./rich";

const value = (expr: string, scope = {}, defs: string[] = []) => new Formulas(defs).value(expr, scope);

describe("formulas", () => {
  it("follows the usual order of operations", () => {
    expect(value("2 + 3 * 4 ^ 2 / 8")).toBe(8);
    expect(value("-2^2")).toBe(-4);
    expect(value("2^3^2")).toBe(512);
    expect(value("2x + 3(x+1)", { x: 2 })).toBe(13);
    expect(value("10 − 4 × 2")).toBe(2);
  });
  it("prices a bond", () => {
    const f = new Formulas(["price(r) = sum(t,1,n, c/(1+r/100)^t) + 1000/(1+r/100)^n"]);
    expect(f.value("price(5)", { c: 50, n: 10 })).toBeCloseTo(1000, 8);
    expect(f.value("price(7)", { c: 50, n: 3 })).toBeCloseTo(947.51, 2);
  });
  it("knows the normal distribution", () => {
    expect(value("ncdf(0)")).toBeCloseTo(0.5, 12);
    expect(value("ncdf(1.96)")).toBeCloseTo(0.9750021, 6);
    expect(value("ncdf(-4)")).toBeCloseTo(3.167e-5, 7);
  });
  it("chooses", () => {
    expect(value("x > 3 ? 10 : 20", { x: 4 })).toBe(10);
    expect(value("if(x == 4 && y < 1, 1, 0)", { x: 4, y: 2 })).toBe(0);
    expect(value("choose(5,2) + fact(4)")).toBe(34);
  });
  it("lets formulas use each other, and stops one that uses itself", () => {
    expect(value("double(half)", { x: 6 }, ["half = x/2", "double(a) = 2*a"])).toBe(6);
    expect(() => value("f(1)", {}, ["f(x) = f(x)"])).toThrow(FormulaError);
  });
  it("says what is wrong", () => {
    expect(() => value("price(3)")).toThrow(/price\(\.\.\.\).*not defined/);
    expect(() => value("r + 1")).toThrow(/"r".*no value/);
    expect(() => value("1 +")).toThrow(/ends too soon/);
    expect(() => value("alert('x')")).toThrow(FormulaError);
    expect(() => new Formulas(["just words"])).toThrow(FormulaError);
  });
  it("can't reach anything but numbers", () => {
    for (const name of ["constructor", "__proto__", "toString"]) {
      expect(() => value(name)).toThrow(FormulaError);
      expect(() => value(`${name}(1)`)).toThrow(FormulaError);
    }
  });
});

describe("show", () => {
  it("puts units where they belong", () => {
    expect(show(918.4, "$0")).toBe("$918");
    expect(show(-12.5, "$2")).toBe("−$12.50");
    expect(show(7, "1%")).toBe("7.0%");
    expect(show(7, "%")).toBe("7%");
    expect(show(120, "ms")).toBe("120 ms");
    expect(show(3.21, "1x")).toBe("3.2x");
  });
  it("picks sensible digits by itself", () => {
    expect([1000, 45.678, 3.14159, 0.0123].map((n) => show(n))).toEqual(["1,000", "45.7", "3.14", "0.0123"]);
    expect(show(175e9)).toBe("175B");
    expect(show(0.00000042)).toBe("4.2×10⁻⁷");
    expect(show(NaN)).toBe("–");
  });
  it("reads other ways of writing a format", () => {
    expect(show(3.14159, ".2f")).toBe("3.14");
    expect(show(1234.5, "$#,##0.00")).toBe("$1,234.50");
    expect(show(0.5, "0.0")).toBe("0.5");
  });
});

describe("filling in a sentence", () => {
  const v = { formulas: new Formulas([]), scope: { n: 500, p: 80 } };
  it("computes live numbers", () => expect(fill("Read <<n|0 tokens>>, then <<n/5>> more", v)).toBe("Read 500 tokens, then 100 more"));
  it("repairs what small models write", () => {
    expect(fill("The first <<n|0 tokens>> tokens", v)).toBe("The first 500 tokens");
    expect(fill("a chance of 80 percent", v)).toBe("a chance of 80%");
    expect(fill("the cache =recycles= them", v)).toBe("the cache ==recycles== them");
    expect(fill("if a=b then b=a", v)).toBe("if a=b then b=a");
  });
  it("keeps a number with its unit", () => expect(fill("about 50 ms", v)).toBe("about 50\u00a0ms"));
});
