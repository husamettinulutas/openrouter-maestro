/**
 * Builds the model catalog Maestro hands to Codex through `model_catalog_json`.
 *
 * Why it exists (issue #4): the Codex IDE extension (26.5x) fills its model
 * picker from the app-server's `model/list`, and its "Default" entry sends
 * whichever model that list marks `isDefault` with every turn. Without a
 * catalog, `model/list` returns OpenAI's own models even when `model_provider`
 * points at OpenRouter. The picker then overrides the top-level `model` from
 * config.toml, so OpenRouter receives an OpenAI slug such as `gpt-5.6-sol`. A
 * catalog that lists only the OpenRouter model makes it the picker's only and
 * default choice.
 *
 * The entry reproduces Codex's built-in fallback for unknown models, so the
 * request Codex sends is unchanged apart from the model's own limits. The
 * fallback was captured from Codex 0.176: same instructions, tools and request
 * parameters. Codex rejects an entry that lacks any of the required fields
 * below, and with a rejected catalog it ignores the whole config.toml. Keep
 * every field.
 *
 * Kept free of `vscode` imports so it can be unit tested directly.
 */

/** Reasoning efforts Codex accepts in `model_reasoning_effort`. */
export const CODEX_EFFORTS = ['minimal', 'low', 'medium', 'high', 'xhigh'] as const;

/** Efforts offered when OpenRouter does not list any for a reasoning model. */
const DEFAULT_EFFORTS = ['low', 'medium', 'high'];

/** The effort Maestro writes to `model_reasoning_effort` for reasoning models. */
export const CODEX_DEFAULT_EFFORT = 'high';

const EFFORT_DESCRIPTIONS: Record<string, string> = {
  minimal: 'Light reasoning for simple tasks',
  low: 'Faster responses with less reasoning',
  medium: 'Balances speed and reasoning depth',
  high: 'Greater reasoning depth for complex problems',
  xhigh: 'Extra high reasoning depth for complex problems',
};

export interface CodexCatalogInput {
  /** OpenRouter model id, sent to OpenRouter as the request's `model`. */
  modelId: string;
  /** Name shown in Codex's model picker. Defaults to the model id. */
  displayName?: string;
  /** Context window in tokens, as written to `model_context_window`. */
  contextWindow?: number;
  /** Whether the model reasons. Undefined is treated as true, like the reasoning lines in config.toml. */
  supportsReasoning?: boolean;
  /** Efforts OpenRouter lists for the model. Values Codex does not know are dropped. */
  supportedEfforts?: string[];
  /** Whether the model accepts images. Undefined keeps Codex's default (text and image). */
  vision?: boolean;
  /** Codex's base instructions for models it does not know. */
  baseInstructions: string;
}

/** The efforts the picker offers for a model, lowest first. */
export function codexEfforts(supportsReasoning: boolean | undefined, supportedEfforts?: string[]): string[] {
  if (supportsReasoning === false) { return []; }
  const known = new Set((supportedEfforts ?? []).map((e) => e.toLowerCase()));
  const efforts = CODEX_EFFORTS.filter((e) => known.has(e));
  return efforts.length > 0 ? [...efforts] : [...DEFAULT_EFFORTS];
}

/** Build the JSON document Codex reads from `model_catalog_json`. */
export function buildCodexModelCatalog(input: CodexCatalogInput): { models: Record<string, unknown>[] } {
  const efforts = codexEfforts(input.supportsReasoning, input.supportedEfforts);
  const defaultEffort = efforts.length === 0
    ? undefined
    : efforts.includes(CODEX_DEFAULT_EFFORT) ? CODEX_DEFAULT_EFFORT : efforts[efforts.length - 1];

  const entry: Record<string, unknown> = {
    slug: input.modelId,
    display_name: input.displayName?.trim() || input.modelId,
    description: `OpenRouter · ${input.modelId} · set by OpenRouter Maestro`,
    supported_reasoning_levels: efforts.map((effort) => ({
      effort,
      description: EFFORT_DESCRIPTIONS[effort] ?? effort,
    })),
    shell_type: 'default',
    visibility: 'list',
    supported_in_api: true,
    priority: 1,
    support_verbosity: false,
    truncation_policy: { mode: 'bytes', limit: 10_000 },
    experimental_supported_tools: [],
    base_instructions: input.baseInstructions.replace(/\r\n/g, '\n'),
  };
  if (defaultEffort) { entry.default_reasoning_level = defaultEffort; }
  if (input.contextWindow && input.contextWindow > 0) { entry.context_window = Math.floor(input.contextWindow); }
  if (input.vision !== undefined) { entry.input_modalities = input.vision ? ['text', 'image'] : ['text']; }

  return { models: [entry] };
}
