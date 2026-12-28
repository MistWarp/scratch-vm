import reader = require('./read-zip-entry');
type ZipEntry = Parameters<typeof reader.readZipEntryOnce>[0];
interface Zip {
    file (name: string): ZipEntry | null;
    file (pattern: RegExp): ZipEntry[];
}
interface Kind {
    name: string;
}
interface Asset {
    data: Uint8Array;
    assetType: Kind;
    dataFormat: string;
    assetId: string;
}
interface Storage {
    AssetType: {Sound: Kind; ImageVector: Kind; ImageBitmap: Kind};
    DataFormat: {WAV: string; MP3: string; OGG?: string};
    createAsset (type: Kind | null, format: string, data: Uint8Array, assetId: string | null, generate: boolean): Asset;
}
interface Media {
    name: string;
    md5: string;
    assetId?: string;
    dataFormat: string;
    asset?: Asset | null;
    textLayerMD5?: string;
    textLayerAsset?: Asset | null;
}
interface Runtime {
    storage?: Storage;
}
declare function require (name: '@turbowarp/jszip'): {support: {uint8array: boolean}};

const JSZip = require('@turbowarp/jszip');
import log = require('../util/log');
const {readZipEntryOnce} = reader;

// A single asset can be referenced by several sprites. JSZip otherwise
// inflates it, hashes it, and creates the same storage asset once per reference.
// Key first by storage so a zip reused with another runtime cannot return an
// asset created by an incompatible storage instance. Weak keys allow both
// levels to disappear after loading.
const assetPromises = new WeakMap<Storage, WeakMap<ZipEntry, Map<string, Promise<Asset>>>>();

const createAssetOnce = function (file: ZipEntry, storage: Storage, assetType: Kind | null, dataFormat: string,
    assetId: string | null, generateId: boolean) {
    let byFile = assetPromises.get(storage);
    if (!byFile) {
        byFile = new WeakMap();
        assetPromises.set(storage, byFile);
    }
    let byType = byFile.get(file);
    if (!byType) {
        byType = new Map<string, Promise<Asset>>();
        byFile.set(file, byType);
    }
    const assetTypeName = assetType && assetType.name ? assetType.name : String(assetType);
    const key = `${assetTypeName}\0${dataFormat}\0${assetId || ''}\0${generateId ? '1' : '0'}`;
    let promise = byType.get(key);
    if (!promise) {
        promise = readZipEntryOnce(file)
            .then(data => storage.createAsset(assetType, dataFormat, data, assetId, generateId));
        byType.set(key, promise);
        promise.catch(() => {
            if (byType.get(key) === promise) byType.delete(key);
        });
    }
    return promise;
};

const extensionOf = (fileName: string) => fileName.slice(fileName.lastIndexOf('.') + 1).toLowerCase();

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const findSoundStoredWithAnotherExtension = function (zip: Zip, fileName: string) {
    const dot = fileName.lastIndexOf('.');
    if (dot === -1) return null;
    const assetId = escapeRegExp(fileName.slice(0, dot));
    return zip.file(new RegExp(`^([^/]*/)?${assetId}\\.(wav|mp3|ogg)$`, 'i'))[0] || null;
};

/**
 * Deserializes sound from file into storage cache so that it can
 * be loaded into the runtime.
 * @param {object} sound Descriptor for sound from sb3 file
 * @param {Runtime} runtime The runtime containing the storage to cache the sounds in
 * @param {JSZip} zip The zip containing the sound file being described by `sound`
 * @param {string} assetFileName Optional file name for the given asset
 * (sb2 files have filenames of the form [int].[ext],
 * sb3 files have filenames of the form [md5].[ext])
 * @return {Promise} Promise that resolves after the described sound has been stored
 * into the runtime storage cache, the sound was already stored, or an error has
 * occurred.
 */
const deserializeSound = function (sound: Media, runtime: Runtime, zip?: Zip | null, assetFileName?: string) {
    const fileName = assetFileName ? assetFileName : sound.md5;
    const storage = runtime.storage;
    if (!storage) {
        log.warn('No storage module present; cannot load sound asset: ', fileName);
        return Promise.resolve(null);
    }

    if (!zip) { // Zip will not be provided if loading project json from server
        return Promise.resolve(null);
    }

    let soundFile = zip.file(fileName);
    if (!soundFile) {
        // look for assetfile in a flat list of files, or in a folder
        const fileMatch = new RegExp(`^([^/]*/)?${fileName}$`);
        soundFile = zip.file(fileMatch)[0]; // use first matching file
    }

    let storedFormat: string | null = null;
    if (!soundFile) {
        soundFile = findSoundStoredWithAnotherExtension(zip, fileName);
        if (soundFile) storedFormat = extensionOf(soundFile.name);
    }

    if (!soundFile) {
        log.error(`Could not find sound file associated with the ${sound.name} sound.`);
        return Promise.resolve(null);
    }

    if (!JSZip.support.uint8array) {
        log.error('JSZip uint8array is not supported in this browser.');
        return Promise.resolve(null);
    }

    const requestedFormat = storedFormat || sound.dataFormat.toLowerCase();
    let dataFormat = storage.DataFormat.WAV;
    if (requestedFormat === 'mp3') {
        dataFormat = storage.DataFormat.MP3;
    } else if (requestedFormat === 'ogg') {
        dataFormat = storage.DataFormat.OGG || 'ogg';
    }
    return createAssetOnce(
        soundFile,
        storage,
        storage.AssetType.Sound,
        dataFormat,
        null,
        true
    )
        .then(asset => {
            sound.asset = asset;
            sound.assetId = asset.assetId;
            sound.md5 = `${asset.assetId}.${asset.dataFormat}`;
        });
};

