import { promises as fsp } from "node:fs";
import { Parser, tokTypes, type Node, type TokenType } from "acorn";
import { extname } from "pathe";
import { readPackageJSON } from "pkg-types";
import { ResolveOptions, resolvePath } from "./resolve";
import { isNodeBuiltin, getProtocol } from "./utils";

const ESM_RE =
  /(?:[\s;]|^)(?:import[\s\w*,{}]*from|import\s*["'*{]|export\b\s*(?:[*{]|default|class|type|function|const|var|let|async function)|import\.meta\b)/m;

const CJS_RE =
  /(?:[\s;]|^)(?:module\.exports\b|exports\.\w|require\s*\(|global\.\w)/m;

const COMMENT_RE = /\/\*.+?\*\/|\/\/.*(?=[nr])/g;

const BUILTIN_EXTENSIONS = new Set([".mjs", ".cjs", ".node", ".wasm"]);

/**
 * Options for detecting syntax within a code string.
 */
export type DetectSyntaxOptions = {
  /**
   * Indicates whether comments should be stripped from the code before syntax checking.
   * @default false
   */
  stripComments?: boolean;
};

// Acorn does not include its parser extension hooks in the public types.
type TokenContext = { token: string };
declare class _ContextParser extends Parser {
  static acorn: { tokContexts: { f_expr: TokenContext } };
  type: TokenType;
  value: unknown;
  context: TokenContext[];
  exprAllowed: boolean;
  canInsertSemicolon(): boolean;
  braceIsBlock(previous: TokenType): boolean;
  updateContext(previous: TokenType): void;
  overrideContext(context: TokenContext): void;
  parseExprAtom(...args: unknown[]): Node;
  parseAwait(forInit: unknown): Node;
  parseYield(forInit: unknown): Node;
}

const foundComment = new Error("Found ESM in a comment");

class ModuleSyntax extends Error {
  constructor(readonly start: number) {
    super();
  }
}

class SyntaxParser extends (Parser as typeof _ContextParser) {
  private afterForAwait = false;

  // Acorn dispatches these only in declaration or import.meta position,
  // never for class fields, property names or dynamic imports. Stop before
  // parsing the declaration so incomplete and TypeScript forms still work.
  parseImport(node: Node): never {
    throw new ModuleSyntax(node.start);
  }

  parseExport(node: Node): never {
    throw new ModuleSyntax(node.start);
  }

  parseImportMeta(node: Node): never {
    throw new ModuleSyntax(node.start);
  }

  // Let Acorn decide when these are operators. Their operands can start
  // with a regexp, even /=.../ which cannot be reinterpreted as a slash.
  parseAwait(forInit: unknown) {
    this.exprAllowed = true;
    return super.parseAwait(forInit);
  }

  parseYield(forInit: unknown) {
    this.exprAllowed = true;
    return super.parseYield(forInit);
  }

  parseExprAtom(...args: unknown[]) {
    // Acorn can mistake a function or class expression for a declaration
    // after await, yield or a conditional colon, then read division as a regexp.
    if (this.type === tokTypes._function || this.type === tokTypes._class) {
      this.overrideContext(SyntaxParser.acorn.tokContexts.f_expr);
    }
    return super.parseExprAtom(...args);
  }

  overrideContext(context: TokenContext) {
    // For anonymous async function expressions Acorn has already pushed
    // the parameter list. Correct the function context below it so a slash
    // after the body is division.
    if (context.token === "function" && this.type === tokTypes.parenL) {
      this.context[this.context.length - 2] = context;
    } else {
      super.overrideContext(context);
    }
  }

  updateContext(previous: TokenType) {
    // Give for await (...) the same statement parentheses as for (...).
    // Acorn then handles nested expressions and a regexp starting the body.
    const statement = this.afterForAwait && this.type === tokTypes.parenL;
    this.afterForAwait =
      previous === tokTypes._for &&
      this.type === tokTypes.name &&
      this.value === "await";
    super.updateContext(statement ? tokTypes._for : previous);
  }
}

class RecoveryTokenizer extends SyntaxParser {
  private afterOperand = false;
  private asyncHead?: "modifier" | "params" | "method";
  private functions: ("async" | "sync" | "params" | "method" | undefined)[] =
    [];
  private asyncArrow = -1;
  private declaration = false;

  braceIsBlock(previous: TokenType) {
    // Unlike an object literal, a named TypeScript declaration ends a
    // statement. A generic interface can also end its header with >.
    return (
      (previous === tokTypes.name && !this.exprAllowed) ||
      (this.declaration && previous === tokTypes.relational) ||
      super.braceIsBlock(previous)
    );
  }

  // Match parameter lists and bodies using Acorn's context depth. Truncation
  // drops markers as Acorn closes nested scopes, including template holes.
  private updateFunctions(previous: TokenType, name: boolean) {
    const depth = this.context.length - 1;
    const head = this.asyncHead;
    const closed = this.functions[depth + 1];
    this.functions.length = depth + 1;
    this.asyncHead = undefined;

    if (this.type === tokTypes._function && previous !== tokTypes.dot) {
      this.functions[depth] =
        head && !this.canInsertSemicolon() ? "async" : "sync";
    } else if (
      this.type === tokTypes.parenL &&
      head &&
      !this.canInsertSemicolon()
    ) {
      this.functions[depth] = head === "modifier" ? "params" : head;
    } else if (
      this.type === tokTypes.parenR &&
      (closed === "params" || closed === "method")
    ) {
      this.asyncHead = closed;
    } else if (this.type === tokTypes.arrow) {
      this.asyncArrow = head && head !== "modifier" ? depth : -1;
    } else if (
      this.type === tokTypes.braceL &&
      (previous === tokTypes.arrow ||
        head === "method" ||
        (previous === tokTypes.parenR && head === "params"))
    ) {
      this.functions[depth] =
        head === "method" || this.asyncArrow === depth - 1 ? "async" : "sync";
      this.asyncArrow = -1;
    } else if (this.type === tokTypes.colon && previous === tokTypes.parenR) {
      // Acorn pops a function at a TypeScript return type annotation.
      this.asyncHead = closed === "async" ? "method" : head;
    } else if (
      name &&
      head &&
      previous === tokTypes.name &&
      !this.canInsertSemicolon()
    ) {
      this.asyncHead = "method";
    } else if (name && this.value === "async") {
      this.asyncHead = "modifier";
    } else if (
      head &&
      head !== "modifier" &&
      (name ||
        this.type === tokTypes.relational ||
        this.type === tokTypes._void)
    ) {
      this.asyncHead = head;
    }

    if (
      depth < this.asyncArrow ||
      (depth === this.asyncArrow &&
        (this.type === tokTypes.semi ||
          this.type === tokTypes.comma ||
          (this.afterOperand &&
            (name || this.type.keyword) &&
            this.canInsertSemicolon())))
    ) {
      this.asyncArrow = -1;
    }
    if (name && this.value === "await") {
      // A nested ordinary function can still use await as an identifier.
      this.exprAllowed =
        Math.max(this.asyncArrow, this.functions.lastIndexOf("async")) >
        this.functions.lastIndexOf("sync");
    }
  }

  updateContext(previous: TokenType) {
    // A TypeScript non-null assertion preserves the operand's context.
    // A line break instead starts a new expression with a prefix !.
    if (
      this.afterOperand &&
      this.type === tokTypes.prefix &&
      this.value === "!" &&
      !this.canInsertSemicolon()
    ) {
      return;
    }
    // Reuse Acorn's dot context for keyword properties in optional chains.
    const prev = previous === tokTypes.questionDot ? tokTypes.dot : previous;
    super.updateContext(prev);
    const name = this.type === tokTypes.name && prev !== tokTypes.dot;
    this.declaration =
      (name && this.value === "interface") ||
      (this.declaration &&
        (this.type !== tokTypes.braceL || prev === tokTypes._extends) &&
        this.type !== tokTypes.semi);
    this.updateFunctions(prev, name);
    const operator = name && (this.value === "await" || this.value === "yield");
    this.afterOperand = !this.exprAllowed && !operator;
  }
}

/**
 * Determines if a given code string contains ECMAScript module syntax.
 *
 * @param {string} code - The source code to analyse.
 * @param {DetectSyntaxOptions} opts - See {@link DetectSyntaxOptions}.
 * @returns {boolean} `true` if the code contains ESM syntax, otherwise `false`.
 */
export function hasESMSyntax(
  code: string,
  opts: DetectSyntaxOptions = {},
): boolean {
  if (!/\b(?:import|export)\b/.test(code)) {
    return false;
  }

  // Tokenization alone cannot distinguish class fields from declarations
  // or reliably tell division from a regexp. Try module grammar first so
  // legacy script comments do not hide module syntax.
  for (const sourceType of ["module", "commonjs"] as const) {
    try {
      SyntaxParser.parse(code, {
        ecmaVersion: "latest",
        sourceType,
        onComment(_block, text) {
          if (!opts.stripComments && ESM_RE.test(text)) throw foundComment;
        },
      });
      return false;
    } catch (error) {
      if (error === foundComment) return true;
      if (error instanceof ModuleSyntax) {
        return scanESMTokens(code.slice(error.start), opts);
      }
      if (!(error instanceof SyntaxError)) break;
    }
  }

  // Keep token-based recovery for TypeScript, decorators and incomplete input.
  return scanESMTokens(code, opts);
}

function scanESMTokens(code: string, opts: DetectSyntaxOptions) {
  let commentMatch = false;
  let sourceType: "module" | "script" = "module";

  function createTokens() {
    return RecoveryTokenizer.tokenizer(code, {
      ecmaVersion: "latest",
      sourceType,
      allowHashBang: true,
      allowAwaitOutsideFunction: true,
      allowImportExportEverywhere: true,
      onComment(_block, text) {
        if (!opts.stripComments) {
          commentMatch ||= ESM_RE.test(text);
        }
      },
    });
  }

  let tokens = createTokens();
  function scan() {
    let previousLabel: string | undefined;
    for (const token of tokens) {
      if (commentMatch) {
        return true;
      }
      const label = token.type.label;
      const memberAccess = previousLabel === "." || previousLabel === "?.";
      previousLabel = label;
      if (memberAccess) {
        continue;
      }
      if (label === "import") {
        let next = tokens.getToken();
        if (["string", "*", "{"].includes(next.type.label)) {
          return true;
        }
        if (next.type.label === ".") {
          const property = tokens.getToken();
          if (code.slice(property.start, property.end) === "meta") return true;
        }
        while (["name", "*", ",", "{", "}"].includes(next.type.label)) {
          if (code.slice(next.start, next.end) === "from") {
            return true;
          }
          const afterComma = next.type.label === ",";
          next = tokens.getToken();
          // A combined import opens a named clause after the comma. Its
          // specifiers can include keywords or strings.
          if (afterComma && next.type.label === "{") return true;
        }
      } else if (label === "export") {
        const next = tokens.getToken();
        if (
          ["*", "{", "default", "class", "function", "const", "var"].includes(
            next.type.label,
          ) ||
          (next.type.label === "name" &&
            ["let", "type"].includes(code.slice(next.start, next.end))) ||
          (code.slice(next.start, next.end) === "async" &&
            tokens.getToken().type.label === "function")
        ) {
          return true;
        }
      }
    }
    return commentMatch;
  }

  while (code) {
    try {
      return scan();
    } catch (error) {
      if (commentMatch || !(error instanceof SyntaxError)) {
        return commentMatch;
      }
      const { pos, raisedAt } = error as { pos?: number; raisedAt?: number };
      if (pos === undefined) {
        return false;
      }
      if (code.startsWith("/*", pos)) {
        // Acorn stopped at the start of an unterminated block comment.
        return !opts.stripComments && ESM_RE.test(code.slice(pos + 2));
      }
      if (code[pos] === "@" && "pos" in tokens && tokens.pos === pos) {
        // Skip the decorator marker without losing Acorn's template context.
        tokens.pos = pos + 1;
        continue;
      }
      if (sourceType === "module") {
        // Retry before skipping any input. CommonJS strings allow legacy escapes.
        sourceType = "script";
      } else {
        // Advance past malformed input even if Acorn stopped at the first character.
        code = code.slice(Math.max(pos + 1, raisedAt ?? 0));
        sourceType = "module";
      }
      tokens = createTokens();
    }
  }
  return false;
}

/**
 * Determines if a given string of code contains CommonJS syntax.
 *
 * @param {string} code - The source code to analyse.
 * @param {DetectSyntaxOptions} opts - See {@link DetectSyntaxOptions}.
 * @returns {boolean} `true` if the code contains CommonJS syntax, `false` otherwise.
 */
export function hasCJSSyntax(
  code: string,
  opts: DetectSyntaxOptions = {},
): boolean {
  if (opts.stripComments) {
    code = code.replace(COMMENT_RE, "");
  }
  return CJS_RE.test(code);
}

/**
 * Analyses the supplied code to determine if it contains ECMAScript module syntax, CommonJS syntax, or both.
 *
 * @param {string} code - The source code to analyse.
 * @param {DetectSyntaxOptions} opts - See {@link DetectSyntaxOptions}.
 * @returns {object} An object indicating the presence of ESM syntax (`hasESM`), CJS syntax (`hasCJS`) and whether both syntaxes are present (`isMixed`).
 */
export function detectSyntax(code: string, opts: DetectSyntaxOptions = {}) {
  const hasESM = hasESMSyntax(code, opts);
  const hasCJS = hasCJSSyntax(code, opts);

  return {
    hasESM,
    hasCJS,
    isMixed: hasESM && hasCJS,
  };
}

export interface ValidNodeImportOptions extends ResolveOptions {
  /**
   * The contents of the import, which may be analyzed to see if it contains
   * CJS or ESM syntax as a last step in checking whether it is a valid import.
   */
  code?: string;
  /**
   * Protocols that are allowed as valid node imports.
   *
   * @default ['node', 'file', 'data']
   *
   */
  allowedProtocols?: Array<string>;
  /**
   * Whether to strip comments from the code before checking for ESM syntax.
   *
   * @default false
   */
  stripComments?: boolean;
}

const validNodeImportDefaults: ValidNodeImportOptions = {
  allowedProtocols: ["node", "file", "data"],
};

/**
 * Validates whether a given identifier represents a valid node import, based on its protocol, file extension, and optionally its contents.
 *
 * @param {string} id - The identifier or URL of the import to validate.
 * @param {ValidNodeImportOptions} _options - Options for resolving and validating the import. See {@link ValidNodeImportOptions}.
 * @returns {Promise<boolean>} A promise that resolves to `true` if the import is valid, otherwise `false`.
 */
export async function isValidNodeImport(
  id: string,
  _options: ValidNodeImportOptions = {},
): Promise<boolean> {
  if (isNodeBuiltin(id)) {
    return true;
  }

  const options = { ...validNodeImportDefaults, ..._options };

  const proto = getProtocol(id);
  if (proto && !options.allowedProtocols?.includes(proto)) {
    return false;
  }

  // node is already validated by isNodeBuiltin and file will be normalized by resolvePath
  if (proto === "data") {
    return true;
  }

  const resolvedPath = await resolvePath(id, options);
  const extension = extname(resolvedPath);

  if (BUILTIN_EXTENSIONS.has(extension)) {
    return true;
  }

  if (extension !== ".js") {
    return false;
  }

  const package_ = await readPackageJSON(resolvedPath).catch(() => {});
  // @ts-ignore
  if (package_?.type === "module") {
    return true;
  }

  if (/\.(?:\w+-)?esm?(?:-\w+)?\.js$|\/esm?\//.test(resolvedPath)) {
    return false;
  }

  const code =
    options.code ||
    (await fsp.readFile(resolvedPath, "utf8").catch(() => {})) ||
    "";

  return !hasESMSyntax(code, { stripComments: options.stripComments });
}
