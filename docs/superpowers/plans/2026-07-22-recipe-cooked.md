# Per-recipe "Klar" in the weekly plan — implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let the user mark each recipe entry in a week's plan as "Klar" (cooked) from the Veckans recept tab, persisted in the plan document, with a progress line in the status bar.

**Architecture:** `cooked: boolean` on every entry in `WeeklyPlan.recipes` (legacy docs backfill to `false` on load); new `PlanStore.setRecipeCooked` with all plan mutations serialized through a promise chain (the `VerdictStore` pattern); a second `PATCH /api/plans/[week]` body shape `{ recipeIndex, cooked }`; a toggle button overlaid on each `PlanRecipeCard` outside the card's link; per-index in-flight tracking in `PlanViewStore` applying only the affected entry from each response. `plan_history` strips the flag so it never reaches the agent.

**Tech Stack:** SvelteKit 2 + Svelte 5 runes, TypeScript, Vitest (server project), plain CSS. Spec: `docs/superpowers/specs/2026-07-22-recipe-cooked-design.md`.

**Environment note (every task):** the default Node is too old for this repo. Prefix every command with the repo's Node 24.9.0, e.g.:

```bash
export PATH="$HOME/.nvm/versions/node/v24.9.0/bin:$PATH"
```

Run all commands from the repo root `/Users/hellman/Sources/Hellsoft/dinner-planner-assistant`.

