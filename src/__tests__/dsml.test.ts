import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import {
  DsmlStreamFilter,
  paramTypesFromTools,
  parseToolArguments,
  repairToolInput,
  sanitizeDsmlHistory,
  stripDsmlMarkup,
  stripTrailingMarkup,
} from '../utils/dsml';

/** Feed `text` to a filter in chunks of `size` characters, then flush. */
function run(text: string, size = text.length, filter = new DsmlStreamFilter()) {
  let shown = '';
  for (let i = 0; i < text.length; i += size) { shown += filter.push(text.slice(i, i + size)); }
  const { text: rest, calls } = filter.flush();
  return { shown: shown + rest, calls };
}

const TAGGED = [
  'Let me check that page.\n\n',
  '<｜DSML｜function_calls>\n',
  '<｜DSML｜invoke name="maestro_fetchWebPage">\n',
  '<｜DSML｜parameter name="url" string="true">https://example.com</｜DSML｜parameter>\n',
  '</｜DSML｜invoke>\n',
  '</｜DSML｜function_calls>',
].join('');

const BARE = [
  '｜calls｜\n',
  '｜invoke name="maestro_fetchWebPage"｜\n',
  '｜parameter name="url"｜https://example.com｜/parameter｜\n',
  '｜/invoke｜\n',
  '｜/calls｜',
].join('');

describe('DsmlStreamFilter', () => {
  it('turns a DSML block into a tool call and hides the markup', () => {
    const { shown, calls } = run(TAGGED);
    assert.equal(shown, 'Let me check that page.\n\n');
    assert.deepEqual(calls, [{ name: 'maestro_fetchWebPage', input: { url: 'https://example.com' } }]);
  });

  it('gives the same result however the stream is chunked', () => {
    for (const size of [1, 2, 3, 7, 16]) {
      const { shown, calls } = run(TAGGED, size);
      assert.equal(shown, 'Let me check that page.\n\n', `chunk size ${size}`);
      assert.equal(calls.length, 1, `chunk size ${size}`);
      assert.deepEqual(calls[0].input, { url: 'https://example.com' });
    }
  });

  it('reads the bare form without <…> and DSML', () => {
    for (const size of [1, 5, BARE.length]) {
      const { shown, calls } = run(BARE, size);
      assert.equal(shown, '');
      assert.deepEqual(calls, [{ name: 'maestro_fetchWebPage', input: { url: 'https://example.com' } }]);
    }
  });

  it('accepts ASCII bars with the DSML prefix', () => {
    const text = '<|DSML|function_calls><|DSML|invoke name="a"><|DSML|parameter name="x" string="true">1</|DSML|parameter></|DSML|invoke></|DSML|function_calls>';
    assert.deepEqual(run(text, 4).calls, [{ name: 'a', input: { x: '1' } }]);
  });

  it('reads several calls and several parameters', () => {
    const text = [
      '<｜DSML｜function_calls>',
      '<｜DSML｜invoke name="read_file"><｜DSML｜parameter name="path" string="true">a.ts</｜DSML｜parameter>',
      '<｜DSML｜parameter name="startLine" string="false">10</｜DSML｜parameter></｜DSML｜invoke>',
      '<｜DSML｜invoke name="grep"><｜DSML｜parameter name="query" string="true">foo</｜DSML｜parameter></｜DSML｜invoke>',
      '</｜DSML｜function_calls>',
    ].join('\n');
    assert.deepEqual(run(text, 3).calls, [
      { name: 'read_file', input: { path: 'a.ts', startLine: 10 } },
      { name: 'grep', input: { query: 'foo' } },
    ]);
  });

  it("uses the tool's schema when the string attribute is missing", () => {
    const types = paramTypesFromTools([{
      type: 'function',
      function: { name: 'f', parameters: { properties: { n: { type: 'integer' }, q: { type: 'string' }, o: { type: 'object' } } } },
    }]);
    const text = '｜calls｜｜invoke name="f"｜｜parameter name="n"｜42｜/parameter｜｜parameter name="q"｜2024｜/parameter｜｜parameter name="o"｜{"a":1}｜/parameter｜｜/invoke｜｜/calls｜';
    assert.deepEqual(run(text, 5, new DsmlStreamFilter(types)).calls, [{ name: 'f', input: { n: 42, q: '2024', o: { a: 1 } } }]);
  });

  it('keeps markup inside a parameter value', () => {
    const text = '<｜DSML｜function_calls><｜DSML｜invoke name="write"><｜DSML｜parameter name="content" string="true">see ｜invoke name="x"｜ here</｜DSML｜parameter></｜DSML｜invoke></｜DSML｜function_calls>';
    assert.deepEqual(run(text).calls, [{ name: 'write', input: { content: 'see ｜invoke name="x"｜ here' } }]);
  });

  it('shows text that follows a block', () => {
    const { shown, calls } = run(BARE + '\nDone.', 2);
    assert.equal(shown, '\nDone.');
    assert.equal(calls.length, 1);
  });

  it('recovers a block cut off by the end of the stream', () => {
    const cut = '<｜DSML｜function_calls>\n<｜DSML｜invoke name="a">\n<｜DSML｜parameter name="x" string="true">1</｜DSML｜parameter>\n';
    assert.deepEqual(run(cut, 3).calls, [{ name: 'a', input: { x: '1' } }]);
  });

  it('shows a block unchanged when it holds no usable call', () => {
    const text = 'before ｜calls｜ nothing here ｜/calls｜ after';
    const { shown, calls } = run(text, 3);
    assert.equal(shown, text);
    assert.deepEqual(calls, []);
  });

  it('leaves ordinary text, code and Markdown tables alone', () => {
    const text = 'if (a < b && c > d) { x = a | b; }\n\n| invoke | parameter |\n|---|---|\n| calls | <div> |\n';
    for (const size of [1, 4, text.length]) {
      const { shown, calls } = run(text, size);
      assert.equal(shown, text);
      assert.deepEqual(calls, []);
    }
  });

  it('streams ordinary text without holding it back', () => {
    const filter = new DsmlStreamFilter();
    assert.equal(filter.push('Hello, '), 'Hello, ');
    assert.equal(filter.push('world <'), 'world ');
    assert.equal(filter.push('b>'), '<b>');
  });

  it('reads the older tool▁calls form', () => {
    const v31 = '<｜tool▁calls▁begin｜><｜tool▁call▁begin｜>get_weather<｜tool▁sep｜>{"city": "Paris"}<｜tool▁call▁end｜><｜tool▁calls▁end｜>';
    assert.deepEqual(run(v31, 4).calls, [{ name: 'get_weather', input: { city: 'Paris' } }]);

    const v3 = '<｜tool▁calls▁begin｜><｜tool▁call▁begin｜>function<｜tool▁sep｜>get_weather\n```json\n{"city": "Paris"}\n```<｜tool▁call▁end｜><｜tool▁calls▁end｜>';
    assert.deepEqual(run(v3, 4).calls, [{ name: 'get_weather', input: { city: 'Paris' } }]);
  });

  it('can be reused after a flush', () => {
    const filter = new DsmlStreamFilter();
    filter.push(BARE);
    assert.equal(filter.flush().calls.length, 1);
    assert.equal(filter.push('plain'), 'plain');
    assert.deepEqual(filter.flush(), { text: '', calls: [] });
  });
});

