import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';

const script = fileURLToPath(new URL('../../e2e/playwright-image.py', import.meta.url));

test('通常CIと探索CIが使う公式Nobleイメージをdigest付きで取得する', () => {
  expect(execFileSync('python3', [script], { encoding: 'utf8' }).trim()).toMatch(
    /^image=mcr\.microsoft\.com\/playwright:v\d+\.\d+\.\d+-noble@sha256:[a-f0-9]{64}$/u,
  );
});

test('Playwrightとイメージの片方だけ更新された場合やdigestの欠落を拒否する', () => {
  const root = mkdtempSync(join(tmpdir(), 'playwright-update-'));
  try {
    const tool = join(root, 'playwright-image.py');
    copyFileSync(script, tool);
    writeFileSync(
      join(root, 'package.json'),
      JSON.stringify({ devDependencies: { playwright: '1.65.2' } }),
    );
    const image = 'mcr.microsoft.com/playwright:v1.65.2-noble';
    const pinned = `${image}@sha256:${'a'.repeat(64)}`;
    const check = () => execFileSync('python3', [tool], { encoding: 'utf8', stdio: 'pipe' });
    for (const invalid of [pinned.replace('1.65.2', '1.65.1'), image]) {
      writeFileSync(join(root, 'Dockerfile'), `FROM ${invalid}`);
      expect(check).toThrow('固定版');
    }
    writeFileSync(join(root, 'Dockerfile'), `FROM ${pinned}`);
    expect(check().trim()).toBe(`image=${pinned}`);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
