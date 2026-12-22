import test from 'node:test';
import assert from 'node:assert/strict';
import { buildComposeView, parseComposePolicy } from '../src/compose.js';

const mode = (value: string) => ({policy_mode:{policy_mode_select:{selected_option:{value}}}});
const custom = (replies: string, window: string) => ({
  ...mode('custom'),
  custom_replies:{custom_replies_input:{value:replies}},
  custom_window:{custom_window_input:{value:window}},
});

test('Classic opens by default with no custom fields and Slow chat maps to rolling limit', () => {
  const view = buildComposeView('C1');
  assert.equal(view.private_metadata,'C1');
  assert.deepEqual(view.blocks.map(b=>b.block_id),['message_block','policy_mode']);
  assert.deepEqual(parseComposePolicy(mode('classic')), {policy:{maxReplies:5,windowMinutes:null,totalLimit:null}});
  assert.deepEqual(parseComposePolicy(mode('slow_chat')), {policy:{maxReplies:2,windowMinutes:10,totalLimit:null}});
});
test('Custom expands without replacing the draft input identity or channel', () => {
  const draft = {type:'rich_text',elements:[{type:'rich_text_section',elements:[{type:'text',text:'Hi'}]}]};
  const view = buildComposeView('C1',{...custom('4','30'),message_block:{message_input:{rich_text_value:draft}}});
  assert.equal(view.private_metadata,'C1');
  assert.deepEqual(view.blocks.map(b=>b.block_id),['message_block','policy_mode','custom_replies','custom_window']);
  assert.equal(view.blocks[0]?.type,'input');
  const message = view.blocks[0];
  assert.ok(message && 'element' in message);
  assert.equal(message.element.action_id,'message_input');
});
test('Custom validates both controls and supports a day or rolling minutes', () => {
  assert.deepEqual(parseComposePolicy(custom('100','day')), {policy:{maxReplies:100,windowMinutes:null,totalLimit:null}});
  assert.deepEqual(parseComposePolicy(custom('1','1440')), {policy:{maxReplies:1,windowMinutes:1440,totalLimit:null}});
  const result = parseComposePolicy(custom('101','3.5'));
  assert.ok('errors' in result);
  assert.deepEqual(Object.keys(result.errors), ['custom_replies','custom_window']);
  assert.ok('errors' in parseComposePolicy(mode('other')));
});


test('custom fields can be cleared or ignored after switching presets', () => {
  const view = buildComposeView('C1', mode('custom'));
  for (const id of ['custom_replies', 'custom_window']) {
    const field = view.blocks.find(block => block.block_id === id);
    assert.ok(field && 'optional' in field && field.optional);
  }
  assert.deepEqual(parseComposePolicy({ ...custom('', ''), ...mode('classic') }),
    {policy: {maxReplies: 5, windowMinutes: null, totalLimit: null}});
});