describe('paramTypesFromTools', () => {
  it('reads parameter types and skips server tools', () => {
    const types = paramTypesFromTools([
      { type: 'function', function: { name: 'f', parameters: { properties: { a: { type: 'string' }, b: { type: ['number', 'null'] } } } } },
      { type: 'openrouter:web_search' },
    ]);
    assert.deepEqual([...types.keys()], ['f']);
    assert.equal(types.get('f')?.get('a'), 'string');
    assert.equal(types.get('f')?.get('b'), 'number');
  });
});

const ZWSP = String.fromCharCode(0x200b);
const TODO_TOOLS = paramTypesFromTools([{
  type: 'function',
  function: {
    name: 'manage_todo_list',
    parameters: {
      type: 'object',
      properties: {
        include_completed: { type: 'boolean' },
        limit: { type: 'integer' },
        ids: { type: 'array' },
        title: { type: 'string' },
      },
    },
  },
}]);

describe('stripTrailingMarkup', () => {
  it('takes markup glued to the end of a value out', () => {
    assert.equal(stripTrailingMarkup('true</｜DSML｜>'), 'true');
    assert.equal(stripTrailingMarkup(`true</｜${ZWSP}DSML｜>`), 'true');
    assert.equal(stripTrailingMarkup('Paris</｜DSML｜parameter>\n</｜DSML｜invoke>\n'), 'Paris');
    assert.equal(stripTrailingMarkup('x<|DSML|parameter>'), 'x');
    assert.equal(stripTrailingMarkup('done<｜tool▁call▁end｜><｜tool▁calls▁end｜>'), 'done');
  });

  it('leaves markup that is not at the end, and ordinary text, alone', () => {
    const code = 'const TAG = "<｜DSML｜invoke>";\nexport {};\n';
    assert.equal(stripTrailingMarkup(code), code);
    assert.equal(stripTrailingMarkup('| a | b |\n'), '| a | b |\n');
    assert.equal(stripTrailingMarkup('a < b || c > d'), 'a < b || c > d');
  });
});