**Svelte note:** for every task that edits a `.svelte` or `.svelte.ts` file, validate the edited file with the `mcp__plugin_svelte_svelte__svelte-autofixer` MCP tool after editing (paste the file's full source; apply any fixes it reports and re-run until clean). This is a project requirement from the svelte plugin.

---

### Task 1: `cooked` on plan entries — types, store, history

The store stamps `cooked: false` on new plans, backfills legacy documents, gains `setRecipeCooked`, and serializes all mutations. `buildPlanHistory` strips the flag (it is UI state, not agent context) — the existing history test `summarizes plans newest first` asserts the exact entry shape with `toEqual`, so it doubles as the leak guard and will fail between the store change and the history change; both land in this task.

**Files:**
- Modify: `src/lib/plans/types.ts:27-28` (the `recipes` field)
- Modify: `src/lib/server/plans/store.ts`
- Modify: `src/lib/server/plans/history.ts:48`
- Test: `src/lib/server/plans/store.test.ts`
- Test: `src/lib/server/plans/history.test.ts`

- [ ] **Step 1: Write the failing store tests**

In `src/lib/server/plans/store.test.ts`:

Add to the imports from `./store`:

```ts
import { createWeeklyPlan, PlanRecipeIndexError, PlanStore, PlanStoreError } from './store';
```

Add a two-recipe fixture right after the existing `LIST` constant (index tests and overlap tests need two entries):

```ts
const TWO_RECIPES: ShoppingList = {
	...LIST,
	recipes: [
		{ recipeId: 100575, name: 'Grillad fläskkotlett' },
		{ recipeId: 100862, name: 'Krämig kycklinggryta' }
	]
};
```

Replace the whole existing test `'wraps the shopping list without mutating it'` (in the `createWeeklyPlan` describe block) with:

```ts
	it('wraps the shopping list without mutating it', () => {
		const plan = createWeeklyPlan(LIST, '2026-W29');
		expect(plan.version).toBe(1);
		expect(plan.servings).toBe(4);
		expect(plan.recipes).toEqual(LIST.recipes.map((r) => ({ ...r, cooked: false })));
		expect(LIST.recipes[0]).not.toHaveProperty('cooked'); // input untouched
		expect(plan.shoppingList.items).toEqual(LIST.items);
		expect(plan.shoppingList.pantryStaples).toEqual(LIST.pantryStaples);
	});
```

Add these tests inside the `PlanStore` describe block, after `'refuses to set a status when the week has no plan'`:

```ts
	it('marks a recipe entry as cooked and back again', async () => {
		await store.save(createWeeklyPlan(TWO_RECIPES, '2026-W29'));

		const cooked = await store.setRecipeCooked('2026-W29', 1, true);
		expect(cooked.recipes.map((r) => r.cooked)).toEqual([false, true]);
		await expect(store.load('2026-W29')).resolves.toMatchObject({
			recipes: [{ cooked: false }, { cooked: true }]
		});

		await store.setRecipeCooked('2026-W29', 1, false);
		const reverted = await store.load('2026-W29');
		expect(reverted?.recipes.map((r) => r.cooked)).toEqual([false, false]);
	});

	it('refuses to mark a recipe when the week has no plan', async () => {
		await expect(store.setRecipeCooked('2026-W30', 0, true)).rejects.toThrow(/no plan/i);
	});

	it('rejects an index that points outside the recipe list', async () => {
		await store.save(createWeeklyPlan(LIST, '2026-W29'));
		await expect(store.setRecipeCooked('2026-W29', 1, true)).rejects.toThrow(PlanRecipeIndexError);
		await expect(store.setRecipeCooked('2026-W29', -1, true)).rejects.toThrow(PlanRecipeIndexError);
		await expect(store.setRecipeCooked('2026-W29', 0.5, true)).rejects.toThrow(
			PlanRecipeIndexError
		);
	});

	it('reads a plan written before cooked flags existed as all-uncooked', async () => {
		const plan = createWeeklyPlan(LIST, '2026-W29');
		const legacy = { ...plan, recipes: [{ recipeId: 100575, name: 'Grillad fläskkotlett' }] };
		await writeFile(path.join(dir, '2026-W29.json'), JSON.stringify(legacy, null, 2));

		const loaded = await store.load('2026-W29');
		expect(loaded?.recipes).toEqual([
			{ recipeId: 100575, name: 'Grillad fläskkotlett', cooked: false }
		]);
	});

	it('does not drop one of two overlapping cooked toggles', async () => {
		await store.save(createWeeklyPlan(TWO_RECIPES, '2026-W29'));

		await Promise.all([
			store.setRecipeCooked('2026-W29', 0, true),
			store.setRecipeCooked('2026-W29', 1, true)
		]);

		const loaded = await store.load('2026-W29');
		expect(loaded?.recipes.map((r) => r.cooked)).toEqual([true, true]);
	});

	it('keeps the cooked flags when a Willys snapshot is recorded', async () => {
		await store.save(createWeeklyPlan(TWO_RECIPES, '2026-W29'));
		await store.setRecipeCooked('2026-W29', 0, true);

		const updated = await store.setWillysSnapshot('2026-W29', SNAPSHOT);

		expect(updated.recipes.map((r) => r.cooked)).toEqual([true, false]);
	});
```

- [ ] **Step 2: Write the failing history test**

In `src/lib/server/plans/history.test.ts`, add inside the `buildPlanHistory` describe block, after `'omits the bulky shopping list and cart snapshot'`:

```ts
	it('does not leak the per-entry cooked flag to the agent', async () => {
		await seed('2026-W30', [{ recipeId: 1, name: 'Lax' }]);
		await store.setRecipeCooked('2026-W30', 0, true);

		const [summary] = await buildPlanHistory(store, 8);

		expect(summary.recipes).toEqual([{ recipeId: 1, name: 'Lax' }]);
	});
```

- [ ] **Step 3: Run the tests to verify they fail**

```bash
npm test -- src/lib/server/plans/store.test.ts src/lib/server/plans/history.test.ts
```

Expected: FAIL — `PlanRecipeIndexError` is not exported, `setRecipeCooked` does not exist, and the updated `wraps the shopping list` assertion fails (no `cooked` stamped yet). TypeScript errors count as failure here.

- [ ] **Step 4: Update the type**

In `src/lib/plans/types.ts`, replace the `recipes` field of `WeeklyPlan` (currently the comment + field at lines 27–28):

```ts
	/** Chosen recipes in input order; duplicates allowed (same dish twice).
	 * `cooked` is the per-entry "Klar" checkmark set from the Veckans recept
	 * tab; documents predating the field load as false — see PlanStore.load. */
	recipes: { recipeId: number; name: string; cooked: boolean }[];
```

- [ ] **Step 5: Implement the store changes**

In `src/lib/server/plans/store.ts`:

**5a.** Add the error subclass directly under `PlanStoreError`:

```ts
export class PlanStoreError extends Error {}

/** The index does not point at a recipe entry in the week's plan — a caller
 * mistake (HTTP 400), unlike a missing plan document (404). */
export class PlanRecipeIndexError extends PlanStoreError {}
```

**5b.** In `createWeeklyPlan`, change the `recipes` line:

```ts
		recipes: list.recipes.map((recipe) => ({ ...recipe, cooked: false })),
```

**5c.** Update `isWeeklyPlanShape`'s type predicate so legacy entries without `cooked` type-check (the runtime checks are unchanged — entries are not individually validated today, and this feature does not start doing so):

```ts
function isWeeklyPlanShape(value: unknown): value is Omit<WeeklyPlan, 'status' | 'recipes'> & {
	status?: PlanStatus;
	recipes: { recipeId: number; name: string; cooked?: boolean }[];
} {
```

**5d.** In `load()`, add the backfill to the returned object:

```ts
		return {
			...parsed,
			status: parsed.status ?? 'ordered',
			// Entries written before the "Klar" checkmark existed load as uncooked —
			// unlike the status backfill, claiming an old dish was cooked would make
			// the progress tracker lie.
			recipes: parsed.recipes.map((recipe) => ({ ...recipe, cooked: recipe.cooked ?? false })),
			willysCart: normalizeSnapshot(parsed.willysCart)
		};
```

**5e.** Replace the existing `setStatus` and `setWillysSnapshot` methods with a serialized `#update` plus three thin mutators (this is the whole tail of the class):

```ts
	/** Serializes read-modify-write cycles. Two rapid "Klar" taps on different
	 * cards issue overlapping PATCHes, and interleaving their load-modify-save
	 * would silently drop whichever loaded first. Scoped to this instance — the
	 * UI's writes all flow through the one store in the [week] route module. */
	#writes: Promise<unknown> = Promise.resolve();

	/** Queue a load-modify-save cycle behind any in-flight one. A failed write
	 * does not poison the queue for the next caller. */
	#update(
		weekId: string,
		missing: string,
		mutate: (plan: WeeklyPlan) => WeeklyPlan
	): Promise<WeeklyPlan> {
		const next = this.#writes
			.catch(() => {})
			.then(async () => {
				const plan = await this.load(weekId);
				if (!plan) throw new PlanStoreError(missing);
				const { plan: saved } = await this.save(mutate(plan));
				return saved;
			});
		this.#writes = next;
		return next;
	}

	/** Set an existing week's lifecycle status (new ⇄ ordered). */
	async setStatus(weekId: string, status: PlanStatus): Promise<WeeklyPlan> {
		return this.#update(weekId, `No plan for week ${weekId} — nothing to mark.`, (plan) => ({
			...plan,
			status
		}));
	}

	/** Set one entry's "Klar" checkmark on an existing week's plan. */
	async setRecipeCooked(weekId: string, index: number, cooked: boolean): Promise<WeeklyPlan> {
		return this.#update(weekId, `No plan for week ${weekId} — nothing to mark.`, (plan) => {
			if (!Number.isInteger(index) || index < 0 || index >= plan.recipes.length) {
				throw new PlanRecipeIndexError(
					`No recipe at index ${index} — the ${weekId} plan has ${plan.recipes.length} recipes.`
				);
			}
			return {
				...plan,
				recipes: plan.recipes.map((recipe, i) => (i === index ? { ...recipe, cooked } : recipe))
			};
		});
	}

	/** Attach a Willys cart snapshot to an existing week's plan. */
	async setWillysSnapshot(weekId: string, snapshot: WillysCartSnapshot): Promise<WeeklyPlan> {
		return this.#update(
			weekId,
			`No plan for week ${weekId} — aggregate the week's recipes first.`,
			(plan) => ({ ...plan, willysCart: snapshot })
		);
	}
