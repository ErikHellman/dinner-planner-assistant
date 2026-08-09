import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import type { ModelRuntime } from '@earendil-works/pi-coding-agent';
import { buildModelCatalog, createModelRuntime } from './model-runtime';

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
});
