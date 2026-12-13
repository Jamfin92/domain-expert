import { describe, it, expect } from "vitest";
import { parseCSharp } from "../src/csharp/structure.js";
import { joinMinimalPrefix, readMinimalApiRoutes } from "../src/csharp/minimal-routes.js";

function read(files: Record<string, string>) {
  return readMinimalApiRoutes(
    Object.entries(files).map(([file, src]) => ({
      file,
      src,
      parse: parseCSharp(src, file),
    })),
  );
}

describe("joinMinimalPrefix", () => {
  it("folds group prefixes without discarding on a leading slash", () => {
    expect(joinMinimalPrefix("/api", "/users")).toBe("/api/users");
    expect(joinMinimalPrefix("/api", "users")).toBe("/api/users");
    expect(joinMinimalPrefix("/api/", "/users")).toBe("/api/users");
    expect(joinMinimalPrefix("/api/", "users")).toBe("/api/users");
    expect(joinMinimalPrefix("/api", "")).toBe("/api");
    expect(joinMinimalPrefix("/api", "/")).toBe("/api");
    expect(joinMinimalPrefix("", "/ping")).toBe("/ping");
    expect(joinMinimalPrefix("", "~/ping")).toBe("~/ping");
  });

  it("refuses a tilde template under a non-empty prefix", () => {
    expect(joinMinimalPrefix("/api", "~/users")).toBeNull();
    expect(joinMinimalPrefix("api/", "~")).toBeNull();
  });
});

