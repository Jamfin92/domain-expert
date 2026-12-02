# Domain brief: mini-aspnet-routes

> snapshot: <placeholder>

> Every claim must cite a graph fact (file:line); say "psq cannot see this" rather than guess.

Provider `efcore`, context `RoutesDbContext`: 4 entities, 0 relations, 30 routes, 0 client calls, 0 components, 10 entity refs, 11 warnings.
Provenance: routes 30 attribute; calls 16 declared, 6 inferred (2 of them ambiguous); entity refs 10 inferred. Cite `inferred` facts as psq's inference, never as what the repo states.

## Areas (districts by `single`)

- **all** (4): Gadget, Part, Sprocket, Widget

## Entities and relations

- **Gadget** (Models/Gadget.cs) — 2 fields; no relations
- **Part** (Models/Part.cs) — 2 fields; no relations
- **Sprocket** (Models/Sprocket.cs) — 2 fields; no relations
- **Widget** (Models/Widget.cs) — 2 fields; no relations

## Routes

Groups: api (20), bad (1), health (1), legacy (1), m1 (1), m2 (1), partial (1), v1 (3), verbs (1)
- `GET /bad/ok` (Controllers/BadController.cs:19) → BadController.Fine (Controllers/BadController.cs:20)
- `GET /api/Gadgets/{id}` (Controllers/GadgetsController.cs:19) → GadgetsController.Get (Controllers/GadgetsController.cs:20)
- `PUT /api/Gadgets/{id}/retire` (Controllers/GadgetsController.cs:22) → GadgetsController.Retire (Controllers/GadgetsController.cs:23)
- `GET /api/Gadgets/deep` (Controllers/GadgetsController.cs:29) → GadgetsController.Deep (Controllers/GadgetsController.cs:30)
- `GET /api/Gadgets/calc` (Controllers/GadgetsController.cs:32) → GadgetsController.Calc (Controllers/GadgetsController.cs:33)
- `GET /api/Gadgets/{id}/opaque` (Controllers/GadgetsController.cs:39) → GadgetsController.Opaque (Controllers/GadgetsController.cs:40)
- `GET /legacy/items` (Controllers/LegacyController.cs:6) → LegacyController.Items (Controllers/LegacyController.cs:7)
- `GET /m1/x` (Controllers/MultiController.cs:9) → MultiController.X (Controllers/MultiController.cs:10)
- `GET /m2/x` (Controllers/MultiController.cs:9) → MultiController.X (Controllers/MultiController.cs:10)
- `GET /partial/one` (Controllers/PartialController.Actions.cs:7) → PartialController.One (Controllers/PartialController.Actions.cs:8)
- `GET /v1/Reports/Summary` (Controllers/ReportsController.cs:8) → ReportsController.Summary (Controllers/ReportsController.cs:9)
- `GET /v1/Reports/ByYear/{year}` (Controllers/ReportsController.cs:11) → ReportsController.ByYear (Controllers/ReportsController.cs:12)
- `GET /v1/Reports/Totals` (Controllers/ReportsController.cs:15) → ReportsController.Sums (Controllers/ReportsController.cs:16)
- `GET /verbs/kept` (Controllers/VerbsController.cs:11) → VerbsController.Kept (Controllers/VerbsController.cs:12)
- `GET /api/Widgets` (Controllers/WidgetsController.cs:13) → WidgetsController.List (Controllers/WidgetsController.cs:14)
- `GET /api/Widgets/{id:int}` (Controllers/WidgetsController.cs:16) → WidgetsController.Get (Controllers/WidgetsController.cs:17)
- `POST /api/Widgets` (Controllers/WidgetsController.cs:23) → WidgetsController.Create (Controllers/WidgetsController.cs:24)
- `PUT /api/Widgets/{id}` (Controllers/WidgetsController.cs:26) → WidgetsController.Update (Controllers/WidgetsController.cs:27)
- `DELETE /api/Widgets/{id}` (Controllers/WidgetsController.cs:29) → WidgetsController.Remove (Controllers/WidgetsController.cs:30)
- `PATCH /api/Widgets/{id}/rename` (Controllers/WidgetsController.cs:32) → WidgetsController.Rename (Controllers/WidgetsController.cs:33)
- `GET /health` (Controllers/WidgetsController.cs:35) → WidgetsController.Health (Controllers/WidgetsController.cs:36)
- `GET /api/ping` (Controllers/WidgetsController.cs:38) → WidgetsController.Ping (Controllers/WidgetsController.cs:39)
- `GET /api/Widgets/search` (Controllers/WidgetsController.cs:41) → WidgetsController.Search (Controllers/WidgetsController.cs:43)
- `GET /api/Widgets/a` (Controllers/WidgetsController.cs:45) → WidgetsController.Multi (Controllers/WidgetsController.cs:47)
- `POST /api/Widgets/b` (Controllers/WidgetsController.cs:46) → WidgetsController.Multi (Controllers/WidgetsController.cs:47)
- `GET /api/Widgets/by-code/{code:regex(^[a-z]+$)}` (Controllers/WidgetsController.cs:49) → WidgetsController.ByCode (Controllers/WidgetsController.cs:50)
- `GET /api/Widgets/lit[x]` (Controllers/WidgetsController.cs:52) → WidgetsController.Literal (Controllers/WidgetsController.cs:53)
- `GET /api/Widgets/q` (Controllers/WidgetsController.cs:55) → WidgetsController.Qualified (Controllers/WidgetsController.cs:56)
- `GET /api/Widgets/named` (Controllers/WidgetsController.cs:58) → WidgetsController.Named (Controllers/WidgetsController.cs:59)
- `DELETE /api/Widgets` (Controllers/WidgetsController.cs:61) → WidgetsController.OnlyName (Controllers/WidgetsController.cs:62)