describe('repairToolInput', () => {
  it('strips the markup and restores the declared type', () => {
    const { input, changed } = repairToolInput('manage_todo_list', {
      include_completed: `true</｜${ZWSP}DSML｜>`,
      limit: '5</｜DSML｜parameter>',
      ids: '[1, 2]</｜DSML｜>',
      title: 'Fix it</｜DSML｜>',
    }, TODO_TOOLS);
    assert.equal(changed, true);
    assert.deepEqual(input, { include_completed: true, limit: 5, ids: [1, 2], title: 'Fix it' });
  });

  it('cleans strings nested in arrays and objects', () => {
    const { input } = repairToolInput('other', { list: ['a</｜DSML｜>', { b: 'c</｜DSML｜>' }] }, TODO_TOOLS);
    assert.deepEqual(input, { list: ['a', { b: 'c' }] });
  });

  it('returns the same object when nothing needs repair', () => {
    const original = { include_completed: false, title: 'true' };
    const { input, changed } = repairToolInput('manage_todo_list', original, TODO_TOOLS);
    assert.equal(changed, false);
    assert.equal(input, original);
  });

  it('keeps a string that does not parse as the declared type', () => {
    const { input } = repairToolInput('manage_todo_list', { include_completed: 'maybe</｜DSML｜>' }, TODO_TOOLS);
    assert.deepEqual(input, { include_completed: 'maybe' });
  });
});

describe('parseToolArguments', () => {
  it('parses ordinary arguments', () => {
    assert.deepEqual(parseToolArguments('{"a":1}'), { a: 1 });
    assert.deepEqual(parseToolArguments(''), {});
  });

  it('parses arguments that markup made invalid JSON', () => {
    assert.deepEqual(parseToolArguments('{"all": true</｜DSML｜>}'), { all: true });
  });

  it('gives up on arguments that are not an object', () => {
    assert.equal(parseToolArguments('{"a":'), undefined);
    assert.equal(parseToolArguments('[1]'), undefined);
  });
});

describe('stripDsmlMarkup', () => {
  it('removes whole blocks and stray tags', () => {
    assert.equal(stripDsmlMarkup(TAGGED), 'Let me check that page.');
    assert.equal(stripDsmlMarkup('Before\n\n' + BARE + '\n\nAfter'), 'Before\n\nAfter');
    assert.equal(stripDsmlMarkup('Done.</｜DSML｜invoke>'), 'Done.');
  });

  it('ends a block that never closes at its last tag', () => {
    const text = 'Checking.\n<｜DSML｜invoke name="f">\n<｜DSML｜parameter name="a">1</｜DSML｜parameter>\nThen more text.';
    assert.equal(stripDsmlMarkup(text), 'Checking.\n\nThen more text.');
  });

  it('returns text without markup unchanged', () => {
    const text = '| invoke | calls |\n|---|---|\n  indented\n';
    assert.equal(stripDsmlMarkup(text), text);
  });
});

describe('sanitizeDsmlHistory', () => {
  it('cleans assistant text and tool-call arguments, and nothing else', () => {
    const messages: any[] = [
      { role: 'user', content: 'Show <｜DSML｜invoke name="x"> please' },
      { role: 'assistant', content: 'Sure.\n\n' + BARE },
      {
        role: 'assistant',
        content: '</｜DSML｜function_calls>',
        tool_calls: [
          { id: '1', type: 'function', function: { name: 'manage_todo_list', arguments: '{"include_completed":"true</｜DSML｜>"}' } },
          { id: '2', type: 'function', function: { name: 'manage_todo_list', arguments: '{"include_completed":true}' } },
        ],
      },
      { role: 'assistant', content: [{ type: 'text', text: 'Ok</｜DSML｜>' }] },
    ];
    assert.equal(sanitizeDsmlHistory(messages, TODO_TOOLS), 3);
    assert.equal(messages[0].content, 'Show <｜DSML｜invoke name="x"> please');
    assert.equal(messages[1].content, 'Sure.');
    assert.equal(messages[2].content, null);
    assert.equal(messages[2].tool_calls[0].function.arguments, '{"include_completed":true}');
    assert.equal(messages[2].tool_calls[1].function.arguments, '{"include_completed":true}');
    assert.equal(messages[3].content[0].text, 'Ok');
  });

  it('leaves a clean history untouched', () => {
    const messages: any[] = [
      { role: 'assistant', content: 'Hello', tool_calls: [{ id: '1', type: 'function', function: { name: 'f', arguments: '{ "a": 1 }' } }] },
    ];
    assert.equal(sanitizeDsmlHistory(messages, TODO_TOOLS), 0);
    assert.equal(messages[0].tool_calls[0].function.arguments, '{ "a": 1 }');
  });
});

describe('DsmlStreamFilter with zero-width characters', () => {
  it('still recognises the tags', () => {
    const text = TAGGED.replaceAll('｜DSML', `｜${ZWSP}DSML`);
    const { shown, calls } = run(text, 3);
    assert.equal(shown, 'Let me check that page.\n\n');
    assert.equal(calls.length, 1);
  });
});
