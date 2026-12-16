import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { compileTemplate, expandNames, findProblems, rewriteHookPage, templateVars, toTemplate } from './dynamic-hooks.mjs';

const overlay = JSON.parse(fs.readFileSync(new URL('../../dynamic-hooks.json', import.meta.url), 'utf8'));

// Every shape the parser prints today, taken from real hooks.
const templates = {
  'gravityview/approve_entries/ . $action': 'gravityview/approve_entries/{$action}',
  'gravityview/template/field/{$field->type}/output': 'gravityview/template/field/{$field->type}/output',
  'gravityview/template/field/\\{$field->type\\}/output': 'gravityview/template/field/{$field->type}/output',
  'gk/foundation/scheduler/job/ . $name . / . $schedule_type . /enable': 'gk/foundation/scheduler/job/{$name}/{$schedule_type}/enable',
  'gk/foundation/scheduler/job/ . $this->name() . /data': 'gk/foundation/scheduler/job/{$name}/data',
  'gk/foundation/settings/{$plugin}/validation/{$setting[id]}': 'gk/foundation/settings/{$plugin}/validation/{$setting[id]}',
  'gravityflow_entry_{$this->get_type()}_response_mapping': 'gravityflow_entry_{$type}_response_mapping',
  'gravityflow_shortcode_ . $a[page]': 'gravityflow_shortcode_{$a[page]}',
  'gform_settings_ . str_replace( , _, $subview)': 'gform_settings_{$subview}',
  '$this->_slug . _feed_actions': '{$slug}_feed_actions',
  'gravityview/lightbox/provider/ . static::$slug . /settings': 'gravityview/lightbox/provider/{$slug}/settings',
  'sprintf(gravityview_log_%s_test, $action)': 'gravityview_log_{$action}_test',
  '$gform_after_submission_args': null,
  '$this->hook': null,
};

for (const [raw, expected] of Object.entries(templates)) {
  test(`toTemplate: ${raw}`, () => assert.equal(toTemplate(raw), expected));
}

const page = (name, body = '## Parameters\n\nNone\n') =>
  `---\nid: the-id\ntitle: "Filter - ${name}"\nsidebar_label: "${name}"\ntags:\n  - "2.0"\n---\n\n# Filter: ${name}\n\nWhat it does.\n\n${body}`;

test('a compiled template matches real names, including values with slashes, and nothing else', () => {
  const pattern = compileTemplate('gk/gravityactions/template_html:{$hook_name}');
  assert.ok(pattern.test('gk/gravityactions/template_html:edit/step-1'));
  assert.ok(!pattern.test('gk/gravityactions/template_html:'));
  assert.ok(!compileTemplate('a.b/{$c}').test('axb/c'));
});

test('expandNames multiplies every list, and gives up when one variable has no values', () => {
  const vars = { $a: { values: ['1', '2'] }, $b: { list: 'letters' } };
  const lists = { letters: { values: ['x', 'y'] } };
  assert.deepEqual(expandNames('h/{$a}/{$b}', vars, lists), ['h/1/x', 'h/1/y', 'h/2/x', 'h/2/y']);
  assert.deepEqual(expandNames('h/{$a}/{$c}', vars, lists), []);
  assert.deepEqual(expandNames('plain', vars, lists), []);
});

test('a page gets the readable name and its real names, and keeps its id', () => {
  const entry = { vars: { $action: { label: 'new status', values: ['approved', 'disapproved'] } } };
  const { markdown, name } = rewriteHookPage(page('gravityview/approve_entries/ . $action'), entry);

  assert.equal(name, 'gravityview/approve_entries/{$action}');
  assert.match(markdown, /^id: the-id$/m);
  assert.ok(markdown.includes('title: "Filter - gravityview/approve_entries/{$action}"'));
  assert.ok(markdown.includes('sidebar_label: "gravityview/approve_entries/{$action}"'));
  assert.ok(markdown.includes('# Filter: gravityview/approve_entries/\\{$action\\}'));
  assert.ok(markdown.includes('hook_names: ["gravityview/approve_entries/approved","gravityview/approve_entries/disapproved"]'));
  assert.ok(markdown.includes('`{$action}` is the new status.'));
  assert.ok(markdown.indexOf('What it does.') < markdown.indexOf('## Hook names'));
  assert.ok(markdown.indexOf('## Hook names') < markdown.indexOf('## Parameters'));
});

test('a heading inside a code fence is not mistaken for the first section', () => {
  const body = '```\n## not a heading\n```\n\n## Parameters\n';
  const { markdown } = rewriteHookPage(page('a/ . $b', body), { vars: { $b: { label: 'b', values: ['c'] } } });
  assert.ok(markdown.indexOf('## not a heading') < markdown.indexOf('## Hook names'));
});

test('a long list is folded but still complete', () => {
  const values = Array.from({ length: 30 }, (_, i) => `v${i}`);
  const { markdown } = rewriteHookPage(page('a/ . $b'), { vars: { $b: { label: 'b', values } } });
  assert.match(markdown, /<summary>27 more names<\/summary>/);
  for (const value of values) assert.ok(markdown.includes(`- \`a/${value}\``));
});

test('a variable-only name is replaced, with the form ID form explained', () => {
  const entry = overlay.hooks['gravityforms/actions/gform_after_submission_args'];
  const { markdown, name } = rewriteHookPage(page('$gform_after_submission_args'), entry);
  assert.equal(name, 'gform_after_submission');
  assert.ok(markdown.includes('`gform_after_submission_{$form_id}`, for example `gform_after_submission_5`'));
});

test('a fixed name, and a dynamic one nobody described, are left readable', () => {
  const fixed = page('gravityview/fields/output');
  assert.equal(rewriteHookPage(fixed).markdown, fixed);

  const { markdown, name } = rewriteHookPage(page('third_party_ . $thing'));
  assert.equal(name, 'third_party_{$thing}');
  assert.ok(!markdown.includes('## Hook names'));
});

test('findProblems reports stale keys, unnamed pages and duplicates, only for products in the run', () => {
  const hooks = { 'p/filters/gone': {}, 'p/filters/a': { template: 'same' }, 'other/filters/x': {} };
  const pages = [
    { key: 'p/filters/a', name: 'same', isUnnamed: false },
    { key: 'p/filters/b', name: 'same', isUnnamed: false },
    { key: 'p/filters/c', name: '$hook', isUnnamed: true },
  ];
  const problems = findProblems({ lists: {}, hooks }, pages, ['p']);
  assert.equal(problems.length, 3);
  assert.match(problems[0], /p\/filters\/gone/);
});

test('dynamic-hooks.json is valid', () => {
  const allowed = ['template', 'vars', 'names', 'suffixes', 'skip'];
  for (const [key, entry] of Object.entries(overlay.hooks)) {
    assert.match(key, /^[a-z0-9-]+\/(actions|filters)\/\S+$/, key);
    for (const field of Object.keys(entry)) assert.ok(allowed.includes(field), `${key}: ${field}`);
    for (const [variable, definition] of Object.entries(entry.vars ?? {})) {
      if (definition.list) assert.ok(overlay.lists[definition.list], `${key}: no list ${definition.list}`);
      else assert.ok(definition.label, `${key}: ${variable} has no label`);
      if (entry.template) assert.ok(templateVars(entry.template).includes(variable), `${key}: ${variable}`);
    }
    for (const name of entry.names ?? []) assert.ok(!name.includes('$'), `${key}: ${name}`);
  }
});
