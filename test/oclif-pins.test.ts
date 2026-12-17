import fs from 'fs';
import path from 'path';
import { expect } from 'chai';
import semver from 'semver';

const manifest = (...segments: string[]): Record<string, Record<string, string> | undefined> =>
  JSON.parse(fs.readFileSync(path.join(process.cwd(), ...segments, 'package.json'), 'utf8'));

describe("oclif's pins", () => {
  const cli = manifest();
  const pins = Object.fromEntries(
    Object.entries({ ...cli.dependencies, ...cli.devDependencies }).filter(
      ([name]) => name === 'oclif' || name.startsWith('@oclif/')
    )
  );
  const core = pins['@oclif/core'];

  // `npm install -g` reads neither the lockfile nor pnpm's override, so a range would give it an oclif no test ran.
  for (const [name, pin] of Object.entries(pins)) {
    it(`hold ${name} at one version`, () => {
      expect(semver.valid(pin), `${pin} is one version`).to.equal(pin);
    });
  }

  // Outside a package's range, the override forces the pin on it here, while npm nests a floating @oclif/core for it.
  for (const name of Object.keys(pins)) {
    const { dependencies, peerDependencies } = manifest('node_modules', name);
    const asked = { ...peerDependencies, ...dependencies }['@oclif/core'];

    // A package that names no @oclif/core, like @oclif/core itself, asks for none.
    if (asked !== undefined) {
      it(`hold @oclif/core inside the range ${name} asks for`, () => {
        expect(semver.satisfies(core, asked), `${core} is within ${asked}`).to.be.true;
      });
    }
  }
});
