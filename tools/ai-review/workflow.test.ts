import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { REVIEW_EFFORT, REVIEW_MODEL } from './review-model.ts';

const workflow = (name: string) =>
  readFileSync(new URL(`../../.github/workflows/${name}.yml`, import.meta.url), 'utf8');

it('通常レビューとWIFモデル検証はGPT-6.2 Solのmediumで実行する', () => {
  const backend = workflow('ai-review');
  for (const job of ['generate', 'wif-validation']) {
    const [definition] = backend.split(`\n  ${job}:`)[1].split(/\n {2}[a-z-]+:/u);
    expect(definition).toContain(`model: ${REVIEW_MODEL}\n          effort: ${REVIEW_EFFORT}`);
  }
});
it('AIレビュー表示を通常CIから独立したPR Workflowにする', () => {
  const monitor = workflow('ai-review-check');
  expect(monitor).toMatch(/^name: AI review\n/u);
  expect(monitor).toContain('pull_request:');
  expect(monitor).not.toContain('workflow_run:');
  expect(monitor).toContain('node tools/ai-review/wait-review.ts wait');
  expect(monitor).toContain('node tools/ai-review/wait-review.ts finish');
  expect(workflow('ci')).toMatch(/^name: CI\n/u);
});
it('監視は信頼済みbaseのコードを使い、書き込み・OIDC権限を持たない', () => {
  const monitor = workflow('ai-review-check');
  expect(monitor).toContain('ref: ${{ github.event.pull_request.base.sha }}');
  expect(monitor).toContain('persist-credentials: false');
  expect(monitor).toContain('REVIEW_SINCE: ${{ github.event.pull_request.updated_at }}');
  expect(monitor).toContain('actions: read');
  expect(monitor).toContain('contents: read');
  expect(monitor).toContain('pull-requests: read');
  expect(monitor).not.toMatch(/:\s*write\b|secrets\.|id-token:/u);
  expect(monitor).not.toContain('pnpm install');
});
it('モデルと投稿をmainの後続Workflowに残す', () => {
  const backend = workflow('ai-review');
  expect(backend).toContain('workflow_run:');
  expect(backend).toContain('workflows: [Documentation checks, CI]');
  const [generate] = backend.split('\n  generate:')[1].split('\n  publish:');
  const [, publish] = backend.split('\n  publish:');
  expect(generate).toContain('id-token: write');
  expect(generate).not.toContain('pull-requests: write');
  expect(publish).toContain('pull-requests: write');
  expect(publish).not.toContain('id-token: write');
  expect(backend).not.toContain('checks: write');
});
it('Artifactの取得を監視した実行・試行に固定する', () => {
  const monitor = workflow('ai-review-check');
  expect(monitor).toContain('run-id: ${{ steps.wait.outputs.run }}');
  expect(monitor).toContain(
    'pattern: ai-review-status-${{ steps.wait.outputs.run }}-${{ steps.wait.outputs.attempt }}-*',
  );
  expect(monitor).toContain('REVIEW_REPORT_DOWNLOAD: ${{ steps.reports.outcome }}');
});
it('Draft解除時にも通常CIと監視を同時に起動する', () => {
  for (const name of ['ci', 'ai-review-check']) {
    expect(workflow(name)).toContain('types: [opened, synchronize, reopened, ready_for_review]');
  }
});
it('通常生成は隔離境界を使い、同じ成果物を投稿再開する', () => {
  const backend = workflow('ai-review');
  const [generate] = backend.split('\n  generate:')[1].split('\n  publish:');
  expect(generate).toContain('safety-strategy: unprivileged-user');
  expect(generate).toContain('sandbox: read-only');
  expect(generate).toContain('output-schema-file: /opt/ai-review/context/schema.json');
  expect(generate).toContain('output-file: /home/ai-review/.codex/tmp/review.json');
  expect(generate).toContain('/ai-review-material/review-v2.json');
  expect(generate).not.toMatch(/orchestrate.ts|budget-result.json|tools\/ai-review-retired/u);
  expect(backend).toContain('cancel-in-progress: false');
});

