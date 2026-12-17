#!/usr/bin/env node

import process from 'node:process';

// Set before @oclif/core loads, or its warning about oclif's own Node minimum prints above the init hook's error.
process.env.OCLIF_DISABLE_ENGINE_WARNING = 'true';

const { execute } = await import('@oclif/core');

await execute({ dir: import.meta.url });
