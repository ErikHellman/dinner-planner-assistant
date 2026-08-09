import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import type { ModelRuntime } from '@earendil-works/pi-coding-agent';
import { buildModelCatalog, createModelRuntime, supportedReasoningLevels } from './model-runtime';
import { REASONING_EFFORTS } from '$lib/settings/types';

/** Hermetic runtime: skip ~/.pi/agent/models.json, keep auth in a temp dir and
 * never let the availability refresh touch the network. */
async function testRuntime(): Promise<ModelRuntime> {
	const dir = await mkdtemp(path.join(tmpdir(), 'model-runtime-'));
	return createModelRuntime({
		modelsPath: null,
		authPath: path.join(dir, 'auth.json'),
		allowModelNetwork: false
	});
}

describe('createModelRuntime', () => {
	let runtime: ModelRuntime;

	beforeAll(async () => {
		runtime = await testRuntime();
	});

	it('registers Berget AI alongside the built-in providers', () => {
		expect(runtime.getProvider('berget')?.name).toBe('Berget AI');
		expect(runtime.getProvider('anthropic')).toBeDefined();
	});

	it('resolves a Berget model the way session init does', () => {
		const model = runtime.getModel('berget', 'openai/gpt-oss-120b');
		expect(model?.provider).toBe('berget');
		expect(model?.api).toBe('openai-completions');
		expect(model?.baseUrl).toBe('https://api.berget.ai/v1');
	});

	it('lists only tool-capable chat models for Berget', () => {
		const models = runtime.getModels('berget');
		expect(models.length).toBeGreaterThan(0);
		for (const model of models) {
			expect(model.contextWindow).toBeGreaterThan(0);
			expect(model.maxTokens).toBeGreaterThan(0);
		}
		// Berget also serves embedding/whisper/rerank models; those are not chat
		// models and must not reach the dropdown or the agent.
		const ids = models.map((model) => model.id);
		expect(ids).not.toContain('intfloat/multilingual-e5-large');
		expect(ids).not.toContain('KBLab/kb-whisper-large');
	});

	it('maps off to none for Berget reasoning models', () => {
		// Without the mapping Pi would omit reasoning_effort at level 'off',
		// leaving the model at Berget's server-side default instead of off.
		expect(runtime.getModel('berget', 'openai/gpt-oss-120b')?.thinkingLevelMap).toEqual({
			off: 'none'
		});
		expect(
			runtime.getModel('berget', 'meta-llama/Llama-3.3-70B-Instruct')?.thinkingLevelMap
		).toBeUndefined();
	});
});

describe('supportedReasoningLevels', () => {
	it('collapses non-reasoning models to off', () => {
		expect(supportedReasoningLevels({ reasoning: false })).toEqual(['off']);
	});

	it('requires an explicit map entry for xhigh and max', () => {
		expect(supportedReasoningLevels({ reasoning: true })).toEqual([
			'off',
			'minimal',
			'low',
			'medium',
			'high'
		]);
		expect(
			supportedReasoningLevels({ reasoning: true, thinkingLevelMap: { xhigh: 'xhigh' } })
		).toContain('xhigh');
	});

	it('excludes levels explicitly mapped to null', () => {
		expect(
			supportedReasoningLevels({ reasoning: true, thinkingLevelMap: { minimal: null } })
		).not.toContain('minimal');
	});
});

describe('buildModelCatalog', () => {
	it('sorts providers and their models by name', async () => {
		const catalog = buildModelCatalog(await testRuntime());
		const names = catalog.providers.map((provider) => provider.name);
		expect(names).toContain('Berget AI');
		expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)));
		for (const provider of catalog.providers) {
			expect(provider.models.length).toBeGreaterThan(0);
			const modelNames = provider.models.map((model) => model.name);
			expect(modelNames).toEqual([...modelNames].sort((a, b) => a.localeCompare(b)));
		}
	});

	it('computes supported reasoning levels per model', async () => {
		const catalog = buildModelCatalog(await testRuntime());
		const berget = catalog.providers.find((provider) => provider.id === 'berget');
		const byId = new Map(berget?.models.map((model) => [model.id, model.reasoningLevels]));
		expect(byId.get('openai/gpt-oss-120b')).toEqual(['off', 'minimal', 'low', 'medium', 'high']);
		expect(byId.get('mistralai/Mistral-Small-3.2-24B-Instruct-2506')).toEqual(['off']);
		// Built-in providers' exact lists shift with Pi versions; pin only the
		// invariant every consumer relies on.
		for (const provider of catalog.providers) {
			for (const model of provider.models) {
				expect(model.reasoningLevels.length).toBeGreaterThan(0);
				for (const level of model.reasoningLevels) {
					expect(REASONING_EFFORTS).toContain(level);
				}
			}
		}
	});
});
