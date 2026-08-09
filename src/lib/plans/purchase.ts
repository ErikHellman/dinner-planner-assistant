// Pure and client-shared (imported by the Veckans recept tab and the
// plan_cart_diff agent tool alike), so it must never import runtime code
// from $lib/server — type-only imports are erased at build time.
import type { ShoppingListItem } from '../server/recipes/aggregate';
import type { NormalizedCartLine } from '../server/willys/types';
import { isWeightProduct } from '../cart/weight';

/** Canonical comparison units: grams, milliliters, pieces. */
export type CanonicalUnit = 'g' | 'ml' | 'st';

/**
 * What one package of a product contains, per dimension. A dimension is
 * absent when the product does not declare it — absent means UNKNOWN, and
 * unknown dimensions are never compared, so a multi-pack whose displaySize
 * only states grams can never fabricate a piece shortfall.
 */
export interface PackageSize {
	g?: number;
	ml?: number;
	st?: number;
	/** True for produce-style "ca" sizes — the comparison is an estimate. */
	approximate: boolean;
}

/** One cart line bought for an item: always whole packages (or grams for
 * weight-priced products), never fractions. */
export interface PurchaseLine {
	productId: string;
	name: string;
	/** "2 × 400g" for packages, "ca 650 g" for weight-priced lines, "N st"
	 * when the product declares no size. */
	label: string;
}

/** Required vs bought in one canonical unit, only emitted when BOTH sides
 * are known for every covering line. diff > 0 is surplus, < 0 shortfall. */
export interface PurchaseComparison {
	unit: CanonicalUnit;
	required: number;
	bought: number;
	diff: number;
	approximate: boolean;
}

/** The purchase story of one shopping-list item. */
export interface ItemPurchase {
	lines: PurchaseLine[];
	comparisons: PurchaseComparison[];
}

const round2 = (v: number): number => Math.round(v * 100) / 100;

/** Size tokens in a Willys displaySize. The lookahead (not \b, which is
 * ASCII-only around å/ä/ö) rejects units glued to letters, digits or %. */
const SIZE_TOKEN = /(\d+(?:[.,]\d+)?)\s*(kg|g|ml|cl|dl|l|st|p)(?![\p{L}\d%])/giu;

const TOKEN_TO_CANONICAL: Record<string, { unit: CanonicalUnit; factor: number }> = {
	kg: { unit: 'g', factor: 1000 },
	g: { unit: 'g', factor: 1 },
	ml: { unit: 'ml', factor: 1 },
	cl: { unit: 'ml', factor: 10 },
	dl: { unit: 'ml', factor: 100 },
	l: { unit: 'ml', factor: 1000 },
	st: { unit: 'st', factor: 1 },
	p: { unit: 'st', factor: 1 }
};

const PACK_IN_NAME = /(\d+)\s*-?\s*pack\b/i;

/**
 * Parse a product's package size from its displaySize ("400g", "2,5dl",
 * "ca: 160g", "6p/3l", "380/230g") into canonical dimensions, falling back
 * to an "N-pack" product name for the piece count. Unparsable input yields
 * no dimensions — never a guess.
 */
export function parsePackageSize(displaySize: string | null, productName: string): PackageSize {
	const size: PackageSize = { approximate: false };
	if (displaySize) {
		let s = displaySize.trim();
		if (/^ca:?\s*/i.test(s)) {
			size.approximate = true;
			s = s.replace(/^ca:?\s*/i, '');
		}
		for (const match of s.matchAll(SIZE_TOKEN)) {
			const value = Number(match[1].replace(',', '.'));
			if (!Number.isFinite(value) || value <= 0) continue;
			const canonical = TOKEN_TO_CANONICAL[match[2].toLowerCase()];
			// First token wins per dimension; a second one ("400g/500g") is ambiguous.
			size[canonical.unit] ??= value * canonical.factor;
		}
	}
	if (size.st === undefined) {
		const pack = PACK_IN_NAME.exec(productName);
		if (pack) {
			const count = Number(pack[1]);
			if (Number.isFinite(count) && count > 0) size.st = count;
		}
	}
	return size;
}