```

(The `Set an existing week's...` docstrings replace the existing ones; `delete` and everything above it stay as they are.)

- [ ] **Step 6: Implement the history strip**

In `src/lib/server/plans/history.ts`, replace line 48 (`recipes: plan.recipes`) with:

```ts
					// The "Klar" checkmark is UI state, not agent context — strip it.
					recipes: plan.recipes.map(({ recipeId, name }) => ({ recipeId, name }))
```

- [ ] **Step 7: Run the plans tests to verify they pass**

```bash
npm test -- src/lib/server/plans
```

Expected: PASS, all files (`store.test.ts`, `history.test.ts`, `views.test.ts`).

- [ ] **Step 8: Run the full suite and type check**

```bash
npm test && npm run check
```

Expected: PASS / 0 errors. (`views.ts`, the route, and the agent tools still compile: entries with an extra `cooked` property are assignable to `{ recipeId, name }[]` parameters.)

- [ ] **Step 9: Commit**

```bash
git add src/lib/plans/types.ts src/lib/server/plans/store.ts src/lib/server/plans/history.ts src/lib/server/plans/store.test.ts src/lib/server/plans/history.test.ts
git commit -m "Add per-entry cooked flag to weekly plans

Stamped false on creation, backfilled false for legacy documents, toggled
via the new PlanStore.setRecipeCooked. Plan mutations now serialize through
a promise chain (the VerdictStore pattern) so overlapping toggles cannot
drop a write. plan_history strips the flag — it is UI state, not agent
context.

Co-Authored-By: Claude Fable 5 <noreply@anthropic.com>"
```

