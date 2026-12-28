# VM TypeScript migration

32 of 178 hand-written modules (62,478 original lines at c9e7750e) have TypeScript sources. Paths below are relative to `src/`.

Edit checked modules in `ts/` at the matching path. Use `npm run typecheck` for strict checks and `npm run emit:vm` to regenerate their CommonJS files in `src/`. Commit both files together. CI runs `npm run emit:vm -- --check` so Git and tarball consumers can keep loading the same paths without an install hook.

Leave the four generated serialization validators, opcode JSON, bundled SCSF reader, ESLint configuration and media assets outside this checklist. Keep the playground, CLI and worker entries in scope.

## VM entry points

- [ ] `index.js`
- [x] `virtual-machine-events.js`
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
- [x] `compiler/compat-blocks.js`
- [ ] `compiler/compile.js`
- [x] `compiler/enums.js`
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
- [x] `compiler/raw-source-opcodes.js`
- [x] `compiler/variable-pool.js`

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
- [x] `engine/runtime-events.js`
- [ ] `engine/runtime.js`
- [x] `engine/scratch-blocks-constants.js`
- [ ] `engine/sequencer.js`
- [x] `engine/stage-layering.js`
- [ ] `engine/target.js`
- [ ] `engine/thread-pause.js`
- [x] `engine/thread-status.js`
- [ ] `engine/thread.js`
- [ ] `engine/tw-font-manager.js`
- [ ] `engine/tw-frame-loop.js`
- [ ] `engine/tw-interpolate.js`
- [ ] `engine/tw-monitor-state.js`
- [x] `engine/tw-platform.js`
- [ ] `engine/tw-sampler.js`
- [ ] `engine/variable.js`

## extension-support

- [x] `extension-support/argument-type.js`
- [x] `extension-support/block-type.js`
- [x] `extension-support/core-extensions.js`
- [x] `extension-support/define-messages.js`
- [ ] `extension-support/extension-manager.js`
- [ ] `extension-support/extension-metadata.js`
- [ ] `extension-support/extension-worker.js`
- [ ] `extension-support/mw-penguinmod-extensions.js`
- [x] `extension-support/reporter-scope.js`
- [ ] `extension-support/sandboxed-block-xml.js`
- [ ] `extension-support/scratch-blocks-toolbox.js`
- [x] `extension-support/target-type.js`
- [x] `extension-support/tw-block-shape.js`
- [x] `extension-support/tw-console-capture.js`
- [x] `extension-support/tw-default-extension-urls.js`
- [ ] `extension-support/tw-extension-api-common.js`
- [ ] `extension-support/tw-extension-worker-context.js`
- [ ] `extension-support/tw-external.js`
- [ ] `extension-support/tw-iframe-extension-worker-entry.js`
- [ ] `extension-support/tw-iframe-extension-worker.js`
- [ ] `extension-support/tw-jquery-shim.js`
- [ ] `extension-support/tw-l10n.js`
- [ ] `extension-support/tw-load-script-as-plain-text.js`
- [x] `extension-support/tw-load-script-element.js`
- [ ] `extension-support/tw-scratchx-compatibility-layer.js`
- [x] `extension-support/tw-scratchx-utilities.js`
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
- [x] `io/mouseWheel.js`
- [x] `io/userData.js`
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

- [x] `util/array-util.js`
- [x] `util/async-limiter.js`
- [x] `util/base64-util.js`
- [ ] `util/cast.js`
- [ ] `util/clone.js`
- [x] `util/color.js`
- [ ] `util/fetch-with-timeout.js`
- [ ] `util/get-monitor-id.js`
- [x] `util/is-uncompressed-wav.js`
- [ ] `util/jsonrpc.js`
- [ ] `util/log.js`
- [x] `util/math-util.js`
- [ ] `util/maybe-format-message.js`
- [ ] `util/new-block-ids.js`
- [ ] `util/normalize-asset-data.js`
- [ ] `util/rateLimiter.js`
- [ ] `util/scratch-link-websocket.js`
- [ ] `util/string-util.js`
- [ ] `util/task-queue.js`
- [ ] `util/timer.js`
- [ ] `util/tw-asset-util.js`
- [x] `util/tw-safe-stringify.js`
- [ ] `util/tw-static-fetch.js`
- [x] `util/tw-trig.js`
- [x] `util/uid.js`
- [ ] `util/variable-util.js`
- [ ] `util/xml-escape.js`
