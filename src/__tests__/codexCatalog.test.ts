import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { buildCodexModelCatalog, codexEfforts } from '../utils/codexCatalog';

const INSTRUCTIONS = readFileSync(join(__dirname, '..', 'integrations', 'codexBaseInstructions.md'), 'utf8');

/** Fields Codex 0.176 refuses a catalog entry without (it then ignores all of config.toml). */
const REQUIRED = [
  'slug',
  'display_name',
  'supported_reasoning_levels',
  'shell_type',
  'visibility',
  'supported_in_api',
  'priority',
  'support_verbosity',
  'truncation_policy',
  'experimental_supported_tools',
  'base_instructions',
];

describe('buildCodexModelCatalog', () => {
  it('lists only the OpenRouter model, with every field Codex requires', () => {
    const catalog = buildCodexModelCatalog({
      modelId: 'particle-ai/particle-1:free',
      displayName: 'Particle 1',
      contextWindow: 200_000,
      supportsReasoning: true,
      supportedEfforts: ['xhigh', 'high', 'medium', 'low', 'minimal', 'none'],
      vision: true,
      baseInstructions: INSTRUCTIONS,
    });
    assert.equal(catalog.models.length, 1);
    const [entry] = catalog.models;
    for (const field of REQUIRED) {
      assert.ok(entry[field] !== undefined, `missing ${field}`);
    }
    assert.equal(entry.slug, 'particle-ai/particle-1:free');
    assert.equal(entry.display_name, 'Particle 1');
    assert.equal(entry.visibility, 'list');
    assert.equal(entry.context_window, 200_000);
    assert.deepEqual(entry.input_modalities, ['text', 'image']);
    assert.equal(entry.default_reasoning_level, 'high');
    assert.deepEqual(
      (entry.supported_reasoning_levels as { effort: string }[]).map((l) => l.effort),
      ['minimal', 'low', 'medium', 'high', 'xhigh'],
    );
  });

  it('carries Codex\'s fallback instructions with LF line endings', () => {
    const [entry] = buildCodexModelCatalog({
      modelId: 'a/b',
      baseInstructions: INSTRUCTIONS.replace(/\n/g, '\r\n'),
    }).models;
    const text = entry.base_instructions as string;
    assert.ok(text.startsWith('You are a coding agent running in the Codex CLI'));
    assert.ok(!text.includes('\r'));
    assert.ok(text.length > 10_000);
  });

  it('gives a non-reasoning model no efforts and no default effort', () => {
    const [entry] = buildCodexModelCatalog({
      modelId: 'a/b',
      supportsReasoning: false,
      supportedEfforts: ['high'],
      vision: false,
      baseInstructions: 'x',
    }).models;
    assert.deepEqual(entry.supported_reasoning_levels, []);
    assert.equal(entry.default_reasoning_level, undefined);
    assert.deepEqual(entry.input_modalities, ['text']);
  });

  it('falls back to the model id and Codex defaults when metadata is missing', () => {
    const [entry] = buildCodexModelCatalog({ modelId: '~vendor/model-latest', baseInstructions: 'x' }).models;
    assert.equal(entry.display_name, '~vendor/model-latest');
    assert.equal(entry.context_window, undefined);
    assert.equal(entry.input_modalities, undefined);
    assert.equal(entry.default_reasoning_level, 'high');
  });
});

describe('codexEfforts', () => {
  it('keeps the efforts Codex knows, lowest first', () => {
    assert.deepEqual(codexEfforts(true, ['max', 'high', 'low', 'none']), ['low', 'high']);
  });

  it('offers low, medium and high when OpenRouter lists none Codex knows', () => {
    assert.deepEqual(codexEfforts(true, []), ['low', 'medium', 'high']);
    assert.deepEqual(codexEfforts(undefined, ['max']), ['low', 'medium', 'high']);
  });

  it('offers none for a model that does not reason', () => {
    assert.deepEqual(codexEfforts(false, ['high']), []);
  });
});
