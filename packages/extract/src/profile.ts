import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import type {
  DatabaseFact,
  DetectedFact,
  EntityGraph,
  FactSource,
  ProviderBasis,
  ServiceKind,
  ServiceKindFact,
  ServiceProfile,
} from "@psq/schema";

interface PkgManifest {
  relPath: string;
  name?: string;
  deps: Set<string>;
  hasBin: boolean;
  scripts: Record<string, string>;
}

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

function readJsonSafe(file: string): Record<string, unknown> | null {
  try {
    const raw = JSON.parse(readFileSync(file, "utf8")) as unknown;
    return raw && typeof raw === "object" && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/** Collect root + top-level workspace package.json files without descending into node_modules. */
function collectPackageManifests(repoRoot: string): PkgManifest[] {
  const candidates = new Set<string>();
  const maybeAdd = (dir: string): void => {
    const p = join(dir, "package.json");
    if (existsSync(p)) candidates.add(p);
  };

  maybeAdd(repoRoot);
  for (const sub of ["apps", "packages", "services", "server", "worker", "web", "mcp", "client", "api"]) {
    const dir = join(repoRoot, sub);
    if (!existsSync(dir)) continue;
    try {
      if (!statSync(dir).isDirectory()) continue;
    } catch {
      continue;
    }
    maybeAdd(dir);
    if (sub === "apps" || sub === "packages" || sub === "services") {
      try {
        for (const entry of readdirSync(dir, { withFileTypes: true })) {
          if (entry.isDirectory() && !entry.name.startsWith(".") && entry.name !== "node_modules") {
            maybeAdd(join(dir, entry.name));
          }
        }
      } catch {
        // unreadable subdir; skip silently
      }
    }
  }

  const out: PkgManifest[] = [];
  for (const file of [...candidates].sort(cmp)) {
    const parsed = readJsonSafe(file);
    if (!parsed) continue;
    const deps = new Set<string>();
    for (const field of ["dependencies", "devDependencies", "peerDependencies"] as const) {
      const obj = parsed[field];
      if (obj && typeof obj === "object" && !Array.isArray(obj)) {
        for (const k of Object.keys(obj as Record<string, unknown>)) deps.add(k);
      }
    }
    const scripts: Record<string, string> = {};
    if (parsed["scripts"] && typeof parsed["scripts"] === "object" && !Array.isArray(parsed["scripts"])) {
      for (const [k, v] of Object.entries(parsed["scripts"] as Record<string, unknown>)) {
        if (typeof v === "string") scripts[k] = v;
      }
    }
    const bin = parsed["bin"];
    const hasBin =
      (typeof bin === "string" && bin.trim().length > 0) ||
      (Boolean(bin) && typeof bin === "object" && Object.keys(bin as Record<string, unknown>).length > 0);
    out.push({
      relPath: relative(repoRoot, file).replace(/\\/g, "/") || "package.json",
      name: typeof parsed["name"] === "string" ? parsed["name"] : undefined,
      deps,
      hasBin,
      scripts,
    });
  }
  return out;
}

/** Collect `.csproj` files up to depth 3 without entering bin/obj/node_modules. */
function collectCsprojFiles(repoRoot: string): Array<{ relPath: string; content: string }> {
  const out: Array<{ relPath: string; content: string }> = [];
  const skip = new Set(["node_modules", ".git", "bin", "obj", "dist", "build"]);
  const walk = (dir: string, depth: number): void => {
    if (depth > 3) return;
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (skip.has(entry.name) || entry.name.startsWith(".")) continue;
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full, depth + 1);
      } else if (entry.isFile() && entry.name.endsWith(".csproj")) {
        try {
          out.push({
            relPath: relative(repoRoot, full).replace(/\\/g, "/"),
            content: readFileSync(full, "utf8"),
          });
        } catch {
          // unreadable csproj
        }
      }
    }
  };
  walk(repoRoot, 0);
  return out.sort((a, b) => cmp(a.relPath, b.relPath));
}

