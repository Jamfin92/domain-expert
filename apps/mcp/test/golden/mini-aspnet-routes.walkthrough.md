# Walkthrough: mini-aspnet-routes

> snapshot: <placeholder>

> Every claim must cite a graph fact (file:line); say "psq cannot see this" rather than guess.

Provider `efcore`: 31 routes (30 with a handler), 30 journeys in 11 areas, 0 client calls (0 matched to a route), 0 components, 4 entities, 10 entity refs; calls followed to depth 4.
Provenance: routes 30 attribute, 1 declared; calls 16 declared, 6 inferred (2 of them ambiguous); entity refs 10 inferred. Cite `inferred` facts as psq's inference, never as what the repo states.
Stack: languages csharp (declared; evidence: 25 .cs files); frameworks aspnet-core (attribute; evidence: ASP.NET attribute routes), ef-core (declared; evidence: DbContext RoutesDbContext); kinds api (declared; evidence: 31 extracted HTTP route(s)); databases RoutesDbContext [efcore] (declared; evidence: DbContext RoutesDbContext (4 entities)).
no client code read

## How to read this

- A journey is one route followed from the client code psq saw calling it, through its handler and the methods psq resolved from that handler, to the entities those methods mention.
- `(inferred)` marks a link psq inferred (matched by name, path or reference walk); the repo never states it. `(declared)` marks one the code states. `(inferred component)` marks a component whose `source` is inferred.
- "touches" means the code mentions the entity by name, not that it reads or writes it.
- Limit: A walkthrough joins only facts psq extracted: where a journey stops (no caller, an unresolved call, the depth cut, an inline handler), psq stopped seeing, which is not proof the code stops there.

## Journeys by area

### `bad` (1 journey)

- `GET /bad/ok` — route at Controllers/BadController.cs:19 (attribute)
  - handler: BadController.Fine at Controllers/BadController.cs:20
  - calls: none psq resolved
  - unresolved calls: 1
  - touches: none psq can see

### `gadgets` (5 journeys)

- `PUT /api/Gadgets/{id}/retire` — route at Controllers/GadgetsController.cs:22 (attribute)
  - handler: GadgetsController.Retire at Controllers/GadgetsController.cs:23
  - calls:
    - 1 · GadgetService.Retire (Services/GadgetService.cs:24) · called at Controllers/GadgetsController.cs:25 (inferred)
    - 1 · IGadgetService.Retire (Services/IGadgetService.cs:6) · called at Controllers/GadgetsController.cs:25
    - 2 · EmailNotifier.Send (Services/Notifiers.cs:7) · called at Services/GadgetService.cs:26 (inferred) (ambiguous)
    - 2 · INotifier.Send (Services/INotifier.cs:5) · called at Services/GadgetService.cs:26
    - 2 · SmsNotifier.Send (Services/Notifiers.cs:15) · called at Services/GadgetService.cs:26 (inferred) (ambiguous)
    - 2 · GadgetRepository.Remove (Repositories/GadgetRepository.cs:17) · called at Services/GadgetService.cs:27 (inferred)
    - 2 · IGadgetRepository.Remove (Repositories/IGadgetRepository.cs:8) · called at Services/GadgetService.cs:27
    - 3 · GadgetRepository.Load (Repositories/GadgetRepository.cs:15) · called at Repositories/GadgetRepository.cs:19
  - unresolved calls: 3
  - touches:
    - Gadget · depth 2 via GadgetRepository.Remove · mentioned at Repositories/GadgetRepository.cs:19 (inferred)
    - Sprocket · depth 2 via EmailNotifier.Send · mentioned at Services/Notifiers.cs:9 (inferred) (ambiguous)
    - Widget · depth 2 via SmsNotifier.Send · mentioned at Services/Notifiers.cs:17 (inferred) (ambiguous)
- `GET /api/Gadgets/calc` — route at Controllers/GadgetsController.cs:32 (attribute)
  - handler: GadgetsController.Calc at Controllers/GadgetsController.cs:33
  - calls:
    - 1 · Calculator.Add (Services/Calculator.cs:7) · called at Controllers/GadgetsController.cs:36
  - unresolved calls: 1
  - touches:
    - Widget · depth 1 via Calculator.Add · mentioned at Services/Calculator.cs:9 (inferred)