/** Demand units the aggregation can produce, mapped to canonical ones. A null
 * unit is a bare piece count ("2 ägg"); everything unmapped (förp, klyfta, …)
 * is not comparable and stays display-only. */
function canonicalDemand(unit: string | null): { unit: CanonicalUnit; factor: number } | null {
	if (unit === null) return { unit: 'st', factor: 1 };
	switch (unit.trim().toLowerCase()) {
		case 'g':
			return { unit: 'g', factor: 1 };
		case 'kg':
			return { unit: 'g', factor: 1000 };
		case 'ml':
			return { unit: 'ml', factor: 1 };
		case 'st':
			return { unit: 'st', factor: 1 };
		default:
			return null;
	}
}

const CANONICAL_ORDER: readonly CanonicalUnit[] = ['g', 'ml', 'st'];

/**
 * How a cart line reads as a purchase: approximate grams for weight-priced
 * lines, otherwise whole packages of the product's stated size ("2 × 400g").
 */
export function purchaseLineLabel(line: NormalizedCartLine): string {
	if (isWeightProduct(line.productId)) return `ca ${line.quantity} g`;
	if (line.pickUnit === 'kilogram') return `${line.quantity} kg`;
	const displaySize = line.displaySize?.trim();
	return displaySize ? `${line.quantity} × ${displaySize}` : `${line.quantity} st`;
}

/**
 * Summarize what was bought for one shopping-list item: the covering cart
 * lines as whole packages, and required-vs-bought comparisons for every
 * canonical dimension that both the demand and EVERY covering line declare.
 * Weight-priced _KG lines report grams (the cart's quantity semantics) and
 * are always approximate; they never render as packages.
 */
export function summarizePurchase(
	item: ShoppingListItem,
	lines: NormalizedCartLine[]
): ItemPurchase {
	const required = new Map<CanonicalUnit, number>();
	for (const amount of item.amounts) {
		const canonical = canonicalDemand(amount.unit);
		if (!canonical) continue;
		required.set(
			canonical.unit,
			(required.get(canonical.unit) ?? 0) + amount.value * canonical.factor
		);
	}

	const purchaseLines: PurchaseLine[] = [];
	const contributions: { dims: Partial<Record<CanonicalUnit, number>>; approximate: boolean }[] =
		[];
	for (const line of lines) {
		purchaseLines.push({
			productId: line.productId,
			name: line.name,
			label: purchaseLineLabel(line)
		});
		if (isWeightProduct(line.productId)) {
			contributions.push({ dims: { g: line.quantity }, approximate: true });
			continue;
		}
		const size = parsePackageSize(line.displaySize, line.name);
		const dims: Partial<Record<CanonicalUnit, number>> = {};
		for (const unit of CANONICAL_ORDER) {
			const per = size[unit];
			if (per !== undefined) dims[unit] = per * line.quantity;
		}
		contributions.push({ dims, approximate: size.approximate });
	}

	const comparisons: PurchaseComparison[] = [];
	for (const unit of CANONICAL_ORDER) {
		const demand = required.get(unit);
		if (demand === undefined) continue;
		// Every line must contribute, or the sum understates what was bought
		// and the comparison would fake a shortfall.
		if (contributions.length === 0 || contributions.some((c) => c.dims[unit] === undefined)) {
			continue;
		}
		const bought = contributions.reduce((sum, c) => sum + (c.dims[unit] ?? 0), 0);
		comparisons.push({
			unit,
			required: round2(demand),
			bought: round2(bought),
			diff: round2(bought - demand),
			approximate: contributions.some((c) => c.approximate)
		});
	}

	return { lines: purchaseLines, comparisons };
}

/** Render a canonical quantity at a human scale ("1.5 kg", "2.5 dl"). Decimal
 * dots, matching the aggregation's own displays. */
export function formatQuantity(unit: CanonicalUnit, value: number): string {
	if (unit === 'g' && value >= 1000) return `${round2(value / 1000)} kg`;
	if (unit === 'ml' && value >= 100) return `${round2(value / 100)} dl`;
	return `${round2(value)} ${unit}`;
}