---

### Task 2: `cooked` through the display join

`PlanRecipeView` gains `cooked`, and `buildPlanRecipeViews` copies it through both branches — a dish that left the database on a re-harvest was still cooked.

**Files:**
- Modify: `src/lib/plans/types.ts` (the `PlanRecipeView` interface)
- Modify: `src/lib/server/plans/views.ts`
- Test: `src/lib/server/plans/views.test.ts`

- [ ] **Step 1: Write the failing tests**

In `src/lib/server/plans/views.test.ts`, replace the three tests in the `buildPlanRecipeViews` describe block with:

```ts
	it('joins existing recipes with display fields and image URLs', async () => {
		const views = await buildPlanRecipeViews(
			[{ recipeId: 1, name: 'Gammalt namn', cooked: true }],
			stubStore()
		);

		expect(views).toHaveLength(1);
		expect(views[0]).toMatchObject({
			recipeId: 1,
			exists: true,
			name: 'Varmrökt lax med dillsås', // fresh name from the database
			headline: 'Varmrökt lax',
			energyKcalPerServing: 500,
			cooked: true
		});
		expect(views[0].imageSmall).toContain('/api/recipes/1/image?size=small');
	});

	it('falls back to the plan name for recipes removed from the database', async () => {
		const views = await buildPlanRecipeViews(
			[{ recipeId: 999, name: 'Försvunnen gryta', cooked: true }],
			stubStore()
		);

		expect(views[0]).toEqual({
			recipeId: 999,
			name: 'Försvunnen gryta',
			cooked: true, // still cooked even though the recipe left the database
			exists: false,
			headline: null,
			mainIngredient: null,
			cookingTime: null,
			energyKcalPerServing: null,
			rating: null,
			imageSmall: null
		});
	});

	it('preserves duplicates and order (same dish twice that week)', async () => {
		const views = await buildPlanRecipeViews(
			[
				{ recipeId: 1, name: 'A', cooked: false },
				{ recipeId: 999, name: 'B', cooked: true },
				{ recipeId: 1, name: 'A', cooked: false }
			],
			stubStore()
		);

		expect(views.map((v) => [v.recipeId, v.exists])).toEqual([
			[1, true],
			[999, false],
			[1, true]
		]);
		expect(views.map((v) => v.cooked)).toEqual([false, true, false]);
	});
```

- [ ] **Step 2: Run the tests to verify they fail**

```bash
npm test -- src/lib/server/plans/views.test.ts
```

Expected: FAIL — the entries' `cooked` property is rejected by the current `{ recipeId: number; name: string }[]` signature / missing from the output.

- [ ] **Step 3: Implement**

**3a.** In `src/lib/plans/types.ts`, add to the `PlanRecipeView` interface, directly under `name: string;`:

```ts
	/** The per-entry "Klar" checkmark from the plan document. */
	cooked: boolean;
```

**3b.** In `src/lib/server/plans/views.ts`, change the signature and both return objects:

```ts
export async function buildPlanRecipeViews(
	recipes: { recipeId: number; name: string; cooked: boolean }[],
	store: RecipeStore
): Promise<PlanRecipeView[]> {
	return Promise.all(
		recipes.map(async ({ recipeId, name, cooked }) => {
			try {
				const doc = await store.get(recipeId);
				return {
					recipeId,
					name: doc.name,
					cooked,
					exists: true,
					headline: doc.headline,
					mainIngredient: doc.mainIngredient,
					cookingTime: doc.cookingTime,
					energyKcalPerServing: doc.nutritionPerServing?.energyKcal ?? null,
					rating: doc.rating,
					imageSmall: recipeImageUrl(doc, 'small')
				};
			} catch (err) {
				if (!(err instanceof RecipeQueryError)) throw err;
				return {
					recipeId,
					name,
					cooked,
					exists: false,
					headline: null,
					mainIngredient: null,
					cookingTime: null,
					energyKcalPerServing: null,
					rating: null,
					imageSmall: null
				};
			}
		})
	);
}
```

- [ ] **Step 4: Run the tests to verify they pass, plus the type check**

```bash
npm test -- src/lib/server/plans && npm run check
```

Expected: PASS / 0 errors. (The `[week]` route passes `plan.recipes` — which now always carries `cooked` after `load()` — into this signature.)

- [ ] **Step 5: Commit**

