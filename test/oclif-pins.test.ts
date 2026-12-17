import fs from 'fs';
import path from 'path';
import { expect } from 'chai';
import semver from 'semver';

const manifest = (...segments: string[]): Record<'dependencies' | 'devDependencies', Record<string, string>> =>
  JSON.parse(fs.readFileSync(path.join(process.cwd(), ...segments, 'package.json'), 'utf8'));

describe("oclif's pins", () => {
  const cli = manifest();
  const pins = Object.entries({ ...cli.dependencies, ...cli.devDependencies }).filter(
    ([name]) => name === 'oclif' || name.startsWith('@oclif/')
  );
  const core = cli.dependencies['@oclif/core'];

  // `npm install -g` reads neither the lockfile nor pnpm's override, so a range would give it an oclif no test ran.
  for (const [name, pin] of pins) {
    it(`hold ${name} at one version`, () => {
      expect(semver.valid(pin), `${pin} is one version`).to.equal(pin);
    });
  }

  // Outside a package's range, the override forces the pin on it here, while npm nests a floating @oclif/core for it.
  for (const [name] of pins.filter(([name]) => name !== '@oclif/core')) {
    it(`hold @oclif/core inside the range ${name} asks for`, () => {
      const asked = manifest('node_modules', name).dependencies['@oclif/core'];

      expect(semver.satisfies(core, asked), `${core} is within ${asked}`).to.be.true;
    });
  }
});
