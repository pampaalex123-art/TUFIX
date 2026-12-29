/**
 * Builds a single self-contained terms QA HTML file that opens from disk.
 * The output is an artifact, not a committed file.
 *
 *   npx tsx scripts/build-terms-qa-standalone.ts
 */
import { mkdirSync, readFileSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import react from '@vitejs/plugin-react';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(root, 'dist-terms-qa');
const artifactDir = '/opt/cursor/artifacts';
const artifactPath = path.join(artifactDir, 'terms-qa-standalone.html');

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

async function main() {
  rmSync(outDir, { recursive: true, force: true });
  await build({
    configFile: false,
    root,
    base: './',
    plugins: [react()],
    resolve: { alias: { '@': root } },
    build: {
      outDir,
      emptyOutDir: true,
      assetsInlineLimit: 100000000,
      cssCodeSplit: false,
      modulePreload: false,
      rollupOptions: {
        input: path.join(root, 'terms-qa.html'),
        output: { inlineDynamicImports: true },
      },
    },
  });

  const htmlPath = path.join(outDir, 'terms-qa.html');
  let html = readFileSync(htmlPath, 'utf8');
  const assetRe = /<(script|link)([^>]*?)(?:src|href)="([^"]+)"([^>]*)>(?:<\/script>)?/g;
  html = html.replace(assetRe, (full, tag: string, before: string, href: string, after: string) => {
    if (/^https?:/i.test(href) || href.startsWith('data:')) return full;
    const filePath = path.join(outDir, href.replace(/^\.\//, ''));
    assert(existsSync(filePath), `missing built asset ${href}`);
    const contents = readFileSync(filePath, 'utf8');
    if (tag === 'script') return `<script${before}${after}>\n${contents}\n</script>`;
    return `<style${before}${after}>\n${contents}\n</style>`;
  });

  assert(!html.includes('src="./'), 'standalone HTML still references a script file');
  assert(!html.includes('href="./'), 'standalone HTML still references a stylesheet file');
  assert(!/firebase/i.test(html), 'standalone HTML must not include Firebase');
  assert(!html.includes('fetch('), 'standalone HTML must not call fetch');

  mkdirSync(artifactDir, { recursive: true });
  writeFileSync(artifactPath, html);
  console.log(`build-terms-qa-standalone: wrote ${artifactPath}`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
