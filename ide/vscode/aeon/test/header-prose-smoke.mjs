// Run after scripts/bundle-server.mjs with an explicit candidate build root.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { once } from 'node:events';

function startServer(t) {
  const server = fork(new URL('../server/server.js', import.meta.url), ['--node-ipc'], {execArgv: []});
  t.after(() => { if (server.exitCode === null) server.kill(); });
  const send = (method, params, id) => server.send({jsonrpc: '2.0', id, method, params});
  async function receive(filter) {
    while (true) {
      const [message] = await once(server, 'message', {signal: t.signal});
      if (filter(message)) return message;
    }
  }
  return {server, send, receive};
}

test('the bundled editor accepts revised documents and checks their own claims', {timeout: 10000}, async t => {
  const {server, send, receive} = startServer(t);
  send('initialize', {processId: process.pid, rootUri: null, capabilities: {},
    initializationOptions: {target: 'header-prose'}}, 1);
  const {result: {capabilities}} = await receive(message => message.id === 1);
  assert.equal(capabilities.experimental.aeonTarget, 'header-prose');
  assert.equal(capabilities.codeActionProvider, false);
  assert.equal(capabilities.hoverProvider, false);
  assert.deepEqual(capabilities.completionProvider.triggerCharacters, ['|']);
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
  const sample = new URL('./fixtures/header-prose/lsp-conventions-sample.aeon', import.meta.url);
  const conventions = await readFile(sample, 'utf8');
  const sampleUri = 'untitled:conventions.aeon';
  send('textDocument/didOpen', {textDocument: {
    uri: sampleUri, languageId: 'aeon', version: 1, text: conventions
  }});
  const report = await receive(message => message.method === 'textDocument/publishDiagnostics' &&
    message.params.uri === sampleUri);
  assert.deepEqual(report.params.diagnostics, []);
  const line = conventions.split('\n').findIndex(row => row.includes('ns=|aeon|'));
  assert.ok(line >= 0);
  const character = conventions.split('\n')[line].indexOf('|aeon|') + 3;
  send('textDocument/completion', {textDocument: {uri: sampleUri}, position: {line, character}}, 3);
  const labels = (await receive(message => message.id === 3)).result;
  assert.deepEqual(labels.map(item => item.label), ['aeon']);
  assert.equal(labels[0].textEdit.newText, 'aeon');
  send('textDocument/completion', {textDocument: {uri: sampleUri}, position: {line: 0, character: 1}}, 4);
  assert.deepEqual((await receive(message => message.id === 4)).result, []);
  send('shutdown', null, 2);
  await receive(message => message.id === 2);
  send('exit');
  assert.equal((await once(server, 'exit'))[0], 0);
});

test('the original hover fixture exercises the default server', {timeout: 10000}, async t => {
  const {server, send, receive} = startServer(t);
  async function request(method, params, id) {
    send(method, params, id);
    return (await receive(message => message.id === id)).result;
  }
  const {capabilities} = await request('initialize', {
    processId: process.pid, rootUri: null, capabilities: {}
  }, 1);
  assert.equal(capabilities.hoverProvider, true);
  assert.ok(capabilities.completionProvider);
  send('initialized', {});
  const uri = new URL('./fixtures/lsp-hover-sample.aeon', import.meta.url);
  const text = await readFile(uri, 'utf8');
  const textDocument = {uri: uri.href};
  send('textDocument/didOpen', {textDocument: {...textDocument, languageId: 'aeon', version: 1, text}});
  const hover = await request('textDocument/hover', {
    textDocument, position: {line: 12, character: 9}
  }, 2);
  assert.match(JSON.stringify(hover?.contents ?? ''), /Datatype/);
  const completions = await request('textDocument/completion', {
    textDocument, position: {line: 11, character: 16}
  }, 3);
  assert.ok((completions.items ?? completions).some(item => item.label === 'config.host'));
  await request('shutdown', null, 4);
  send('exit');
  assert.equal((await once(server, 'exit'))[0], 0);
});