- `GET /api/Gadgets/{id}` — route at Controllers/GadgetsController.cs:19 (attribute)
  - handler: GadgetsController.Get at Controllers/GadgetsController.cs:20
  - calls:
    - 1 · GadgetService.Assemble (Services/GadgetService.cs:17) · called at Controllers/GadgetsController.cs:20 (inferred)
    - 1 · IGadgetService.Assemble (Services/IGadgetService.cs:5) · called at Controllers/GadgetsController.cs:20
    - 2 · GadgetRepository.Load (Repositories/GadgetRepository.cs:15) · called at Services/GadgetService.cs:19 (inferred)
    - 2 · IGadgetRepository.Load (Repositories/IGadgetRepository.cs:7) · called at Services/GadgetService.cs:19
    - 2 · GadgetService.Rebalance (Services/GadgetService.cs:30) · called at Services/GadgetService.cs:20
    - 3 · GadgetService.Settle (Services/GadgetService.cs:35) · called at Services/GadgetService.cs:32
  - unresolved calls: 2
  - touches:
    - Gadget · depth 1 via GadgetService.Assemble · mentioned at Services/GadgetService.cs:19 (inferred)
- `GET /api/Gadgets/deep` — route at Controllers/GadgetsController.cs:29 (attribute)
  - handler: GadgetsController.Deep at Controllers/GadgetsController.cs:30
  - calls:
    - 1 · Chain.Step0 (Services/Chain.cs:7) · called at Controllers/GadgetsController.cs:30
    - 2 · Chain.Step1 (Services/Chain.cs:8) · called at Services/Chain.cs:7
    - 3 · Chain.Step2 (Services/Chain.cs:9) · called at Services/Chain.cs:8
    - 4 · Chain.Step3 (Services/Chain.cs:10) · called at Services/Chain.cs:9
  - unresolved calls: 1
  - walk cut at depth 4
  - touches: none psq can see
- `GET /api/Gadgets/{id}/opaque` — route at Controllers/GadgetsController.cs:39 (attribute)
  - handler: GadgetsController.Opaque at Controllers/GadgetsController.cs:40
  - calls: none psq resolved
  - unresolved calls: 3
  - touches: none psq can see

### `health` (1 journey)

- `GET /health` — route at Controllers/WidgetsController.cs:35 (attribute)
  - handler: WidgetsController.Health at Controllers/WidgetsController.cs:36
  - calls: none psq resolved
  - unresolved calls: 1
  - touches: none psq can see

### `legacy` (1 journey)

- `GET /legacy/items` — route at Controllers/LegacyController.cs:6 (attribute)
  - handler: LegacyController.Items at Controllers/LegacyController.cs:7
  - calls: none psq resolved
  - touches: none psq can see

### `m1` (1 journey)

- `GET /m1/x` — route at Controllers/MultiController.cs:9 (attribute)
  - handler: MultiController.X at Controllers/MultiController.cs:10
  - calls: none psq resolved
  - unresolved calls: 1
  - touches: none psq can see

### `m2` (1 journey)

- `GET /m2/x` — route at Controllers/MultiController.cs:9 (attribute)
  - handler: MultiController.X at Controllers/MultiController.cs:10
  - calls: none psq resolved
  - unresolved calls: 1
  - touches: none psq can see

### `partial` (1 journey)

- `GET /partial/one` — route at Controllers/PartialController.Actions.cs:7 (attribute)
  - handler: PartialController.One at Controllers/PartialController.Actions.cs:8
  - calls: none psq resolved
  - unresolved calls: 1
  - touches: none psq can see

### `ping` (1 journey)

- `GET /api/ping` — route at Controllers/WidgetsController.cs:38 (attribute)
  - handler: WidgetsController.Ping at Controllers/WidgetsController.cs:39
  - calls: none psq resolved
  - unresolved calls: 1
  - touches: none psq can see

### `reports` (3 journeys)

- `GET /v1/Reports/ByYear/{year}` — route at Controllers/ReportsController.cs:11 (attribute)
  - handler: ReportsController.ByYear at Controllers/ReportsController.cs:12
  - calls: none psq resolved
  - unresolved calls: 1
  - touches: none psq can see
- `GET /v1/Reports/Summary` — route at Controllers/ReportsController.cs:8 (attribute)
  - handler: ReportsController.Summary at Controllers/ReportsController.cs:9
  - calls: none psq resolved
  - unresolved calls: 1
  - touches: none psq can see
- `GET /v1/Reports/Totals` — route at Controllers/ReportsController.cs:15 (attribute)
  - handler: ReportsController.Sums at Controllers/ReportsController.cs:16
  - calls: none psq resolved
  - unresolved calls: 1
  - touches: none psq can see

### `verbs` (1 journey)

- `GET /verbs/kept` — route at Controllers/VerbsController.cs:11 (attribute)
  - handler: VerbsController.Kept at Controllers/VerbsController.cs:12
  - calls: none psq resolved
  - unresolved calls: 1
  - touches: none psq can see

### `widgets` (14 journeys)

