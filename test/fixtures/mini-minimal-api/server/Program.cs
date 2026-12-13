using MiniMinimal.Endpoints;

var builder = WebApplication.CreateBuilder(args);
var app = builder.Build();

// Top-level verbs, fluent tail, multiline registration, and handlers
app.MapGet("/health", () => "ok");
app.MapPost("/items", (int page = 1, int size = 10) =>
{
    return page + size;
}).WithName("CreateItem").WithTags("Items");
app.MapPut("/items/{id:int}", ItemHandlers.GetById);
app.MapDelete("/items/{id:int}", Standalone);
app.MapPatch(
    "/items/{id:int}/name",
    (int id, string name = "x") => name
);

// Ambiguous method group (overloaded) -> no handler, no warning
app.MapGet("/overloaded", ItemHandlers.Overloaded);

// MapMethods: literal verb array (2 routes, lowercased in source) vs non-literal (warning)
app.MapMethods("/probe", new[] { "get", "head" }, () => "ok");
var dynVerbs = new[] { "OPTIONS" };
app.MapMethods("/bad-verbs", dynVerbs, () => "no");

// Groups: named, leading slash, no leading slash, trailing slash, nested, chained, tilde
var api = app.MapGroup("/api");
api.MapGet("/items", () => "list");
api.MapPost("items", () => "create");
api.MapGet("~/escape", () => "no");

var v1 = app.MapGroup("/v1/");
v1.MapGet("/tags", () => "tags");

var nested = api.MapGroup("/v2");
nested.MapGet("/items/{id:int}", (int id) => id);

app.MapGroup("/chained").WithTags("c").MapDelete("/old/{id}", (int id) => id);

// Extension methods (root and group, single call site each)
app.MapRootExtensions();
api.MapGroupedExtensions();

// Non-literal template -> route-template-not-literal
var dynPath = "/dyn";
app.MapGet(dynPath, () => "no");

// Comments and strings -> silent
// app.MapGet("/commented", () => "no");
var ignored = "app.MapPost(\"/in-string\", () => 1);";

// Undecided receiver shapes
var alias = app;
alias.MapGet("/u-alias", () => "no");
var helper = BuildApiGroup(app);
helper.MapGet("/u-helper", () => "no");
var tagged = api.WithTags("x");
tagged.MapGet("/u-withtags", () => "no");

var badPrefix = "/p";
var badGroup = app.MapGroup(badPrefix);
badGroup.MapGet("/u-badgroup", () => "no");

// Call sites for undecided extensions
api.MapNonThis(app);
app.MapTwice();
api.MapTwice();
UndecidedEndpoints.MapStaticCalled(app);

// Top-level local function -> undecided
void LocalReg(IEndpointRouteBuilder r)
{
    r.MapGet("/u-localfn", () => "no");
}

static RouteGroupBuilder BuildApiGroup(WebApplication a) => a.MapGroup("/built");

app.Run();
