import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import type { ModelCatalog } from '$lib/settings/types';
import { buildModelCatalog, createModelRuntime } from '$lib/server/agent/model-runtime';

// The catalog is static per server process; building a ModelRuntime is not free.
const g = globalThis as typeof globalThis & { __modelCatalog?: Promise<ModelCatalog> };

/** Provider/model options for the Inställningar dropdowns. An empty list is a
 * valid answer — the UI falls back to free-text inputs. */
export const GET: RequestHandler = async () => {
	g.__modelCatalog ??= createModelRuntime()
		.then(buildModelCatalog)
		.catch((err) => {
			g.__modelCatalog = undefined;
			throw err;
		});
	try {
		return json(await g.__modelCatalog);
	} catch (err) {
		console.warn('[settings] could not build the model catalog:', err);
		return json({ providers: [] } satisfies ModelCatalog);
	}
};
