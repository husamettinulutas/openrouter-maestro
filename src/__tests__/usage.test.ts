import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import {
  CODEX_FALLBACK_CONTEXT_WINDOW,
  codexContextLimits,
  estimatedUsage,
  normalizeUsage,
} from '../utils/usage';

describe('normalizeUsage', () => {
  it('keeps OpenRouter counts and drops extra fields', () => {
    const usage = normalizeUsage({
      prompt_tokens: 12_345,
      completion_tokens: 678,
      total_tokens: 13_023,
      cost: 0.0123,
      prompt_tokens_details: { cached_tokens: 10_000, audio_tokens: 0 },
      completion_tokens_details: { reasoning_tokens: 200 },
    });
    assert.deepEqual(usage, {
      prompt_tokens: 12_345,
      completion_tokens: 678,
      total_tokens: 13_023,
      prompt_tokens_details: { cached_tokens: 10_000 },
      completion_tokens_details: { reasoning_tokens: 200 },
    });
  });

  it('derives total_tokens when missing', () => {
    assert.equal(normalizeUsage({ prompt_tokens: 100, completion_tokens: 20 })?.total_tokens, 120);
  });

  it('treats negative or non-numeric counts as missing', () => {
    assert.deepEqual(normalizeUsage({ prompt_tokens: -1, completion_tokens: 5 }), {
      prompt_tokens: 0,
      completion_tokens: 5,
      total_tokens: 5,
    });
  });

  it('returns undefined for empty or absent usage', () => {
    assert.equal(normalizeUsage(null), undefined);
    assert.equal(normalizeUsage(undefined), undefined);
    assert.equal(normalizeUsage({}), undefined);
    assert.equal(normalizeUsage({ prompt_tokens: 'many' }), undefined);
  });
});

describe('estimatedUsage', () => {
  it('rounds and sums the estimates', () => {
    assert.deepEqual(estimatedUsage(100.4, 20.6), {
      prompt_tokens: 100,
      completion_tokens: 21,
      total_tokens: 121,
    });
  });
});

describe('codexContextLimits', () => {
  it('uses the model window with an 85% compact threshold', () => {
    assert.deepEqual(codexContextLimits(128_000), {
      contextWindow: 128_000,
      autoCompactTokenLimit: 108_800,
    });
  });

  it('clamps to the window Codex allows for unknown slugs', () => {
    const limits = codexContextLimits(1_000_000)!;
    assert.equal(limits.contextWindow, CODEX_FALLBACK_CONTEXT_WINDOW);
    assert.ok(limits.autoCompactTokenLimit < CODEX_FALLBACK_CONTEXT_WINDOW);
  });

  it('returns undefined for an unknown window', () => {
    assert.equal(codexContextLimits(undefined), undefined);
    assert.equal(codexContextLimits(0), undefined);
  });
});