```bash
git add src/lib/plans/types.ts src/lib/server/plans/views.ts src/lib/server/plans/views.test.ts
git commit -m "Carry the cooked flag through the plan recipe view join

Co-Authored-By: Claude Fable 5 <noreply@anthropic.com>"
```

---

### Task 3: extended PATCH route

`PATCH /api/plans/[week]` accepts exactly one of `{ status }` or `{ recipeIndex, cooked }`. No unit test — the repo has no route-test harness and the route builds its `PlanStore` at module scope against the real `data/` directory (same reasoning as the plan-status spec); it is verified over real HTTP in Task 6.

**Files:**
- Modify: `src/routes/api/plans/[week]/+server.ts`

- [ ] **Step 1: Implement**

Replace the store import line with:

```ts
import {
	isPlanStatus,
	PlanRecipeIndexError,
	PlanStore,
	PlanStoreError
} from '$lib/server/plans/store';
```

Replace the whole `PATCH` handler (including its doc comment) with:

```ts
/** Partial update of a week's plan: the lifecycle status, or one recipe
 * entry's "Klar" checkmark. Exactly one of the two body shapes. */
export const PATCH: RequestHandler = async ({ params, request }) => {
	if (!parseWeekId(params.week)) {
		return badWeek(params.week);
	}
	const body = (await request.json().catch(() => null)) as {
		status?: unknown;
		recipeIndex?: unknown;
		cooked?: unknown;
	} | null;

	try {
		if (
			body &&
			isPlanStatus(body.status) &&
			body.recipeIndex === undefined &&
			body.cooked === undefined
		) {
			return json({ plan: await plans.setStatus(params.week, body.status) });
		}
		if (
			body &&
			body.status === undefined &&
			typeof body.recipeIndex === 'number' &&
			typeof body.cooked === 'boolean'
		) {
			return json({
				plan: await plans.setRecipeCooked(params.week, body.recipeIndex, body.cooked)
			});
		}
		return json(
			{
				error:
					'Expected { status: "new" | "ordered" } or { recipeIndex: number, cooked: boolean }',
				code: 'bad_request'
			},
			{ status: 400 }
		);
	} catch (err) {
		if (err instanceof PlanRecipeIndexError) {
			return json({ error: err.message, code: 'bad_request' }, { status: 400 });
		}
		// Any other PlanStoreError here means the week has no plan document.
		if (err instanceof PlanStoreError) {
			return json({ error: err.message, code: 'not_found' }, { status: 404 });
		}
		return planError(err);
	}
};
```

- [ ] **Step 2: Type check and full suite**

```bash
npm run check && npm test
```

Expected: 0 errors / PASS.

- [ ] **Step 3: Commit**

```bash
git add src/routes/api/plans/[week]/+server.ts
git commit -m "Accept a recipeIndex/cooked body shape in PATCH /api/plans/[week]

Co-Authored-By: Claude Fable 5 <noreply@anthropic.com>"
```

---

### Task 4: client store toggle

`PlanViewStore.setRecipeCooked` mirrors `setStatus`, but tracks in-flight state per index (so only the tapped card's toggle disables) and applies only the affected entry from the response (so out-of-order responses cannot roll back another card's toggle — the verdicts-client pattern). No unit test: the repo has no runes-store test precedent (`chat.svelte.ts`, `verdicts.svelte.ts` etc. are all browser-verified), and this store follows suit; behaviour is verified in Task 6.

**Files:**
- Modify: `src/lib/plans/plan-view.svelte.ts`

- [ ] **Step 1: Implement**

**1a.** Add to the imports:

```ts
import { SvelteSet } from 'svelte/reactivity';
```

**1b.** Add a field after `saving = $state(false);`:

```ts
	/** Plan-entry indices with a "Klar" write in flight, so only the tapped
	 * card's toggle disables (a global flag would silently ignore a quick
	 * second tap on another card). */
	cookedPending = new SvelteSet<number>();
```

**1c.** Add the method after `setStatus`:

```ts
	/** Mark one recipe entry cooked/uncooked. Applies only that entry from the
	 * response — two overlapping toggles return two full documents, and the
	 * slower response is stale for the other entry. */
	async setRecipeCooked(index: number, cooked: boolean): Promise<void> {
		const week = this.selectedWeek;
		if (!this.plan || this.cookedPending.has(index)) return;
		this.cookedPending.add(index);
		this.error = null;
		try {
			const { plan } = await apiFetch<{ plan: WeeklyPlan }>(`/api/plans/${week}`, {
				method: 'PATCH',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ recipeIndex: index, cooked })
			});
			// Drop the result if the user switched week while the write was in flight.
			if (week !== this.selectedWeek || !this.plan) return;
			const entry = plan.recipes[index];
			if (!entry) return;
			this.plan = {
				...this.plan,
				recipes: this.plan.recipes.map((r, i) => (i === index ? { ...r, cooked: entry.cooked } : r))
			};
			this.recipes = this.recipes.map((r, i) => (i === index ? { ...r, cooked: entry.cooked } : r));
		} catch (err) {
			this.error = messageFor(err);
		} finally {
			this.cookedPending.delete(index);
		}
	}
```

