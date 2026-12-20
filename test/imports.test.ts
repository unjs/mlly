import { describe, it, expect } from "vitest";
import {
  findDynamicImports,
  findStaticImports,
  parseStaticImport,
  findTypeImports,
  parseTypeImport,
} from "../src";

// -- Static import --

type MaybeArray<T> = T | T[];
const staticTests: Record<
  string,
  MaybeArray<{
    specifier: string;
    defaultImport?: string;
    namespacedImport?: string;
    namedImports?: Record<string, string>;
    type?: string;
  }>
> = {
  'import defaultMember from "module-name";': {
    specifier: "module-name",
    defaultImport: "defaultMember",
  },
  'import *    as name from "module-name  ";': {
    specifier: "module-name",
    namespacedImport: "name",
  },
  'import *    as name from "module-name  "; //test': {
    specifier: "module-name",
    namespacedImport: "name",
  },
  'import { member } from "  module-name";': {
    specifier: "module-name",
    namedImports: { member: "member" },
  },
  'import { member as alias } from "module-name";': {
    specifier: "module-name",
    namedImports: { member: "alias" },
  },
  'import { member1, member2 as alias2, member3 as alias3 } from "module-name";':
    {
      specifier: "module-name",
      namedImports: {
        member1: "member1",
        member2: "alias2",
        member3: "alias3",
      },
    },
  'import { memberFormattedWithPrettier, } from "module-name";': {
    specifier: "module-name",
    namedImports: {
      memberFormattedWithPrettier: "memberFormattedWithPrettier",
    },
  },
  'import { member1, /* member0point5, */ member2 as alias2, member3 as alias3 } from "module-name";':
    {
      specifier: "module-name",
      namedImports: {
        member1: "member1",
        member2: "alias2",
        member3: "alias3",
      },
    },
  'import defaultMember, { member, /* test */ member } from "module-name";': {
    specifier: "module-name",
    defaultImport: "defaultMember",
    namedImports: { member: "member" },
  },
  'import defaultMember, * as name from "module-name";': {
    specifier: "module-name",
    defaultImport: "defaultMember",
    namespacedImport: "name",
  },
  'import "module-name";': {
    specifier: "module-name",
  },
  'import { thing } from "module-name";import { other } from "other-module"': [
    {
      specifier: "module-name",
      namedImports: { thing: "thing" },
    },
    {
      specifier: "other-module",
      namedImports: { other: "other" },
    },
  ],
  // Edge cases
  '"import"===node.object.meta.name&&"': [],
  'import { SpecialÜ } from "#components"': [
    {
      namedImports: { SpecialÜ: "SpecialÜ" },
      specifier: "#components",
    },
  ],
  'import type { foo } from "bar"': [
    {
      type: "static",
      defaultImport: "type",
      namedImports: { foo: "foo" },
      specifier: "bar",
    },
  ],
  "function a(){}import baz, { x, y as z } from 'baz'": [
    {
      defaultImport: "baz",
      namedImports: { x: "x", y: "z" },
      specifier: "baz",
    },
  ],
};

staticTests[
  `
Object.freeze(['node', 'import'])
const a = 123

const b = new Set(['node', 'import'])
const c = ['.mjs', '.cjs', '.js', '.json']
`
] = [];

staticTests[
  `import {
  member1,
  // @hello.123
  member2
} from "module-name";`
] = {
  specifier: "module-name",
  namedImports: { member1: "member1", member2: "member2" },
};

staticTests[
  `import {
  member1,

  member2
} from "module-name";`
] = {
  specifier: "module-name",
  namedImports: { member1: "member1", member2: "member2" },
};

staticTests[
  `import {
  Component
} from '@angular2/core';`
] = {
  specifier: "@angular2/core",
  type: "static",
  namedImports: { Component: "Component" },
};

staticTests['import { foo, type Foo } from "foo"'] = {
  specifier: "foo",
  namedImports: { foo: "foo" },
};

staticTests[
  `
  // import { foo } from "foo"
  import { too } from "too"

  /**
   * import { zoo } from "zoo"
   */

  const start = '/*'
  import { ioo } from "ioo"
  const end = '*/'
`
] = [
  {
    specifier: "too",
    type: "static",
    namedImports: { too: "too" },
  },
  {
    specifier: "ioo",
    type: "static",
    namedImports: { ioo: "ioo" },
  },
];

