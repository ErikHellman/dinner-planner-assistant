import { describe, expect, it } from 'vitest';
import { formatQuantity, parsePackageSize, summarizePurchase } from './purchase';
import type { AggregatedAmount, ShoppingListItem } from '../server/recipes/aggregate';
import type { Money, NormalizedCartLine } from '../server/willys/types';

function money(amount: number): Money {
	return { amount, formatted: `${amount},00 kr`, currency: 'SEK' };
}

function cartLine(
	productId: string,
	name: string,
	quantity: number,
	displaySize: string | null
): NormalizedCartLine {
	return {
		productId,
		name,
		brand: null,
		quantity,
		pickUnit: 'pieces',
		unitPrice: money(10),
		lineTotal: money(10),
		categories: [],
		displaySize,
		imageUrl: null
	};
}

function amount(value: number, unit: string | null): AggregatedAmount {
	return { value, unit, display: unit === null ? `${value}` : `${value} ${unit}` };
}

function item(name: string, amounts: AggregatedAmount[]): ShoppingListItem {
	return { name, amounts, toTaste: false, recipeIds: [1] };
}

describe('parsePackageSize', () => {
	it('parses fixed mass sizes, with comma decimals and kg', () => {
		expect(parsePackageSize('400g', 'Räkor')).toEqual({ g: 400, approximate: false });
		expect(parsePackageSize('0,5kg', 'Mjöl')).toEqual({ g: 500, approximate: false });
	});

	it('parses volume sizes across ml/cl/dl/l', () => {
		expect(parsePackageSize('250ml', 'Vinäger')).toEqual({ ml: 250, approximate: false });
		expect(parsePackageSize('2,5dl', 'Grädde')).toEqual({ ml: 250, approximate: false });
		expect(parsePackageSize('33cl', 'Läsk')).toEqual({ ml: 330, approximate: false });
		expect(parsePackageSize('1l', 'Mjölk')).toEqual({ ml: 1000, approximate: false });
	});

	it('marks "ca" produce sizes approximate, with or without colon and space', () => {
		expect(parsePackageSize('ca: 160g', 'Lök')).toEqual({ g: 160, approximate: true });
		expect(parsePackageSize('ca333g', 'Mango')).toEqual({ g: 333, approximate: true });
		expect(parsePackageSize('ca: 2kg', 'Rödkål')).toEqual({ g: 2000, approximate: true });
	});

	it('reads every dimension out of compound sizes like "6p/3l"', () => {
		expect(parsePackageSize('6p/3l', 'Buljongtärningar')).toEqual({
			st: 6,
			ml: 3000,
			approximate: false
		});
	});

	it('takes the number attached to the unit in gross/drained pairs like "380/230g"', () => {
		expect(parsePackageSize('380/230g', 'Vita Bönor')).toEqual({ g: 230, approximate: false });
	});

	it('returns nothing for empty or unparsable sizes rather than guessing', () => {
		expect(parsePackageSize('', 'Spetskål Mini')).toEqual({ approximate: false });
		expect(parsePackageSize(null, 'Potatis')).toEqual({ approximate: false });
		expect(parsePackageSize('Klass 1', 'Tomat')).toEqual({ approximate: false });
	});

	it('falls back to an N-pack product name for the piece count', () => {
		expect(parsePackageSize('320g', 'Tortilla Original Medium 8-pack')).toEqual({
			g: 320,
			st: 8,
			approximate: false
		});
		expect(parsePackageSize('', 'Spetskål Mini 2-pack')).toEqual({ st: 2, approximate: false });
	});
});