- [ ] **Step 2: Validate with the Svelte autofixer, then type check**

Run `mcp__plugin_svelte_svelte__svelte-autofixer` on the full new source of `src/lib/plans/plan-view.svelte.ts`; apply any reported fixes. Then:

```bash
npm run check
```

Expected: 0 errors.

- [ ] **Step 3: Commit**

```bash
git add src/lib/plans/plan-view.svelte.ts
git commit -m "Add per-entry cooked toggling to the plan view store

Co-Authored-By: Claude Fable 5 <noreply@anthropic.com>"
```

---

### Task 5: the "Klar" toggle on the recipe card

Two new icons (`circle`, `check-circle` — same circle, with/without an inner check, so the states differ in shape, not hue), a toggle button overlaid on `PlanRecipeCard` outside the card's link, dimming of a cooked card, and wiring in `PlanView`.

**Files:**
- Modify: `src/lib/components/icons/Icon.svelte`
- Modify: `src/lib/components/plan/PlanRecipeCard.svelte`
- Modify: `src/lib/components/plan/PlanView.svelte` (the `{#each}` over `store.recipes`)

- [ ] **Step 1: Add the icons**

In `src/lib/components/icons/Icon.svelte`:

Add to the `IconName` union (after `'check'`):

```ts
		| 'circle'
		| 'check-circle'
```

Add to `PATHS` (after the `check` entry):

```ts
		circle: ['M12 12m-10 0a10 10 0 1 0 20 0a10 10 0 1 0 -20 0'],
		// Same circle with a check inside — the checked and unchecked "Klar"
		// states differ in shape, never only in colour.
		'check-circle': ['M12 12m-10 0a10 10 0 1 0 20 0a10 10 0 1 0 -20 0', 'M8 12.5l2.5 2.5 5-5.5']
```

- [ ] **Step 2: Rework PlanRecipeCard**

Replace the whole of `src/lib/components/plan/PlanRecipeCard.svelte` with:

```svelte
<script lang="ts">
	import type { PlanRecipeView } from '$lib/plans/types';
	import RecipeCard from '../recipes/RecipeCard.svelte';
	import Icon from '../icons/Icon.svelte';

	let {
		recipe,
		ordinal,
		pending = false,
		ontoggle
	}: {
		recipe: PlanRecipeView;
		ordinal: number;
		pending?: boolean;
		ontoggle: (next: boolean) => void;
	} = $props();
</script>

<div class="wrap">
	<span class="ordinal" aria-label="Recept {ordinal}">{ordinal}</span>
	<!-- The toggle sits outside the card's link (like the ordinal), so tapping
	     "Klar" never navigates to the recipe. -->
	<button
		type="button"
		class="klar"
		class:done={recipe.cooked}
		disabled={pending}
		aria-pressed={recipe.cooked}
		onclick={() => ontoggle(!recipe.cooked)}
	>
		<Icon name={recipe.cooked ? 'check-circle' : 'circle'} size={14} />
		Klar
	</button>
	<div class="content" class:dimmed={recipe.cooked}>
		{#if recipe.exists}
			<RecipeCard
				recipe={{
					recipeId: recipe.recipeId,
					name: recipe.name,
					headline: recipe.headline,
					mainIngredient: recipe.mainIngredient,
					categories: [],
					cookingTime: recipe.cookingTime ?? { min: null, max: null },
					energyKcalPerServing: recipe.energyKcalPerServing,
					rating: recipe.rating ?? { average: null, count: null },
					imageSmall: recipe.imageSmall
				}}
			/>
		{:else}
			<div class="missing">
				<span class="noimg" aria-hidden="true"><Icon name="book" size={28} /></span>
				<div>
					<p class="name">{recipe.name}</p>
					<p class="note">Finns inte längre i receptdatabasen</p>
				</div>
			</div>
		{/if}
	</div>
</div>

<style>
	.wrap {
		position: relative;
		height: 100%;
	}

	.ordinal {
		position: absolute;
		top: var(--space-2);
		left: var(--space-2);
		z-index: 1;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 1.6rem;
		height: 1.6rem;
		border-radius: 50%;
		background: var(--surface);
		border: 1px solid var(--border);
		box-shadow: var(--shadow-1);
		font-size: var(--text-sm);
		font-weight: 700;
	}

	.klar {
		position: absolute;
		top: var(--space-2);
		right: var(--space-2);
		z-index: 1;
		display: inline-flex;
		align-items: center;
		gap: 0.3rem;
		padding: 0.2rem 0.55rem;
		border-radius: 999px;
		font: inherit;
		font-size: 0.75rem;
		font-weight: 600;
		background: var(--surface);
		color: var(--text);
		border: 1px solid var(--border);
		box-shadow: var(--shadow-1);
		cursor: pointer;
	}

	/* Cooked reads through the filled chip, the check-in-circle icon and the
	   dimmed card below — never through hue alone. */
	.klar.done {
		background: var(--accent);
		border-color: var(--accent);
		color: var(--accent-contrast);
	}

	.klar:disabled {
		opacity: 0.5;
		cursor: default;
	}

	.content {
		height: 100%;
	}

	.content.dimmed {
		opacity: 0.55;
	}

	.missing {
		display: flex;
		gap: var(--space-3);
		align-items: center;
		background: var(--surface);
		border: 1px dashed var(--border);
		border-radius: var(--radius);
		padding: var(--space-4);
		height: 100%;
	}

	.noimg {
		display: inline-flex;
		color: var(--muted);
	}

	.name {
		margin: 0;
		font-weight: 600;
		font-size: var(--text-sm);
	}

	.note {
		margin: var(--space-1) 0 0;
		font-size: 0.75rem;
		color: var(--muted);
	}
</style>
```

