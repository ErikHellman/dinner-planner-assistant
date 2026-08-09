<script lang="ts">
	import { planViewStore } from '$lib/plans/plan-view.svelte';
	import Icon from '../icons/Icon.svelte';
	import Banner from '../ui/Banner.svelte';
	import EmptyState from '../ui/EmptyState.svelte';
	import Spinner from '../ui/Spinner.svelte';
	import WeekSwitcher from './WeekSwitcher.svelte';
	import PlanRecipeCard from './PlanRecipeCard.svelte';
	import PlanStatusBar from './PlanStatusBar.svelte';
	import ShoppingListSection from './ShoppingListSection.svelte';
	import CartSnapshotSection from './CartSnapshotSection.svelte';
	import { SvelteMap } from 'svelte/reactivity';
	import { buildCoverageDiff } from '$lib/plans/coverage';
	import type { ItemPurchase } from '$lib/plans/purchase';

	const store = planViewStore;
	const plan = $derived(store.plan);

	const coverageDiff = $derived(plan?.willysCart ? buildCoverageDiff(plan) : null);

	/** Whole-package purchases keyed by shopping-list item name, for the
	 * Inköpslista only — pantry staples are never presented as purchases. */
	const purchasesByItem = $derived.by(() => {
		const byItem = new SvelteMap<string, ItemPurchase>();
		if (coverageDiff?.hasCoverage) {
			for (const match of coverageDiff.matched) byItem.set(match.name, match.purchase);
		}
		return byItem;
	});

	const generatedAt = new Intl.DateTimeFormat('sv-SE', {
		dateStyle: 'medium',
		timeStyle: 'short'
	});

	/** 1-based ordinal per plan entry; duplicates of the same recipe share one. */
	const ordinals = $derived.by(() => {
		const byRecipe: Record<number, number> = {};
		let next = 1;
		for (const recipe of plan?.recipes ?? []) {
			byRecipe[recipe.recipeId] ??= next++;
		}
		return byRecipe;
	});

	const cookedCount = $derived(store.recipes.filter((r) => r.cooked).length);

	/** Week the delete confirm was armed for — switching week disarms it, so
	 * "Ja, ta bort" can never fire against a different week than the one the
	 * user was looking at when they pressed the button. */
	let confirmDeleteWeek = $state<string | null>(null);
	const confirmingDelete = $derived(confirmDeleteWeek === store.selectedWeek);

	async function deletePlan() {
		confirmDeleteWeek = null;
		await store.deletePlan();
	}
</script>

<div class="page">
	<header>
		<h1>Veckans recept</h1>
	</header>

	<div class="content">
		<div class="column">
			<WeekSwitcher
				week={store.selectedWeek}
				disabled={store.status === 'loading'}
				onprevious={() => store.previousWeek()}
				onnext={() => store.nextWeek()}
				oncurrent={() => store.goToCurrentWeek()}
			/>

			{#if store.error}
				<Banner variant="error">{store.error}</Banner>
			{:else if store.status === 'loading' && !plan}
				<div class="center"><Spinner label="Hämtar veckans plan…" /></div>
			{:else if !plan}
				<EmptyState icon="calendar" title="Ingen plan för den här veckan ännu">
					<p>Be assistenten planera veckan under fliken Planera.</p>
				</EmptyState>
			{:else}
				<PlanStatusBar
					status={plan.status}
					{cookedCount}
					recipeCount={store.recipes.length}
					busy={store.saving}
					onchange={(next) => store.setStatus(next)}
				/>

				<p class="summary">
					{plan.recipes.length} recept · {plan.servings} portioner per rätt · Skapad
					{generatedAt.format(new Date(plan.generatedAt))}
				</p>

				<div class="grid">
					{#each store.recipes as recipe, i (i)}
						<PlanRecipeCard
							{recipe}
							ordinal={ordinals[recipe.recipeId] ?? i + 1}
							pending={store.cookedPending.has(i)}
							ontoggle={(next) => store.setRecipeCooked(i, next)}
						/>
					{/each}
				</div>

				<ShoppingListSection
					title="Inköpslista"
					items={plan.shoppingList.items}
					{ordinals}
					purchases={purchasesByItem}
				/>

				{#if plan.shoppingList.pantryStaples.length > 0}
					<ShoppingListSection
						title="Basvaror"
						note="Antas finnas hemma — ingår inte i inköpslistan."
						items={plan.shoppingList.pantryStaples}
						{ordinals}
					/>
				{/if}

				{#if plan.willysCart && coverageDiff}
					<CartSnapshotSection snapshot={plan.willysCart} diff={coverageDiff} />
				{:else}
					<Banner variant="info">
						Inga Willys-produkter är registrerade för den här veckan ännu. Be assistenten fylla
						varukorgen och spara den i planen.
					</Banner>
				{/if}

				<div class="actions">
					{#if confirmingDelete}
						<span class="confirm" role="alert">Är du säker?</span>
						<button type="button" class="danger" onclick={deletePlan} disabled={store.saving}>
							Ja, ta bort
						</button>
						<button type="button" class="ghost" onclick={() => (confirmDeleteWeek = null)}>
							Avbryt
						</button>
					{:else}
						<button
							type="button"
							class="ghost"
							onclick={() => (confirmDeleteWeek = store.selectedWeek)}
							disabled={store.saving}
						>
							<Icon name="trash" size={16} />
							Ta bort veckans plan
						</button>
					{/if}
				</div>
			{/if}
		</div>
	</div>
</div>

<style>
	.page {
		flex: 1;
		min-height: 0;
		display: flex;
		flex-direction: column;
	}

	header {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-4);
		padding: var(--space-3) var(--space-4);
		border-bottom: 1px solid var(--border);
		background: var(--surface);
	}

	h1 {
		font-size: var(--text-lg);
		margin: 0;
	}

	.content {
		flex: 1;
		min-height: 0;
		overflow-y: auto;
	}

	.column {
		max-width: 52rem;
		margin: 0 auto;
		padding: var(--space-4);
		display: flex;
		flex-direction: column;
		gap: var(--space-4);
	}

	.center {
		display: flex;
		justify-content: center;
		padding: var(--space-7) 0;
	}

	.summary {
		margin: 0;
		color: var(--muted);
		font-size: var(--text-sm);
	}

	.actions {
		display: flex;
		align-items: center;
		gap: var(--space-3);
		flex-wrap: wrap;
		padding-bottom: var(--space-4);
	}

	.confirm {
		font-weight: 600;
	}

	.actions button {
		display: inline-flex;
		align-items: center;
		gap: var(--space-2);
		font: inherit;
		border-radius: var(--radius);
		padding: 0.6rem 1rem;
		cursor: pointer;
	}

	.ghost {
		background: none;
		border: 1px solid var(--border);
		color: var(--text);
	}

	.ghost:hover:not(:disabled) {
		background: var(--surface-2);
	}

	.danger {
		background: var(--error);
		border: none;
		color: var(--bg);
		font-weight: 600;
	}

	.ghost:disabled,
	.danger:disabled {
		opacity: 0.5;
		cursor: default;
	}

	.grid {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(160px, 1fr));
		gap: var(--space-3);
	}

	@media (min-width: 640px) {
		.grid {
			grid-template-columns: repeat(auto-fill, minmax(200px, 1fr));
			gap: var(--space-4);
		}
	}
</style>
