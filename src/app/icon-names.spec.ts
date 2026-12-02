// A fonte dos ícones (index.html) vem só com os ícones listados em `icon_names`: um ícone usado no site
// e fora da lista aparece como texto ("chevron_left"). Este teste procura os nomes no código e confere.
// Os testes rodam no Node: os módulos dele entram por import dinâmico (o projeto não tem os tipos do Node).
interface NodeFs {
  readFileSync(path: string, encoding: 'utf8'): string;
  readdirSync(path: string): string[];
  statSync(path: string): { isDirectory(): boolean };
}
type Join = (...parts: string[]) => string;

const load = (name: string) => import(/* @vite-ignore */ name);

function files(fs: NodeFs, join: Join, dir: string): string[] {
  return fs.readdirSync(dir).flatMap((name: string) => {
    const path = join(dir, name);
    if (fs.statSync(path).isDirectory()) return files(fs, join, path);
    return /\.(html|ts)$/.test(name) && !name.endsWith('.spec.ts') ? [path] : [];
  });
}

/** Ícones usados: conteúdo de <mat-icon>, textos entre aspas dentro dele e as entradas `icon` dos cards e abas. */
function usedIcons(sources: string[]): Set<string> {
  const names = new Set<string>();
  for (const s of sources) {
    for (const m of s.matchAll(/<mat-icon\b[^>]*?(?<!\/)>([\s\S]*?)<\/mat-icon>/g)) {
      const content = m[1].trim();
      if (/^[a-z0-9_]+$/.test(content)) names.add(content);
      for (const q of content.matchAll(/'([a-z0-9_]+)'/g)) names.add(q[1]);
    }
    for (const q of s.matchAll(/\bicon="([a-z0-9_]+)"/g)) names.add(q[1]);
    for (const q of s.matchAll(/\bicon: '([a-z0-9_]+)'/g)) names.add(q[1]);
    for (const q of s.matchAll(/board\('[a-z]+', '([a-z0-9_]+)'/g)) names.add(q[1]);
    for (const q of s.matchAll(/(?:empty|wait|error): '([a-z_]+)'/g)) names.add(q[1]);
  }
  return names;
}

describe('Fonte dos ícones', () => {
  it('index.html carrega todos os ícones que o site usa, em ordem alfabética', async () => {
    const fs = (await load('node:fs')) as NodeFs;
    const { join } = (await load('node:path')) as { join: Join };
    const src = join((globalThis as unknown as { process: { cwd(): string } }).process.cwd(), 'src');
    const html = fs.readFileSync(join(src, 'index.html'), 'utf8');
    const listed = /icon_names=([a-z0-9_,]+)/.exec(html)?.[1].split(',') ?? [];
    expect(listed.length).toBeGreaterThan(0);
    expect(listed).toEqual([...listed].sort());
    const sources = files(fs, join, join(src, 'app')).map((path) => fs.readFileSync(path, 'utf8'));
    const missing = [...usedIcons(sources)].filter((name) => !listed.includes(name));
    expect(missing).toEqual([]);
  });
});