(Changes from the current file: the `pending`/`ontoggle` props, the button, the `.content` wrapper div around both branches, and the `.klar`/`.content` styles plus `height: 100%` on `.wrap`. The `recipe.cooked` state comes in on the existing `recipe` prop — `PlanRecipeView` carries it since Task 2.)

- [ ] **Step 3: Wire up PlanView**

In `src/lib/components/plan/PlanView.svelte`, replace the `{#each}` block inside `<div class="grid">`:

```svelte
					{#each store.recipes as recipe, i (i)}
						<PlanRecipeCard
							{recipe}
							ordinal={ordinals[recipe.recipeId] ?? i + 1}
							pending={store.cookedPending.has(i)}
							ontoggle={(next) => store.setRecipeCooked(i, next)}
						/>
					{/each}
```

- [ ] **Step 4: Validate with the Svelte autofixer, then type check and lint**

Run `mcp__plugin_svelte_svelte__svelte-autofixer` on the full source of each edited component (`Icon.svelte`, `PlanRecipeCard.svelte`, `PlanView.svelte`); apply any reported fixes. Then:

```bash
npm run check && npm run lint
```

Expected: 0 errors. If prettier complains, run `npm run format` and re-run.

- [ ] **Step 5: Commit**

```bash
git add src/lib/components/icons/Icon.svelte src/lib/components/plan/PlanRecipeCard.svelte src/lib/components/plan/PlanView.svelte
git commit -m "Add the Klar toggle to plan recipe cards

Co-Authored-By: Claude Fable 5 <noreply@anthropic.com>"
```

---

### Task 6: progress line + end-to-end verification

The "N av M klara" line in `PlanStatusBar`, then full verification: unit suite, types, lint, and the real app in the browser preview against the user's week-30 plan.

**Files:**
- Modify: `src/lib/components/plan/PlanStatusBar.svelte`
- Modify: `src/lib/components/plan/PlanView.svelte` (the `PlanStatusBar` usage)

- [ ] **Step 1: Add the progress line to PlanStatusBar**

In `src/lib/components/plan/PlanStatusBar.svelte`:

**1a.** Replace the props declaration:

```svelte
	let {
		status,
		cookedCount,
		recipeCount,
		busy = false,
		onchange
	}: {
		status: PlanStatus;
		cookedCount: number;
		recipeCount: number;
		busy?: boolean;
		onchange: (next: PlanStatus) => void;
	} = $props();
```

**1b.** Replace the markup so the badge and the progress line sit together on the left:

