import { join } from "pathe";
import { describe, it, expect } from "vitest";
import { detectSyntax, hasESMSyntax, isValidNodeImport } from "../src";

const staticTests = {
  // ESM
  // https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Statements/import#syntax
  'import defaultExport from "module-name";': {
    hasESM: true,
    hasCJS: false,
    isMixed: false,
  },
  'import * as name from "module-name";': {
    hasESM: true,
    hasCJS: false,
    isMixed: false,
  },
  'import { export1 } from "module-name";': {
    hasESM: true,
    hasCJS: false,
    isMixed: false,
  },
  'import { export1 as alias1 } from "module-name";': {
    hasESM: true,
    hasCJS: false,
    isMixed: false,
  },
  'import { export1, export2 } from "module-name";': {
    hasESM: true,
    hasCJS: false,
    isMixed: false,
  },
  'import { export1, export2 as alias2, export3 } from "module-name";': {
    hasESM: true,
    hasCJS: false,
    isMixed: false,
  },
  'import defaultExport, { export1, export2 } from "module-name";': {
    hasESM: true,
    hasCJS: false,
    isMixed: false,
  },
  'import defaultExport, * as name from"module-name";': {
    hasESM: true,
    hasCJS: false,
    isMixed: false,
  },
  'import"module-name"': { hasESM: true, hasCJS: false, isMixed: false },
  'import defaultMember from "module-name";': {
    hasESM: true,
    hasCJS: false,
    isMixed: false,
  },
  'import "./file.mjs"': { hasESM: true, hasCJS: false, isMixed: false },
  'export default b=""': { hasESM: true, hasCJS: false, isMixed: false },
  "export const a = 1": { hasESM: true, hasCJS: false, isMixed: false },
  "export function hi() {}": { hasESM: true, hasCJS: false, isMixed: false },
  "export async function foo() {}": {
    hasESM: true,
    hasCJS: false,
    isMixed: false,
  },
  "export class": { hasESM: true, hasCJS: false, isMixed: false },
  "const start = '/* ';import foo from 'bar';const end = ' */'": {
    hasESM: true,
    hasCJS: false,
    isMixed: false,
  },
  // CJS
  "exports.c={}": { hasESM: false, hasCJS: true, isMixed: false },
  "const b=true;module.exports={b};": {
    hasESM: false,
    hasCJS: true,
    isMixed: false,
  },
  // Mixed
  'import"module-name";module.exports={};': {
    hasESM: true,
    hasCJS: true,
    isMixed: true,
  },
  // No clues
  'import("./file.mjs")': { hasESM: false, hasCJS: false, isMixed: false },
  "console.log(process.version)": {
    hasESM: false,
    hasCJS: false,
    isMixed: false,
  },
  "const a={};": { hasESM: false, hasCJS: false, isMixed: false },
};

const staticTestsWithComments = {
  '// They\'re exposed using "export import" so that types are passed along as expected\nmodule.exports={};':
    { hasESM: false, hasCJS: true, isMixed: false },
};

describe("detectSyntax", () => {
  for (const [input, result] of Object.entries(staticTests)) {
    it(input, () => {
      expect(detectSyntax(input)).to.deep.equal(result);
    });
  }
});

describe("detectSyntax (with comment)", () => {
  for (const [input, result] of Object.entries(staticTestsWithComments)) {
    it(input, () => {
      expect(detectSyntax(input, { stripComments: true })).to.deep.equal(
        result,
      );
    });
  }
});

