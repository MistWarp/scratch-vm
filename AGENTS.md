# MistWarp VM

Edit TypeScript in `src/`. `npm run emit:vm` emits `dist/src/`, including the package entry `index.js`. Keep dependencies acyclic by sharing leaf modules.

## Boundaries

- `virtual-machine.ts` is the GUI facade. `engine/runtime.ts` composes the engine. Use event constants from `runtime-events.ts` or `virtual-machine-events.ts`.
- Preserve writable prototype methods called through `this` or `runtime`. Addons and extensions replace `_step`, `greenFlag`, `startHats`, `getBlocksXML` and toolbox converters. Avoid arrow fields and freezing. Search scratch-gui including addons before renaming or removing members.
- Preserve direct GUI imports including `serialization/fractch-context`, `extension-support/argument-type`, `block-type`, `extensions/rotur/core` and `engine/opcodes.generated.json`.
- Keep Thread, Target and stack frames free of getters, setters and private fields. Avoid new allocations in sequencer, execute and util/cast.
- In `src/compiler/` IR generation precedes optimisation, folding, JS generation and execution. Generated strings depend on names including `thread.status`, `runtime.ioDevices` and `target.interpolationData`.
- Use `serialization/` for sb2, sb3, options and reserved comments, `extension-support/` for sandboxes and toolbox conversion, `blocks/` and `extensions/` for implementations.

## Verify

- While editing use `npm run test:unit` or `npm run test:integration`. For one file emit first and run `node scripts/test-node.cjs test/unit/<file>.js`. The full `npm run test:node` already emits and runs both groups, including interpreted and compiled fixtures.
- Run `npm run typecheck`, `npm run lint` (use `npx eslint src` under hidden worktrees) and `npm run check:conventions`. No em dashes or code comments except tool directives. Preserve existing tests for refactors. Add unit tests for new modules.
- Check compiler output with `node test/snapshot`. Use `--update` only for intended changes and review the diff.
- Engine changes must keep the results of the parity project (https://git.rotur.dev/Mist/scratch-parity, built to an sb3 with fractch) identical, and performance at least the same. Measure both with [scratch-bench](https://github.com/gradylink/scratch-bench), and compare against the same run on `develop`. `BENCH_VM_DIR=<this repo> node runtimes/node-vm.mjs mistwarp <project.sb3>` runs headless in Node (tests that need a renderer fail there on both sides). `runtimes/chromium-vm.mjs` runs with the real renderer, given `BENCH_BUNDLE_DIR` pointing at a browser bundle whose `vm/` is this repo's `npm run build` output.

## Pull requests

Open against this fork with `gh pr create -R MistWarp/scratch-vm --base develop`. Keep commits and PRs free of tool attribution. Keep READMEs brief and put documentation in [MistWarp/docs](https://mistwarp.org/docs/).
