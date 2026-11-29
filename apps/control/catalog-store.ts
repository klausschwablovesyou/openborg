import { db } from './db.ts'
import { CatalogRequestError, hasCatalogCredentials, listProviderModels, type ModelCatalog } from './model-catalog.ts'
import { defaultModel, type Provider } from './providers.ts'

export async function readCatalog(provider: Provider): Promise<ModelCatalog> {
  const { rows: [row] } = await db.query<Omit<ModelCatalog, 'defaultModel'>>(`
    SELECT models, status, (requested_at IS NOT NULL) AS refreshing
    FROM provider_model_catalogs WHERE provider = $1
  `, [provider])
  return { ...row, defaultModel: defaultModel(provider) }
}

export async function requestCatalogRefresh(provider: Provider) {
  await db.query('UPDATE provider_model_catalogs SET requested_at = COALESCE(requested_at, now()) WHERE provider = $1', [provider])
  return readCatalog(provider)
}

export async function refreshDueCatalogs(signal: AbortSignal, startup: boolean) {
  const { rows } = await db.query<{ provider: Provider; requested_at: string | null }>(`
    SELECT provider, requested_at::text AS requested_at FROM provider_model_catalogs
    WHERE $1 OR requested_at IS NOT NULL OR checked_at IS NULL OR checked_at < now() - interval '15 minutes'
  `, [startup])
  await Promise.all(rows.map(async ({ provider, requested_at }) => {
    let status: ModelCatalog['status'] = 'unconfigured'
    let models: ModelCatalog['models'] | null = []
    if (hasCatalogCredentials(provider)) {
      try {
        models = await listProviderModels(provider, AbortSignal.any([signal, AbortSignal.timeout(15_000)]))
        status = 'ready'
      } catch (error) {
        if (signal.aborted) return
        status = 'unavailable'
        models = error instanceof CatalogRequestError && [401, 403].includes(error.status) ? [] : null
      }
    }
    await db.query(`
      UPDATE provider_model_catalogs SET models = COALESCE($2::jsonb, models), status = $3, checked_at = now(),
        requested_at = CASE WHEN requested_at IS NOT DISTINCT FROM $4::timestamptz THEN NULL ELSE requested_at END
      WHERE provider = $1
    `, [provider, models === null ? null : JSON.stringify(models), status, requested_at])
  }))
}
