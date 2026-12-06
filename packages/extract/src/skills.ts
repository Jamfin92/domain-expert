import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import {
  SkillCategory as SkillCategorySchema,
  type SkillCategory,
  type SkillCategorySummary,
  type SkillCodeBlock,
  type SkillDoc,
  type SkillFactSource,
  type SkillFrontmatter,
  type SkillLink,
  type SkillPack,
  type SkillPackSummary,
  type SkillSection,
  type SkillWarning,
} from "@psq/schema";

const SKIP_DIRS = new Set([
  ".git",
  "node_modules",
  "dist",
  "build",
  ".next",
  "coverage",
  "__pycache__",
]);

const CATEGORY_ORDER: readonly SkillCategory[] = SkillCategorySchema.options;

const KNOWN_CATEGORY_BY_SLUG: Record<string, SkillCategory> = {
  // Verify & ship
  "create-verification-skill": "verify",
  "maintain-verification-skill": "verify",
  "create-formal-verification-skill": "verify",
  "maintain-formal-verification-skill": "verify",
  interrogate: "verify",
  "blast-radius": "verify",
  tdd: "verify",
  "benchmark-checklist": "verify",
  // Workflow & orchestration
  "poteto-mode": "workflow",
  "poteto-help": "workflow",
  "figure-it-out": "workflow",
  "show-me-your-work": "workflow",
  "setup-pstack": "workflow",
  "automate-me": "workflow",
  reflect: "workflow",
  correct: "workflow",
  swarm: "workflow",
  arena: "workflow",
  // Understand & communicate
  how: "understand",
  why: "understand",
  teach: "understand",
  recall: "understand",
  ketchup: "understand",
  "ketchup-video": "understand",
  "in-your-own-words": "understand",
  sharpen: "understand",
  reframe: "understand",
  bro: "understand",
  // Design & craft
  architect: "design",
  statechart: "design",
  "typescript-best-practices": "design",
  "technical-writing": "design",
  unslop: "design",
  "no-comments": "design",
};

