// Preloaded only by the CLI integration test. Every proposed module is a fixed fixture.
import assert from 'node:assert/strict';
import { MockProvider, Sandbox } from '@aether-flow/core';

const original = 'export default async function execute(args) { return { count: 1 }; }';
const revised = 'export default async function execute(args) { return { count: 2 }; }';
const broken = 'export default async function execute(args) { throw new Error("fixture failure"); }';

const add = 'export default async function execute(args) { return args.input.a + args.input.b; }';
const numericAdd = 'export default async function execute(args) { return Number(args.input.a) + Number(args.input.b) + Number(args.input.c ?? 0); }';
const wrong = 'export default async function execute(args) { return 0; }';
const revisedAdd = 'export default async function execute(args) { return { sum: Number(args.input.a ?? 0) + Number(args.input.b ?? 0) }; }';

MockProvider.prototype.generateText = async function ({ prompt }) {
  if (prompt.includes('Tool Name: add\n')) {
    if (prompt.includes('Return zero')) return wrong;
    if (prompt.includes('Accept numeric strings')) return numericAdd;
    if (!prompt.includes('Requested edit:')) return add;
    assert.ok(prompt.includes('Current registered source:\n' + add));
    return revisedAdd;
  }
  if (!prompt.includes('Requested edit:')) return original;
  if (prompt.includes('Requested edit:\nReturn two')) {
    assert.ok(prompt.includes('Current registered source:\n' + original));
    return revised;
  }
  assert.ok(prompt.includes('Current registered source:\n' + revised));
  return broken;
};

// Exercise the real sandbox runner with trusted fixtures on Docker-less developer machines.
// On machines with Docker, the CLI uses its production sandbox unchanged.
if (!Sandbox.isDockerAvailable()) {
  assert.notEqual(process.env.AETHER_TEST_REQUIRE_DOCKER, '1', 'Docker is required for this fixture run');
  const execute = Sandbox.prototype.execute;
  const fixtureRunner = new Sandbox({ mode: 'subprocess', unsafeDevMode: true });
  Sandbox.prototype.execute = function (code, args) {
    assert.ok([original, revised, broken, add, revisedAdd, numericAdd, wrong].includes(code), 'Only bundled test fixtures are executable');
    return execute.call(fixtureRunner, code, args);
  };
}
