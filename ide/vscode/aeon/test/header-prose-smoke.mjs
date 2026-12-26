// Run after scripts/bundle-server.mjs with an explicit candidate build root.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { once } from 'node:events';

test('the bundled editor accepts revised documents and checks their own claims', {timeout: 10000}, async t => {
  const server = fork(new URL('../server/server.js', import.meta.url), ['--node-ipc'], {execArgv: []});
  t.after(() => { if (server.exitCode === null) server.kill(); });
  const send = (method, params, id) => server.send({jsonrpc: '2.0', id, method, params});
  async function receive(filter) {
    while (true) {
      const [message] = await once(server, 'message', {signal: t.signal});
      if (filter(message)) return message;
    }
  }
  send('initialize', {processId: process.pid, rootUri: null, capabilities: {},
    initializationOptions: {target: 'header-prose'}}, 1);
  const {result: {capabilities}} = await receive(message => message.id === 1);
  assert.equal(capabilities.experimental.aeonTarget, 'header-prose');
  assert.equal(capabilities.codeActionProvider, false);
  send('initialized', {});
  const uri = 'untitled:example.aeon';
  const text = ':mode = |strict|\nlabel:prose = >`  Hello`';
  send('textDocument/didOpen', {textDocument: {uri, languageId: 'aeon', version: 1, text}});
  const diagnostics = async (requireError = false) => (await receive(message =>
    message.method === 'textDocument/publishDiagnostics' && message.params.uri === uri &&
    (!requireError || message.params.diagnostics.length))).params.diagnostics;
  assert.deepEqual(await diagnostics(), []);
  send('textDocument/didChange', {textDocument: {uri, version: 2}, contentChanges: [{text: text.replace(':prose', '')}]});
  // Opening a text document can also trigger a change notification.
  assert.ok((await diagnostics(true)).length);
  send('shutdown', null, 2);
  await receive(message => message.id === 2);
  send('exit');
  assert.equal((await once(server, 'exit'))[0], 0);
});
