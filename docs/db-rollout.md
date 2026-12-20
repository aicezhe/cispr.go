# Rolling the `integrate-seeds` state out to the real Supabase database

Run the steps **in this order**. Each block is a copy-paste block; **READ-ONLY** blocks change nothing, **WRITE** blocks change the database.
SQL goes into the Supabase SQL editor (or psql); `npm run …` commands go in the project folder, where `.env.local` points them at the real database.
Nothing here contains keys or connection strings.

Numbers below come from a throwaway local Postgres run of exactly this branch (empty DB → `db:migrate` → `events:seed`), not from the real database.

## Step 1 — look at what is applied (READ-ONLY)

Shows which migrations the real database has. Expect `0001_init` … `0011_prices_and_page_cache`, and the suggest-drafts migration under its **old** name `0012_suggest_drafts`.

```sql
select name, applied_at from go.schema_migrations order by name;
```

If you already see `0013_suggest_drafts` and no `0012_suggest_drafts`, skip step 2.

## Step 2 — rename the suggest-drafts migration record (WRITE)

The suggest-drafts migration was renumbered from 0012 to 0013 (0012 is now `0012_club_venues`). Without this rename `db:migrate` would think `0013_suggest_drafts` is new and re-run it. It only changes a bookkeeping row; expect `UPDATE 1`.

```sql
update go.schema_migrations set name = '0013_suggest_drafts' where name = '0012_suggest_drafts';
```

Then re-run step 1 (READ-ONLY): `0012_suggest_drafts` must be gone and `0013_suggest_drafts` present.

## Step 3 — apply the migrations (WRITE)

```bash
npm run db:migrate
```

It applies every `.up.sql` file whose name is not yet in `go.schema_migrations`, in name order. With step 2 done, exactly these six, printed as `applied <name>`:

| order | file | what it does |
|---|---|---|
| 1 | `0012_club_venues` | venue type `club`, columns `kind_detail`, `members_only`, `aliases` |
| 2 | `0014_cafe_venues` | type `cafe`, café kinds, columns `format`, `price_tier`, `source_note` |
| 3 | `0015_cinema_venues` | type `cinema`, kinds multiplex / arthouse / cineteca / chain |
| 4 | `0016_walk_venues` | type `walk`, walk kinds incl. church, columns `start_point`, `free` |
| 5 | `0017_boardgame_venues` | type `boardgames`, kinds ludopub / ludoteca / association / library / shop |
| 6 | `0018_sport_venues` | type `sport`, 14 sport kinds (university_cus … yoga_pilates) |
| 7 | `0019_trip_activity_value` | Mini App: new meetup type `trip` (enum value only) |
| 8 | `0020_trip_places` | Mini App: table `activity_trip` and the `places` view with it |
| 9 | `0021_usage_events` | table `usage_events` for admin-only aggregate usage statistics (docs/analytics.md) |
| 10 | `0022_meetup_private` | Mini App: column `meetups.is_private` (private meetups are not listed or announced) |

Each file wraps itself in `BEGIN … COMMIT`, so a file either applies fully or not at all; the runner stops at the first failure and the files before it stay applied. Every file lists all earlier values in its CHECK constraints, so the final `venues_type_check` / `venues_kind_detail_check` contain the union of everything. If it prints `nothing to apply`, the rollout was already done.

## Step 4 — check the connection and tables (READ-ONLY)

```bash
npm run db:check
```

`db:check` does **not** list migrations (use step 1 for that). A good result:

