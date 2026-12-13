import type { Route, WarningRecord } from "@psq/schema";
import { Warnings } from "../warnings.js";
import { lex, type Token } from "./lex.js";
import { plainString, toPath, type RouteReadResult } from "./routes.js";
import type { FileParse, MethodDecl, TypeDecl } from "./structure.js";

/**
 * ASP.NET Core minimal-API route reader (`MapGet`, `MapPost`, `MapPut`,
 * `MapDelete`, `MapPatch`, `MapMethods`), run over the lexed C# token stream.
 *
 * Standing rule: a missing route costs one question; a guessed route costs the
 * premise. Every registration whose receiver, group prefix, template, verb
 * array or enclosing scope cannot be decided deterministically emits a
 * `route-minimal-api` (or `route-template-not-literal`) warning and no route.
 *
 * Stated limit: a registration inside `if (env.IsDevelopment())` or any other
 * conditional branch is recorded unconditionally.
 */

export interface MinimalRouteInput {
  file: string;
  src: string;
  parse: FileParse;
}

const MAP_VERBS: Record<string, string> = {
  MapGet: "GET",
  MapPost: "POST",
  MapPut: "PUT",
  MapDelete: "DELETE",
  MapPatch: "PATCH",
};

const ALL_MAP_CALLS = new Set([...Object.keys(MAP_VERBS), "MapMethods"]);
const TYPE_KEYWORDS = new Set(["class", "record", "struct", "interface", "enum"]);
const BUILDER_METHODS = new Set(["CreateBuilder", "CreateSlimBuilder", "CreateEmptyBuilder"]);
const CONTROL_KEYWORDS = new Set([
  "if", "for", "foreach", "while", "switch", "catch", "using", "lock", "fixed",
  "when", "sizeof", "typeof", "nameof", "default", "checked", "unchecked",
  "new", "await", "return", "throw", "yield", "else", "do", "try", "finally",
  "break", "continue", "goto", "case", "var",
]);
const ASSIGN_OPS = new Set(["=", "+=", "-=", "*=", "/=", "%=", "&=", "|=", "^=", "<<=", ">>=", "??="]);
const NON_TYPE_BEFORE_IDENT = new Set([
  "return", "throw", "await", "yield", "new", "typeof", "sizeof", "nameof",
  "default", "case", "goto", "break", "continue", "else", "do", "try", "in",
  "is", "as", "ref", "out", "params", "namespace", "using",
]);
const LOCAL_FN_MODIFIERS = new Set(["static", "async", "unsafe", "extern"]);
const PARAM_MODIFIERS = new Set(["this", "ref", "in", "out", "params", "readonly", "scoped"]);

interface Range {
  start: number;
  end: number;
}

interface TypeExtent {
  name: string;
  line: number;
  start: number;
  bodyStart: number;
  bodyEnd: number;
  end: number;
  nested: TypeExtent[];
}

interface ExcludedRange {
  start: number;
  end: number;
  reason: string;
}

interface ScopeInfo {
  kind: "top-level" | "method";
  file: string;
  toks: Token[];
  /** Token index range belonging to this scope (inclusive). */
  start: number;
  end: number;
  /** Type extents to skip when this is the top-level scope. */
  skipRanges: Range[];
  /** Local-function and lambda bodies inside this scope. */
  excluded: ExcludedRange[];
  /** Total bindings per identifier across this scope (including lambdas/local fns). */
  bindingCount: Map<string, number>;
  /** Scope-level local initializers (outside lambdas and local functions). */
  locals: Map<string, Token[]>;
  /** Enclosing type & method when `kind === "method"`. */
  type: TypeDecl | null;
  method: MethodDecl | null;
  /** First parameter name if `method` is `static` and declared with `this`. */
  extensionParamName: string | null;
}

interface FileModel {
  file: string;
  toks: Token[];
  parse: FileParse;
  typeExtents: TypeExtent[];
  topLevel: ScopeInfo;
  methods: ScopeInfo[];
}

type ResolveResult =
  | { ok: true; prefix: string; source: "declared" | "inferred" }
  | { ok: false; reason: string };