describe('summarizePurchase', () => {
	it("computes the issue's package surplus: 600 g required, 2 × 400 g bought", () => {
		const purchase = summarizePurchase(item('torskfilé', [amount(600, 'g')]), [
			cartLine('1_ST', 'Torskfilé Fryst', 2, '400g')
		]);
		expect(purchase.lines).toEqual([
			{ productId: '1_ST', name: 'Torskfilé Fryst', label: '2 × 400g' }
		]);
		expect(purchase.comparisons).toEqual([
			{ unit: 'g', required: 600, bought: 800, diff: 200, approximate: false }
		]);
	});

	it('reports a shortfall as a negative diff', () => {
		const purchase = summarizePurchase(item('torskfilé', [amount(600, 'g')]), [
			cartLine('1_ST', 'Torskfilé Fryst', 1, '400g')
		]);
		expect(purchase.comparisons).toEqual([
			{ unit: 'g', required: 600, bought: 400, diff: -200, approximate: false }
		]);
	});

	it('treats weight-priced _KG lines as approximate grams, never packages', () => {
		const purchase = summarizePurchase(item('gul lök', [amount(500, 'g')]), [
			cartLine('9_KG', 'Lök Gul Klass 1', 650, 'ca: 175g')
		]);
		expect(purchase.lines).toEqual([
			{ productId: '9_KG', name: 'Lök Gul Klass 1', label: 'ca 650 g' }
		]);
		expect(purchase.comparisons).toEqual([
			{ unit: 'g', required: 500, bought: 650, diff: 150, approximate: true }
		]);
	});

	it('compares volume demand against bottle sizes', () => {
		const purchase = summarizePurchase(item('vitvinsvinäger 15ml', [amount(25, 'ml')]), [
			cartLine('2_ST', 'Vitvinsvinäger', 1, '250ml')
		]);
		expect(purchase.comparisons).toEqual([
			{ unit: 'ml', required: 25, bought: 250, diff: 225, approximate: false }
		]);
	});

	it('compares piece demand only when the pack count is declared', () => {
		const declared = summarizePurchase(item('ägg', [amount(6, 'st')]), [
			cartLine('3_ST', 'Ägg Frigående 12-pack', 1, '')
		]);
		expect(declared.comparisons).toEqual([
			{ unit: 'st', required: 6, bought: 12, diff: 6, approximate: false }
		]);

		// An avocado's "170g" says nothing about pieces per package — claiming
		// 1 piece per package would fabricate shortfalls for multi-packs.
		const undeclared = summarizePurchase(item('avokado', [amount(2, 'st')]), [
			cartLine('4_ST', 'Avokado Klass 1', 2, '170g')
		]);
		expect(undeclared.comparisons).toEqual([]);
	});

	it('treats a bare-number demand as pieces', () => {
		const purchase = summarizePurchase(item('ägg', [amount(2, null)]), [
			cartLine('3_ST', 'Ägg 6-pack', 1, '')
		]);
		expect(purchase.comparisons).toEqual([
			{ unit: 'st', required: 2, bought: 6, diff: 4, approximate: false }
		]);
	});

	it('suppresses a dimension when any covering line cannot contribute to it', () => {
		const purchase = summarizePurchase(item('räkor', [amount(600, 'g')]), [
			cartLine('5_ST', 'Räkor Skalade', 1, '400g'),
			cartLine('6_ST', 'Räkor Kokta', 1, '')
		]);
		// Comparing 600 g against only the parsable line would fake a shortfall.
		expect(purchase.comparisons).toEqual([]);
		expect(purchase.lines.map((l) => l.label)).toEqual(['1 × 400g', '1 st']);
	});

	it('sums mixed fixed-package and weight lines in the same dimension', () => {
		const purchase = summarizePurchase(item('torsk', [amount(600, 'g')]), [
			cartLine('1_ST', 'Torskfilé', 1, '400g'),
			cartLine('9_KG', 'Torsk Färsk', 300, 'ca: 150g')
		]);
		expect(purchase.comparisons).toEqual([
			{ unit: 'g', required: 600, bought: 700, diff: 100, approximate: true }
		]);
	});

	it('keeps sachet and other unconvertible demand out of the comparisons', () => {
		const purchase = summarizePurchase(item('kycklingbuljong', [amount(2.5, 'förp')]), [
			cartLine('7_ST', 'Kycklingbuljong Tärningar', 1, '6p/3l')
		]);
		expect(purchase.lines).toEqual([
			{ productId: '7_ST', name: 'Kycklingbuljong Tärningar', label: '1 × 6p/3l' }
		]);
		expect(purchase.comparisons).toEqual([]);
	});

	it('normalizes kg demand into grams', () => {
		const purchase = summarizePurchase(item('potatis', [amount(1, 'kg')]), [
			cartLine('8_ST', 'Potatis Fast', 1, '900g')
		]);
		expect(purchase.comparisons).toEqual([
			{ unit: 'g', required: 1000, bought: 900, diff: -100, approximate: false }
		]);
	});

	it('compares each dimension the demand and every line share', () => {
		const purchase = summarizePurchase(item('mango', [amount(2, 'st'), amount(300, 'g')]), [
			cartLine('10_ST', 'Mango', 2, 'ca333g')
		]);
		// Mass works (2 × ca 333 g); pieces per package are undeclared.
		expect(purchase.comparisons).toEqual([
			{ unit: 'g', required: 300, bought: 666, diff: 366, approximate: true }
		]);
	});
});

describe('formatQuantity', () => {
	it('renders canonical units at a human scale', () => {
		expect(formatQuantity('g', 200)).toBe('200 g');
		expect(formatQuantity('g', 1500)).toBe('1.5 kg');
		expect(formatQuantity('ml', 25)).toBe('25 ml');
		expect(formatQuantity('ml', 250)).toBe('2.5 dl');
		expect(formatQuantity('st', 3)).toBe('3 st');
	});
});