/**
 * Deserializes costume from file into storage cache so that it can
 * be loaded into the runtime.
 * @param {object} costume Descriptor for costume from sb3 file
 * @param {Runtime} runtime The runtime containing the storage to cache the costumes in
 * @param {JSZip} zip The zip containing the costume file being described by `costume`
 * @param {string} assetFileName Optional file name for the given asset
 * (sb2 files have filenames of the form [int].[ext],
 * sb3 files have filenames of the form [md5].[ext])
 * @param {string} textLayerFileName Optional file name for the given asset's text layer
 * (sb2 only; files have filenames of the form [int].png)
 * @return {Promise} Promise that resolves after the described costume has been stored
 * into the runtime storage cache, the costume was already stored, or an error has
 * occurred.
 */
const deserializeCostume = function (costume: Media, runtime: Runtime, zip?: Zip | null, assetFileName?: string,
    textLayerFileName?: string | null) {
    const storage = runtime.storage;
    const assetId = costume.assetId;
    const fileName = assetFileName ? assetFileName :
        `${assetId}.${costume.dataFormat}`;

    if (!storage) {
        log.warn('No storage module present; cannot load costume asset: ', fileName);
        return Promise.resolve(null);
    }

    if (costume.asset) {
        // When uploading a sprite from an image file, the asset data will be provided
        // @todo Cache the asset data somewhere and pull it out here
        return Promise.resolve(storage.createAsset(
            costume.asset.assetType,
            costume.asset.dataFormat,
            new Uint8Array(Object.keys(costume.asset.data).map(key => costume.asset!.data[key as `${number}`])),
            null,
            true
        )).then(asset => {
            costume.asset = asset;
            costume.assetId = asset.assetId;
            costume.md5 = `${asset.assetId}.${asset.dataFormat}`;
        });
    }

    if (!zip) {
        // Zip will not be provided if loading project json from server
        return Promise.resolve(null);
    }

    let costumeFile = zip.file(fileName);
    if (!costumeFile) {
        // look for assetfile in a flat list of files, or in a folder
        const fileMatch = new RegExp(`^([^/]*/)?${fileName}$`);
        costumeFile = zip.file(fileMatch)[0]; // use the first matched file
    }

    if (!costumeFile) {
        log.error(`Could not find costume file associated with the ${costume.name} costume.`);
        return Promise.resolve(null);
    }
    let assetType: Kind | null = null;
    const costumeFormat = costume.dataFormat.toLowerCase();
    if (costumeFormat === 'svg') {
        assetType = storage.AssetType.ImageVector;
    } else if (['png', 'bmp', 'jpeg', 'jpg', 'gif'].indexOf(costumeFormat) >= 0) {
        assetType = storage.AssetType.ImageBitmap;
    } else {
        log.error(`Unexpected file format for costume: ${costumeFormat}`);
    }
    if (!JSZip.support.uint8array) {
        log.error('JSZip uint8array is not supported in this browser.');
        return Promise.resolve(null);
    }

    // textLayerMD5 exists if there is a text layer, which is a png of text from Scratch 1.4
    // that was opened in Scratch 2.0. In this case, set costume.textLayerAsset.
    let textLayerFilePromise: Promise<void | null>;
    if (costume.textLayerMD5) {
        const textLayerFile = zip.file(textLayerFileName!);
        if (!textLayerFile) {
            log.error(`Could not find text layer file associated with the ${costume.name} costume.`);
            return Promise.resolve(null);
        }
        textLayerFilePromise = createAssetOnce(
            textLayerFile,
            storage,
            storage.AssetType.ImageBitmap,
            'png',
            costume.textLayerMD5,
            false
        )
            .then(asset => {
                costume.textLayerAsset = asset;
            });
    } else {
        textLayerFilePromise = Promise.resolve(null);
    }

    return Promise.all([textLayerFilePromise,
        createAssetOnce(
            costumeFile,
            storage,
            assetType,
            // TODO eventually we want to map non-png's to their actual file types?
            costumeFormat,
            null,
            true
        )
            .then(asset => {
                costume.asset = asset;
                costume.assetId = asset.assetId;
                costume.md5 = `${asset.assetId}.${asset.dataFormat}`;
            })
    ]);
};

export = {
    deserializeSound,
    deserializeCostume
};
