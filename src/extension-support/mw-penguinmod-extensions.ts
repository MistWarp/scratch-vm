const PORTS_URL = 'https://extensions.mistium.com/files/penguinmod/';
const GALLERY_URL = 'https://extensions.turbowarp.org/';

const ports = {
    blockly2math: 'Math',
    canvas: 'HTML Canvas (old)',
    colors: 'Colors',
    fr3d: '3D Physics',
    iygPerlin: 'perlin',
    jg3d: '3D',
    jg3dVr: '3D VR',
    jgAnimation: 'Animation',
    jgChristmas: 'Christmas',
    jgClones: 'Clone Communication',
    jgDebugging: 'Debugging',
    jgDev: 'Test Extension',
    jgEasySave: 'Easy Save',
    jgExtendedAudio: 'Sound Systems',
    jgFiles: 'Files (legacy)',
    jgIframe: 'IFrame',
    jgInterfaces: 'Interfaces',
    jgJavascript: 'JavaScript',
    jgJSON: 'JSON',
    jgPackagerApplications: 'Packager Applications',
    jgPathfinding: 'Pathfinding',
    JgPermissionBlocks: 'Permissions',
    jgPrism: 'Prism',
    jgRuntime: 'Runtime',
    jgScratchAuthenticate: 'Scratch Auth',
    jgScripts: 'Scripts',
    jgShaders: 'Shaders',
    jgStorage: 'Storage',
    jgTailgating: 'Tailgating',
    jgTimers: 'Multiple Timers',
    jgTween: 'Tweening',
    jgVr: 'Virtual Reality',
    jgWebsiteRequests: 'Website Requests',
    jwArray: 'Arrays',
    jwColor: 'Color',
    jwDate: 'Dates',
    jwEncrypt: 'Encrypt',
    jwInt: 'Integers',
    jwLambda: 'Lambda',
    jwNum: 'Infinity',
    jwPointer: 'Pointers',
    jwPostLit: 'postLit',
    jwProto: 'Labels',
    jwPsychic: 'Psychic',
    jwReflex: 'Reflex',
    jwScope: 'Scope',
    jwStorage: 'Assets',
    jwStructs: 'Structs',
    jwTargets: 'Targets',
    jwUnite: 'Unite',
    jwVector: 'Vector',
    jwXml: 'XML',
    jwXML: 'XML (jwXML)',
    newCanvas: 'HTML Canvas',
    oddMessage: 'Odd Messages',
    pmCamera: 'Camera',
    pmControlsExpansion: 'Controls Expansion',
    pmEventsExpansion: 'Events Expansion',
    pmMotionExpansion: 'Motion Expansion',
    pmOperatorsExpansion: 'Operators Expansion',
    pmSensingExpansion: 'Sensing Expansion',
    profanityAPI: 'Censorship',
    tempVars: 'Temporary Variables'
};

const galleryExtensions = {
    DTcameracontrols: 'DT/cameracontrols',
    Gamepad: 'gamepad',
    lmsTempVars2: 'Lily/TempVariables2',
    lmsutilsblocks: 'Lily/lmsutils',
    shovelColorPicker: 'TheShovel/ColorPicker',
    shovelcss: 'TheShovel/CustomStyles',
    theshovelcanvaseffects: 'TheShovel/CanvasEffects',
    xeltallivclipblend: 'Xeltalliv/clippingblending'
};

const dependencies = {
    fr3d: ['jg3d'],
    jg3dVr: ['jg3d'],
    jwPointer: ['jwArray'],
    jwPsychic: ['jwVector', 'jwArray', 'jwTargets'],
    jwScope: ['jwArray'],
    jwStorage: ['jwArray'],
    jwTargets: ['jwArray'],
    jwXML: ['jwArray']
};

const lookup = <T>(map: Record<string, T>, extensionID: string) => (
    Object.prototype.hasOwnProperty.call(map, extensionID) ? map[extensionID] : null
);

const getURL = (extensionID: string) => {
    const port = lookup(ports, extensionID);
    if (port) return `${PORTS_URL}${encodeURIComponent(port)}.js`;
    const galleryExtension = lookup(galleryExtensions, extensionID);
    return galleryExtension && `${GALLERY_URL}${galleryExtension}.js`;
};

const getDependencies = (extensionID: string) => lookup(dependencies, extensionID) || [];

const getLoadOrder = (extensionIDs: string[]) => {
    const groups: string[][] = [];
    const depth = (extensionID: string): number => getDependencies(extensionID)
        .filter(dependency => extensionIDs.includes(dependency))
        .reduce((deepest, dependency) => Math.max(deepest, depth(dependency) + 1), 0);
    for (const extensionID of extensionIDs) {
        const index = depth(extensionID);
        while (groups.length <= index) groups.push([]);
        groups[index].push(extensionID);
    }
    return groups;
};

interface Project {
    targets?: {customVars?: unknown}[];
    extensionStorage?: Record<string, unknown>;
}
const isArray: (value: unknown) => value is unknown[] = Array.isArray;
const getSavedCanvases = (projectJSON: Project) => (projectJSON.targets || [])
    .flatMap(target => (isArray(target.customVars) ? target.customVars : []))
    .map(variable => {
        if (isArray(variable)) return variable[0] === 'canvas' ? variable.slice(1) : null;
        return variable && typeof variable === 'object' && 'type' in variable && variable.type === 'canvas' &&
            'info' in variable && isArray(variable.info) ? variable.info : null;
    })
    .filter((canvas): canvas is [string, string, ...unknown[]] => canvas !== null && typeof canvas[0] === 'string' && typeof canvas[1] === 'string');

const getExtensionStorage = (projectJSON: Project) => {
    const storage = projectJSON.extensionStorage;
    if (storage && Object.prototype.hasOwnProperty.call(storage, 'newCanvas')) return storage;
    const canvases = getSavedCanvases(projectJSON);
    return canvases.length ? {...storage, newCanvas: {canvases}} : storage;
};

export = {
    getDependencies,
    getExtensionStorage,
    getLoadOrder,
    getURL,
    portIDs: Object.keys(ports)
};