function cmp(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function matchForward(toks: Token[], open: number, limit = toks.length): number {
  const openText = toks[open]?.text;
  const closeText = openText === "(" ? ")" : openText === "{" ? "}" : openText === "[" ? "]" : openText === "<" ? ">" : null;
  if (!closeText) return -1;
  let depth = 0;
  for (let i = open; i < limit; i++) {
    const t = toks[i]!.text;
    if (t === openText) depth++;
    else if (t === closeText) {
      depth--;
      if (depth <= 0) return i;
    } else if (openText === "<" && t === ">>") {
      depth -= 2;
      if (depth <= 0) return i;
    }
  }
  return -1;
}

function matchBackward(toks: Token[], close: number, minIdx = 0): number {
  const closeText = toks[close]?.text;
  const openText =
    closeText === ")"
      ? "("
      : closeText === "}"
        ? "{"
        : closeText === "]"
          ? "["
          : closeText === ">" || closeText === ">>"
            ? "<"
            : null;
  if (!openText) return -1;
  let depth = 0;
  for (let i = close; i >= minIdx; i--) {
    const t = toks[i]!.text;
    if (openText === "<" && t === ">>") depth += 2;
    else if (t === closeText || (openText === "<" && t === ">")) depth++;
    else if (t === openText) {
      depth--;
      if (depth <= 0) return i;
    }
  }
  return -1;
}

function inRanges(idx: number, ranges: readonly Range[]): boolean {
  for (const r of ranges) {
    if (idx >= r.start && idx <= r.end) return true;
  }
  return false;
}

function excludedReason(idx: number, excluded: readonly ExcludedRange[]): string | null {
  for (const r of excluded) {
    if (idx >= r.start && idx <= r.end) return r.reason;
  }
  return null;
}

function isIdentLike(tok: Token | undefined): boolean {
  return tok !== undefined && (tok.kind === "ident" || tok.text === "get" || tok.text === "set" || tok.text === "init" || tok.text === "record" || tok.text === "where" || tok.text === "partial" || tok.text === "required" || tok.text === "global");
}

function isWordTok(tok: Token | undefined): boolean {
  return tok !== undefined && (tok.kind === "ident" || tok.kind === "keyword");
}

/**
 * Join a group prefix and a route template according to ASP.NET Core's
 * `RoutePatternFactory.Combine` semantics: a leading `/` on `segment` does NOT
 * discard `prefix`; boundary slashes are collapsed; a `~` template under a
 * non-empty prefix is undecided (`null`).
 */
export function joinMinimalPrefix(prefix: string, segment: string): string | null {
  const cleanPrefix = prefix.replace(/\/+$/, "");
  if (cleanPrefix !== "" && segment.startsWith("~")) return null;
  if (cleanPrefix === "") return segment;
  const cleanSeg = segment.replace(/^\/+/, "");
  if (cleanSeg === "") return cleanPrefix;
  return `${cleanPrefix}/${cleanSeg}`;
}

/** Skip a type expression starting at `i`, returning the next index or `-1`. */
function skipTypeExpr(toks: Token[], i: number, limit: number): number {
  if (i >= limit) return -1;
  let cur = i;
  // Tuple type `(int a, string b)`
  if (toks[cur]!.text === "(") {
    const close = matchForward(toks, cur, limit);
    if (close === -1) return -1;
    cur = close + 1;
  } else {
    const first = toks[cur]!;
    if (!isWordTok(first)) return -1;
    if (NON_TYPE_BEFORE_IDENT.has(first.text)) return -1;
    if (first.kind === "keyword" && CONTROL_KEYWORDS.has(first.text)) return -1;
    cur++;
    if (cur < limit && toks[cur]!.text === "::" && cur + 1 < limit && isWordTok(toks[cur + 1])) {
      cur += 2;
    }
    while (cur < limit) {
      if (toks[cur]!.text === "<") {
        const close = matchForward(toks, cur, limit);
        if (close === -1) return -1;
        cur = close + 1;
      } else if (toks[cur]!.text === "." && cur + 1 < limit && isWordTok(toks[cur + 1])) {
        cur += 2;
      } else {
        break;
      }
    }
  }
  while (cur < limit) {
    if (toks[cur]!.text === "?") {
      cur++;
    } else if (toks[cur]!.text === "[") {
      let j = cur + 1;
      while (j < limit && toks[j]!.text === ",") j++;
      if (j < limit && toks[j]!.text === "]") cur = j + 1;
      else break;
    } else {
      break;
    }
  }
  return cur;
}

/** Find type extents within `[start, end)` by matching braces from type keywords. */
function findTypeExtents(toks: Token[], start: number, end: number): TypeExtent[] {
  const out: TypeExtent[] = [];
  let i = start;
  let parenDepth = 0;
  let bracketDepth = 0;

  while (i < end) {
    const t = toks[i]!;
    if (t.text === "(") { parenDepth++; i++; continue; }
    if (t.text === ")") { parenDepth = Math.max(0, parenDepth - 1); i++; continue; }
    if (t.text === "[") { bracketDepth++; i++; continue; }
    if (t.text === "]") { bracketDepth = Math.max(0, bracketDepth - 1); i++; continue; }

    if (parenDepth === 0 && bracketDepth === 0 && TYPE_KEYWORDS.has(t.text)) {
      const prev = i > start ? toks[i - 1]!.text : "";
      if (prev === ":" || prev === "," || prev === "." || prev === "::" || prev === "new" || prev === "is" || prev === "as" || prev === "where") {
        i++;
        continue;
      }
      let kwEnd = i;
      if (t.text === "record" && i + 1 < end && (toks[i + 1]!.text === "class" || toks[i + 1]!.text === "struct")) {
        kwEnd = i + 1;
      }
      const nameTok = toks[kwEnd + 1];
      if (!nameTok || nameTok.kind !== "ident") {
        i++;
        continue;
      }

      // Walk forward across type params, primary ctor, bases, where clauses to `{` or `;`.
      let j = kwEnd + 2;
      let bodyOpen = -1;
      let semi = -1;
      while (j < end) {
        const cur = toks[j]!.text;
        if (cur === "(" || cur === "[" || cur === "<") {
          const close = matchForward(toks, j, end);
          if (close === -1) break;
          j = close + 1;
          continue;
        }
        if (cur === "{") { bodyOpen = j; break; }
        if (cur === ";") { semi = j; break; }
        j++;
      }

      if (bodyOpen !== -1) {
        const bodyClose = matchForward(toks, bodyOpen, end);
        if (bodyClose !== -1) {
          const nested = findTypeExtents(toks, bodyOpen + 1, bodyClose);
          out.push({
            name: nameTok.text,
            line: nameTok.line,
            start: i,
            bodyStart: bodyOpen + 1,
            bodyEnd: bodyClose - 1,
            end: bodyClose,
            nested,
          });
          i = bodyClose + 1;
          continue;
        }
      } else if (semi !== -1) {
        out.push({
          name: nameTok.text,
          line: nameTok.line,
          start: i,
          bodyStart: semi,
          bodyEnd: semi - 1,
          end: semi,
          nested: [],
        });
        i = semi + 1;
        continue;
      }
    }
    i++;
  }
  return out;
}

/** Check whether the first parameter in `(open..close)` has a `this` modifier. */
function firstParamHasThis(toks: Token[], open: number, close: number): boolean {
  let i = open + 1;
  while (i < close) {
    if (toks[i]!.text === "[") {
      const end = matchForward(toks, i, close);
      if (end === -1) return false;
      i = end + 1;
      continue;
    }
    if (toks[i]!.text === "this") return true;
    if (PARAM_MODIFIERS.has(toks[i]!.text)) {
      i++;
      continue;
    }
    break;
  }
  return false;
}

/** Extract parameter names and token indices from a parenthesized parameter list `(open..close)`. */
function extractParams(
  toks: Token[],
  open: number,
  close: number,
  requireTypes: boolean,
): Array<{ name: string; idx: number }> {
  const params: Array<{ name: string; idx: number }> = [];
  let segStart = open + 1;
  let depth = 0;
  let angleDepth = 0;

  const handleSegment = (s: number, e: number): void => {
    let i = s;
    // Skip attributes
    while (i < e && toks[i]!.text === "[") {
      const end = matchForward(toks, i, e);
      if (end === -1) return;
      i = end + 1;
    }
    // Trim default value `= ...`
    let end = e;
    let d = 0;
    let ad = 0;
    for (let k = i; k < e; k++) {
      const tx = toks[k]!.text;
      if (tx === "(" || tx === "[" || tx === "{") d++;
      else if (tx === ")" || tx === "]" || tx === "}") d = Math.max(0, d - 1);
      else if (tx === "<") ad++;
      else if (tx === ">") ad = Math.max(0, ad - 1);
      else if (tx === ">>") ad = Math.max(0, ad - 2);
      else if (tx === "=" && d === 0 && ad === 0) {
        end = k;
        break;
      }
    }
    if (i >= end) return;
    while (i < end && PARAM_MODIFIERS.has(toks[i]!.text)) i++;
    if (i >= end) return;
    if (requireTypes && end - i < 2) return;
    const lastIdx = end - 1;
    const last = toks[lastIdx]!;
    if (last.kind === "ident" && last.text !== "_") {
      params.push({ name: last.text, idx: lastIdx });
    }
  };

  for (let i = open + 1; i <= close; i++) {
    if (i === close) {
      handleSegment(segStart, i);
      break;
    }
    const tx = toks[i]!.text;
    if (tx === "(" || tx === "[" || tx === "{") depth++;
    else if (tx === ")" || tx === "]" || tx === "}") depth = Math.max(0, depth - 1);
    else if (tx === "<") angleDepth++;
    else if (tx === ">") angleDepth = Math.max(0, angleDepth - 1);
    else if (tx === ">>") angleDepth = Math.max(0, angleDepth - 2);
    else if (tx === "," && depth === 0 && angleDepth === 0) {
      handleSegment(segStart, i);
      segStart = i + 1;
    }
  }
  return params;
}

/** Scan to the matching `;` of an expression body starting after `=>`. */
function findExprBodySemi(toks: Token[], start: number, limit: number): number {
  let depth = 0;
  for (let i = start; i < limit; i++) {
    const tx = toks[i]!.text;
    if (tx === "(" || tx === "[" || tx === "{") depth++;
    else if (tx === ")" || tx === "]" || tx === "}") depth = Math.max(0, depth - 1);
    else if (tx === ";" && depth === 0) return i;
  }
  return -1;
}

/** Scan to the end of an expression lambda starting right after `=>`. */
function findLambdaExprEnd(toks: Token[], start: number, limit: number): number {
  let depth = 0;
  for (let i = start; i < limit; i++) {
    const tx = toks[i]!.text;
    if (tx === "(" || tx === "[" || tx === "{") depth++;
    else if (tx === ")" || tx === "]" || tx === "}") {
      if (depth === 0) return i - 1;
      depth--;
    } else if ((tx === "," || tx === ";") && depth === 0) {
      return i - 1;
    }
  }
  return limit - 1;
}

/** Find the body token range and extension-parameter flag for a `MethodDecl` inside its type body. */
function locateMethodBody(
  toks: Token[],
  typeExt: TypeExtent,
  method: MethodDecl,
): { bodyStart: number; bodyEnd: number; extensionParamName: string | null } | null {
  const nestedRanges: Range[] = typeExt.nested.map((n) => ({ start: n.start, end: n.end }));
  for (let i = typeExt.bodyStart; i <= typeExt.bodyEnd; i++) {
    if (inRanges(i, nestedRanges)) continue;
    const t = toks[i]!;
    if (t.text !== method.name || t.line !== method.line) continue;
    const prev = i > typeExt.bodyStart ? toks[i - 1]!.text : "";
    if (prev === "." || prev === "?." || prev === "::" || prev === "new") continue;

    let j = i + 1;
    if (j <= typeExt.bodyEnd && toks[j]!.text === "<") {
      const close = matchForward(toks, j, typeExt.bodyEnd + 1);
      if (close === -1) continue;
      j = close + 1;
    }
    if (j > typeExt.bodyEnd || toks[j]!.text !== "(") continue;
    const parenClose = matchForward(toks, j, typeExt.bodyEnd + 1);
    if (parenClose === -1) continue;

    let k = parenClose + 1;
    // Skip `where T : ...` constraints
    while (k <= typeExt.bodyEnd && toks[k]!.text !== "{" && toks[k]!.text !== "=>" && toks[k]!.text !== ";") {
      k++;
    }
    if (k > typeExt.bodyEnd || toks[k]!.text === ";") continue;

    const isStatic = method.modifiers.includes("static");
    const hasThis = isStatic && firstParamHasThis(toks, j, parenClose);
    const extensionParamName = hasThis ? (method.params[0]?.name ?? null) : null;

    if (toks[k]!.text === "{") {
      const closeBrace = matchForward(toks, k, typeExt.bodyEnd + 1);
      if (closeBrace === -1) continue;
      return { bodyStart: k + 1, bodyEnd: closeBrace - 1, extensionParamName };
    }
    if (toks[k]!.text === "=>") {
      const semi = findExprBodySemi(toks, k + 1, typeExt.bodyEnd + 1);
      if (semi === -1) continue;
      return { bodyStart: k + 1, bodyEnd: semi - 1, extensionParamName };
    }
  }
  return null;
}

/** Detect object/collection initializer brace pairs inside `[start, end]`. */
function findInitializerBraces(toks: Token[], start: number, end: number, skipRanges: readonly Range[]): Range[] {
  const ranges: Range[] = [];
  for (let i = start; i <= end; i++) {
    if (inRanges(i, skipRanges)) continue;
    if (toks[i]!.text !== "{") continue;
    const prevIdx = i - 1;
    if (prevIdx < start) continue;
    const prev = toks[prevIdx]!;
    let isInit = false;
    if (prev.text === "new" || prev.text === "with" || prev.text === "=") {
      isInit = true;
    } else if (prev.text === "]" || prev.text === ")") {
      // `new T(...) { ... }` or `new[] { ... }` or `new T[] { ... }`
      const open = matchBackward(toks, prevIdx, start);
      if (open !== -1) {
        let p = open - 1;
        while (p >= start && (isWordTok(toks[p]) || toks[p]!.text === "." || toks[p]!.text === ">" || toks[p]!.text === "<" || toks[p]!.text === "," || toks[p]!.text === "?" || toks[p]!.text === "[" || toks[p]!.text === "]")) {
          if (toks[p]!.text === "new") {
            isInit = true;
            break;
          }
          p--;
        }
      }
    } else if (isWordTok(prev) && !CONTROL_KEYWORDS.has(prev.text)) {
      // `new Foo { ... }`
      let p = prevIdx;
      while (p >= start && (isWordTok(toks[p]) || toks[p]!.text === "." || toks[p]!.text === ">" || toks[p]!.text === "<" || toks[p]!.text === ",")) {
        if (toks[p]!.text === "new") {
          isInit = true;
          break;
        }
        p--;
      }
    }
    if (isInit) {
      const close = matchForward(toks, i, end + 1);
      if (close !== -1) ranges.push({ start: i, end: close });
    }
  }
  return ranges;
}

/** Find switch expression `{ ... }` ranges (`expr switch { ... }`). */
function findSwitchExprBraces(toks: Token[], start: number, end: number, skipRanges: readonly Range[]): Range[] {
  const ranges: Range[] = [];
  for (let i = start; i < end; i++) {
    if (inRanges(i, skipRanges)) continue;
    if (toks[i]!.text === "switch" && toks[i + 1]?.text === "{") {
      const close = matchForward(toks, i + 1, end + 1);
      if (close !== -1) ranges.push({ start: i + 1, end: close });
    }
  }
  return ranges;
}

/** Build full scope metadata (excluded local-fn/lambda ranges, binding counts, locals). */
function analyzeScope(
  kind: "top-level" | "method",
  file: string,
  toks: Token[],
  start: number,
  end: number,
  skipRanges: Range[],
  type: TypeDecl | null,
  method: MethodDecl | null,
  extensionParamName: string | null,
): ScopeInfo {
  const bindingCount = new Map<string, number>();
  const addBinding = (name: string): void => {
    if (!name || name === "_") return;
    bindingCount.set(name, (bindingCount.get(name) ?? 0) + 1);
  };

  if (method) {
    for (const p of method.params) addBinding(p.name);
  }

  const excluded: ExcludedRange[] = [];
  const localFnHeaders = new Set<number>(); // arrow or `{` indices belonging to local functions
  const locals = new Map<string, Token[]>();
  const declNameIndices = new Set<number>();

  const initBraces = findInitializerBraces(toks, start, end, skipRanges);
  const switchBraces = findSwitchExprBraces(toks, start, end, skipRanges);

  // Pass 1: find local functions and record their excluded bodies + parameters.
  for (let i = start; i <= end; i++) {
    if (inRanges(i, skipRanges)) continue;
    const prevText = i > start ? toks[i - 1]!.text : ";";
    const atStmtStart = i === start || prevText === ";" || prevText === "{" || prevText === "}";
    if (!atStmtStart) continue;
    if (inRanges(i, initBraces) || inRanges(i, switchBraces)) continue;

    let j = i;
    while (j <= end && toks[j]!.text === "[") {
      const close = matchForward(toks, j, end + 1);
      if (close === -1) break;
      j = close + 1;
    }
    while (j <= end && LOCAL_FN_MODIFIERS.has(toks[j]!.text)) j++;
    const afterType = skipTypeExpr(toks, j, end + 1);
    if (afterType === -1 || afterType > end) continue;
    const fnName = toks[afterType]!;
    if (fnName.kind !== "ident") continue;
    let pStart = afterType + 1;
    if (pStart <= end && toks[pStart]!.text === "<") {
      const close = matchForward(toks, pStart, end + 1);
      if (close === -1) continue;
      pStart = close + 1;
    }
    if (pStart > end || toks[pStart]!.text !== "(") continue;
    const pClose = matchForward(toks, pStart, end + 1);
    if (pClose === -1) continue;
    let bodyMarker = pClose + 1;
    while (bodyMarker <= end && toks[bodyMarker]!.text === "where") {
      while (bodyMarker <= end && toks[bodyMarker]!.text !== "{" && toks[bodyMarker]!.text !== "=>" && toks[bodyMarker]!.text !== ";") {
        bodyMarker++;
      }
    }
    if (bodyMarker > end) continue;
    if (toks[bodyMarker]!.text === "{") {
      const closeBrace = matchForward(toks, bodyMarker, end + 1);
      if (closeBrace !== -1) {
        localFnHeaders.add(bodyMarker);
        for (const p of extractParams(toks, pStart, pClose, true)) {
          addBinding(p.name);
          declNameIndices.add(p.idx);
        }
        excluded.push({ start: bodyMarker, end: closeBrace, reason: "registration is inside a local function" });
      }
    } else if (toks[bodyMarker]!.text === "=>") {
      const semi = findExprBodySemi(toks, bodyMarker + 1, end + 1);
      if (semi !== -1) {
        localFnHeaders.add(bodyMarker);
        for (const p of extractParams(toks, pStart, pClose, true)) {
          addBinding(p.name);
          declNameIndices.add(p.idx);
        }
        excluded.push({ start: bodyMarker + 1, end: semi, reason: "registration is inside a local function" });
      }
    }
  }

  // Pass 2: find lambdas (`=>`) across the scope -> excluded body + lambda param bindings.
  for (let i = start; i <= end; i++) {
    if (inRanges(i, skipRanges)) continue;
    if (toks[i]!.text !== "=>") continue;
    if (localFnHeaders.has(i)) continue;
    if (inRanges(i, switchBraces)) continue;

    // Lambda parameter list before `=>`
    if (i - 1 >= start && toks[i - 1]!.text === ")") {
      const open = matchBackward(toks, i - 1, start);
      if (open !== -1) {
        for (const p of extractParams(toks, open, i - 1, false)) {
          addBinding(p.name);
          declNameIndices.add(p.idx);
        }
      }
    } else if (i - 1 >= start && toks[i - 1]!.kind === "ident") {
      const beforeParam = i - 2 >= start ? toks[i - 2]!.text : "";
      if (beforeParam !== "." && beforeParam !== "?." && beforeParam !== "::") {
        addBinding(toks[i - 1]!.text);
        declNameIndices.add(i - 1);
      }
    }

    // Lambda body range after `=>`
    if (i + 1 <= end && toks[i + 1]!.text === "{") {
      const closeBrace = matchForward(toks, i + 1, end + 1);
      if (closeBrace !== -1) {
        excluded.push({ start: i + 1, end: closeBrace, reason: "registration is inside a lambda" });
      }
    } else if (i + 1 <= end) {
      const exprEnd = findLambdaExprEnd(toks, i + 1, end + 1);
      if (exprEnd >= i + 1) {
        excluded.push({ start: i + 1, end: exprEnd, reason: "registration is inside a lambda" });
      }
    }
  }

  // Pass 3: local variable declarations, foreach, out var/Type, pattern bindings, reassignments.
  for (let i = start; i <= end; i++) {
    if (inRanges(i, skipRanges)) continue;
    const t = toks[i]!;

    // `foreach (var x in ...)` or `foreach (Type x in ...)`
    if (t.text === "foreach" && i + 1 <= end && toks[i + 1]!.text === "(") {
      const close = matchForward(toks, i + 1, end + 1);
      if (close !== -1) {
        let p = i + 2;
        if (toks[p]?.text === "var") p++;
        else p = skipTypeExpr(toks, p, close);
        if (p !== -1 && p < close && toks[p]!.kind === "ident") {
          addBinding(toks[p]!.text);
          declNameIndices.add(p);
        }
      }
      continue;
    }

    // `catch (Exception x)`
    if (t.text === "catch" && i + 1 <= end && toks[i + 1]!.text === "(") {
      const close = matchForward(toks, i + 1, end + 1);
      if (close !== -1) {
        const p = skipTypeExpr(toks, i + 2, close);
        if (p !== -1 && p < close && toks[p]!.kind === "ident") {
          addBinding(toks[p]!.text);
          declNameIndices.add(p);
        }
      }
      continue;
    }

    // `out var x` or `out Type x`
    if (t.text === "out" && i + 1 <= end) {
      let p = i + 1;
      if (toks[p]!.text === "var") p++;
      else p = skipTypeExpr(toks, p, end + 1);
      if (p !== -1 && p <= end && toks[p]!.kind === "ident") {
        const next = toks[p + 1]?.text;
        if (next === "," || next === ")" || next === ";" || next === "]") {
          addBinding(toks[p]!.text);
          declNameIndices.add(p);
        }
      }
      continue;
    }

    // Pattern binding: `is Type x` / `is var x`
    if (t.text === "is" && i + 1 <= end) {
      let p = i + 1;
      if (toks[p]!.text === "var") p++;
      else p = skipTypeExpr(toks, p, end + 1);
      if (p !== -1 && p <= end && toks[p]!.kind === "ident") {
        const next = toks[p + 1]?.text;
        if (next === ")" || next === "&&" || next === "||" || next === ";" || next === "?" || next === "=>") {
          addBinding(toks[p]!.text);
          declNameIndices.add(p);
        }
      }
      continue;
    }

    // Statement-start local variable declarations: `var x = ...;` or `Type x = ...;` or `Type x;`
    const prevText = i > start ? toks[i - 1]!.text : ";";
    const atStmtStart =
      i === start || prevText === ";" || prevText === "{" || prevText === "}" || prevText === "(";
    if (atStmtStart && !inRanges(i, initBraces) && !inRanges(i, switchBraces)) {
      let p = i;
      if (toks[p]!.text === "const" || toks[p]!.text === "using" || toks[p]!.text === "await") {
        // `using var x = ...` or `const string x = ...`
        if (toks[p]!.text === "await" && toks[p + 1]?.text === "using") p += 2;
        else p++;
      }
      if (p <= end) {
        let afterType = -1;
        if (toks[p]!.text === "var") afterType = p + 1;
        else afterType = skipTypeExpr(toks, p, end + 1);

        if (afterType !== -1 && afterType <= end && toks[afterType]!.kind === "ident") {
          const afterName = toks[afterType + 1]?.text;
          if (afterName === "=" || afterName === ";" || afterName === ",") {
            // Walk comma-separated declarators up to `;`
            let cur = afterType;
            while (cur <= end) {
              const nameTok = toks[cur]!;
              if (nameTok.kind !== "ident") break;
              addBinding(nameTok.text);
              declNameIndices.add(cur);

              if (toks[cur + 1]?.text === "=") {
                // Find end of initializer (`,` or `;` at depth 0)
                let d = 0;
                let k = cur + 2;
                while (k <= end) {
                  const tx = toks[k]!.text;
                  if (tx === "(" || tx === "[" || tx === "{") d++;
                  else if (tx === ")" || tx === "]" || tx === "}") d = Math.max(0, d - 1);
                  else if ((tx === "," || tx === ";") && d === 0) break;
                  k++;
                }
                if (excludedReason(cur, excluded) === null) {
                  locals.set(nameTok.text, toks.slice(cur + 2, k));
                }
                if (k <= end && toks[k]!.text === ",") {
                  cur = k + 1;
                  continue;
                }
                break;
              } else if (toks[cur + 1]?.text === ",") {
                cur += 2;
                continue;
              }
              break;
            }
          }
        }
      }
    }
  }

  // Pass 4: reassignments (`x = ...`, `x ??= ...`, etc.) not inside decls/inits/attributes/param defaults.
  let bracketDepth = 0;
  for (let i = start; i <= end; i++) {
    if (inRanges(i, skipRanges)) continue;
    const t = toks[i]!;
    if (t.text === "[") { bracketDepth++; continue; }
    if (t.text === "]") { bracketDepth = Math.max(0, bracketDepth - 1); continue; }

    if (
      t.kind === "ident" &&
      !declNameIndices.has(i) &&
      bracketDepth === 0 &&
      !inRanges(i, initBraces) &&
      i + 1 <= end &&
      ASSIGN_OPS.has(toks[i + 1]!.text)
    ) {
      const prev = i > start ? toks[i - 1]!.text : ";";
      // Skip member assignments (`obj.x = 1`). Parameter defaults are already in `declNameIndices`.
      if (prev === "." || prev === "?." || prev === "::") continue;
      addBinding(t.text);
    }
  }

  return {
    kind,
    file,
    toks,
    start,
    end,
    skipRanges,
    excluded,
    bindingCount,
    locals,
    type,
    method,
    extensionParamName,
  };
}

/** Build the scope index for one C# file. */
function buildFileModel(input: MinimalRouteInput): FileModel {
  const toks = lex(input.src);
  const typeExtents = findTypeExtents(toks, 0, toks.length);
  const topSkip: Range[] = typeExtents.map((t) => ({ start: t.start, end: t.end }));
  const topLevel = analyzeScope(
    "top-level",
    input.file,
    toks,
    0,
    toks.length - 1,
    topSkip,
    null,
    null,
    null,
  );

  // Flatten type extents for matching against `FileParse.types`.
  const allExtents: TypeExtent[] = [];
  const collectExt = (list: TypeExtent[]): void => {
    for (const e of list) {
      allExtents.push(e);
      collectExt(e.nested);
    }
  };
  collectExt(typeExtents);

  const methods: ScopeInfo[] = [];
  for (const t of input.parse.types) {
    const ext =
      allExtents.find((e) => e.name === t.name && e.line === t.line) ??
      allExtents.find((e) => e.name === t.name);
    if (!ext) continue;
    for (const m of t.methods) {
      const loc = locateMethodBody(toks, ext, m);
      if (!loc) continue;
      methods.push(
        analyzeScope(
          "method",
          input.file,
          toks,
          loc.bodyStart,
          loc.bodyEnd,
          [],
          t,
          m,
          loc.extensionParamName,
        ),
      );
    }
  }

  return { file: input.file, toks, parse: input.parse, typeExtents, topLevel, methods };
}

/** Find the receiver expression token slice immediately preceding `dotIdx`. */
function extractReceiverTokens(toks: Token[], dotIdx: number, minIdx: number): Token[] {
  let pos = dotIdx - 1;
  while (pos >= minIdx) {
    const t = toks[pos]!;
    if (t.text === ")") {
      const open = matchBackward(toks, pos, minIdx);
      if (open === -1) return [];
      pos = open - 1;
      if (pos >= minIdx && (toks[pos]!.text === ">" || toks[pos]!.text === ">>")) {
        const lt = matchBackward(toks, pos, minIdx);
        if (lt !== -1) pos = lt - 1;
      }
      if (pos >= minIdx && isIdentLike(toks[pos])) {
        if (pos - 1 >= minIdx && (toks[pos - 1]!.text === "." || toks[pos - 1]!.text === "?." || toks[pos - 1]!.text === "::")) {
          pos -= 2;
          continue;
        }
        return toks.slice(pos, dotIdx);
      }
      return toks.slice(open, dotIdx);
    }
    if (isWordTok(t)) {
      if (pos - 1 >= minIdx && (toks[pos - 1]!.text === "." || toks[pos - 1]!.text === "?." || toks[pos - 1]!.text === "::")) {
        pos -= 2;
        continue;
      }
      return toks.slice(pos, dotIdx);
    }
    break;
  }
  return [];
}

/** Split top-level comma-separated argument slices inside `(open..close)`. */
function splitArgs(toks: Token[], open: number, close: number): Token[][] {
  const args: Token[][] = [];
  let cur: Token[] = [];
  let depth = 0;
  for (let i = open + 1; i < close; i++) {
    const t = toks[i]!;
    if (t.text === "(" || t.text === "[" || t.text === "{") depth++;
    else if (t.text === ")" || t.text === "]" || t.text === "}") depth = Math.max(0, depth - 1);
    else if (t.text === "," && depth === 0) {
      args.push(cur);
      cur = [];
      continue;
    }
    cur.push(t);
  }
  if (cur.length > 0 || args.length > 0) args.push(cur);
  return args;
}

/** Check if `toks` is `WebApplication.CreateBuilder/CreateSlimBuilder/CreateEmptyBuilder(...)`. */
function isBuilderFactory(toks: Token[]): boolean {
  if (toks.length < 5) return false;
  if (toks[toks.length - 1]!.text !== ")") return false;
  const open = matchBackward(toks, toks.length - 1, 0);
  if (open < 3) return false;
  const method = toks[open - 1]!.text;
  if (!BUILDER_METHODS.has(method)) return false;
  if (toks[open - 2]!.text !== ".") return false;
  if (toks[open - 3]!.text !== "WebApplication") return false;
  // Allow optional namespace qualifier before `WebApplication`
  for (let i = 0; i < open - 3; i++) {
    const tx = toks[i]!.text;
    if (tx !== "." && !isWordTok(toks[i])) return false;
  }
  return true;
}

/** Check if `toks` is `WebApplication.Create(...)`. */
function isWebAppCreate(toks: Token[]): boolean {
  if (toks.length < 5) return false;
  if (toks[toks.length - 1]!.text !== ")") return false;
  const open = matchBackward(toks, toks.length - 1, 0);
  if (open < 3) return false;
  if (toks[open - 1]!.text !== "Create") return false;
  if (toks[open - 2]!.text !== ".") return false;
  if (toks[open - 3]!.text !== "WebApplication") return false;
  for (let i = 0; i < open - 3; i++) {
    const tx = toks[i]!.text;
    if (tx !== "." && !isWordTok(toks[i])) return false;
  }
  return true;
}

/** Check if `toks` is a root WebApplication expression in `scope`. */
function isRootExpr(toks: Token[], scope: ScopeInfo): boolean {
  if (isWebAppCreate(toks)) return true;
  // `b.Build()` or `WebApplication.CreateBuilder(...).Build()`
  if (toks.length >= 4 && toks[toks.length - 1]!.text === ")") {
    const open = matchBackward(toks, toks.length - 1, 0);
    if (open >= 2 && toks[open - 1]!.text === "Build" && toks[open - 2]!.text === "." && open === toks.length - 2) {
      const target = toks.slice(0, open - 2);
      if (isBuilderFactory(target)) return true;
      if (target.length === 1 && target[0]!.kind === "ident") {
        const bName = target[0]!.text;
        if ((scope.bindingCount.get(bName) ?? 0) > 1) return false;
        const bInit = scope.locals.get(bName);
        if (bInit && isBuilderFactory(bInit)) return true;
      }
    }
  }
  return false;
}

interface ChainCall {
  name: string;
  args: Token[][];
  dotIdx: number;
}

/**
 * Decompose `base.Call1(...).Call2<T>(...)` from the right into `{ base, calls }`
 * when the expression ends in one or more `.Method(...)` calls.
 */
function parseCallChain(toks: Token[]): { base: Token[]; calls: ChainCall[] } | null {
  const calls: ChainCall[] = [];
  let end = toks.length;
  while (end > 0 && toks[end - 1]!.text === ")") {
    const open = matchBackward(toks, end - 1, 0);
    if (open < 2) break;
    let nameIdx = open - 1;
    if (toks[nameIdx]!.text === ">" || toks[nameIdx]!.text === ">>") {
      const lt = matchBackward(toks, nameIdx, 0);
      if (lt < 2) break;
      nameIdx = lt - 1;
    }
    if (nameIdx < 1) break;
    const nameTok = toks[nameIdx]!;
    if (!isIdentLike(nameTok) || toks[nameIdx - 1]!.text !== ".") break;
    calls.push({ name: nameTok.text, args: splitArgs(toks, open, end - 1), dotIdx: nameIdx - 1 });
    end = nameIdx - 1;
  }
  if (calls.length === 0 || end === 0) return null;
  calls.reverse();
  return { base: toks.slice(0, end), calls };
}

/** Parse a `MapMethods` verb array literal (`new[] { "GET", "HEAD" }`, `new string[] { ... }`, `["GET", "HEAD"]`). */
function parseVerbArray(arg: Token[]): string[] | null {
  if (arg.length < 2) return null;
  let open = -1;
  let close = -1;
  if (arg[0]!.text === "[" && arg[arg.length - 1]!.text === "]") {
    open = 0;
    close = arg.length - 1;
  } else if (arg[0]!.text === "new" && arg[arg.length - 1]!.text === "}") {
    // `new[] { ... }` or `new string[] { ... }` or `new String[] { ... }`
    let p = 1;
    if (p < arg.length && (arg[p]!.text === "string" || arg[p]!.text === "String")) p++;
    if (p + 2 < arg.length && arg[p]!.text === "[" && arg[p + 1]!.text === "]" && arg[p + 2]!.text === "{") {
      open = p + 2;
      close = arg.length - 1;
    }
  }
  if (open === -1 || close <= open) return null;

  const verbs: string[] = [];
  let i = open + 1;
  while (i < close) {
    const tok = arg[i]!;
    if (tok.kind !== "string") return null;
    const val = plainString(tok.text);
    if (val === null || val.trim() === "") return null;
    verbs.push(val.toUpperCase());
    i++;
    if (i < close) {
      if (arg[i]!.text !== ",") return null;
      i++;
    }
  }
  return verbs.length > 0 ? verbs : null;
}

/** Locate the scope containing token index `idx` in `model`, or null if in an undecided location. */
function scopeAt(model: FileModel, idx: number): { scope: ScopeInfo | null; reason: string } {
  for (const m of model.methods) {
    if (idx >= m.start && idx <= m.end) {
      const ex = excludedReason(idx, m.excluded);
      if (ex) return { scope: null, reason: ex };
      return { scope: m, reason: "" };
    }
  }
  if (!inRanges(idx, model.topLevel.skipRanges)) {
    const ex = excludedReason(idx, model.topLevel.excluded);
    if (ex) return { scope: null, reason: ex };
    return { scope: model.topLevel, reason: "" };
  }
  return { scope: null, reason: "registration is outside a method body or top-level scope" };
}

export function readMinimalApiRoutes(files: MinimalRouteInput[]): RouteReadResult {
  // Fast exit when no file mentions any minimal-API registration.
  if (!files.some((f) => /\bMap(?:Get|Post|Put|Delete|Patch|Methods)\b/.test(f.src))) {
    return { routes: [], warnings: [] };
  }

  const models = files.map(buildFileModel);
  const warnings = new Warnings();
  const routes: Route[] = [];

  // Index repo types (by name) and repo method-name counts for D3.3 and D4.
  const typesByName = new Map<string, Array<{ type: TypeDecl; file: string }>>();
  const methodCountByName = new Map<string, number>();
  for (const m of models) {
    for (const t of m.parse.types) {
      const list = typesByName.get(t.name) ?? [];
      list.push({ type: t, file: m.file });
      typesByName.set(t.name, list);
      for (const meth of t.methods) {
        methodCountByName.set(meth.name, (methodCountByName.get(meth.name) ?? 0) + 1);
      }
    }
  }

  const resolveExpr = (
    expr: Token[],
    scope: ScopeInfo,
    allowExtension: boolean,
    visited: Set<string>,
  ): ResolveResult => {
    if (expr.length === 0) {
      return { ok: false, reason: "receiver expression could not be read" };
    }

    // Direct root expression: `WebApplication.Create(...)` or `builder.Build()`.
    if (isRootExpr(expr, scope)) {
      return { ok: true, prefix: "", source: "declared" };
    }

    // Bare identifier receiver: local, group local, or extension `this` parameter.
    if (expr.length === 1 && expr[0]!.kind === "ident") {
      const name = expr[0]!.text;
      if ((scope.bindingCount.get(name) ?? 0) > 1) {
        return { ok: false, reason: `receiver '${name}' is bound more than once in its scope` };
      }

      const init = scope.locals.get(name);
      if (init) {
        const key = `${scope.file}:${scope.start}:${name}`;
        if (visited.has(key)) {
          return { ok: false, reason: `receiver '${name}' has a cyclic initializer` };
        }
        const nextVisited = new Set(visited);
        nextVisited.add(key);
        if (isRootExpr(init, scope)) {
          return { ok: true, prefix: "", source: "declared" };
        }
        // Only a `MapGroup` initializer (with optional fluent tail) resolves as a group.
        const chain = parseCallChain(init);
        if (chain && chain.calls.some((c) => c.name === "MapGroup")) {
          return resolveChain(init, chain, scope, allowExtension, nextVisited);
        }
        return {
          ok: false,
          reason: `receiver '${name}' does not resolve to a WebApplication root or MapGroup`,
        };
      }

      if (scope.kind === "method" && scope.method) {
        const isParam = scope.method.params.some((p) => p.name === name);
        if (isParam) {
          if (scope.extensionParamName !== name) {
            return { ok: false, reason: `receiver '${name}' is a non-extension parameter` };
          }
          if (!allowExtension) {
            return { ok: false, reason: `receiver '${name}' requires more than one extension call hop` };
          }
          return resolveExtensionParam(scope.method.name, name);
        }
      }

      return {
        ok: false,
        reason: `receiver '${name}' does not resolve to a WebApplication root or MapGroup`,
      };
    }

    // Chained expression containing at least one `.MapGroup(...)` call.
    const chain = parseCallChain(expr);
    if (chain && chain.calls.some((c) => c.name === "MapGroup")) {
      return resolveChain(expr, chain, scope, allowExtension, visited);
    }

    return { ok: false, reason: "receiver does not resolve to a WebApplication root or MapGroup" };
  };

  const resolveChain = (
    fullExpr: Token[],
    chain: { base: Token[]; calls: ChainCall[] },
    scope: ScopeInfo,
    allowExtension: boolean,
    visited: Set<string>,
  ): ResolveResult => {
    const firstGroupIdx = chain.calls.findIndex((c) => c.name === "MapGroup");
    const baseToks = firstGroupIdx === 0 ? chain.base : fullExpr.slice(0, chain.calls[firstGroupIdx]!.dotIdx);
    const baseRes = resolveExpr(baseToks, scope, allowExtension, visited);
    if (!baseRes.ok) return baseRes;

    let prefix = baseRes.prefix;
    for (let ci = firstGroupIdx; ci < chain.calls.length; ci++) {
      const call = chain.calls[ci]!;
      if (call.name !== "MapGroup") continue; // fluent tail (`.WithTags(...)`, `.AddEndpointFilter<T>()`, etc.)
      if (call.args.length !== 1 || call.args[0]!.length !== 1) {
        return { ok: false, reason: "MapGroup prefix is not a plain string literal" };
      }
      const lit = plainString(call.args[0]![0]!.text);
      if (lit === null) {
        return { ok: false, reason: "MapGroup prefix is not a plain string literal" };
      }
      const joined = joinMinimalPrefix(prefix, lit);
      if (joined === null) {
        return { ok: false, reason: "MapGroup prefix starting with '~' under a non-empty prefix is undecided" };
      }
      prefix = joined;
    }
    return { ok: true, prefix, source: baseRes.source };
  };

  const resolveExtensionParam = (methodName: string, paramName: string): ResolveResult => {
    if ((methodCountByName.get(methodName) ?? 0) !== 1) {
      return { ok: false, reason: `receiver '${paramName}' is in non-unique method '${methodName}'` };
    }

    interface CallSite {
      model: FileModel;
      dotIdx: number;
    }
    const sites: CallSite[] = [];
    for (const m of models) {
      const toks = m.toks;
      for (let i = 1; i < toks.length - 1; i++) {
        if (toks[i]!.text !== methodName) continue;
        if (toks[i - 1]!.text === "." && toks[i + 1]!.text === "(") {
          sites.push({ model: m, dotIdx: i - 1 });
        }
      }
    }

    if (sites.length !== 1) {
      return {
        ok: false,
        reason: `receiver '${paramName}' is a parameter with ${sites.length} call sites`,
      };
    }

    const site = sites[0]!;
    const loc = scopeAt(site.model, site.dotIdx + 1);
    if (!loc.scope) {
      return { ok: false, reason: `extension call site for '${methodName}' is not in a top-level or method scope` };
    }

    const receiverToks = extractReceiverTokens(site.model.toks, site.dotIdx, loc.scope.start);
    const res = resolveExpr(receiverToks, loc.scope, false, new Set());
    if (!res.ok) {
      return {
        ok: false,
        reason: `extension call site receiver for '${methodName}' did not resolve (${res.reason})`,
      };
    }
    return { ok: true, prefix: res.prefix, source: "inferred" };
  };

  const resolveHandler = (
    arg: Token[],
    scope: ScopeInfo,
  ): Route["handler"] | undefined => {
    // Bare method group `GetX`: only inside a type where that type declares exactly one `GetX`.
    // Never resolved at top level.
    if (arg.length === 1 && arg[0]!.kind === "ident") {
      if (scope.kind !== "method" || !scope.type) return undefined;
      const mName = arg[0]!.text;
      const matches = scope.type.methods.filter((m) => m.name === mName);
      if (matches.length !== 1) return undefined;
      const hit = matches[0]!;
      return { type: scope.type.name, method: hit.name, file: scope.file, line: hit.line };
    }

    // Qualified method group `T.GetX`: unique repo type `T` declaring exactly one `GetX`.
    if (arg.length === 3 && arg[0]!.kind === "ident" && arg[1]!.text === "." && arg[2]!.kind === "ident") {
      const tName = arg[0]!.text;
      const mName = arg[2]!.text;
      const typeHits = typesByName.get(tName);
      if (!typeHits || typeHits.length !== 1) return undefined;
      const owner = typeHits[0]!;
      const matches = owner.type.methods.filter((m) => m.name === mName);
      if (matches.length !== 1) return undefined;
      const hit = matches[0]!;
      return { type: owner.type.name, method: hit.name, file: owner.file, line: hit.line };
    }

    // Inline lambda or anything else -> no handler, no warning.
    return undefined;
  };

  // Scan every `.MapX(` across all files.
  for (const model of models) {
    const toks = model.toks;
    for (let i = 1; i < toks.length - 1; i++) {
      const mapTok = toks[i]!;
      if (!ALL_MAP_CALLS.has(mapTok.text)) continue;
      if (toks[i - 1]!.text !== "." || toks[i + 1]!.text !== "(") continue;

      const warnUndecided = (reason: string): void => {
        warnings.push(
          "route-minimal-api",
          `${model.file}:${mapTok.line}: minimal API ${mapTok.text}(...) not read: ${reason}`,
          { file: model.file, line: mapTok.line, about: mapTok.text },
        );
      };

      const closeParen = matchForward(toks, i + 1, toks.length);
      if (closeParen === -1) {
        warnUndecided("argument list is not terminated");
        continue;
      }

      const loc = scopeAt(model, i);
      if (!loc.scope) {
        warnUndecided(loc.reason);
        continue;
      }

      const receiverToks = extractReceiverTokens(toks, i - 1, loc.scope.start);
      const recv = resolveExpr(receiverToks, loc.scope, true, new Set());
      if (!recv.ok) {
        warnUndecided(recv.reason);
        continue;
      }

      const args = splitArgs(toks, i + 1, closeParen);
      const isMethods = mapTok.text === "MapMethods";
      const minArgs = isMethods ? 3 : 2;
      if (args.length < minArgs) {
        warnUndecided(`expected at least ${minArgs} arguments`);
        continue;
      }

      const tplArg = args[0]!;
      const tpl = tplArg.length === 1 ? plainString(tplArg[0]!.text) : null;
      if (tpl === null) {
        warnings.push(
          "route-template-not-literal",
          `${model.file}:${mapTok.line}: minimal API ${mapTok.text}(...) has a template that is not a plain string literal; route not read`,
          { file: model.file, line: mapTok.line, about: mapTok.text },
        );
        continue;
      }

      let verbs: string[];
      let handlerArg: Token[];
      if (isMethods) {
        const parsedVerbs = parseVerbArray(args[1]!);
        if (!parsedVerbs) {
          warnUndecided("MapMethods verbs argument is not an array literal of plain strings");
          continue;
        }
        verbs = parsedVerbs;
        handlerArg = args[2]!;
      } else {
        verbs = [MAP_VERBS[mapTok.text]!];
        handlerArg = args[1]!;
      }

      const combined = joinMinimalPrefix(recv.prefix, tpl);
      if (combined === null) {
        warnUndecided("template starting with '~' under a non-empty group prefix is undecided");
        continue;
      }

      const path = toPath(combined);
      const handler = resolveHandler(handlerArg, loc.scope);

      for (const verb of verbs) {
        const route: Route = {
          method: verb,
          path,
          file: model.file,
          line: mapTok.line,
          source: recv.source,
        };
        if (handler) route.handler = handler;
        routes.push(route);
      }
    }
  }

  routes.sort(
    (a, b) =>
      cmp(a.file, b.file) || a.line - b.line || cmp(a.method, b.method) || cmp(a.path, b.path),
  );
  return { routes, warnings: warnings.records };
}
