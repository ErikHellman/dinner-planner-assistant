<script lang="ts">
	import type { ShoppingListItem } from '$lib/server/recipes/aggregate';
	import { formatQuantity, type ItemPurchase } from '$lib/plans/purchase';
	import Icon from '../icons/Icon.svelte';

	let {
		title,
		items,
		ordinals,
		note,
		purchases
	}: {
		title: string;
		items: ShoppingListItem[];
		/** recipeId → 1-based ordinal in the plan (shown when the plan has >1 recipe). */
		ordinals: Record<number, number>;
		note?: string;
		/** Whole-package purchases per item name, from the recorded cart's
		 * coverage. Absent for pantry staples and coverage-less plans. */
		purchases?: Map<string, ItemPurchase>;
	} = $props();

	const showOrigins = $derived(new Set(Object.values(ordinals)).size > 1);

	function amountText(item: ShoppingListItem): string {
		const amounts = item.amounts.map((a) => a.display).join(' + ');
		if (item.toTaste) return amounts ? `${amounts} + efter smak` : 'efter smak';
		return amounts;
	}

	/** "ca 200 g" for approximate comparisons, "200 g" for exact ones. */
	function diffText(comparison: ItemPurchase['comparisons'][number]): string {
		const quantity = formatQuantity(comparison.unit, Math.abs(comparison.diff));
		return comparison.approximate ? `ca ${quantity}` : quantity;
	}
</script>

<section>
	<h2>{title} <span class="count">({items.length})</span></h2>
	{#if note}
		<p class="note">{note}</p>
	{/if}
	<ul>
		{#each items as item (item.name)}
			{@const purchase = purchases?.get(item.name)}
			<li>
				<div class="row">
					<span class="name">{item.name}</span>
					<span class="amount">
						{#if purchase}<span class="amount-label">Behov</span>{/if}
						{amountText(item)}
					</span>
					{#if showOrigins}
						<span class="origins">
							{#each [...new Set(item.recipeIds
										.map((id) => ordinals[id])
										.filter(Boolean))] as ordinal (ordinal)}
								<span class="origin" aria-label="Ingår i recept {ordinal}">{ordinal}</span>
							{/each}
						</span>
					{/if}
				</div>
				{#if purchase}
					<div class="purchase">
						<span class="bought">
							<Icon name="cart" size={14} />
							Köp {purchase.lines.map((l) => l.label).join(' + ')}
						</span>
						{#each purchase.comparisons.filter((c) => c.diff !== 0) as comparison (comparison.unit)}
							{#if comparison.diff > 0}
								<span class="surplus">
									<Icon name="plus" size={14} />
									Över {diffText(comparison)}
								</span>
							{:else}
								<span class="shortfall">
									<Icon name="warning" size={14} />
									Saknas {diffText(comparison)}
								</span>
							{/if}
						{/each}
					</div>
				{/if}
			</li>
		{/each}
	</ul>
</section>

<style>
	section {
		background: var(--surface);
		border: 1px solid var(--border);
		border-radius: var(--radius);
		padding: var(--space-4);
	}

	h2 {
		margin: 0 0 var(--space-2);
		font-size: var(--text-lg);
	}

	.count {
		color: var(--muted);
		font-weight: 400;
		font-size: var(--text-sm);
	}

	.note {
		margin: 0 0 var(--space-2);
		color: var(--muted);
		font-size: 0.75rem;
	}

	ul {
		list-style: none;
		margin: 0;
		padding: 0;
	}

	li {
		padding: var(--space-2) 0;
		border-bottom: 1px solid var(--border);
		font-size: var(--text-sm);
	}

	li:last-child {
		border-bottom: none;
	}

	.row {
		display: flex;
		align-items: baseline;
		gap: var(--space-2);
	}

	.name {
		font-weight: 600;
	}

	.amount {
		color: var(--muted);
		margin-left: auto;
		text-align: right;
	}

	.amount-label {
		font-size: 0.7rem;
		text-transform: uppercase;
		letter-spacing: 0.04em;
	}

	/* State is carried by icon and wording, never by colour alone. */
	.purchase {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-2) var(--space-3);
		margin-top: var(--space-1);
		font-size: 0.75rem;
		color: var(--muted);
	}

	.purchase > span {
		display: inline-flex;
		align-items: center;
		gap: var(--space-1);
	}

	.purchase :global(svg) {
		flex-shrink: 0;
	}

	.shortfall {
		padding: 0 var(--space-1);
		border-radius: var(--radius-sm);
		background: var(--warning-bg);
		color: var(--warning-text);
		font-weight: 600;
	}

	.origins {
		display: inline-flex;
		gap: 2px;
		flex-shrink: 0;
	}

	.origin {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 1.2rem;
		height: 1.2rem;
		border-radius: 50%;
		background: var(--surface-2);
		border: 1px solid var(--border);
		font-size: 0.65rem;
		font-weight: 700;
	}
</style>