const GUARDRAIL_HEADING_RE =
  /\b(guardrail|non-negotiable|don'?t|avoid|leave out|never|anti-pattern|pitfall|rule|constraint)\b/i;

const GUARDRAIL_BULLET_RE =
  /^(?:never|do not|don't|avoid|skip when|only|must not|do NOT|stop if)\b/i;

const ADAPTER_BOILERPLATE_RE = /^In Claude Code, read \[the Claude Code adapter\]/i;

export function skillPackId(rootPath: string): string {
  return createHash("sha256").update(resolve(rootPath)).digest("hex").slice(0, 12);
}

function toPosix(p: string): string {
  return p.replace(/\\/g, "/");
}

function unquoteYaml(raw: string): string {
  const s = raw.trim();
  if (s.length >= 2 && s.startsWith("\"") && s.endsWith("\"")) {
    return s.slice(1, -1).replace(/\\"/g, "\"").replace(/\\n/g, " ").replace(/\\\\/g, "\\");
  }
  if (s.length >= 2 && s.startsWith("'") && s.endsWith("'")) {
    return s.slice(1, -1).replace(/''/g, "'");
  }
  return s;
}

function cleanInlineMarkdown(raw: string): string {
  return raw
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/__([^_]+)__/g, "$1")
    .replace(/(^|\s)\*([^*]+)\*(?=\s|[.,;:!?]|$)/g, "$1$2")
    .replace(/\s+/g, " ")
    .trim();
}

function humanizeSlug(slug: string): string {
  return slug
    .replace(/^principle-/, "")
    .split(/[-_]+/)
    .filter(Boolean)
    .map((part) => part[0]!.toUpperCase() + part.slice(1))
    .join(" ");
}

function parseFrontmatter(text: string): {
  hasFrontmatter: boolean;
  frontmatter: SkillFrontmatter;
  bodyStartLine: number;
  bodyLines: string[];
} {
  const normalized = text.replace(/\r\n/g, "\n");
  const lines = normalized.split("\n");
  const empty: SkillFrontmatter = {
    name: null,
    description: null,
    disableModelInvocation: null,
    icon: null,
    color: null,
    category: null,
  };

  if (lines[0]?.trim() !== "---") {
    return { hasFrontmatter: false, frontmatter: empty, bodyStartLine: 1, bodyLines: lines };
  }

  let endIdx = -1;
  for (let i = 1; i < lines.length; i += 1) {
    if (lines[i]!.trim() === "---") {
      endIdx = i;
      break;
    }
  }
  if (endIdx === -1) {
    return { hasFrontmatter: false, frontmatter: empty, bodyStartLine: 1, bodyLines: lines };
  }

  const fields: Record<string, string> = {};
  for (let i = 1; i < endIdx; i += 1) {
    const line = lines[i]!;
    const m = /^([A-Za-z0-9_-]+)\s*:\s*(.*)$/.exec(line);
    if (!m) continue;
    const key = m[1]!;
    const rest = m[2]!.trim();
    if (rest === "|" || rest === ">" || rest === "|-" || rest === ">-") {
      const block: string[] = [];
      while (i + 1 < endIdx && (/^\s+/.test(lines[i + 1]!) || lines[i + 1]!.trim() === "")) {
        i += 1;
        block.push(lines[i]!.trim());
      }
      fields[key] = block.filter(Boolean).join(" ").trim();
    } else if (rest !== "") {
      fields[key] = unquoteYaml(rest);
    }
  }

  const rawDisable = fields["disable-model-invocation"]?.toLowerCase();
  const frontmatter: SkillFrontmatter = {
    name: fields["name"] || null,
    description: fields["description"] || null,
    disableModelInvocation:
      rawDisable === "true" ? true : rawDisable === "false" ? false : null,
    icon: fields["icon"] || null,
    color: fields["color"] || null,
    category: fields["category"] || null,
  };

  return {
    hasFrontmatter: true,
    frontmatter,
    bodyStartLine: endIdx + 2,
    bodyLines: lines.slice(endIdx + 1),
  };
}

function classifySkill(
  slug: string,
  fmCategory: string | null,
  description: string | null,
): { category: SkillCategory; source: SkillFactSource } {
  if (fmCategory) {
    const lower = fmCategory.toLowerCase();
    if ((CATEGORY_ORDER as readonly string[]).includes(lower)) {
      return { category: lower as SkillCategory, source: "declared" };
    }
  }
  if (slug.startsWith("principle-")) {
    return { category: "principle", source: "inferred" };
  }
  const exact = KNOWN_CATEGORY_BY_SLUG[slug];
  if (exact) {
    return { category: exact, source: "inferred" };
  }

  const hay = `${slug} ${description ?? ""}`.toLowerCase();
  if (/\b(verif|tdd|test|benchmark|blast[- ]radius|interrogate|audit|formal)\b/.test(hay)) {
    return { category: "verify", source: "inferred" };
  }
  if (/\b(architect|design|statechart|typescript|writing|unslop|refactor|style)\b/.test(hay)) {
    return { category: "design", source: "inferred" };
  }
  if (/\b(explain|understand|teach|recall|how|why|summary|catch up|reframe|sharpen)\b/.test(hay)) {
    return { category: "understand", source: "inferred" };
  }
  if (/\b(workflow|playbook|mode|swarm|arena|automate|reflect|orchestrat)\b/.test(hay)) {
    return { category: "workflow", source: "inferred" };
  }
  return { category: "general", source: "inferred" };
}

function truncateAtWord(text: string, maxLen: number): string {
  if (text.length <= maxLen) return text;
  const slice = text.slice(0, maxLen - 1);
  const lastSpace = slice.lastIndexOf(" ");
  const cut = lastSpace > maxLen * 0.6 ? slice.slice(0, lastSpace) : slice;
  return `${cut.replace(/[,;:\s]+$/, "")}…`;
}

function extractTriggers(slug: string, description: string | null): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const add = (raw: string) => {
    const t = raw.trim().replace(/[.,;:]+$/, "");
    if (!t || t.length > 48) return;
    const key = t.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push(t);
  };

  if (description) {
    // Always capture explicit /slash commands mentioned in description
    for (const m of description.matchAll(/(?:^|[\s(])(\/[a-z][a-z0-9-]{1,40})\b/g)) {
      add(m[1]!);
    }
    // Only harvest quoted trigger phrases from explicit trigger clauses (not anti-examples like 'it compiles.')
    const triggerClause = /(?:use\s+(?:for|when)|triggers?\s+on|invoke\s+(?:for|with))[^.]*\.?/i.exec(
      description,
    );
    if (triggerClause) {
      for (const m of triggerClause[0].matchAll(/["']([^"']{2,44})["']/g)) {
        add(m[1]!);
      }
    }
  }
  if (!slug.startsWith("principle-") && out.length === 0) {
    add(`/${slug}`);
  }
  return out.slice(0, 8);
}

function findSkillFiles(rootDir: string): string[] {
  const found: string[] = [];
  const MAX_DEPTH = 4;

  const visit = (dir: string, depth: number) => {
    if (depth > MAX_DEPTH) return;
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(entry.name)) continue;
        // Skip hidden dirs except `.agents` and `.cursor` where project skills live
        if (entry.name.startsWith(".") && entry.name !== ".agents" && entry.name !== ".cursor") {
          continue;
        }
        visit(join(dir, entry.name), depth + 1);
      } else if (entry.isFile() && entry.name === "SKILL.md") {
        found.push(join(dir, entry.name));
      }
    }
  };

  visit(rootDir, 0);
  return found.sort();
}