## Flow (route → handler → entities reached through resolved calls, depth ≤ 4)

- `PUT /api/Gadgets/{id}/retire` → GadgetsController.Retire (Controllers/GadgetsController.cs:23): Gadget (depth 2 via GadgetRepository.Remove), Sprocket (depth 2 via EmailNotifier.Send, ambiguous), Widget (depth 2 via SmsNotifier.Send, ambiguous)
- `GET /api/Gadgets/calc` → GadgetsController.Calc (Controllers/GadgetsController.cs:33): Widget (depth 1 via Calculator.Add)
- `GET /api/Gadgets/{id}` → GadgetsController.Get (Controllers/GadgetsController.cs:20): Gadget (depth 1 via GadgetService.Assemble)
- `GET /api/Widgets` → WidgetsController.List (Controllers/WidgetsController.cs:14): Widget
- `GET /api/Widgets/{id:int}` → WidgetsController.Get (Controllers/WidgetsController.cs:17): Widget
- `POST /api/Widgets` → WidgetsController.Create (Controllers/WidgetsController.cs:24): Widget
- 24 more routes with named handlers reach no entity psq can see (calls psq cannot resolve are not followed)
- calls are resolved syntactically (DI fields typed by repo interfaces, this/static calls); 41 calls in 39 methods are unresolved and not followed; overloads are not distinguished; "ambiguous" marks a path through an interface with several implementers

## Client-call wiring

- no client code read

## Feature areas (from route paths) and how they lead into each other

- **bad** (route): 1 route (`GET /bad/ok`); entities: none mentioned directly
- **gadgets** (route): 5 routes (`GET /api/Gadgets/calc`, `GET /api/Gadgets/deep`, `GET /api/Gadgets/{id}`, `GET /api/Gadgets/{id}/opaque`, … 1 more); entities: none mentioned directly
- **health** (route): 1 route (`GET /health`); entities: none mentioned directly
- **legacy** (route): 1 route (`GET /legacy/items`); entities: none mentioned directly
- **m1** (route): 1 route (`GET /m1/x`); entities: none mentioned directly
- **m2** (route): 1 route (`GET /m2/x`); entities: none mentioned directly
- **partial** (route): 1 route (`GET /partial/one`); entities: none mentioned directly
- **ping** (route): 1 route (`GET /api/ping`); entities: none mentioned directly
- **reports** (route): 3 routes (`GET /v1/Reports/ByYear/{year}`, `GET /v1/Reports/Summary`, `GET /v1/Reports/Totals`); entities: none mentioned directly
- **verbs** (route): 1 route (`GET /verbs/kept`); entities: none mentioned directly
- **widgets** (route): 14 routes (`DELETE /api/Widgets`, `DELETE /api/Widgets/{id}`, `GET /api/Widgets`, `GET /api/Widgets/a`, … 10 more); entities: Widget
- no cross-area edges psq can see
- an area's entities are those its handlers mention directly by name; the Flow section follows calls

