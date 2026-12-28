# VM TypeScript migration

32 of 178 hand-written modules (62,478 original lines at c9e7750e) have TypeScript sources. Paths below are relative to `src/`.

Checked modules live in `src/` as TypeScript. Run `npm run typecheck` for strict checks and `npm run emit:vm` for the package tree under `dist/src/`. Only source files belong in Git. Run `npm pack` for a prebuilt package that needs no install scripts.

Leave the four generated serialization validators, opcode JSON, bundled SCSF reader, ESLint configuration and media assets outside this checklist. Keep the playground, CLI and worker entries in scope.

## Package entry points

Import the VM constructor from `scratch-vm`. Use `scratch-vm/argument-type`, `block-type`, and `core-extensions` for extension metadata. Editor integrations use `adapter`, `asset-manager`, `monitor-record`, `monitor-state`, `sprite`, `rendered-target`, `fractch-context`, and `opcodes.json`. The Rotur helpers and extension are available under `rotur` and `rotur-extension`. Use `music-manifest` with a bundler that handles MP3 imports.

Install the prebuilt tarball for script-free consumption. Source archives from GitHub need the VM postinstall step enabled to compile the package. Run `node scripts/test-node.cjs test/unit/util_array.js` after emitting to exercise a single test against the package tree.

## VM entry points

- [ ] `index.js`
- [x] `virtual-machine-events.ts`
- [ ] `virtual-machine.js`

## blocks

- [ ] `blocks/scratch3_assets.js`
- [ ] `blocks/scratch3_control.js`
- [ ] `blocks/scratch3_core_example.js`
- [ ] `blocks/scratch3_data.js`
- [ ] `blocks/scratch3_event.js`
- [ ] `blocks/scratch3_json.js`
- [ ] `blocks/scratch3_looks.js`
- [ ] `blocks/scratch3_motion.js`
- [ ] `blocks/scratch3_operators.js`
- [ ] `blocks/scratch3_procedures.js`
- [ ] `blocks/scratch3_sensing.js`
- [ ] `blocks/scratch3_sound.js`

## cli

- [ ] `cli/index.js`

## compiler

- [ ] `compiler/compat-block-utility.js`
- [x] `compiler/compat-blocks.ts`
- [ ] `compiler/compile.js`
- [x] `compiler/enums.ts`
- [ ] `compiler/environment.js`
- [ ] `compiler/extension-compiler.js`
- [ ] `compiler/intermediate.js`
- [ ] `compiler/irfold.js`
- [ ] `compiler/irgen.js`
- [ ] `compiler/iroptimizer.js`
- [ ] `compiler/irreuse.js`
- [ ] `compiler/jsexecute.js`
- [ ] `compiler/jsgen.js`
- [ ] `compiler/list-search.js`
- [ ] `compiler/mists-utils.js`
- [ ] `compiler/name-flow.js`
- [ ] `compiler/old-compiler-compatibility.js`
- [x] `compiler/raw-source-opcodes.ts`
- [x] `compiler/variable-pool.ts`

## dispatch

- [ ] `dispatch/central-dispatch.js`
- [ ] `dispatch/shared-dispatch.js`
- [ ] `dispatch/worker-dispatch.js`

## editing

- [ ] `editing/commands.js`

## engine

- [ ] `engine/adapter.js`
- [ ] `engine/block-utility.js`
- [ ] `engine/blocks-execute-cache.js`
- [ ] `engine/blocks-runtime-cache.js`
- [ ] `engine/blocks.js`
- [ ] `engine/comment.js`
- [ ] `engine/execute.js`
- [ ] `engine/frame.js`
- [ ] `engine/monitor-record.js`
- [ ] `engine/mutation-adapter.js`
- [ ] `engine/mw-asset-manager.js`
- [ ] `engine/profiler.js`
- [ ] `engine/replace-target-scripts.js`
- [x] `engine/runtime-events.ts`
- [ ] `engine/runtime.js`
- [x] `engine/scratch-blocks-constants.ts`
- [ ] `engine/sequencer.js`
- [x] `engine/stage-layering.ts`
- [ ] `engine/target.js`
- [ ] `engine/thread-pause.js`
- [x] `engine/thread-status.ts`
- [ ] `engine/thread.js`
- [ ] `engine/tw-font-manager.js`
- [ ] `engine/tw-frame-loop.js`
- [ ] `engine/tw-interpolate.js`
- [ ] `engine/tw-monitor-state.js`
- [x] `engine/tw-platform.ts`
- [ ] `engine/tw-sampler.js`
- [ ] `engine/variable.js`

## extension-support

- [x] `extension-support/argument-type.ts`
- [x] `extension-support/block-type.ts`
- [x] `extension-support/core-extensions.ts`
- [x] `extension-support/define-messages.ts`
- [ ] `extension-support/extension-manager.js`
- [ ] `extension-support/extension-metadata.js`
- [ ] `extension-support/extension-worker.js`
- [ ] `extension-support/mw-penguinmod-extensions.js`
- [x] `extension-support/reporter-scope.ts`
- [ ] `extension-support/sandboxed-block-xml.js`
- [ ] `extension-support/scratch-blocks-toolbox.js`
- [x] `extension-support/target-type.ts`
- [x] `extension-support/tw-block-shape.ts`
- [x] `extension-support/tw-console-capture.ts`
- [x] `extension-support/tw-default-extension-urls.ts`
- [ ] `extension-support/tw-extension-api-common.js`
- [ ] `extension-support/tw-extension-worker-context.js`
- [ ] `extension-support/tw-external.js`
- [ ] `extension-support/tw-iframe-extension-worker-entry.js`
- [ ] `extension-support/tw-iframe-extension-worker.js`
- [ ] `extension-support/tw-jquery-shim.js`
- [ ] `extension-support/tw-l10n.js`
- [ ] `extension-support/tw-load-script-as-plain-text.js`
- [x] `extension-support/tw-load-script-element.ts`
- [ ] `extension-support/tw-scratchx-compatibility-layer.js`
- [x] `extension-support/tw-scratchx-utilities.ts`
- [ ] `extension-support/tw-security-manager.js`
- [ ] `extension-support/tw-unsandboxed-extension-runner.js`

