import { ModelRuntime } from '@earendil-works/pi-coding-agent';
import type { ModelCatalog } from '$lib/settings/types';

type CreateOptions = Parameters<typeof ModelRuntime.create>[0];
type ProviderConfig = Parameters<ModelRuntime['registerProvider']>[1];

/**
 * Berget AI (https://api.berget.ai) — Swedish, EU-hosted, OpenAI-compatible —
 * is not in Pi's built-in catalog, so it is registered here on every runtime.
 * The model list is curated to Berget's chat models with function calling
 * (the agent's fifteen tools need it); their embedding/whisper/rerank models
 * are deliberately left out. Berget's /v1/models does not report context
 * windows, so those are maintained here — understated when in doubt, since
 * Pi only uses them to decide when to compact. Costs are Berget's € per
 * million tokens. `$BERGET_API_KEY` follows Berget's own env convention and
 * matches what settings/effective.ts derives for the provider id `berget`.
 */
const BERGET_PROVIDER: ProviderConfig = {
	name: 'Berget AI',
	baseUrl: 'https://api.berget.ai/v1',
	apiKey: '$BERGET_API_KEY',
	api: 'openai-completions',
	models: [
		{
			id: 'openai/gpt-oss-120b',
			name: 'GPT-OSS 120B',
			reasoning: true,
			input: ['text'],
			cost: { input: 0.2, output: 0.75, cacheRead: 0, cacheWrite: 0 },
			contextWindow: 131072,
			maxTokens: 32768,
			compat: { supportsDeveloperRole: false, supportsReasoningEffort: true }
		},
		{
			id: 'mistralai/Mistral-Medium-3.5-128B',
			name: 'Mistral Medium 3.5',
			reasoning: false,
			input: ['text', 'image'],
			cost: { input: 1.5, output: 5, cacheRead: 0, cacheWrite: 0 },
			contextWindow: 128000,
			maxTokens: 16384,
			compat: { supportsDeveloperRole: false, supportsReasoningEffort: false }
		},
		{
			id: 'mistralai/Mistral-Small-3.2-24B-Instruct-2506',
			name: 'Mistral Small 3.2 24B',
			reasoning: false,
			input: ['text'],
			cost: { input: 0.3, output: 0.3, cacheRead: 0, cacheWrite: 0 },
			contextWindow: 128000,
			maxTokens: 16384,
			compat: { supportsDeveloperRole: false, supportsReasoningEffort: false }
		},
		{
			id: 'zai-org/GLM-4.7-FP8',
			name: 'GLM-4.7',
			reasoning: true,
			input: ['text'],
			cost: { input: 0.7, output: 2.5, cacheRead: 0, cacheWrite: 0 },
			contextWindow: 200000,
			maxTokens: 32768,
			compat: { supportsDeveloperRole: false, supportsReasoningEffort: true }
		},
		{
			id: 'zai-org/GLM-5.2',
			name: 'GLM-5.2',
			reasoning: true,
			input: ['text'],
			cost: { input: 1.4, output: 4.4, cacheRead: 0, cacheWrite: 0 },
			contextWindow: 200000,
			maxTokens: 32768,
			compat: { supportsDeveloperRole: false, supportsReasoningEffort: true }
		},
		{
			id: 'moonshotai/Kimi-K2.6',
			name: 'Kimi K2.6',
			reasoning: true,
			input: ['text', 'image'],
			cost: { input: 0.75, output: 3.5, cacheRead: 0, cacheWrite: 0 },
			contextWindow: 256000,
			maxTokens: 32768,
			compat: { supportsDeveloperRole: false, supportsReasoningEffort: true }
		},
		{
			id: 'moonshotai/Kimi-K3',
			name: 'Kimi K3',
			reasoning: true,
			input: ['text', 'image'],
			cost: { input: 3, output: 15, cacheRead: 0, cacheWrite: 0 },
			contextWindow: 256000,
			maxTokens: 32768,
			compat: { supportsDeveloperRole: false, supportsReasoningEffort: true }
		},
		{
			id: 'google/gemma-4-31B-it',
			name: 'Gemma 4 31B',
			reasoning: false,
			input: ['text', 'image'],
			cost: { input: 0.25, output: 0.5, cacheRead: 0, cacheWrite: 0 },
			contextWindow: 262144,
			maxTokens: 16384,
			compat: { supportsDeveloperRole: false, supportsReasoningEffort: false }
		},
		{
			id: 'meta-llama/Llama-3.3-70B-Instruct',
			name: 'Llama 3.3 70B',
			reasoning: false,
			input: ['text'],
			cost: { input: 0.9, output: 0.9, cacheRead: 0, cacheWrite: 0 },
			contextWindow: 131072,
			maxTokens: 16384,
			compat: { supportsDeveloperRole: false, supportsReasoningEffort: false }
		}
	]
};

/** The one way the app builds a ModelRuntime — both the agent session and the
 * model-catalog route go through here so custom providers exist in both. */
export async function createModelRuntime(options?: CreateOptions): Promise<ModelRuntime> {
	const runtime = await ModelRuntime.create(options);
	runtime.registerProvider('berget', BERGET_PROVIDER);
	return runtime;
}

/** Provider/model options for the Inställningar dropdowns, both levels sorted
 * by display name. */
export function buildModelCatalog(runtime: ModelRuntime): ModelCatalog {
	const providers = runtime
		.getProviders()
		.map((provider) => ({
			id: provider.id,
			name: provider.name,
			models: runtime
				.getModels(provider.id)
				.map((model) => ({ id: model.id, name: model.name }))
				.sort((a, b) => a.name.localeCompare(b.name))
		}))
		.filter((provider) => provider.models.length > 0)
		.sort((a, b) => a.name.localeCompare(b.name));
	return { providers };
}
