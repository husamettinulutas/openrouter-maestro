/**
 * Token-usage helpers shared by the Copilot provider and the agent integrations.
 * Kept free of `vscode` imports so they can be unit tested directly.
 */

/**
 * MIME type of the `LanguageModelDataPart` Copilot Chat reads usage from.
 *
 * Copilot Chat (VS Code ≥ 1.120) scans the response stream of
 * extension-contributed models for a data part with this MIME type and feeds
 * its JSON payload into the chat's Context Window indicator. Without it the
 * indicator stays at "0 tokens" for every third-party provider. Mirrors
 * `CustomDataPartMimeTypes.Usage` in Copilot's endpointTypes.ts.
 */
export const COPILOT_USAGE_MIME = 'usage';

/** The OpenAI-shaped usage object Copilot's `isApiUsage()` accepts. */
export interface CopilotUsage {
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
  prompt_tokens_details?: { cached_tokens: number };
  completion_tokens_details?: { reasoning_tokens: number };
}

function count(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? Math.round(value)
    : undefined;
}

/**
 * Turn an OpenRouter `usage` object (from the final SSE chunk) into the shape
 * Copilot expects. Returns undefined when the payload has no usable counts.
 */
export function normalizeUsage(raw: any): CopilotUsage | undefined {
  if (!raw || typeof raw !== 'object') { return undefined; }
  const prompt = count(raw.prompt_tokens);
  const completion = count(raw.completion_tokens);
  if (prompt === undefined && completion === undefined) { return undefined; }

  const usage: CopilotUsage = {
    prompt_tokens: prompt ?? 0,
    completion_tokens: completion ?? 0,
    total_tokens: count(raw.total_tokens) ?? (prompt ?? 0) + (completion ?? 0),
  };
  const cached = count(raw.prompt_tokens_details?.cached_tokens);
  if (cached !== undefined) { usage.prompt_tokens_details = { cached_tokens: cached }; }
  const reasoning = count(raw.completion_tokens_details?.reasoning_tokens);
  if (reasoning !== undefined) { usage.completion_tokens_details = { reasoning_tokens: reasoning }; }
  return usage;
}

/** Usage built from local estimates, for streams that ended without a usage chunk. */
export function estimatedUsage(promptTokens: number, completionTokens: number): CopilotUsage {
  const prompt = Math.max(0, Math.round(promptTokens));
  const completion = Math.max(0, Math.round(completionTokens));
  return { prompt_tokens: prompt, completion_tokens: completion, total_tokens: prompt + completion };
}

/**
 * Largest window Codex uses for a model slug it does not know. Every
 * OpenRouter id ("vendor/model") is unknown to Codex, so it falls back to this
 * value (codex-rs models-manager `model_info_from_slug`) and clamps any
 * configured `model_context_window` to it.
 */
export const CODEX_FALLBACK_CONTEXT_WINDOW = 272_000;

/** Fraction of the window at which Codex should auto-compact. */
const CODEX_AUTO_COMPACT_RATIO = 0.85;

/**
 * Context settings to write into Codex's config.toml for a model, so its
 * "context left" indicator and auto-compaction use the model's real window
 * instead of the 272K fallback. Returns undefined when the window is unknown.
 */
export function codexContextLimits(
  contextLength: number | undefined,
): { contextWindow: number; autoCompactTokenLimit: number } | undefined {
  if (!contextLength || !Number.isFinite(contextLength) || contextLength <= 0) { return undefined; }
  const contextWindow = Math.min(Math.floor(contextLength), CODEX_FALLBACK_CONTEXT_WINDOW);
  return {
    contextWindow,
    autoCompactTokenLimit: Math.floor(contextWindow * CODEX_AUTO_COMPACT_RATIO),
  };
}