describe("readMinimalApiRoutes", () => {
  it("recognizes CreateSlimBuilder, CreateEmptyBuilder, and WebApplication.Create", () => {
    const r = read({
      "A.cs": `
        var b = WebApplication.CreateSlimBuilder(args);
        var app = b.Build();
        app.MapGet("/slim", () => "ok");
      `,
      "B.cs": `
        var b = WebApplication.CreateEmptyBuilder(new WebApplicationOptions());
        var app = b.Build();
        app.MapPost("/empty", () => "ok");
      `,
      "C.cs": `
        var app = WebApplication.Create(args);
        app.MapDelete("/direct", () => "ok");
      `,
    });
    expect(r.warnings).toEqual([]);
    expect(r.routes.map((x) => [x.method, x.path, x.file, x.source])).toEqual([
      ["GET", "/slim", "A.cs", "declared"],
      ["POST", "/empty", "B.cs", "declared"],
      ["DELETE", "/direct", "C.cs", "declared"],
    ]);
  });

  it("reads C# 12 collection-expression verbs in MapMethods and uppercases them", () => {
    const r = read({
      "Program.cs": `
        var app = WebApplication.Create();
        app.MapMethods("/items", ["get", "options"], () => "ok");
      `,
    });
    expect(r.warnings).toEqual([]);
    expect(r.routes.map((x) => [x.method, x.path])).toEqual([
      ["GET", "/items"],
      ["OPTIONS", "/items"],
    ]);
  });

  it("rejects extension chains deeper than one hop", () => {
    const r = read({
      "Program.cs": `
        var app = WebApplication.Create();
        app.MapOuter();
      `,
      "Ext.cs": `
        public static class Ext {
          public static void MapOuter(this IEndpointRouteBuilder a) {
            a.MapInner();
          }
          public static void MapInner(this IEndpointRouteBuilder b) {
            b.MapGet("/deep", () => "no");
          }
        }
      `,
    });
    expect(r.routes).toEqual([]);
    expect(r.warnings).toHaveLength(1);
    expect(r.warnings[0]!.code).toBe("route-minimal-api");
  });

  it("rejects extension methods whose name is not unique across the repo", () => {
    const r = read({
      "Program.cs": `
        var app = WebApplication.Create();
        app.MapDup();
      `,
      "A.cs": `
        public static class A {
          public static void MapDup(this IEndpointRouteBuilder r) { r.MapGet("/a", () => "no"); }
        }
      `,
      "B.cs": `
        public static class B {
          public static void MapDup() {}
        }
      `,
    });
    expect(r.routes).toEqual([]);
    expect(r.warnings).toHaveLength(1);
    expect(r.warnings[0]!.code).toBe("route-minimal-api");
  });

  it("rejects registrations inside lambdas, fields, and foreach/out/pattern-shadowed receivers", () => {
    const r = read({
      "Program.cs": `
        var app = WebApplication.Create();
        Configure(x => app.MapGet("/in-lambda", () => "no"));
        foreach (var app in items) { }
      `,
      "Other.cs": `
        public class Holder {
          private readonly WebApplication _app = WebApplication.Create();
          public void Run() {
            this._app.MapGet("/field", () => "no");
            var b = WebApplication.Create();
            if (TryGet(out var b)) { }
            b.MapGet("/out-rebound", () => "no");
            var c = WebApplication.Create();
            if (obj is string c) { }
            c.MapGet("/pattern-rebound", () => "no");
          }
        }
      `,
    });
    expect(r.routes).toEqual([]);
    expect(r.warnings.map((w) => [w.file, w.code])).toEqual([
      ["Program.cs", "route-minimal-api"],
      ["Other.cs", "route-minimal-api"],
      ["Other.cs", "route-minimal-api"],
      ["Other.cs", "route-minimal-api"],
    ]);
  });

  it("records registrations inside conditional blocks unconditionally (stated limit)", () => {
    const r = read({
      "Program.cs": `
        var app = WebApplication.Create();
        if (app.Environment.IsDevelopment()) {
          app.MapGet("/debug", () => "ok");
        }
      `,
    });
    expect(r.warnings).toEqual([]);
    expect(r.routes).toEqual([
      { method: "GET", path: "/debug", file: "Program.cs", line: 4, source: "declared" },
    ]);
  });

  it("never gives an inline lambda a handler", () => {
    const r = read({
      "Program.cs": `
        var app = WebApplication.Create();
        app.MapGet("/expr", () => "ok");
        app.MapPost("/block", (int a = 1, string b = "x") => { return a; });
      `,
    });
    expect(r.routes).toHaveLength(2);
    for (const route of r.routes) {
      expect(route.handler).toBeUndefined();
      expect("handler" in route).toBe(false);
    }
  });

  it("handles nested generics (>>) in type bases, local functions, and lambda shadows without leaking routes", () => {
    const r = read({
      "Program.cs": `
        var app = WebApplication.Create();
        async Task<List<int>> LocalHelper() {
          app.MapGet("/leaked-localfn", () => "no");
          return new List<int>();
        }
        var f = (Dictionary<string, List<int>> app, int x) => x;
        app.MapGet("/missed-shadow", () => "no");

        public class Bad : IRepo<List<int>> {
          public Bad() {
            WebApplication.Create().MapGet("/leaked-ctor", () => "no");
          }
          public int P {
            get {
              WebApplication.Create().MapGet("/leaked-prop", () => "no");
              return 1;
            }
          }
        }
      `,
    });
    expect(r.routes).toEqual([]);
    expect(r.warnings).toHaveLength(4);
    expect(r.warnings.every((w) => w.code === "route-minimal-api")).toBe(true);
  });

  it("catches receiver reassignments inside expression lambdas, nested blocks, and parenthesized calls", () => {
    const r = read({
      "A.cs": `
        var app = WebApplication.Create();
        Configure(() => app = WebApplication.Create());
        app.MapGet("/missed-lambda-reassign", () => "no");
      `,
      "B.cs": `
        var app = WebApplication.Create();
        Configure(() => { if (true) app = WebApplication.Create(); });
        app.MapGet("/missed-nested-reassign", () => "no");
      `,
      "C.cs": `
        var app = WebApplication.Create();
        Use(app = WebApplication.Create());
        app.MapGet("/missed-call-reassign", () => "no");
      `,
    });
    expect(r.routes).toEqual([]);
    expect(r.warnings).toHaveLength(3);
    expect(r.warnings.every((w) => w.code === "route-minimal-api")).toBe(true);
  });

  it("resolves root chained into MapGroup and generic fluent tails like AddEndpointFilter<T>()", () => {
    const r = read({
      "Program.cs": `
        var b = WebApplication.CreateBuilder(args);
        var g = b.Build().MapGroup("/v1").AddEndpointFilter<AuthFilter>();
        g.MapGet("/items", () => "ok");
        WebApplication.Create().MapGroup("/direct").AddEndpointFilter<LogFilter<int>>().MapPost("/go", () => "ok");
        var bad = g.WithTags("x").MapGroup("/sub");
        bad.MapGet("/nope", () => "no");
      `,
    });
    expect(r.routes.map((x) => [x.method, x.path, x.source])).toEqual([
      ["GET", "/v1/items", "declared"],
      ["POST", "/direct/go", "declared"],
    ]);
    expect(r.warnings).toHaveLength(1);
    expect(r.warnings[0]!.code).toBe("route-minimal-api");
  });
});
