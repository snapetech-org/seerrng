import assert from 'node:assert/strict';

export const assertHostedRunner = (runner, expectedLabel, context) => {
  if (runner === expectedLabel) return;
  assert.equal(expectedLabel, 'ubuntu-24.04', context);
  if (
    runner.includes("github.repository == 'snapetech-org/seerrng'") &&
    runner.includes('vars.NG_HOSTED_FIRST')
  ) {
    assert.match(runner, /github\.ref == 'refs\/heads\/main'/u, context);
    assert.match(runner, /vars\.NG_JIT_READY == 'true'/u, context);
    assert.match(runner, /vars\.NG_PAID_LINUX_READY == 'true'/u, context);
    assert.match(runner, /vars\.NG_PAID_LINUX_LABEL != ''/u, context);
    assert.match(runner, /\|\| 'ubuntu-24\.04' \}\}$/u, context);
    return;
  }
  // Both the JIT and paid branches must exclude owner PR dispatches.
  const guard =
    "github.ref == 'refs/heads/main' && (github.event_name == 'push' || github.event_name == 'workflow_dispatch') && !inputs.pr_number && ";
  assert.ok(runner.startsWith('${{ ' + guard), context);
  assert.ok(runner.includes(' || (' + guard), context);
  assert.ok(runner.endsWith(" || 'ubuntu-24.04' }}"), context);
  assert.equal(runner.split(' || ').length, 5, context);
  assert.match(runner, /github\.ref == 'refs\/heads\/main'/u, context);
  assert.match(runner, /!inputs\.pr_number/u, context);
  assert.match(runner, /vars\.NG_JIT_READY == 'true'/u, context);
  assert.match(runner, /ng-main-run-\{0\}/u, context);
  assert.match(runner, /vars\.NG_PAID_LINUX_READY == 'true'/u, context);
  assert.match(runner, /\|\| 'ubuntu-24\.04' \}\}$/u, context);
};