## extensions/mistwarp_games

- [ ] `extensions/mistwarp_games/core.js`
- [ ] `extensions/mistwarp_games/index.js`

## extensions/mistwarp_patching

- [ ] `extensions/mistwarp_patching/index.js`

## extensions/rotur

- [ ] `extensions/rotur/core.js`
- [ ] `extensions/rotur/index.js`

## extensions/scratch3_boost

- [ ] `extensions/scratch3_boost/index.js`

## extensions/scratch3_ev3

- [ ] `extensions/scratch3_ev3/index.js`

## extensions/scratch3_gdx_for

- [ ] `extensions/scratch3_gdx_for/index.js`
- [ ] `extensions/scratch3_gdx_for/scratch-link-device-adapter.js`

## extensions/scratch3_makeymakey

- [ ] `extensions/scratch3_makeymakey/index.js`

## extensions/scratch3_microbit

- [ ] `extensions/scratch3_microbit/index.js`

## extensions/scratch3_music

- [ ] `extensions/scratch3_music/index.js`
- [ ] `extensions/scratch3_music/manifest.js`

## extensions/scratch3_pen

- [ ] `extensions/scratch3_pen/index.js`

## extensions/scratch3_speech2text

- [ ] `extensions/scratch3_speech2text/index.js`

## extensions/scratch3_text2speech

- [ ] `extensions/scratch3_text2speech/index.js`

## extensions/scratch3_translate

- [ ] `extensions/scratch3_translate/index.js`

## extensions/scratch3_video_sensing

- [ ] `extensions/scratch3_video_sensing/debug.js`
- [ ] `extensions/scratch3_video_sensing/index.js`
- [ ] `extensions/scratch3_video_sensing/library.js`
- [ ] `extensions/scratch3_video_sensing/math.js`
- [ ] `extensions/scratch3_video_sensing/view.js`

## extensions/scratch3_wedo2

- [ ] `extensions/scratch3_wedo2/index.js`

## extensions/tw

- [ ] `extensions/tw/index.js`

## import

- [ ] `import/load-costume.js`
- [ ] `import/load-sound.js`

## io

- [ ] `io/ble.js`
- [ ] `io/bt.js`
- [ ] `io/clock.js`
- [ ] `io/cloud.js`
- [ ] `io/keyboard.js`
- [ ] `io/mouse.js`
- [x] `io/mouseWheel.ts`
- [x] `io/userData.ts`
- [ ] `io/video.js`

## playground

- [ ] `playground/benchmark.js`
- [ ] `playground/suite.js`
- [ ] `playground/video-sensing.js`

## serialization

- [ ] `serialization/compressed-asset-cache.js`
- [ ] `serialization/deserialize-assets.js`
- [ ] `serialization/fractch-context.js`
- [ ] `serialization/project-asset-load.js`
- [ ] `serialization/project-options-comment.js`
- [ ] `serialization/read-zip-entry.js`
- [ ] `serialization/reserved-comments.js`
- [ ] `serialization/sb2.js`
- [ ] `serialization/sb2_specmap.js`
- [ ] `serialization/sb3.js`
- [ ] `serialization/serialize-assets.js`
- [ ] `serialization/tw-compress-sb3.js`
- [ ] `serialization/tw-costume-import-export.js`
- [ ] `serialization/validate-project.js`
- [ ] `serialization/validator-schemas.js`

## sprites

- [ ] `sprites/rendered-target.js`
- [ ] `sprites/sprite.js`

## util

- [x] `util/array-util.ts`
- [x] `util/async-limiter.ts`
- [x] `util/base64-util.ts`
- [ ] `util/cast.js`
- [ ] `util/clone.js`
- [x] `util/color.ts`
- [ ] `util/fetch-with-timeout.js`
- [ ] `util/get-monitor-id.js`
- [x] `util/is-uncompressed-wav.ts`
- [ ] `util/jsonrpc.js`
- [ ] `util/log.js`
- [x] `util/math-util.ts`
- [ ] `util/maybe-format-message.js`
- [ ] `util/new-block-ids.js`
- [ ] `util/normalize-asset-data.js`
- [ ] `util/rateLimiter.js`
- [ ] `util/scratch-link-websocket.js`
- [ ] `util/string-util.js`
- [ ] `util/task-queue.js`
- [ ] `util/timer.js`
- [ ] `util/tw-asset-util.js`
- [x] `util/tw-safe-stringify.ts`
- [ ] `util/tw-static-fetch.js`
- [x] `util/tw-trig.ts`
- [x] `util/uid.ts`
- [ ] `util/variable-util.js`
- [ ] `util/xml-escape.js`