it('公式Actionの検証用checkoutを実行版と同じコミットに固定する', () => {
  const lock = readFileSync(
    new URL('../../.github/workflows/actions.lock', import.meta.url),
    'utf8',
  );
  const backend = workflow('ai-review');
  const definitions = ['generate', 'wif-validation'].map(
    (job) => backend.split(`\n  ${job}:`)[1].split(/\n {2}[a-z-]+:/u)[0],
  );
  for (const definition of [...definitions, workflow('ai-review-isolation')]) {
    const action = /^ {8}uses: (?<action>openai\/codex-action@v1\.\d+(?:\.\d+)?)$/mu.exec(
      definition,
    )?.groups?.action;
    expect(action).toBeDefined();
    const entry = lock.split(`\n    '${action}':\n`)[1]?.split(/\n {4}\S/u)[0] ?? '';
    const commit = /^ {8}commit: 'sha1-(?<commit>[a-f0-9]{40})'$/mu.exec(entry)?.groups?.commit;
    expect(commit).toBeDefined();
    expect(definition).toContain(`repository: openai/codex-action\n          ref: ${commit}\n`);
  }
});

it('失敗通知は終了イベントから信頼済みコードだけで実行し、OIDC権限を持たない', () => {
  const notify = workflow('ai-review-notify');
  expect(notify).toContain('workflows: [AI review execution]');
  expect(notify).toContain('types: [completed]');
  expect(notify).toContain('ref: ${{ github.sha }}');
  expect(notify).toContain('persist-credentials: false');
  expect(notify).toContain('actions: read');
  expect(notify).toContain('pull-requests: write');
  expect(notify).not.toMatch(/id-token:|checks: write|pnpm install|secrets\./u);
  expect(notify).toContain('node tools/ai-review/failure-notify.ts prepare');
  expect(notify).toContain('node tools/ai-review/failure-notify.ts publish');
  expect(notify).toContain('run-id: ${{ github.event.workflow_run.id }}');
  expect(notify).toContain(
    'pattern: ai-review-status-${{ github.event.workflow_run.id }}-${{ github.event.workflow_run.run_attempt }}-*',
  );
  expect(notify).toContain('continue-on-error: true');
  expect(notify).toContain("if: always() && steps.target.outputs.allowed == 'true'");
});

it('root実行の固定診断を保存し、後続の汎用失敗で上書きしない', () => {
  const [generate] = workflow('ai-review').split('\n  generate:')[1].split('\n  publish:');
  const calls = generate
    .split('\n')
    .filter(
      (line) =>
        line.trim().startsWith('run: sudo ') || line.trim().startsWith('sudo --preserve-env='),
    );
  expect(calls).toHaveLength(3);
  for (const call of calls) {
    const preserved = /--preserve-env=(?<capture1>[^ ]+)/u.exec(call)?.[1].split(',');
    expect(preserved).toEqual(
      expect.arrayContaining([
        'RUNNER_TEMP',
        'GITHUB_RUN_ID',
        'GITHUB_RUN_ATTEMPT',
        'AI_REVIEW_JOB',
        'GITHUB_STEP_SUMMARY',
      ]),
    );
  }
  expect(generate).toContain('recordExecutionFailure(process.env)');
});

it('長時間検査を通常CIとAIレビューの開始待ちに含めない', () => {
  const backend = workflow('ai-review');
  expect(backend).toContain('workflows: [Documentation checks, CI]');
  expect(backend).not.toContain('Worker real-time checks');
  expect(backend).toContain("github.event.workflow_run.conclusion == 'success'");
  expect(workflow('ci')).not.toContain('ci-realtime');
  expect(workflow('ci')).not.toContain('test:integration\n');
  const realtime = workflow('ci-realtime');
  expect(realtime).toContain('name: Worker real-time checks');
  expect(realtime).not.toContain('workflow_run:');
  expect(realtime).not.toContain('continue-on-error');
  expect(realtime).toContain('needs: [changes, realtime]');
  expect(realtime).toContain('if: always()');
  expect(realtime).not.toMatch(/:\s*write\b|secrets\.|id-token:/u);
});