## Hot spots

Most-mentioned entities (mentions by name, not call sites):
- Widget: 5 mentions (declared Models/Widget.cs)
- Gadget: 3 mentions (declared Models/Gadget.cs)
- Part: 1 mentions (declared Models/Part.cs)
- Sprocket: 1 mentions (declared Models/Sprocket.cs)

Methods touching the most entities (at least 2; line is the first mention, not the declaration):
- none

Most-connected entities by relations:
- none

Entities with no relations: Gadget, Part, Sprocket, Widget

## Coverage

- entities: complete (readers efcore; roots .; 25 files)
- relations: none-found (readers efcore; roots .; 25 files) — no relationship found among 4 entities of RoutesDbContext
- shapes: none-found (readers csharp-shapes; roots .; 25 files) — no C# class, record, interface or enum outside the entity set among 25 .cs files
- routes: complete (readers aspnet-routes; roots .; 25 files)
- clientCalls: not-read — no TypeScript reader runs under provider efcore
- components: not-read — no TypeScript reader runs under provider efcore
- entityRefs: complete (readers entity-refs; roots .; 25 files)
- calls: complete (readers csharp-calls; roots .; 25 files)
- pairing: not-read — no shapes to pair against the entities
- basis: 25 .cs (0 under test paths), 0 .csproj (0 under test paths), 0 .ts/.tsx (0 under test paths); package.json no; tsconfig.json no

## Warnings and what psq cannot see

- by code: route-inherited-not-read 2, route-accept-verbs 1, route-action-name-undecided 1, route-any-verb 1, route-area-not-read 1, route-conventional 1, route-minimal-api 1, route-template-invalid 1, route-template-not-literal 1, route-verb-undecided 1
- warning [route-minimal-api] Program.cs:5: minimal API MapGet(...) is not read; routes registered this way are not extracted
- warning [route-conventional] Program.cs:6: conventional routing MapControllerRoute(...) is not read; routes registered this way are not extracted
- warning [route-area-not-read] Controllers/AuditController.cs:7: controller AuditController is in an area ([Area]); area routes are not read
- warning [route-template-invalid] Controllers/BadController.cs:8: BadController.Tok: unsupported token [unknown] in template "bad/[unknown]/x"; route not read
- warning [route-template-not-literal] Controllers/BadController.cs:11: BadController.Lit has a template that is not a plain string literal; route not read
- warning [route-any-verb] Controllers/BadController.cs:14: BadController.Verbless has [Route] and no HTTP method attribute, so it accepts every verb; route not read
- warning [route-verb-undecided] Controllers/BadController.cs:17: public method BadController.Undecided has no HTTP method attribute; whether it is an action under the class [Route] was not decided
- warning [route-action-name-undecided] Controllers/BadController.cs:26: AsyncController.FetchAsync: template uses [action] on a method ending in Async; MVC may trim that suffix depending on a framework option psq cannot see; route not read
- warning [route-inherited-not-read] Controllers/ChildController.cs:6: abstract controller BaseApiController declares actions; actions inherited by derived controllers are not read
- warning [route-inherited-not-read] Controllers/ChildController.cs:12: controller ChildController inherits [Route] from BaseApiController; inherited class routes are not read
- warning [route-accept-verbs] Controllers/VerbsController.cs:9: VerbsController.Both uses [AcceptVerbs]; the route was not read
- cannot see: psq reads declarations and source text only: it has no runtime data, so query counts, latency, row volumes and index usage are invisible.
- cannot see: entityRefs are MENTIONS of an entity name inside method bodies, not call sites, and are matched by name only: a same-named class elsewhere is reported as a ref.
- cannot see: Constructor bodies, comments and #if blocks are not scanned for entity refs.
- cannot see: Calls are resolved syntactically (DI fields typed by repo interfaces, this/static calls); unresolved calls are counted, not followed, and overloads are not distinguished.
- cannot see: psq reads ASP.NET ATTRIBUTE routes only. Conventional routing (MapControllerRoute) and minimal APIs (MapGet, MapPost, ...) are not read; they surface as warnings.

> Every claim must cite a graph fact (file:line); say "psq cannot see this" rather than guess.
