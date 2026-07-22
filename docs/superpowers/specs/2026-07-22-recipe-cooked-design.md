# Per-recipe "Klar" in the weekly plan — design

Date: 2026-07-22

## Problem

A weekly plan lists its recipes, but nothing records which of them have been
cooked. Mid-week, the Veckans recept tab cannot show what is left to cook —
the user has to remember.

## Goals

1. Each recipe entry in a week's plan can be marked "Klar" (cooked) from the
   Veckans recept tab, and unmarked again.
2. The mark is per plan entry: the same dish planned twice in one week gets
   two independent checkmarks.
3. The tab shows a derived progress summary ("N av M klara").
4. The state persists in the plan document like everything else about a week.

## Non-goals

- No agent involvement: no tool reads or writes the cooked state, and it does
  not enter the system prompt or `plan_history`. (It rides along in the raw
  plan document `plan_get` returns, which is fine.) Purpose is progress
  tracking in the week view only.
- No record of *when* a dish was cooked — a boolean, not a cooking log.
- Plan `status` stays two-state (`new`/`ordered`); no auto-"week done" state
  when everything is cooked.

## Design

### 1. Type

Each entry in `WeeklyPlan.recipes` gains a flag:

```ts
recipes: { recipeId: number; name: string; cooked: boolean }[];
```

`PlanRecipeView` gains the same `cooked: boolean`, copied through the
`views.ts` join in both the exists and the missing branch (a dish that left
the database on a re-harvest was still cooked).

### 2. Store

`src/lib/server/plans/store.ts`:

- `createWeeklyPlan()` stamps `cooked: false` on every entry. Re-aggregating
  a week therefore resets the checkmarks, consistent with it already
  resetting `status` and `willysCart` — a re-aggregated week is a fresh plan.
- `load()` backfills a missing `cooked` to `false`. Unlike the `status`
  backfill (absent = the week was already ordered), there is no reason to
  claim an old plan's dishes were cooked — and a wrong checkmark defeats a
  progress tracker. Old weeks simply show unchecked.
- New `setRecipeCooked(weekId, index, cooked)`: load, fail if the week has no
  plan, fail if `index` is not an integer within `recipes`, save with the one
  entry updated.
- Mutations (`setRecipeCooked`, `setStatus`, `setWillysSnapshot`) are
  serialized through an internal promise chain, the `VerdictStore` pattern:
  per-recipe toggles invite two quick taps on different cards, and an
  unserialized load-modify-save would drop one. The chain is scoped to the
  store instance; the UI's writes all go through the one instance in the
  `[week]` route module, which is the race that matters.

### 3. API

`PATCH /api/plans/[week]` accepts exactly one of:

- `{ status: 'new' | 'ordered' }` — unchanged, or
- `{ recipeIndex: number, cooked: boolean }` — the new toggle.

Returning `{ plan }` as today. Malformed body or out-of-range index → 400
`bad_request`; no plan for the week → 404 `not_found`; invalid week id → 400,
all matching the existing handler.

### 4. Client store

`PlanViewStore.setRecipeCooked(index, cooked)` mirrors `setStatus`, with two
deliberate differences borrowed from the verdicts client:

- In-flight tracking is **per index** (a reactive set), not the global
  `saving` flag — only the tapped card's toggle disables, and a second tap on
  another card is not silently ignored.
- On response, only the affected entry's `cooked` is applied to `plan` and
  `recipes` (fresh objects — both are `$state.raw`), never the whole response
  document, so out-of-order responses cannot roll back another card's toggle.

A result arriving after the user switched week is dropped; errors surface in
the existing banner via `messageFor`.

### 5. UI

- `PlanRecipeCard.svelte`: a "Klar" toggle button overlaid on the card like
  the ordinal badge, outside the card's link so tapping it never navigates.
  Unchecked: outlined check icon + text "Klar". Checked: filled check icon +
  "Klar", and the card content dims. Also rendered on missing-recipe cards.
  `aria-pressed` carries the state for assistive tech.
- `PlanStatusBar.svelte`: a derived "N av M klara" line, via a new
  `cooked`/`total` count prop pair computed client-side in `PlanView` from
  the loaded recipes; no extra data or API.

### 6. Accessibility and colour blindness

Cooked state is carried by **icon shape (outlined vs filled) + dimming +
`aria-pressed`**; hue is decoration only and never the sole carrier. The
progress line restates the state in words.

### 7. Existing data

Existing plan documents lack the field and load as all-unchecked via the
backfill; no rewrite needed. `data/plans/` stays git-ignored.

## Testing

- Store: `createWeeklyPlan` stamps `cooked: false`; a legacy document loads
  with `cooked` backfilled to `false`; `setRecipeCooked` round-trips, fails
  cleanly for a missing week and for an out-of-range index; two overlapping
  toggles on different indices both persist (serialization).
- Views: `cooked` passes through `buildPlanRecipeViews` in both branches
  (`views.test.ts`).
- API route: verified over real HTTP against the dev server (toggle updates
  the entry; bad index → 400; unknown week → 404), not by unit test — same
  reasoning as the plan-status spec: the route is a thin adapter over
  `PlanStore` and the repo has no route-test harness.
- UI verified in the browser preview, including the no-navigation behaviour
  of the toggle and the progress line.

## Files touched

- `src/lib/plans/types.ts` — `cooked` on plan entries and `PlanRecipeView`
- `src/lib/server/plans/store.ts` (+ `store.test.ts`) — stamp, backfill,
  `setRecipeCooked`, mutation serialization
- `src/lib/server/plans/views.ts` (+ `views.test.ts`) — pass `cooked` through
- `src/routes/api/plans/[week]/+server.ts` — extended PATCH
- `src/lib/plans/plan-view.svelte.ts` — `setRecipeCooked`, in-flight set
- `src/lib/components/plan/PlanRecipeCard.svelte` — the toggle
- `src/lib/components/plan/PlanStatusBar.svelte` + `PlanView.svelte` —
  progress line