describe.each([{}, { stripComments: true }])(
  "ESM token detection (%j)",
  (opts) => {
    it.each([
      ['module.exports = async () => await /import.meta/.test("x");', false],
      ['module.exports = { *g() { yield /import.meta/.test("x"); } };', false],
      ["module.exports = async () => await /=export default/;", false],
      ["module.exports = class { *g() { yield /=import.meta/; } };", false],
      [
        String.raw`module.exports = { *g() { yield /import.meta/; return "\1"; } };`,
        false,
      ],
      ["module.exports = async () => await /[/*] export default/;", false],
      ["module.exports = class { export /* field */\n  default };", false],
      ["module.exports = class { import /* field */\n  from };", false],
      ["class C { export\n default } export { C };", true],
      ['class C { import\n from } import "pkg";', true],
      ["class C { import\n from = import.meta.url }", true],
      [
        "const x = async () => await function() {} / 2; export const y = 1;",
        true,
      ],
      ["const x = a ? 1 : class {} / 2; export const y = 1;", true],
      ["function* g() { yield function() {} / 2; } export const y = 1;", true],
      ["function f() {} /export default/;", false],
      ["class C {} /import.meta/;", false],
      ["const x = async function() {} / 2; export const y = 1;", true],
      ['const x = async function() {} / 2; import "pkg";', true],
      ["const x = async function() {} / 2; const url = import.meta.url;", true],
      ["const x = async function() {} / 2; export type T = number;", true],
      ["async function f(x: string) { await /import.meta/.test(x) }", false],
      [
        "async function f(x: string) { return await /* next */ /=export default/.test(x) }",
        false,
      ],
      ["const f = async (x: string) => await /import.meta/.test(x);", false],
      [
        "async function f(x: string): Promise<void> { if (x) { await /import.meta/.test(x); } }",
        false,
      ],
      [
        "const obj = { async f(x: string) { const s = `hi ${x}`; await /import.meta/.test(s); } };",
        false,
      ],
      [
        "async function f(x: string) { function g() { const await = 4; return await / 2; } } export { f };",
        true,
      ],
      [
        "async\nfunction f(x: number) { const await = 10; return await / 2; } export default f;",
        true,
      ],
      [
        "const o = { async(await: number) { return await / 2; } }; const r = / export default /;",
        false,
      ],
      [
        "const f = async (s: string): Promise<boolean> => s && await /import.meta/.test(s);",
        false,
      ],
      ["const f: unknown = async => await / 2; export default f;", true],
      [
        "const f = async (x: string) => x\nconst r = await / 2; export default r;",
        true,
      ],
      ["const r = await / 2; export const y: number = 1;", true],
      [
        "async function f(x: string) {} const r = await / 2; export default r;",
        true,
      ],
      [
        "async function f(x: string) { const r = obj?.await / 2; } export { f };",
        true,
      ],
      ["const v = {}! / 2; export default 1;", true],
      ['const v = { nested: { x: 1 } } /* ok */ ! / 2; import "pkg";', true],
      ["const v = {}! / 2; const s = /import.meta/;", false],
      ["const v = obj! / 2; const s = /x/; export default 1;", true],
      ["const v = obj?.default! / 2; export default 1;", true],
      ["obj?.return! / 2; export default 1;", true],
      ['const v = fn(a[0]!)! / 2; const s = /x/; import "pkg";', true],
      [
        "const v = obj.await /*ok*/ !\n/ 2; const s = /x/; import.meta.url;",
        true,
      ],
      ["const v = obj! / 2; const s = /export default/;", false],
      ["const v: boolean = !/import.meta/.test(s);", false],
      ['interface X {} !/import.meta/.test("ok");', false],
      [
        'interface X<T = string> { value: T } !/import.meta/.test("ok");',
        false,
      ],
      ['interface X<T extends {}> {} !/import.meta/.test("ok");', false],
      ['namespace X {} !/import.meta/.test("ok");', false],
      ["declare function f(): void; const x = {} / 2; export default x;", true],
      ['enum X {} !/export default/.test("ok");', false],
      [
        "const v: boolean = obj != /import.meta/ && obj !== /export default/;",
        false,
      ],
      ["let v: unknown; if (fn(v)) !/export default/.test(s);", false],
      ["let v: unknown = obj\n!/import.meta/.test(s);", false],
      [
        "async function f(): Promise<void> { await !/import.meta/.test(s); }",
        false,
      ],
      ["const x = a<!--b; export class", true],
    ] as const)("uses JavaScript context in %s", async (code, hasESM) => {
      expect(hasESMSyntax(code, opts)).toBe(hasESM);
      expect(detectSyntax(code, opts).hasESM).toBe(hasESM);
      const id = join(import.meta.url, "../fixture/imports/js-cjs");
      expect(await isValidNodeImport(id, { code, ...opts })).toBe(!hasESM);
    });

    it.each([
      `module.exports = "example export default value";`,
      `module.exports = "Cannot use 'export import' here";`,
      `module.exports = 'example import "package" text';`,
      "module.exports = `example export default text`;",
      'module.exports = `example ${" export default text"}`;',
      "module.exports = / export default /;",
      "module.exports = async function f() { for await (const x of [1]) /export default/.test(x); };",
      "module.exports = async () => { for await (const x of getItems(fn())) /=export default/.test(x); };",
      "@dec class C {} module.exports = async () => { for await (const x of xs) /export default/.test(x); };",
      "module.exports = async () => { for /*a*/ await (const x of items()) /import.meta/.test(x); };",
      String.raw`module.exports = async () => { const s = "\1"; for await (const x of xs) /export default/.test(x); };`,
      String.raw`module.exports = async () => { for await (const x of xs) /\s export default/.test(x); return "\8"; };`,
      'module.exports = async () => { for await (const x of xs) obj.export(x); return import("pkg"); };',
      String.raw`module.exports = "escaped \" export default text";`,
      String.raw`module.exports = "\1 export default";`,
      String.raw`module.exports = "\8 export default";`,
      String.raw`module.exports = "import: \123export default";`,
      String.raw`module.exports = "import: \9export default";`,
      "module.exports = fn(\n importingFile,\n fromCacheOnly\n);",
      'module.exports = object.import("package");',
      "module.exports = class { import\n static {} };",
      "module.exports = object?.export;",
      '@decorator\nmodule.exports = " /*note*/export default";',
      "@decorator\nmodule.exports = ` /*note*/export default`;",
      "@decorator\nmodule.exports = /[/*note*/] export default/;",
      "module.exports = `${class { @dec m() {} }} export default`;",
      'module.exports = " export default";\n@decorator class Example {}',
      'module.exports = "unterminated export default',
    ])("ignores non-syntax in %s", (code) => {
      expect(hasESMSyntax(code, opts)).toBe(false);
      expect(detectSyntax(code, opts)).toEqual({
        hasESM: false,
        hasCJS: true,
        isMixed: false,
      });
    });

    it.each([
      'const text = " export default fake"; export const value = 1;',
      'const text = " export default fake"; import "package";',
      'importingFile\nimport value from "package";',
      'import/* comment */"package";',
      'import /* comment */ value /* comment */ from "package";',
      'import main, { default as alias } from "pkg";',
      'import main, /* comment */ { class as C, "a-b" as b } from "pkg";',
      'import main, { "a-b" as b } from "pkg";',
      "async function f() { for await (const x of xs) /export default/.test(x); } export { f };",
      "async function f() { for await (const x of xs) /[//] export default/.test(x); } const url = import.meta.url;",
      "async function f() { for await (const x of xs) {} } export class",
      "export/* comment */const value = 1;",
      "const text = `raw ${ import.meta.url }`;",
      "const x = a<!--b; export const y = 1;",
      'const start = "/* ";import foo from "bar";const end = " */";',
      "export class",
    ])("retains actual syntax in %s", (code) => {
      expect(hasESMSyntax(code, opts)).toBe(true);
      expect(detectSyntax(code, opts).hasESM).toBe(true);
    });

    it("does not classify a dynamic import as ESM", () => {
      expect(hasESMSyntax('module.exports = import("package");', opts)).toBe(
        false,
      );
    });

    it.each([
      "@decorator\nexport class Example {}",
      "@first\n@second\nexport/*note*/class Example {}",
      '@decorator class Example {}\nimport/*note*/"package";',
      "@decorator class Example {}\nconst url = `${import.meta.url}`;",
      "const x = `${class { @dec m() {} }}`; export const y = 1;",
      'const text = "unterminated\nexport const value = 1;',
      'const x = "unterminated\nconst x = a<!--b; export const y = 1;',
    ])("recognizes ESM after unsupported syntax in %s", (code) => {
      expect(hasESMSyntax(code, opts)).toBe(true);
    });
  },
);