- `GET /api/Widgets` — route at Controllers/WidgetsController.cs:13 (attribute)
  - handler: WidgetsController.List at Controllers/WidgetsController.cs:14
  - calls: none psq resolved
  - unresolved calls: 1
  - touches:
    - Widget · depth 0 via WidgetsController.List · mentioned at Controllers/WidgetsController.cs:14 (inferred)
- `POST /api/Widgets` — route at Controllers/WidgetsController.cs:23 (attribute)
  - handler: WidgetsController.Create at Controllers/WidgetsController.cs:24
  - calls: none psq resolved
  - unresolved calls: 1
  - touches:
    - Widget · depth 0 via WidgetsController.Create · mentioned at Controllers/WidgetsController.cs:24 (inferred)
- `GET /api/Widgets/{id:int}` — route at Controllers/WidgetsController.cs:16 (attribute)
  - handler: WidgetsController.Get at Controllers/WidgetsController.cs:17
  - calls: none psq resolved
  - unresolved calls: 1
  - touches:
    - Widget · depth 0 via WidgetsController.Get · mentioned at Controllers/WidgetsController.cs:19 (inferred)
- `DELETE /api/Widgets` — route at Controllers/WidgetsController.cs:61 (attribute)
  - handler: WidgetsController.OnlyName at Controllers/WidgetsController.cs:62
  - calls: none psq resolved
  - unresolved calls: 1
  - touches: none psq can see
- `GET /api/Widgets/a` — route at Controllers/WidgetsController.cs:45 (attribute)
  - handler: WidgetsController.Multi at Controllers/WidgetsController.cs:47
  - calls: none psq resolved
  - unresolved calls: 1
  - touches: none psq can see
- `POST /api/Widgets/b` — route at Controllers/WidgetsController.cs:46 (attribute)
  - handler: WidgetsController.Multi at Controllers/WidgetsController.cs:47
  - calls: none psq resolved
  - unresolved calls: 1
  - touches: none psq can see
- `GET /api/Widgets/by-code/{code:regex(^[a-z]+$)}` — route at Controllers/WidgetsController.cs:49 (attribute)
  - handler: WidgetsController.ByCode at Controllers/WidgetsController.cs:50
  - calls: none psq resolved
  - unresolved calls: 1
  - touches: none psq can see
- `GET /api/Widgets/lit[x]` — route at Controllers/WidgetsController.cs:52 (attribute)
  - handler: WidgetsController.Literal at Controllers/WidgetsController.cs:53
  - calls: none psq resolved
  - unresolved calls: 1
  - touches: none psq can see
- `GET /api/Widgets/named` — route at Controllers/WidgetsController.cs:58 (attribute)
  - handler: WidgetsController.Named at Controllers/WidgetsController.cs:59
  - calls: none psq resolved
  - unresolved calls: 1
  - touches: none psq can see
- `GET /api/Widgets/q` — route at Controllers/WidgetsController.cs:55 (attribute)
  - handler: WidgetsController.Qualified at Controllers/WidgetsController.cs:56
  - calls: none psq resolved
  - unresolved calls: 1
  - touches: none psq can see
- `GET /api/Widgets/search` — route at Controllers/WidgetsController.cs:41 (attribute)
  - handler: WidgetsController.Search at Controllers/WidgetsController.cs:43
  - calls: none psq resolved
  - unresolved calls: 1
  - touches: none psq can see
- `DELETE /api/Widgets/{id}` — route at Controllers/WidgetsController.cs:29 (attribute)
  - handler: WidgetsController.Remove at Controllers/WidgetsController.cs:30
  - calls: none psq resolved
  - unresolved calls: 1
  - touches: none psq can see
- … 2 more journeys not shown in this area (use walkthrough {"area":"widgets"})

## Where the trail stops

- routes with no handler psq could name: 1
  - `GET /ping` at Program.cs:5
- client calls that match no route psq read (unmatched): 0
- matched client calls attributed to no component (unattributed): 0

## What psq cannot see

- psq reads declarations and source text only: it has no runtime data, so query counts, latency, row volumes and index usage are invisible.
- entityRefs are MENTIONS of an entity name inside method bodies, not call sites, and are matched by name only: a same-named class elsewhere is reported as a ref.
- Constructor bodies, comments and #if blocks are not scanned for entity refs.
- Calls are resolved syntactically (DI fields typed by repo interfaces, this/static calls); unresolved calls are counted, not followed, and overloads are not distinguished.
- psq reads ASP.NET attribute routes and readable minimal-API registrations (MapGet, MapPost, ...). Conventional routing (MapControllerRoute) and undecided minimal-API registrations are not read; they surface as warnings.

> Every claim must cite a graph fact (file:line); say "psq cannot see this" rather than guess.
