/**
 * Recipes - ready-made monitors for a use case (vendor terms, SaaS pricing, hiring). Maxun Cloud only.
 */

import { Client } from './client/maxun-client';
import { Config, ScheduleConfig } from './types';
import { checkKeys, checkOptions } from './scrape';

export interface RecipeTargetInput {
  url: string;
  /** Company or vendor name. Defaults to the host name. */
  name?: string;
  /** One of the recipe's page kinds. Defaults to its main one. */
  kind?: string;
}

export interface RecipeCreateOptions {
  name?: string;
  targets?: RecipeTargetInput[];
  /** Also watch the recipe's seed targets. */
  useSeedTargets?: boolean;
  /** Defaults to daily. `null` for no schedule. */
  schedule?: ScheduleConfig | null;
  /** Email when something changed or a page can no longer be checked. */
  alertsEnabled?: boolean;
  alertEmail?: string;
  /** vendor-terms-watch only: days your contracts give to object. */
  objectionDays?: number;
}

export interface RecipeTargetHealth {
  id: string;
  name: string;
  url: string;
  kind: string;
  status: 'pending' | 'healthy' | 'repaired' | 'degraded' | 'blocked';
  reason: string | null;
  /** No validated check inside the schedule's window. */
  isStale: boolean;
  failuresInARow: number;
  lastCheckedAt: string | null;
  lastValidatedAt: string | null;
  isPartial: boolean;
  recordCount?: number;
  records?: Record<string, any>[];
}

export interface RecipeJob {
  id: string;
  name: string;
  recipe: string;
  health: Record<string, number | null>;
  targets: RecipeTargetHealth[];
  [key: string]: any;
}

export interface RecipeChange {
  id: string;
  observedAt: string;
  runId: string | null;
  target: string;
  sourceUrl: string;
  status: 'added' | 'removed' | 'modified';
  changedFields: string[];
  previous: Record<string, any> | null;
  current: Record<string, any> | null;
  /** The page text itself proves the change. */
  isVerified: boolean;
  evidence: string | null;
  objectionDue?: string;
}

export interface RecipeChangeOptions {
  since?: string | Date;
  verifiedOnly?: boolean;
  limit?: number;
  offset?: number;
}

const CREATE_KEYS = ['name', 'targets', 'useSeedTargets', 'schedule', 'alertsEnabled', 'alertEmail', 'objectionDays'];

/**
 *     const job = await maxun.recipes.create('saas-pricing-watch', { targets: [{ url: 'https://linear.app/pricing' }] });
 *     await maxun.recipes.run(job.id);
 *     const changes = await maxun.recipes.changes(job.id);
 */
export class Recipes {
  readonly client: Client;

  constructor(configOrClient?: Config | Client) {
    this.client = configOrClient instanceof Client ? configOrClient : new Client(configOrClient);
  }

  /** Every recipe, with its page kinds, record schemas and seed targets. */
  async list(): Promise<Record<string, any>[]> {
    return await this.client.requestV1('GET', '/recipes');
  }

  /** Start watching pages with a recipe. The first run sets the baseline; later runs report changes. */
  async create(recipeId: string, options: RecipeCreateOptions): Promise<RecipeJob> {
    checkOptions(options, 'maxun.recipes.create(recipeId, options)');
    checkKeys(options || {}, CREATE_KEYS, 'maxun.recipes.create(recipeId, options)');
    return await this.client.requestV1('POST', `/recipes/${encodeURIComponent(recipeId)}/jobs`, options || {});
  }

  /** Recipe jobs on your account. */
  async jobs(): Promise<Record<string, any>[]> {
    return await this.client.requestV1('GET', '/recipe-jobs');
  }

  /** A recipe job with the health of every page it watches. */
  async job(jobId: string): Promise<RecipeJob> {
    return await this.client.requestV1('GET', `/recipe-jobs/${encodeURIComponent(jobId)}`);
  }

  /** Start a run now. It finishes in the background. */
  async run(jobId: string): Promise<Record<string, any>> {
    return await this.client.requestV1('POST', `/robots/${encodeURIComponent(jobId)}/runs`, {});
  }

  /** Current records of every page, from its last validated read. */
  async records(jobId: string): Promise<RecipeTargetHealth[]> {
    return await this.client.requestV1('GET', `/recipe-jobs/${encodeURIComponent(jobId)}/records`);
  }

  /** What changed, newest first. */
  async changes(jobId: string, options: RecipeChangeOptions = {}): Promise<RecipeChange[]> {
    const { since, verifiedOnly, limit, offset } = options;
    return await this.client.requestV1('GET', `/recipe-jobs/${encodeURIComponent(jobId)}/changes`, undefined, {
      ...(since !== undefined ? { since: since instanceof Date ? since.toISOString() : since } : {}),
      ...(verifiedOnly ? { verified: true } : {}),
      ...(limit !== undefined ? { limit } : {}),
      ...(offset !== undefined ? { offset } : {}),
    });
  }

  /** Stop watching: deletes the job, its runs and its change history. */
  async delete(jobId: string): Promise<void> {
    await this.client.deleteRobot(jobId);
  }
}