const NPM_FRAMEWORKS: ReadonlyArray<readonly [dep: string, framework: string]> = [
  ["express", "express"],
  ["fastify", "fastify"],
  ["hono", "hono"],
  ["next", "next"],
  ["react", "react"],
  ["vite", "vite"],
  ["electron", "electron"],
  ["expo", "expo"],
  ["react-native", "react-native"],
  ["@modelcontextprotocol/sdk", "mcp-sdk"],
  ["ws", "websocket"],
  ["zod", "zod"],
  ["tailwindcss", "tailwind"],
  ["better-sqlite3", "sqlite"],
  ["pg", "postgres"],
  ["prisma", "prisma"],
  ["drizzle-orm", "drizzle"],
];

/**
 * Auto-detect languages, frameworks, service kinds, and backing databases for
 * a repository. Every emitted fact names its concrete evidence (manifest path,
 * `.csproj` package reference, or extracted graph fact) — never a guess.
 */
export function detectServiceProfile(
  repoRoot: string,
  graph: Pick<EntityGraph, "provider" | "entities" | "routes" | "components" | "contextName">,
  basis?: ProviderBasis,
): ServiceProfile {
  const languages = new Map<string, DetectedFact>();
  const frameworks = new Map<string, DetectedFact>();
  const kinds = new Map<ServiceKind, ServiceKindFact>();
  const databases = new Map<string, DatabaseFact>();

  const addLang = (name: string, source: FactSource, evidence: string): void => {
    if (!languages.has(name)) languages.set(name, { name, source, evidence });
  };
  const addFw = (name: string, source: FactSource, evidence: string): void => {
    if (!frameworks.has(name)) frameworks.set(name, { name, source, evidence });
  };
  const addKind = (kind: ServiceKind, source: FactSource, evidence: string): void => {
    if (!kinds.has(kind)) kinds.set(kind, { kind, source, evidence });
  };
  const addDb = (
    engine: DatabaseFact["engine"],
    name: string,
    source: FactSource,
    evidence: string,
  ): void => {
    const key = `${engine}:${name}`;
    if (!databases.has(key)) databases.set(key, { engine, name, source, evidence });
  };

  const pkgs = collectPackageManifests(repoRoot);
  const csprojs = collectCsprojFiles(repoRoot);

  // --- Languages ---
  if ((basis?.csFiles ?? 0) > 0 || (basis?.csprojFiles ?? 0) > 0 || csprojs.length > 0) {
    addLang(
      "csharp",
      "declared",
      csprojs.length > 0 ? csprojs[0]!.relPath : `${basis?.csFiles ?? 0} .cs files`,
    );
  }
  if ((basis?.tsFiles ?? 0) > 0 || basis?.tsconfig || existsSync(join(repoRoot, "tsconfig.json"))) {
    addLang(
      "typescript",
      "declared",
      existsSync(join(repoRoot, "tsconfig.json")) ? "tsconfig.json" : `${basis?.tsFiles ?? 0} .ts/.tsx files`,
    );
  } else if (pkgs.length > 0) {
    addLang("javascript", "declared", pkgs[0]!.relPath);
  }
  if (existsSync(join(repoRoot, "pyproject.toml")) || existsSync(join(repoRoot, "requirements.txt"))) {
    addLang("python", "declared", existsSync(join(repoRoot, "pyproject.toml")) ? "pyproject.toml" : "requirements.txt");
  }
  if (existsSync(join(repoRoot, "go.mod"))) addLang("go", "declared", "go.mod");
  if (existsSync(join(repoRoot, "Cargo.toml"))) addLang("rust", "declared", "Cargo.toml");

  // --- Manifest-derived frameworks, kinds, and DBs (Node/TS) ---
  for (const pkg of pkgs) {
    for (const [dep, fw] of NPM_FRAMEWORKS) {
      if (pkg.deps.has(dep)) addFw(fw, "declared", `${dep} in ${pkg.relPath}`);
    }
    if (pkg.deps.has("express") || pkg.deps.has("fastify") || pkg.deps.has("hono")) {
      addKind("api", "declared", `HTTP server framework in ${pkg.relPath}`);
    }
    if (pkg.deps.has("react") && (pkg.deps.has("vite") || pkg.deps.has("next"))) {
      addKind("web", "declared", `React web app in ${pkg.relPath}`);
    }
    if (pkg.deps.has("electron")) {
      addKind("desktop", "declared", `electron in ${pkg.relPath}`);
    }
    if (pkg.deps.has("expo") || pkg.deps.has("react-native")) {
      addKind("mobile", "declared", `Expo/React Native in ${pkg.relPath}`);
    }
    if (pkg.deps.has("@modelcontextprotocol/sdk") || pkg.relPath.startsWith("mcp/") || pkg.relPath.startsWith("apps/mcp/")) {
      addKind("mcp", "declared", `MCP server manifest at ${pkg.relPath}`);
    }
    if (pkg.relPath === "worker/package.json" || pkg.relPath.startsWith("apps/worker/")) {
      addKind("worker", "inferred", `worker package at ${pkg.relPath}`);
    }
    if (pkg.hasBin && !pkg.relPath.includes("mcp")) {
      addKind("cli", "declared", `bin entry in ${pkg.relPath}`);
    }
    if (pkg.deps.has("better-sqlite3")) {
      addDb("sqlite", "sqlite", "declared", `better-sqlite3 in ${pkg.relPath}`);
    }
    if (pkg.deps.has("pg")) {
      addDb("postgres", "postgres", "declared", `pg in ${pkg.relPath}`);
    }
  }

  // --- .csproj-derived frameworks, kinds, and DBs ---
  for (const proj of csprojs) {
    if (/Sdk="Microsoft\.NET\.Sdk\.Web"/i.test(proj.content)) {
      addFw("aspnet-core", "declared", `Microsoft.NET.Sdk.Web in ${proj.relPath}`);
      addKind("api", "declared", `ASP.NET Web SDK in ${proj.relPath}`);
    }
    if (/Sdk="Microsoft\.NET\.Sdk\.Worker"/i.test(proj.content)) {
      addKind("worker", "declared", `Microsoft.NET.Sdk.Worker in ${proj.relPath}`);
    }
    if (/Microsoft\.EntityFrameworkCore/i.test(proj.content)) {
      addFw("ef-core", "declared", `Microsoft.EntityFrameworkCore in ${proj.relPath}`);
    }
    if (/Npgsql/i.test(proj.content)) {
      addDb("postgres", "postgres", "declared", `Npgsql in ${proj.relPath}`);
    }
    if (/EntityFrameworkCore\.Sqlite|Microsoft\.Data\.Sqlite/i.test(proj.content)) {
      addDb("sqlite", "sqlite", "declared", `SQLite provider in ${proj.relPath}`);
    }
    if (/EntityFrameworkCore\.SqlServer|Microsoft\.Data\.SqlClient/i.test(proj.content)) {
      addDb("mssql", "mssql", "declared", `SqlServer provider in ${proj.relPath}`);
    }
  }

  // --- Graph-derived facts (always authoritative when extracted) ---
  if (graph.routes.length > 0) {
    addKind("api", "declared", `${graph.routes.length} extracted HTTP route(s)`);
    if (graph.provider === "efcore" || graph.provider === "fullstack") {
      if (graph.routes.some((r) => r.source === "attribute")) {
        addFw("aspnet-core", "attribute", "ASP.NET attribute routes");
      }
    }
  }
  if (graph.components.length > 0) {
    addKind("web", "declared", `${graph.components.length} extracted UI component(s)`);
    addFw("react", "declared", "JSX/React components extracted");
  }
  if (graph.contextName) {
    addFw("ef-core", "declared", `DbContext ${graph.contextName}`);
    addDb(
      "efcore",
      graph.contextName,
      "declared",
      `DbContext ${graph.contextName} (${graph.entities.length} entities)`,
    );
  } else if (graph.entities.length > 0 && (graph.provider === "sqlite-ddl" || graph.provider === "fullstack")) {
    addFw("sqlite", "declared", `${graph.entities.length} SQLite DDL table(s)`);
    addDb("sqlite", "sqlite-ddl", "declared", `${graph.entities.length} SQLite DDL table(s)`);
  }

  // Library fallback only when no runnable service kind was detected.
  if (kinds.size === 0 && (languages.size > 0 || pkgs.length > 0 || csprojs.length > 0)) {
    addKind("library", "inferred", "no runnable API, web, worker, CLI, or MCP entrypoint detected");
  }

  return {
    languages: [...languages.values()].sort((a, b) => cmp(a.name, b.name)),
    frameworks: [...frameworks.values()].sort((a, b) => cmp(a.name, b.name)),
    kinds: [...kinds.values()].sort((a, b) => cmp(a.kind, b.kind)),
    databases: [...databases.values()].sort((a, b) => cmp(`${a.engine}:${a.name}`, `${b.engine}:${b.name}`)),
  };
}
