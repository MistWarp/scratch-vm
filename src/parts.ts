import type validateProject = require('./serialization/validate-project');
import type SB2 = require('./serialization/sb2');

type Loadable<T> = T | Promise<T>;
type Runtime = ConstructorParameters<typeof import('./extensions/rotur').RoturAccount>[0] &
    ConstructorParameters<typeof import('./extensions/mistwarp_games').MistWarpPlayers>[0];
type Extension = new (runtime: Runtime) => {getInfo (): unknown; dispose? (): void};
type Input = Parameters<typeof validateProject>[0] | object;
type Project2 = Parameters<typeof SB2.deserialize>[0];
type Zip = Parameters<typeof SB2.deserialize>[3];
interface SB1 {
    SB1File: new (input: Input) => {json: Project2 & {projectVersion: 2}; zip: Zip};
    ValidationError: new (...args: never[]) => Error;
}

declare function require (name: 'scratch-sb1-converter'): SB1;
declare function require (name: './serialization/sb2'): typeof SB2;
declare function require (name: './serialization/validate-project'): typeof validateProject;
declare function require (name: './extensions/rotur'): typeof import('./extensions/rotur');
declare function require (name: './extensions/mistwarp_games'): typeof import('./extensions/mistwarp_games');
declare function require (name:
    './blocks/scratch3_core_example' | './extensions/scratch3_pen' | './extensions/scratch3_wedo2' |
    './extensions/scratch3_music' | './extensions/scratch3_microbit' | './extensions/scratch3_text2speech' |
    './extensions/scratch3_translate' | './extensions/scratch3_video_sensing' | './extensions/scratch3_ev3' |
    './extensions/scratch3_makeymakey' | './extensions/scratch3_boost' | './extensions/scratch3_gdx_for' |
    './extensions/mistwarp_patching' | './extensions/tw'
): Extension;

const parts: {
    extensions: Record<string, () => Loadable<Extension>>;
    validateProject: () => Loadable<typeof validateProject>;
    sb2: () => Loadable<typeof SB2>;
    sb1: () => Loadable<SB1>;
} = {
    extensions: {
        coreExample: () => require('./blocks/scratch3_core_example'),
        pen: () => require('./extensions/scratch3_pen'),
        wedo2: () => require('./extensions/scratch3_wedo2'),
        music: () => require('./extensions/scratch3_music'),
        microbit: () => require('./extensions/scratch3_microbit'),
        text2speech: () => require('./extensions/scratch3_text2speech'),
        translate: () => require('./extensions/scratch3_translate'),
        videoSensing: () => require('./extensions/scratch3_video_sensing'),
        ev3: () => require('./extensions/scratch3_ev3'),
        makeymakey: () => require('./extensions/scratch3_makeymakey'),
        boost: () => require('./extensions/scratch3_boost'),
        gdxfor: () => require('./extensions/scratch3_gdx_for'),
        patching: () => require('./extensions/mistwarp_patching'),
        rotur: () => require('./extensions/rotur').RoturAccount,
        roturEconomy: () => require('./extensions/rotur').RoturEconomy,
        roturKeys: () => require('./extensions/rotur').RoturKeys,
        roturStatus: () => require('./extensions/rotur').RoturStatus,
        roturSocial: () => require('./extensions/rotur').RoturSocial,
        roturShop: () => require('./extensions/rotur').RoturShop,
        roturGroups: () => require('./extensions/rotur').RoturGroups,
        roturFiles: () => require('./extensions/rotur').RoturFiles,
        mistwarpPlayers: () => require('./extensions/mistwarp_games').MistWarpPlayers,
        mistwarpMultiplayer: () => require('./extensions/mistwarp_games').MistWarpMultiplayer,
        mistwarpData: () => require('./extensions/mistwarp_games').MistWarpData,
        mistwarpMarketplace: () => require('./extensions/mistwarp_games').MistWarpMarketplace,
        mistwarpInventory: () => require('./extensions/mistwarp_games').MistWarpInventory,
        tw: () => require('./extensions/tw')
    },
    validateProject: () => require('./serialization/validate-project'),
    sb2: () => require('./serialization/sb2'),
    sb1: () => require('scratch-sb1-converter')
};

export = parts;