describe("ESM comments", () => {
  it.each([
    "//export default example\nmodule.exports = {};",
    "/*export default example*/module.exports = {};",
    "// export default example\nmodule.exports = {};",
    "/*\n export default example\n*/\nmodule.exports = {};",
    "module.exports = `text ${ /* export default example */ 1 }`;",
    "@decorator\n/*export default example*/module.exports = {};",
    "//export default example\n@decorator\nmodule.exports = {};",
    "module.exports = {}; /* export default example",
    "async function f() { for await (const x of xs) /export default/.test(x); } /*export default*/",
  ])("preserves the opt-in comment behavior for %s", (code) => {
    expect(hasESMSyntax(code)).toBe(true);
    expect(detectSyntax(code).hasESM).toBe(true);
    expect(hasESMSyntax(code, { stripComments: true })).toBe(false);
    expect(detectSyntax(code, { stripComments: true }).hasESM).toBe(false);
  });
});

const nodeImportTests = {
  "node:fs": true,
  fs: true,
  "fs/promises": true,
  "node:fs/promises": true,
  // We can't detect these are invalid node imports
  "fs/fake": true,
  "node:fs/fake": true,
  vue: "error",
  [join(import.meta.url, "../invalid")]: "error",
  'data:text/javascript,console.log("hello!");': true,
  [join(import.meta.url, "../fixture/imports/cjs")]: true,
  [join(import.meta.url, "../fixture/imports/esm")]: true,
  [join(import.meta.url, "../fixture/imports/esm-module")]: true,
  [join(import.meta.url, "../fixture/imports/js-cjs")]: true,
  [join(import.meta.url, "../fixture/imports/js-cjs-syntax-text")]: true,
  [join(import.meta.url, "../fixture/imports/js-esm")]: false,
  [join(import.meta.url, "../fixture/imports/js-esm/es/index.mjs")]: true,
  [join(import.meta.url, "../fixture/imports/js-esm/es/index.js")]: false,
  [join(import.meta.url, "../fixture/imports/mixed")]: false,
};