- `connected: db=… user=…` and a `PostgreSQL 16…` line (it connects);
- `public tables (N): …` is **unchanged** from before the rollout (the other app's tables are untouched);
- `go tables (…)` includes `schema_migrations`, `suggest_drafts`, `venues`, `events`, `app_state` and the `activity_*` tables.

Then re-run step 1: the list must now end with
`0012_club_venues, 0013_suggest_drafts, 0014_cafe_venues, 0015_cinema_venues, 0016_walk_venues, 0017_boardgame_venues, 0018_sport_venues, 0019_trip_activity_value, 0020_trip_places, 0021_usage_events, 0022_meetup_private`.

## Step 5 — load the places (WRITE)

```bash
npm run events:seed -- --no-describe --no-prices
```

Seeds sources, venues, clubs and all the new places from `data/*.json`, without any Anthropic calls (`--no-describe --no-prices`). It is idempotent: a second run prints `created: 0, updated: 0` for every new type. Expected lines (new types are exact):

```
cafes per city:      { milano: 43, parma: 30 }
cinemas per city:    { bologna: 12, milano: 14, parma: 4 }
walks per city:      Parma 5 walks + 5 churches, Milano 10 + 11, Bologna 10 + 12
sports per city:     { bologna: 21, milano: 33, parma: 11 }
boardgames per city: { bologna: 4, milano: 5, parma: 5 }
clubs per city:      { bologna: 19, milano: 19, parma: 21 }
```

Expected `go.venues` after the seed on an empty local database (`city × type`). In the real database the old Parma types (museum, gallery, palace, theatre, church, university_museum) may be higher if venues were added by hand or by approved suggestions; the **new** types must match exactly.

| type | Parma | Milano | Bologna | total |
|---|---|---|---|---|
| cafe | 30 | 43 | 0 | 73 |
| cinema | 4 | 14 | 12 | 30 |
| walk (incl. churches) | 10 | 21 | 22 | 53 |
| boardgames | 5 | 5 | 4 | 14 |
| sport | 11 | 33 | 21 | 65 |
| club | 21 | 19 | 19 | 59 |
| museum / gallery / palace / church / theatre / university_museum (Parma only) | 13 / 3 / 5 / 1 / 1 / 2 | – | – | 25 |

Sport per kind: Parma — martial_arts 3, tennis 2, yoga_pilates 2, bowling 1, climbing 1, swimming 1, university_cus 1. Milano — swimming 6, dance 5, climbing 4, martial_arts 4, run_club 4, billiards 2, tennis 2, university_cus 2, yoga_pilates 2, padel 1, team 1. Bologna — climbing 3, martial_arts 3, tennis 3, yoga_pilates 3, bowling 2, dance 1, facility 1, run_club 1, squash 1, swimming 1, team 1, university_cus 1.

## Step 6 — verify the counts (READ-ONLY)

`venues` has the columns `city` and `type` (checked in the schema), so this works as written:

```sql
select city, type, count(*) from go.venues group by city, type order by city, type;
```

Places without an address (expected: cafe 23, boardgames 5, sport 25, cinema 0):

```sql
select type, count(*) from go.venues where address is null and type in ('cafe', 'cinema', 'boardgames', 'sport') group by type order by type;
```

Sport kinds per city (compare with the per-kind numbers above):

```sql
select city, kind_detail, count(*) from go.venues where type = 'sport' group by city, kind_detail order by city, kind_detail;
```

The final constraints must mention `sport` and `boardgames` (and every older type):

```sql
select conname, pg_get_constraintdef(oid) from pg_constraint where conrelid = 'go.venues'::regclass and conname in ('venues_type_check', 'venues_kind_detail_check');
```

## Rollback notes per step

| step | reversible? | how / what is lost |
|---|---|---|
| 1, 4, 6 | nothing to undo | read-only |
| 2 rename | yes, fully | `update go.schema_migrations set name = '0012_suggest_drafts' where name = '0013_suggest_drafts';` — but only do this if you also go back to the old code |
| 3 migrate | yes, one file at a time, **not always without loss** | `npm run db:rollback` undoes the **last** applied migration (by name) and its `schema_migrations` row; run it repeatedly to go further back. `0018`, `0017`, `0016`, `0015`, `0014` do not delete rows: their places are turned into `permanent_place` with `kind_detail` cleared (and 0014/0016 drop their extra columns, losing that data). `0012_club_venues` **deletes all club venues** and drops `kind_detail`, `members_only`, `aliases`. `0013_suggest_drafts` **drops `suggest_drafts` and the suggest columns of `events`** (pending user suggestions are lost). |
| 5 seed | not automatic | the seed only inserts or fills in missing fields. Remove by type, for example `delete from go.venues where type = 'sport';` (**WRITE**; first `update go.events set venue_id = null where venue_id in (select id from go.venues where type = 'sport');` if any event points at them). After a `db:rollback` of 0018 the rows live on as `permanent_place`; re-seeding then skips them ("already a venue of type permanent_place"), so delete those rows first. |

`0020` down **deletes all trip meetups** (with their participants and invites) and drops `activity_trip`; `0019` down does nothing (PostgreSQL cannot drop an enum value, the unused `trip` stays). `0022` down drops `meetups.is_private` (private meetups become visible in the lists). `0021` down drops `usage_events` (the usage log is lost; nothing else depends on it).

Safest order if something must be undone: roll back with `npm run db:rollback` newest-first (0020 → 0012), never edit `schema_migrations` by hand except for the rename in step 2.