```svelte
<div class="bar">
	<div class="state">
		<!-- State is carried by the word and by the check/outline, never by colour. -->
		<span class="badge" class:ordered>
			{#if ordered}<Icon name="check" size={16} />{/if}
			{ordered ? 'Beställd' : 'Ny'}
		</span>
		{#if recipeCount > 0}
			<span class="progress">
				{cookedCount} av {recipeCount}
				{cookedCount === 1 ? 'klar' : 'klara'}
			</span>
		{/if}
	</div>

	<button type="button" disabled={busy} onclick={() => onchange(next)}>
		{ordered ? 'Markera som ny' : 'Markera som beställd'}
	</button>
</div>
```

**1c.** Add to the styles:

```css
	.state {
		display: inline-flex;
		align-items: center;
		gap: var(--space-3);
		flex-wrap: wrap;
	}

	.progress {
		font-size: var(--text-sm);
		color: var(--muted);
	}
```

- [ ] **Step 2: Pass the counts from PlanView**

In `src/lib/components/plan/PlanView.svelte`:

**2a.** Add a derived count after the `ordinals` declaration in the script:

```ts
	const cookedCount = $derived(store.recipes.filter((r) => r.cooked).length);
```

**2b.** Replace the `PlanStatusBar` usage:

```svelte
					<PlanStatusBar
						status={plan.status}
						{cookedCount}
						recipeCount={store.recipes.length}
						busy={store.saving}
						onchange={(next) => store.setStatus(next)}
					/>
```

- [ ] **Step 3: Validate with the Svelte autofixer, then run everything**

Run `mcp__plugin_svelte_svelte__svelte-autofixer` on the full source of `PlanStatusBar.svelte` and `PlanView.svelte`; apply any reported fixes. Then:

```bash
npm run check && npm run lint && npm test
```

Expected: 0 errors, all tests pass. If prettier complains, `npm run format` and re-run.

- [ ] **Step 4: Verify in the browser preview**

1. Start the dev server via the Browser pane: `preview_start` with `{name: "dev"}` (defined in `.claude/launch.json`).
2. Navigate to `http://localhost:5173/veckans-recept` and select week 2026-W30 (the user's existing plan — a legacy document without `cooked` fields).
3. `read_page`: every recipe card shows an unchecked "Klar" chip; the status bar shows "0 av N klara".
4. Click one card's "Klar" chip (`computer` on its ref). Confirm via `read_page`: the chip reads as pressed (`aria-pressed`), the progress line shows "1 av N …", and no navigation happened.
5. Confirm persistence: `cat data/plans/2026-W30.json` shows `"cooked": true` on exactly that entry; reload the page and the checkmark survives.
6. Verify the API's error paths over real HTTP:
   - `curl -s -X PATCH localhost:5173/api/plans/2026-W30 -H 'Content-Type: application/json' -d '{"recipeIndex": 99, "cooked": true}'` → 400 `bad_request`.
   - `curl -s -X PATCH localhost:5173/api/plans/2020-W01 -H 'Content-Type: application/json' -d '{"recipeIndex": 0, "cooked": true}'` → 404 `not_found`.
   - `curl -s -X PATCH localhost:5173/api/plans/2026-W30 -H 'Content-Type: application/json' -d '{"status": "ordered", "recipeIndex": 0, "cooked": true}'` → 400 (both shapes at once).
   - `curl -s -X PATCH localhost:5173/api/plans/2026-W30 -H 'Content-Type: application/json' -d '{"status": "new"}'` then `'{"status": "ordered"}'` → the old shape still works (restore whatever status the plan had before this step).
7. Click the same card's "Klar" chip again to uncheck it, confirm "0 av N klara", and check `data/plans/2026-W30.json` shows `"cooked": false` — the user's data is left as found apart from the now-explicit `cooked` fields.
8. Take a screenshot (`computer` `{action: "screenshot"}`) with one card temporarily checked for the final report if desired — if so, uncheck it afterwards (repeat step 7).

Expected: all checks as described; console (`read_console_messages`) free of new errors.

- [ ] **Step 5: Commit**

```bash
git add src/lib/components/plan/PlanStatusBar.svelte src/lib/components/plan/PlanView.svelte
git commit -m "Show cooked progress in the plan status bar

Co-Authored-By: Claude Fable 5 <noreply@anthropic.com>"
```

---

## Out of scope (per spec)

- No agent tool reads or writes `cooked`; no system-prompt changes. `plan_get` returns the raw document (now with `cooked`) — deliberate and harmless; `plan_history` strips it (Task 1).
- No cooked-at timestamps, no third plan status, no auto-"week done".
- The Willys/recipes CLIs are untouched (`cart record` snapshots via `setWillysSnapshot`, which preserves the flags — covered by a Task 1 test).