function parseBody(
  bodyLines: string[],
  bodyStartLine: number,
  skillFileAbs: string,
  rootDir: string,
): {
  title: string | null;
  summary: string;
  paragraphs: string[];
  sections: SkillSection[];
  guardrails: string[];
  codeBlocks: SkillCodeBlock[];
  linkedFiles: SkillLink[];
  rawMentionSlugs: string[];
} {
  let title: string | null = null;
  const leadParagraphs: string[] = [];
  const sections: SkillSection[] = [];
  const guardrails: string[] = [];
  const codeBlocks: SkillCodeBlock[] = [];
  const linkedFiles: SkillLink[] = [];
  const rawMentionSlugs = new Set<string>();

  let currentSection: {
    heading: string;
    level: number;
    line: number;
    bullets: string[];
    paras: string[];
  } | null = null;

  let inCode = false;
  let codeLang = "";
  let codeLine = 1;
  let codeBuf: string[] = [];
  let paraBuf: string[] = [];

  const flushParagraph = () => {
    if (paraBuf.length === 0) return;
    const raw = paraBuf.join(" ").trim();
    paraBuf = [];
    if (!raw || ADAPTER_BOILERPLATE_RE.test(raw)) return;
    const cleaned = cleanInlineMarkdown(raw);
    if (!cleaned) return;
    if (!currentSection) {
      leadParagraphs.push(cleaned);
    } else {
      currentSection.paras.push(cleaned);
    }
  };

  const pushSection = () => {
    if (!currentSection) return;
    const excerpt = currentSection.paras[0] ?? currentSection.bullets[0] ?? "";
    sections.push({
      heading: currentSection.heading,
      level: currentSection.level,
      line: currentSection.line,
      bullets: currentSection.bullets.slice(0, 8),
      excerpt: truncateAtWord(excerpt, 260),
    });
    currentSection = null;
  };

  for (let i = 0; i < bodyLines.length; i += 1) {
    const line = bodyLines[i]!;
    const lineNo = bodyStartLine + i;
    const trimmed = line.trim();

    if (trimmed.startsWith("```")) {
      if (!inCode) {
        flushParagraph();
        inCode = true;
        codeLang = trimmed.slice(3).trim() || "text";
        codeLine = lineNo;
        codeBuf = [];
      } else {
        inCode = false;
        const snippet = codeBuf.join("\n").trim();
        if (snippet && codeBlocks.length < 3) {
          codeBlocks.push({
            lang: codeLang,
            line: codeLine,
            snippet: snippet.length > 420 ? `${snippet.slice(0, 417)}...` : snippet,
          });
        }
        codeBuf = [];
      }
      continue;
    }

    if (inCode) {
      codeBuf.push(line);
      continue;
    }

    // Collect relative markdown links + skill cross-references on every non-code line
    for (const m of line.matchAll(/\[([^\]]+)\]\(([^)]+)\)/g)) {
      const label = cleanInlineMarkdown(m[1]!);
      const rawTarget = m[2]!.trim().split(/\s+/)[0]!;
      if (
        !rawTarget ||
        rawTarget.startsWith("#") ||
        rawTarget.startsWith("//") ||
        /^[a-z][a-z0-9+.-]*:/i.test(rawTarget)
      ) {
        continue;
      }
      const targetNoHash = rawTarget.split(/[?#]/)[0]!;
      if (!targetNoHash) continue;
      const absTarget = resolve(dirname(skillFileAbs), targetNoHash);
      const relTarget = toPosix(relative(rootDir, absTarget));
      if (relTarget === ".." || relTarget.startsWith("../") || isAbsolute(relTarget)) {
        continue;
      }
      const exists = existsSync(absTarget);
      if (!linkedFiles.some((l) => l.target === relTarget && l.line === lineNo)) {
        linkedFiles.push({ label: label || basename(targetNoHash), target: relTarget, exists, line: lineNo });
      }
      const siblingMatch = /\.\.\/([a-z0-9-]+)\/SKILL\.md$/i.exec(targetNoHash);
      if (siblingMatch?.[1]) rawMentionSlugs.add(siblingMatch[1]);
    }

    for (const m of line.matchAll(/\*\*([a-z][a-z0-9-]{1,48})\*\*/g)) {
      rawMentionSlugs.add(m[1]!);
    }
    for (const m of line.matchAll(/(?:^|[\s(`])\/([a-z][a-z0-9-]{1,48})\b/g)) {
      rawMentionSlugs.add(m[1]!);
    }

    if (trimmed === "") {
      flushParagraph();
      continue;
    }

    const hMatch = /^(#{1,4})\s+(.+)$/.exec(trimmed);
    if (hMatch) {
      flushParagraph();
      const level = hMatch[1]!.length;
      const text = cleanInlineMarkdown(hMatch[2]!);
      if (level === 1 && title === null) {
        title = text;
      } else if (level >= 2) {
        pushSection();
        currentSection = { heading: text, level, line: lineNo, bullets: [], paras: [] };
      }
      continue;
    }

    // Markdown table row: skip separator, pull concise cell summary if inside a section
    if (trimmed.startsWith("|") && trimmed.endsWith("|")) {
      flushParagraph();
      if (/^\|[\s-:|]+\|$/.test(trimmed)) continue;
      const cells = trimmed
        .slice(1, -1)
        .split("|")
        .map((c) => cleanInlineMarkdown(c))
        .filter(Boolean);
      if (cells.length >= 2 && !/^the user wants to|symptom|skill|option/i.test(cells[0]!)) {
        const entry = `${cells[0]} -> ${cells.slice(1).join(" · ")}`;
        if (currentSection && currentSection.bullets.length < 8) {
          currentSection.bullets.push(entry.slice(0, 220));
        }
      }
      continue;
    }

    const bulletMatch = /^(?:[-*+]|\d+[.)])\s+(.+)$/.exec(trimmed);
    if (bulletMatch) {
      flushParagraph();
      const cleaned = cleanInlineMarkdown(bulletMatch[1]!);
      if (cleaned) {
        if (currentSection) {
          currentSection.bullets.push(truncateAtWord(cleaned, 240));
          if (
            (GUARDRAIL_HEADING_RE.test(currentSection.heading) || GUARDRAIL_BULLET_RE.test(cleaned)) &&
            guardrails.length < 5
          ) {
            guardrails.push(truncateAtWord(cleaned, 220));
          }
        } else if (GUARDRAIL_BULLET_RE.test(cleaned) && guardrails.length < 5) {
          guardrails.push(truncateAtWord(cleaned, 220));
        }
      }
      continue;
    }

    if (trimmed.startsWith(">")) {
      flushParagraph();
      const q = cleanInlineMarkdown(trimmed.replace(/^>\s?/, ""));
      if (q) {
        if (!currentSection) leadParagraphs.push(q);
        else currentSection.paras.push(q);
      }
      continue;
    }

    paraBuf.push(trimmed);
  }

  flushParagraph();
  pushSection();

  const summary = leadParagraphs[0] ?? sections[0]?.excerpt ?? "";
  return {
    title,
    summary: truncateAtWord(summary, 320),
    paragraphs: leadParagraphs.slice(0, 6).map((p) => truncateAtWord(p, 420)),
    sections,
    guardrails: [...new Set(guardrails)].slice(0, 5),
    codeBlocks,
    linkedFiles: linkedFiles.slice(0, 12),
    rawMentionSlugs: [...rawMentionSlugs],
  };
}

function findAdrFiles(rootDir: string): string[] {
  const adrDir = join(rootDir, "docs", "adr");
  if (!existsSync(adrDir)) return [];
  try {
    if (!statSync(adrDir).isDirectory()) return [];
    return readdirSync(adrDir, { withFileTypes: true })
      .filter((e) => e.isFile() && /^ADR-.*\.md$/i.test(e.name))
      .map((e) => join(adrDir, e.name))
      .sort((a, b) => a.localeCompare(b));
  } catch {
    return [];
  }
}

/**
 * Deterministically extract every `SKILL.md`, `docs/adr/ADR-*.md`, and
 * `spec/golden-paths/registry.json` in a directory into a typed `SkillPack`.
 * Never mutates the target directory and never guesses missing metadata.
 */
export function extractSkillPack(rootDirInput: string, nowIso = new Date().toISOString()): SkillPack {
  const root = resolve(rootDirInput);
  if (!existsSync(root) || !statSync(root).isDirectory()) {
    throw new Error(`Skill pack path is not an existing directory: ${root}`);
  }

  const name = basename(root);
  const id = skillPackId(root);
  const warnings: SkillWarning[] = [];
  const files = findSkillFiles(root);
  const adrFiles = findAdrFiles(root);
  const registryFile = join(root, "spec", "golden-paths", "registry.json");
  const hasRegistry = existsSync(registryFile);
  const digestHash = createHash("sha256");

  if (files.length === 0 && adrFiles.length === 0 && !hasRegistry) {
    warnings.push({
      code: "no-skills-found",
      file: null,
      line: null,
      about: name,
      text: `No SKILL.md files found under ${root}.`,
    });
    return {
      kind: "skill-pack",
      id,
      name,
      root,
      digest: digestHash.update("empty").digest("hex").slice(0, 16),
      extractedAt: nowIso,
      skills: [],
      categories: [],
      warnings,
    };
  }

  const rawDocs: Array<{ doc: SkillDoc; mentions: string[] }> = [];
  const seenSlugs = new Set<string>();

  for (const absFile of files) {
    const relFile = toPosix(relative(root, absFile));
    let content: string;
    try {
      content = readFileSync(absFile, "utf8");
    } catch (err) {
      warnings.push({
        code: "unreadable-file",
        file: relFile,
        line: null,
        about: relFile,
        text: `${relFile}: could not read file (${err instanceof Error ? err.message : String(err)})`,
      });
      continue;
    }

    digestHash.update(relFile).update("\0").update(content).update("\0");

    const { hasFrontmatter, frontmatter, bodyStartLine, bodyLines } = parseFrontmatter(content);
    const dirSlug = basename(dirname(absFile));
    const slug = (frontmatter.name || (dirSlug === "." ? name : dirSlug)).trim();

    if (!hasFrontmatter) {
      warnings.push({
        code: "missing-frontmatter",
        file: relFile,
        line: 1,
        about: slug,
        text: `${relFile}: missing YAML frontmatter block.`,
      });
    } else if (!frontmatter.description) {
      warnings.push({
        code: "missing-description",
        file: relFile,
        line: 1,
        about: slug,
        text: `${relFile}: frontmatter has no description field.`,
      });
    }

    if (seenSlugs.has(slug)) {
      warnings.push({
        code: "duplicate-slug",
        file: relFile,
        line: 1,
        about: slug,
        text: `${relFile}: duplicate skill slug "${slug}" skipped.`,
      });
      continue;
    }
    seenSlugs.add(slug);

    const parsed = parseBody(bodyLines, bodyStartLine, absFile, root);
    for (const link of parsed.linkedFiles) {
      if (!link.exists) {
        warnings.push({
          code: "broken-link",
          file: relFile,
          line: link.line,
          about: link.target,
          text: `${relFile}:${link.line}: linked file does not exist (${link.target})`,
        });
      }
    }

    const { category, source: categorySource } = classifySkill(
      slug,
      frontmatter.category,
      frontmatter.description,
    );
    const kind = slug.startsWith("principle-") ? "principle" : "skill";
    const title = parsed.title || humanizeSlug(slug);
    const summary = parsed.summary || frontmatter.description || "";
    const triggers = extractTriggers(slug, frontmatter.description);
    const lineCount = content.replace(/\r\n/g, "\n").split("\n").length;
    const wordCount = content.trim() === "" ? 0 : content.trim().split(/\s+/).length;

    const factHash = createHash("sha256")
      .update(
        JSON.stringify({
          slug,
          title,
          kind,
          category,
          file: relFile,
          frontmatter,
          summary,
          paragraphs: parsed.paragraphs,
          triggers,
          guardrails: parsed.guardrails,
          sections: parsed.sections,
          codeBlocks: parsed.codeBlocks,
          linkedFiles: parsed.linkedFiles,
        }),
      )
      .digest("hex")
      .slice(0, 16);

    rawDocs.push({
      doc: {
        slug,
        title,
        kind,
        category,
        categorySource,
        file: relFile,
        lineCount,
        wordCount,
        frontmatter,
        summary,
        paragraphs: parsed.paragraphs,
        triggers,
        guardrails: parsed.guardrails,
        sections: parsed.sections,
        codeBlocks: parsed.codeBlocks,
        relatedSkills: [],
        linkedFiles: parsed.linkedFiles,
        factHash,
      },
      mentions: parsed.rawMentionSlugs,
    });
  }

  // Deterministically extract ADR markdown laws (`docs/adr/ADR-*.md`)
  for (const absAdr of adrFiles) {
    const relFile = toPosix(relative(root, absAdr));
    let content: string;
    try {
      content = readFileSync(absAdr, "utf8");
    } catch (err) {
      warnings.push({
        code: "unreadable-file",
        file: relFile,
        line: null,
        about: relFile,
        text: `${relFile}: could not read ADR file (${err instanceof Error ? err.message : String(err)})`,
      });
      continue;
    }
    digestHash.update(relFile).update("\0").update(content).update("\0");
    const slug = basename(absAdr, ".md").toLowerCase();
    if (seenSlugs.has(slug)) continue;
    seenSlugs.add(slug);

    const lines = content.replace(/\r\n/g, "\n").split("\n");
    const parsed = parseBody(lines, 1, absAdr, root);
    const title = parsed.title || humanizeSlug(slug);
    const decisionSec = parsed.sections.find((s) => /^decision$/i.test(s.heading));
    const enforcementSec = parsed.sections.find((s) => /^enforcement$/i.test(s.heading));
    const summary =
      parsed.summary ||
      decisionSec?.excerpt ||
      decisionSec?.bullets[0] ||
      title;
    const guardrails = [
      ...parsed.guardrails,
      ...(decisionSec?.bullets ?? []),
      ...(enforcementSec?.bullets ?? []),
    ].filter((v, idx, arr) => v.trim() !== "" && arr.indexOf(v) === idx).slice(0, 8);
    const triggers = [slug.toUpperCase().replace(/-.+$/, ""), slug];
    const lineCount = lines.length;
    const wordCount = content.trim() === "" ? 0 : content.trim().split(/\s+/).length;
    const frontmatter: SkillFrontmatter = {
      name: slug,
      description: summary,
      disableModelInvocation: null,
      icon: null,
      color: null,
      category: "governance",
    };
    const factHash = createHash("sha256")
      .update(
        JSON.stringify({
          slug,
          title,
          kind: "adr",
          category: "governance",
          file: relFile,
          summary,
          paragraphs: parsed.paragraphs,
          triggers,
          guardrails,
          sections: parsed.sections,
          linkedFiles: parsed.linkedFiles,
        }),
      )
      .digest("hex")
      .slice(0, 16);

    rawDocs.push({
      doc: {
        slug,
        title,
        kind: "adr",
        category: "governance",
        categorySource: "declared",
        file: relFile,
        lineCount,
        wordCount,
        frontmatter,
        summary,
        paragraphs: parsed.paragraphs,
        triggers,
        guardrails,
        sections: parsed.sections,
        codeBlocks: parsed.codeBlocks,
        relatedSkills: [],
        linkedFiles: parsed.linkedFiles,
        factHash,
      },
      mentions: parsed.rawMentionSlugs,
    });
  }

  // Deterministically extract golden paths (`spec/golden-paths/registry.json`)
  if (hasRegistry) {
    const relFile = toPosix(relative(root, registryFile));
    try {
      const raw = readFileSync(registryFile, "utf8");
      digestHash.update(relFile).update("\0").update(raw).update("\0");
      const parsedJson = JSON.parse(raw) as {
        paths?: Array<{
          id: string;
          name: string;
          entryPoints?: string[];
          stateChanged?: string[];
          ownerFiles?: string[];
          formalSpec?: { tla?: string; cfg?: string; brokenCfg?: string; modeledFiles?: string[] };
        }>;
      };
      for (const gp of parsedJson.paths ?? []) {
        const slug = `path-${gp.id}`;
        if (seenSlugs.has(slug)) continue;
        seenSlugs.add(slug);

        const entryPoints = gp.entryPoints ?? [];
        const stateChanged = gp.stateChanged ?? [];
        const ownerFiles = gp.ownerFiles ?? [];
        const tla = gp.formalSpec?.tla ?? "";
        const brokenCfg = gp.formalSpec?.brokenCfg ?? "";
        const summary = `Golden path ${gp.id}: ${gp.name}. Verified by ${tla || "formal spec"}.`;
        const triggers = entryPoints.slice(0, 6);
        const guardrails = [
          ...stateChanged.map((s) => `Mutates ${s}`),
          ...(tla ? [`Formal spec: ${tla}`] : []),
          ...(brokenCfg ? [`Broken config must fail: ${brokenCfg}`] : []),
        ];
        const linkedFiles: SkillLink[] = [...ownerFiles, ...(tla ? [tla] : [])]
          .filter((f) => typeof f === "string" && f.trim() !== "")
          .map((target, idx) => {
            const absTarget = resolve(root, target);
            const relTarget = toPosix(relative(root, absTarget));
            const inside = relTarget !== ".." && !relTarget.startsWith("../") && !isAbsolute(relTarget);
            return {
              label: basename(target),
              target: inside ? relTarget : target,
              exists: inside && existsSync(absTarget),
              line: idx + 1,
            };
          });
        const sections: SkillSection[] = [
          { heading: "Entry Points", level: 2, line: 1, bullets: entryPoints, excerpt: entryPoints.join(", ") },
          { heading: "State Changed", level: 2, line: 2, bullets: stateChanged, excerpt: stateChanged.join(", ") },
          { heading: "Owner Files", level: 2, line: 3, bullets: ownerFiles, excerpt: ownerFiles.join(", ") },
        ].filter((s) => s.bullets.length > 0);
        const frontmatter: SkillFrontmatter = {
          name: slug,
          description: summary,
          disableModelInvocation: null,
          icon: null,
          color: null,
          category: "verify",
        };
        const factHash = createHash("sha256")
          .update(
            JSON.stringify({
              slug,
              title: gp.name,
              kind: "golden-path",
              category: "verify",
              file: relFile,
              summary,
              triggers,
              guardrails,
              sections,
              linkedFiles,
            }),
          )
          .digest("hex")
          .slice(0, 16);

        rawDocs.push({
          doc: {
            slug,
            title: gp.name,
            kind: "golden-path",
            category: "verify",
            categorySource: "declared",
            file: relFile,
            lineCount: raw.split("\n").length,
            wordCount: summary.split(/\s+/).length,
            frontmatter,
            summary,
            paragraphs: [summary],
            triggers,
            guardrails,
            sections,
            codeBlocks: [],
            relatedSkills: [],
            linkedFiles,
            factHash,
          },
          mentions: [],
        });
      }
    } catch (err) {
      warnings.push({
        code: "unreadable-file",
        file: relFile,
        line: null,
        about: relFile,
        text: `${relFile}: could not parse golden-path registry (${err instanceof Error ? err.message : String(err)})`,
      });
    }
  }

  // Resolve cross-references only against slugs that genuinely exist in this pack
  const knownSlugs = new Set(rawDocs.map((r) => r.doc.slug));
  const skills: SkillDoc[] = rawDocs
    .map(({ doc, mentions }) => ({
      ...doc,
      relatedSkills: [...new Set(mentions.filter((m) => m !== doc.slug && knownSlugs.has(m)))].sort(),
    }))
    .sort((a, b) => {
      const catDiff = CATEGORY_ORDER.indexOf(a.category) - CATEGORY_ORDER.indexOf(b.category);
      if (catDiff !== 0) return catDiff;
      return a.slug.localeCompare(b.slug);
    });

  const countByCat = new Map<SkillCategory, number>();
  for (const s of skills) {
    countByCat.set(s.category, (countByCat.get(s.category) ?? 0) + 1);
  }
  const categories: SkillCategorySummary[] = CATEGORY_ORDER.filter((c) => countByCat.has(c)).map(
    (category) => ({ category, count: countByCat.get(category)! }),
  );

  return {
    kind: "skill-pack",
    id,
    name,
    root,
    digest: digestHash.digest("hex").slice(0, 16),
    extractedAt: nowIso,
    skills,
    categories,
    warnings,
  };
}

export function summarizeSkillPack(pack: SkillPack): SkillPackSummary {
  const principleCount = pack.skills.filter((s) => s.kind === "principle").length;
  return {
    id: pack.id,
    name: pack.name,
    root: pack.root,
    digest: pack.digest,
    skillCount: pack.skills.length,
    principleCount,
    warningCount: pack.warnings.length,
    categories: pack.categories,
  };
}