// Issue #225: strings containing " import" (backticks, single/double quotes)
staticTests[
  String.raw`
// Examples of strings (backticks and single quote)
const a = ` +
    '`// Empty comment\n import Nodes from "\\$\\{v\\}";`' +
    `
const b = '// Empty comment
 import myString from "module-string";'

// Code from "highlight.js" qml language
var main = {
  keyword: ' import',
  dn: '',
};
`
] = [];

staticTests[
  String.raw`
const a = "\n import doubleQuote from 'double-module';"
const b = '\n import escapedSingle from "single-module";'
const c = "\\n import escapedDouble from 'double-escaped';"
const d = ` +
    '`// Empty comment\\n import templateImport from "template-module";`' +
    `
`
] = [];

staticTests[
  `
const a = "\n import doubleQuoteLiteral from 'double-module';"
const b = '\n import singleQuoteLiteral from "single-module";'
const c = \`// Empty comment\n import templateLiteral from "template-module";\`
`
] = [];

// String containing " import" right before a real import (must not swallow real import)
staticTests[
  `
const a = " import";
import real from "real";
`
] = {
  specifier: "real",
  type: "static",
  defaultImport: "real",
};

staticTests[
  `
const a = " import foo from ";
import bar from "bar";
`
] = {
  specifier: "bar",
  type: "static",
  defaultImport: "bar",
};

// Escaped quotes and escaped backslashes before real imports
staticTests[
  `
const a = "hello \\" import fake1 from 'fake1'; \\\\";
const b = 'hello \\' import fake2 from "fake2"; \\\\';
const c = \`hello \\\` import fake3 from "fake3"; \\\\\`;
import real from "real";
`
] = {
  specifier: "real",
  type: "static",
  defaultImport: "real",
};

// Nested template literal with interpolations and strings containing import
staticTests[
  `
const a = \`prefix \${(() => { const s = " import fake1 from 'fake1'; }"; return s; })()} import fake2 from "fake2"; \${\`inner import fake3 from "fake3";\`}\`;
import real from "real";
`
] = {
  specifier: "real",
  type: "static",
  defaultImport: "real",
};

// JSX syntax (triggers fallback when acorn fails)
staticTests[
  `
// it's a comment with an apostrophe
const el = <div>hello</div>;
const a = ' import singleFake from "single-fake"; \\' \\\\';
const b = " import doubleFake from 'double-fake'; \\" \\\\";
const c = \`
 import templateFake from "template-fake";
 \${(() => { const s = " import nestedFake from 'nested-fake'; }"; return \`\${s} import innerFake from "inner-fake";\`; })()}
 import afterInterpFake from "after-interp-fake";
\`;
/* block comment with 'quote' and import blockFake from "block-fake"; */
const start = '/*';
import { ioo } from "ioo";
const end = '*/';
`
] = {
  specifier: "ioo",
  type: "static",
  namedImports: { ioo: "ioo" },
};

// TypeScript decorator syntax (triggers fallback when acorn fails)
staticTests[
  `
import real from "real";
@dec
class Example {
  snippet = \`
 import fake1 from "fake1";
\`;
  single = ' import fake2 from "fake2";';
  double = " import fake3 from 'fake3';";
}
`
] = {
  specifier: "real",
  type: "static",
  defaultImport: "real",
};

// Regex literals containing import or quotes (preserves acorn primary path)
staticTests[
  `
const r = / import fake from "fake"/;
const q = /'/;
import real from "real";
`
] = {
  specifier: "real",
  type: "static",
  defaultImport: "real",
};

// import.meta immediately followed by a static import without semicolon
staticTests[
  `
const a = import.meta
import real from "real";
`
] = {
  specifier: "real",
  type: "static",
  defaultImport: "real",
};

// Fallback mode: Unicode identifiers starting with "import" must not match
staticTests[
  `
@dec
class C {}
importé from "b";
import real from "real";
`
] = {
  specifier: "real",
  type: "static",
  defaultImport: "real",
};

// Fallback mode: Unicode line terminators (\u2028 / \u2029) end line comments
staticTests['@dec\n// comment\u2028import real from "real";'] = {
  specifier: "real",
  type: "static",
  defaultImport: "real",
};