describe("isValidNodeImport", () => {
  it.each([
    ['import main, { default as alias } from "pkg";', false],
    [
      "async function f() { for await (const x of [1]) /export default/.test(x); }",
      true,
    ],
    ['const x = "unterminated\nconst x = a<!--b; export const y = 1;', false],
  ] as const)("checks syntax in %s", async (code, valid) => {
    const id = join(import.meta.url, "../fixture/imports/js-cjs");
    expect(await isValidNodeImport(id, { code, stripComments: true })).toBe(
      valid,
    );
  });

  it("ignores non-syntax with comments stripped", async () => {
    expect(
      await isValidNodeImport(
        join(import.meta.url, "../fixture/imports/js-cjs-syntax-text"),
        { stripComments: true },
      ),
    ).toBe(true);
  });

  it("preserves the comment option when validating CommonJS", async () => {
    const id = join(import.meta.url, "../fixture/imports/js-cjs");
    const code = "/*\n export default example\n*/\nmodule.exports = {};";
    expect(await isValidNodeImport(id, { code })).toBe(false);
    expect(await isValidNodeImport(id, { code, stripComments: true })).toBe(
      true,
    );
  });

  for (const [input, result] of Object.entries(nodeImportTests)) {
    it(input, async () => {
      try {
        expect(await isValidNodeImport(input)).to.equal(result);
      } catch (error) {
        if (result !== "error") {
          throw error;
        }
        expect(result).to.equal("error");
      }
    });
  }
});
