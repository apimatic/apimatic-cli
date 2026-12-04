import fs from 'fs';
import path from 'path';
import { expect } from 'chai';

const templateRoot = path.join(process.cwd(), 'portal-template', 'src');

/** Every `--portal-*` the stylesheet sets on the root, as written. */
function declared(): string[] {
  const stylesheet = fs.readFileSync(path.join(templateRoot, 'styles', 'app.css'), 'utf8');
  return [...stylesheet.matchAll(/:root\s*\{([^}]*)\}/g)].flatMap(([, body]) =>
    [...body.matchAll(/(--portal-[\w-]+):\s*([^;]+);/g)].map(([, name, value]) => `${name}: ${value.trim()}`)
  );
}

// The names are a promise to every customer whose header or footer reads them; what each follows is ours to change.
describe('the variables a header or footer file may use', () => {
  it('are the eight the docs name, each following the portal setting it stands for', () => {
    expect(declared()).to.deep.equal([
      '--portal-background: var(--color-fd-background)',
      '--portal-foreground: var(--color-fd-foreground)',
      '--portal-muted-foreground: var(--color-fd-muted-foreground)',
      '--portal-border: var(--color-fd-border)',
      '--portal-surface: var(--color-fd-card)',
      '--portal-primary: var(--color-fd-primary)',
      '--portal-primary-foreground: var(--color-fd-primary-foreground)',
      '--portal-font: var(--font-sans)'
    ]);
  });

  it('include every one the starting styles read', () => {
    const component = fs.readFileSync(path.join(templateRoot, 'components', 'shadow-html.tsx'), 'utf8');
    const names = declared().map((declaration) => declaration.split(':')[0]);
    const read = [...component.matchAll(/var\((--portal-[\w-]+)\)/g)].map(([, name]) => name);

    expect(read).to.have.members(['--portal-font', '--portal-foreground']);
    expect(read.filter((name) => !names.includes(name))).to.be.empty;
  });
});