staticTests['@dec\n// comment\u2029import real from "real";'] = {
  specifier: "real",
  type: "static",
  defaultImport: "real",
};

// -- Dynamic import --
const dynamicTests = {
  'const { test, /* here */, another, } = await import ( "module-name" );': {
    expression: '"module-name"',
  },
  'var promise = import ( "module-name" );': {
    expression: '"module-name"',
  },
  'import ( "module-name" );': {
    expression: '"module-name"',
  },
  'import(foo("123"))': {
    expression: 'foo("123")',
  },
  'import("abc").then(r => r.default)': {
    expression: '"abc"',
  },
  '// import("abc").then(r => r.default)': [],
  '/* import("abc").then(r => r.default) */': [],
} as const;

const TypeTests = {
  'import { type Foo, Bar } from "module-name";': {
    specifier: "module-name",
    namedImports: {
      Foo: "Foo",
    },
    type: "static",
  },
  'import { member,/* hello */  type Foo as Baz, Bar } from "module-name";': {
    specifier: "module-name",
    namedImports: {
      Foo: "Baz",
    },
    type: "static",
  },
  'import type { Foo, Bar } from "module-name";': {
    specifier: "module-name",
    namedImports: {
      Foo: "Foo",
      Bar: "Bar",
    },
    type: "type",
  },
  'import type Foo from "module-name";': {
    specifier: "module-name",
    defaultImport: "Foo",
    type: "type",
  },
  'import type { Foo as Baz, Bar } from "module-name";': {
    specifier: "module-name",
    namedImports: {
      Foo: "Baz",
      Bar: "Bar",
    },
    type: "type",
  },
  'import { type member } from "  module-name";': {
    specifier: "module-name",
    namedImports: { member: "member" },
    type: "static",
  },
  'import { type member, type Foo as Bar } from "  module-name";': {
    specifier: "module-name",
    namedImports: {
      member: "member",
      Foo: "Bar",
    },
    type: "static",
  },
};

describe("findStaticImports", () => {
  for (const [input, _results] of Object.entries(staticTests)) {
    it(input.replace(/\n/g, String.raw`\n`), () => {
      const matches = findStaticImports(input);
      const expected = Array.isArray(_results) ? _results : [_results];
      expect(matches.length).toEqual(expected.length);
      for (const [index, test] of expected.entries()) {
        const match = matches[index];
        expect(match.type).to.equal("static");

        expect(match.specifier).to.equal(test.specifier);

        const parsed = parseStaticImport(match);
        if (test.defaultImport) {
          expect(parsed.defaultImport).to.equals(test.defaultImport);
        }
        if (test.namedImports) {
          expect(parsed.namedImports).to.eql(test.namedImports);
        }
        if (test.namespacedImport) {
          expect(parsed.namespacedImport).to.eql(test.namespacedImport);
        }
      }
    });
  }
});

describe("findDynamicImports", () => {
  for (const [input, test] of Object.entries(dynamicTests)) {
    it(input.replace(/\n/g, String.raw`\n`), () => {
      const matches = findDynamicImports(input);
      expect(matches.length).to.equal(Array.isArray(test) ? test.length : 1);
      const match = matches[0];
      if (match) {
        expect(match.type).to.equal("dynamic");
        expect(match.expression.trim()).to.equal((test as any).expression);
      }
    });
  }
});

describe("findTypeImports", () => {
  for (const [input, _results] of Object.entries(TypeTests)) {
    it(input.replace(/\n/g, String.raw`\n`), () => {
      const matches = findTypeImports(input);
      const results = Array.isArray(_results) ? _results : [_results];
      expect(matches.length).toEqual(results.length);
      for (const [index, test] of results.entries()) {
        const match = matches[index];
        expect(match.specifier).to.equal(test.specifier);

        const parsed = parseTypeImport(match);
        if (test.type) {
          expect(parsed.type).to.equals(test.type);
        }
        if (test.defaultImport) {
          expect(parsed.defaultImport).to.equals(test.defaultImport);
        }
        if (test.namedImports) {
          expect(parsed.namedImports).to.eql(test.namedImports);
        }
        if (test.namespacedImport) {
          expect(parsed.namespacedImport).to.eql(test.namespacedImport);
        }
      }
    });
  }
});
