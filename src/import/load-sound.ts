import type Sprite = require('../sprites/sprite');
import type ProjectAssetLoad = require('../serialization/project-asset-load');
type Sound = Sprite.Sound;
type Asset = NonNullable<Sound['asset']>;
type Bank = Pick<Sprite.Bank, 'addSoundPlayer'> | null;
type Cache = Pick<ProjectAssetLoad<Asset, AudioBuffer, unknown>, 'cacheSoundBuffer'>;
interface Playback {
    audioEngine?: Sprite.AudioEngine | null;
    isPackaged?: boolean;
}
interface Runtime extends Playback {
    storage?: {
        defaultAssetId: {Sound: string};
        AssetType: {Sound: Asset['assetType']};
        get (id: string): Asset;
        load (kind: Asset['assetType'], id: string, extension: string): Promise<Asset | null>;
    } | null;
}
import StringUtil = require('../util/string-util');
import log = require('../util/log');

/**
 * Initialize a sound from an asset asynchronously.
 * @param {!object} sound - the Scratch sound object.
 * @property {string} md5 - the MD5 and extension of the sound to be loaded.
 * @property {Buffer} data - sound data will be written here once loaded.
 * @param {!Asset} soundAsset - the asset loaded from storage.
 * @param {!Runtime} runtime - Scratch runtime, used to access the storage module.
 * @param {SoundBank} soundBank - Scratch Audio SoundBank to add sounds to.
 * @param {ProjectAssetLoad} [assetLoad] - project-scoped decode cache
 * @returns {!Promise} - a promise which will resolve to the sound when ready.
 */
const loadSoundFromAsset = function (sound: Sound, soundAsset: Sound['asset'], runtime: Playback,
    soundBank: Bank, assetLoad?: Cache) {
    if (!soundAsset) throw new TypeError('Missing sound asset');
    sound.assetId = soundAsset.assetId;
    if (!runtime.audioEngine) {
        log.warn(`No audio engine present; cannot load sound asset: ${sound.md5}`);
        return Promise.resolve(sound);
    }
    const soundData = Object.assign(
        {},
        sound,
        {data: soundAsset.data}
    );
    let soundPlayerPromise: Promise<Sprite.SoundPlayer>;
    if (assetLoad && runtime.audioEngine.decodeSoundBuffer && runtime.audioEngine.createSoundPlayer) {
        soundPlayerPromise = assetLoad.cacheSoundBuffer(
            soundAsset.assetType,
            soundAsset.assetId,
            soundAsset.dataFormat,
            () => {
                if (!runtime.audioEngine?.decodeSoundBuffer) throw new TypeError('Missing audio decoder');
                return runtime.audioEngine.decodeSoundBuffer(soundData);
            }
        ).then(buffer => {
            if (!runtime.audioEngine?.createSoundPlayer) throw new TypeError('Missing sound player factory');
            return runtime.audioEngine.createSoundPlayer(buffer);
        });
    } else {
        soundPlayerPromise = runtime.audioEngine.decodeSoundPlayer(soundData);
    }
    return soundPlayerPromise.then(soundPlayer => {
        sound.soundId = soundPlayer.id;
        // Set the sound sample rate and sample count based on the
        // the audio buffer from the audio engine since the sound
        // gets resampled by the audio engine
        const soundBuffer = soundPlayer.buffer;
        sound.rate = soundBuffer.sampleRate;
        sound.sampleCount = soundBuffer.length;

        if (soundBank !== null) {
            soundBank.addSoundPlayer(soundPlayer);
        }

        if (runtime.isPackaged) {
            sound.asset = null;
        }

        return sound;
    });
};

// Handle sound loading errors by replacing the runtime sound with the
// default sound from storage, but keeping track of the original sound metadata
// in a `broken` field
const handleSoundLoadError = function (sound: Sound, runtime: Runtime, soundBank: Bank, assetLoad?: Cache) {
    if (!runtime.storage) throw new TypeError('Missing sound storage');
    // Keep track of the old asset information until we're done loading the default sound
    const oldAsset = sound.asset; // could be null
    const oldAssetId = sound.assetId;
    const oldSample = sound.sampleCount;
    const oldRate = sound.rate;
    const oldFormat = sound.format;
    const oldDataFormat = sound.dataFormat;
                
    // Use default asset if original fails to load
    sound.assetId = runtime.storage.defaultAssetId.Sound;
    sound.asset = runtime.storage.get(sound.assetId);
    sound.md5 = `${sound.assetId}.${sound.asset.dataFormat}`;

    return loadSoundFromAsset(sound, sound.asset, runtime, soundBank, assetLoad).then(loadedSound => {
        loadedSound.broken = {};
        loadedSound.broken.assetId = oldAssetId;
        loadedSound.broken.md5 = `${oldAssetId}.${oldDataFormat}`;

        // Should be null if we got here because the sound was missing
        loadedSound.broken.asset = oldAsset;
        
        loadedSound.broken.sampleCount = oldSample;
        loadedSound.broken.rate = oldRate;
        loadedSound.broken.format = oldFormat;
        loadedSound.broken.dataFormat = oldDataFormat;
        
        return loadedSound;
    });
};

/**
 * Load a sound's asset into memory asynchronously.
 * @param {!object} sound - the Scratch sound object.
 * @property {string} md5 - the MD5 and extension of the sound to be loaded.
 * @property {Buffer} data - sound data will be written here once loaded.
 * @param {!Runtime} runtime - Scratch runtime, used to access the storage module.
 * @param {SoundBank} soundBank - Scratch Audio SoundBank to add sounds to.
 * @param {Promise<Asset>} [assetPromise] - project-scoped shared asset request
 * @param {ProjectAssetLoad} [assetLoad] - project-scoped decode cache
 * @returns {!Promise} - a promise which will resolve to the sound when ready.
 */
const loadSound = function (sound: Sound, runtime: Runtime, soundBank: Bank,
    assetPromise?: Promise<Asset | null> | null, assetLoad?: Cache) {
    if (!runtime.storage) {
        log.warn('No storage module present; cannot load sound asset: ', sound.md5);
        return Promise.resolve(sound);
    }
    if (sound.md5 === undefined) throw new TypeError('Missing sound filename');
    const idParts = StringUtil.splitFirst(sound.md5, '.');
    const md5 = idParts[0];
    if (idParts[1] === null) throw new TypeError('Missing sound file extension');
    const ext = idParts[1].toLowerCase();
    sound.dataFormat = ext;
    const resolvedAsset = assetPromise ||
        (sound.asset && Promise.resolve(sound.asset)) ||
        runtime.storage.load(runtime.storage.AssetType.Sound, md5, ext);
    return resolvedAsset
        .then(soundAsset => {
            sound.asset = soundAsset;

            if (!soundAsset) {
                log.warn('Failed to find sound data: ', sound.md5);
                return handleSoundLoadError(sound, runtime, soundBank, assetLoad);
            }
            sound.dataFormat = soundAsset.dataFormat;
            sound.md5 = `${soundAsset.assetId}.${soundAsset.dataFormat}`;

            return loadSoundFromAsset(sound, soundAsset, runtime, soundBank, assetLoad);
        })
        .catch((e: unknown) => {
            log.warn(`Failed to load sound: ${sound.md5} with error: ${e}`);
            return handleSoundLoadError(sound, runtime, soundBank, assetLoad);
        });
};

export = {
    loadSound,
    loadSoundFromAsset
};
