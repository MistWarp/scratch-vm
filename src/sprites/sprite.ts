
declare namespace Sprite {
    interface Media {
        mwEditId?: string;
        name: string;
        assetId?: string;
        dataFormat?: string;
        md5?: string;
        asset?: {assetId: string; dataFormat: string; data: Uint8Array} | null;
    }
    interface Costume extends Media {
        asset?: (NonNullable<Media['asset']> & {
            assetType: {name: string; runtimeFormat: string; contentType: string};
            decodeText (): string;
            encodeTextData? (data: string, format: string, generate: boolean): void;
            encodeDataURI (): string;
        }) | null;
        textLayerAsset?: Costume['asset'];
        textLayerMD5?: string;
        broken?: Partial<Omit<Costume, 'broken'>>;
        skinId?: number | null;
        size?: number[];
        bitmapResolution?: number;
        rotationCenterX?: number;
        rotationCenterY?: number;
    }
    interface Sound extends Media {
        asset?: (NonNullable<Media['asset']> & {assetType: {name: string}}) | null;
        broken?: Partial<Omit<Sound, 'broken'>>;
        soundId?: string;
        rate?: number;
        sampleCount?: number;
        format?: string;
    }
    interface SoundPlayer {
        id: string;
        buffer: AudioBuffer;
    }
    interface AudioEngine {
        createBank (): Bank;
        decodeSoundBuffer? (sound: Sound & {data: Uint8Array}): Promise<AudioBuffer>;
        createSoundPlayer? (buffer: AudioBuffer): SoundPlayer;
        decodeSoundPlayer (sound: Sound & {data: Uint8Array}): Promise<SoundPlayer>;
    }
    interface Bank {
        getSoundPlayer (id: string): SoundPlayer;
        addSoundPlayer (player: SoundPlayer): void;
        soundPlayers: Record<string, {dispose (): void}>;
        playerTargets: Map<string, RenderedTarget>;
        soundEffects: Map<string, {dispose (): void}>;
        playSound (target: RenderedTarget, id: string | undefined): Promise<unknown>;
        setEffects (target: RenderedTarget): void;
        stop (target: RenderedTarget, id: string | undefined): void;
        stopAllSounds (target?: RenderedTarget): void;
        removeSoundPlayer? (id: string | undefined): void;
        dispose (): void;
    }
    type Block = Blocks.Data;
    type BlockStore = Blocks;
}
type Runtime = RenderedTarget.Runtime;
type CloneScripts = NonNullable<RenderedTarget['scriptStates']>;
const MAX_IDLE_CLONES = 16;
const MAX_IDLE_SCRIPTS = 64;

import RenderedTarget = require('./rendered-target');
import Blocks = require('../engine/blocks');
import soundLoader = require('../import/load-sound');
const {loadSoundFromAsset} = soundLoader;
import costumeLoader = require('../import/load-costume');
const {loadCostumeFromAsset} = costumeLoader;
import newBlockIds = require('../util/new-block-ids');
import ArrayUtil = require('../util/array-util');
import StringUtil = require('../util/string-util');
import StageLayering = require('../engine/stage-layering');

class Sprite {
    runtime: Runtime;
    blocks: Sprite.BlockStore;
    name: string;
    costumes_: Sprite.Costume[];
    sounds: Sprite.Sound[];
    clones: RenderedTarget[];
    private idleCloneScripts: CloneScripts[] = [];
    private cloneScriptsFor: RenderedTarget['scriptStatesFor'] = null;
    _touchingCandidates: (number | null)[] | null;
    _costumeIndexByName: Map<string, number> | null;
    soundBank: Sprite.Bank | null;

    /**
     * Sprite to be used on the Scratch stage.
     * All clones of a sprite have shared blocks, shared costumes, shared variables,
     * shared sounds, etc.
     * @param {?Blocks} blocks Shared blocks object for all clones of sprite.
     * @param {Runtime} runtime Reference to the runtime.
     * @constructor
     */
    constructor (blocks: Sprite.BlockStore | null, runtime: Runtime) {
        this.runtime = runtime;
        if (!blocks) {
            // Shared set of blocks for all clones.
            blocks = new Blocks(runtime);
        }
        this.blocks = blocks;
        /**
         * Human-readable name for this sprite (and all clones).
         * @type {string}
         */
        this.name = '';
        /**
         * List of costumes for this sprite.
         * Each entry is an object, e.g.,
         * {
         *      skinId: 1,
         *      name: "Costume Name",
         *      bitmapResolution: 2,
         *      rotationCenterX: 0,
         *      rotationCenterY: 0
         * }
         * @type {Array.<!Object>}
         */
        this.costumes_ = [];
        /**
         * List of sounds for this sprite.
        */
        this.sounds = [];
        /**
         * List of clones for this sprite, including the original.
         * @type {Array.<!RenderedTarget>}
         */
        this.clones = [];

        /**
         * Drawable ids of every clone that can take part in a "touching sprite" query,
         * cached because that block rebuilt this list on every evaluation.
         * @type {?Array.<number>}
         */
        this._touchingCandidates = null;

        /**
         * Costume index by costume name. "switch costume to" scanned every costume on
         * every call, which adds up on sprites with hundreds of animation frames.
         * @type {?Map.<string, number>}
         */
        this._costumeIndexByName = null;

        this.soundBank = null;
        if (this.runtime && this.runtime.audioEngine) {
            this.soundBank = this.runtime.audioEngine.createBank();
        }
    }

    /**
     * Add an array of costumes, taking care to avoid duplicate names.
     * @param {!Array<object>} costumes Array of objects representing costumes.
     */
    set costumes (costumes: Sprite.Costume[]) {
        this.costumes_ = [];
        for (const costume of costumes) {
            this.addCostumeAt(costume, this.costumes_.length);
        }
    }

    /**
     * Get full costume list
     * @return {object[]} list of costumes. Note that mutating the returned list will not
     *     mutate the list on the sprite. The sprite list should be mutated by calling
     *     addCostumeAt, deleteCostumeAt, or setting costumes.
     */
    get costumes () {
        return this.costumes_;
    }

    /**
     * Add a costume at the given index, taking care to avoid duplicate names.
     * @param {!object} costumeObject Object representing the costume.
     * @param {!int} index Index at which to add costume
     */
    addCostumeAt (costumeObject: Sprite.Costume, index: number) {
        if (!costumeObject.name) {
            costumeObject.name = '';
        }
        const usedNames = this.costumes_.map(costume => costume.name);
        costumeObject.name = StringUtil.unusedName(costumeObject.name, usedNames);
        this.costumes_.splice(index, 0, costumeObject);
        this.invalidateCostumeIndexByName();
    }

    /**
     * Delete a costume by index. Does not destroy its skin.
     * @param {number} index Costume index to be deleted
     * @returns {object|null} The deleted costume, if any
     */
    deleteCostumeAt (index: number) {
        const deleted = this.costumes.splice(index, 1)[0];
        this.invalidateCostumeIndexByName();
        return deleted;
    }

    /**
     * Index of a costume by name.
     * @param {?string} costumeName Name of a costume.
     * @return {number} Index of the named costume, or -1 if not present.
     */
    getCostumeIndexByName (costumeName: string) {
        if (this._costumeIndexByName === null) {
            this._costumeIndexByName = new Map<string, number>();
            for (let i = 0; i < this.costumes_.length; i++) {
                const name = this.costumes_[i].name;
                if (!this._costumeIndexByName.has(name)) {
                    this._costumeIndexByName.set(name, i);
                }
            }
        }
        const index = this._costumeIndexByName.get(costumeName);
        return typeof index === 'undefined' ? -1 : index;
    }

    invalidateCostumeIndexByName () {
        this._costumeIndexByName = null;
    }

    /**
     * Delete a costume by index, destroy its skin, and update clones' current costume.
     * @param {number} index Costume index to be deleted
     * @returns {object|null} The deleted costume, if any
     */
    deleteCostume (index: number) {
        const originalCostumeCount = this.costumes_.length;
        if (
            originalCostumeCount === 1 ||
            index < 0 ||
            index >= originalCostumeCount
        ) {
            return null;
        }

        const deletedCostume = this.deleteCostumeAt(index);
        if (this.runtime.renderer && typeof deletedCostume.skinId === 'number') {
            this.runtime.renderer.destroySkin(deletedCostume.skinId);
        }

        for (const clone of this.clones) {
            if (clone.currentCostume > index) {
                clone.setCostume(clone.currentCostume - 1);
            } else if (clone.currentCostume === index) {
                clone.setCostume(Math.min(index, this.costumes_.length - 1));
            }
        }

        return deletedCostume;
    }

    /**
     * Delete a sound by index. Does not dispose its sound player.
     * @param {number} index Sound index to be deleted
     * @returns {object|null} The deleted sound, if any
     */
    deleteSoundAt (index: number) {
        return this.sounds.splice(index, 1)[0];
    }

    /**
     * Delete a sound by index and dispose its sound player.
     * @param {number} index Sound index to be deleted
     * @returns {object|null} The deleted sound, if any
     */
    deleteSound (index: number) {
        if (index < 0 || index >= this.sounds.length) return null;
        const deletedSound = this.deleteSoundAt(index);
        // Older versions of scratch-audio don't have removeSoundPlayer
        if (
            this.soundBank &&
            typeof deletedSound.soundId === 'string' &&
            typeof this.soundBank.removeSoundPlayer === 'function'
        ) {
            this.soundBank.removeSoundPlayer(deletedSound.soundId);
        }
        return deletedSound;
    }

    /**
     * Create a clone of this sprite.
     * @param {string=} optLayerGroup Optional layer group the clone's drawable should be added to
     * Defaults to the sprite layer group
     * @returns {!RenderedTarget} Newly created clone.
     */
    /**
     * Drawable ids of the clones a "touching sprite" query should test against.
     * Dragged clones are excluded, matching Scratch 2.0: a sprite being dragged can
     * detect others, but cannot itself be detected.
     * @returns {Array.<number>} Drawable ids.
     */
    getTouchingCandidates () {
        if (this._touchingCandidates === null) {
            this._touchingCandidates = [];
            for (let i = 0; i < this.clones.length; i++) {
                const clone = this.clones[i];
                if (!clone.dragging) {
                    this._touchingCandidates.push(clone.drawableID);
                }
            }
        }
        return this._touchingCandidates;
    }

    invalidateTouchingCandidates () {
        this._touchingCandidates = null;
    }

    takeCloneScripts (): CloneScripts | undefined {
        if (this.cloneScriptsFor !== this.blocks._cache.compiledScripts) {
            this.idleCloneScripts.length = 0;
            this.cloneScriptsFor = this.blocks._cache.compiledScripts;
        }
        return this.idleCloneScripts.pop();
    }

    releaseCloneScripts (clone: RenderedTarget) {
        const scripts = clone.scriptStates;
        if (!scripts || clone.isOriginal || this.idleCloneScripts.length >= MAX_IDLE_CLONES ||
            scripts.size > MAX_IDLE_SCRIPTS || !this.clones.length ||
            clone.scriptStatesFor !== this.blocks._cache.compiledScripts) return;
        clone.scriptStates = null;
        clone.scriptStatesFor = null;
        for (const slot of scripts.values()) {
            if (slot.thread) slot.thread.scriptState = null;
            slot.thread = null;
            slot.instance = null;
            slot.result = null;
        }
        this.idleCloneScripts.push(scripts);
    }

    createClone (optLayerGroup?: string) {
        const newClone = new RenderedTarget(this, this.runtime);
        newClone.isOriginal = this.clones.length === 0;
        this.clones.push(newClone);
        this.invalidateTouchingCandidates();
        newClone.initAudio();
        if (newClone.isOriginal) {
            // Default to the sprite layer group if optLayerGroup is not provided
            const layerGroup = typeof optLayerGroup === 'string' ? optLayerGroup : StageLayering.SPRITE_LAYER;
            newClone.initDrawable(layerGroup);
            this.runtime.fireTargetWasCreated(newClone);
        } else {
            this.runtime.fireTargetWasCreated(newClone, this.clones[0]);
        }
        return newClone;
    }

    /**
     * Disconnect a clone from this sprite. The clone is unmodified.
     * In particular, the clone's dispose() method is not called.
     * @param {!RenderedTarget} clone - the clone to be removed.
     */
    removeClone (clone: RenderedTarget) {
        this.runtime.fireTargetWasRemoved(clone);
        const cloneIndex = this.clones.indexOf(clone);
        if (cloneIndex >= 0) {
            ArrayUtil.removeAt(this.clones, cloneIndex);
            this.invalidateTouchingCandidates();
        }
        if (this.clones.length === 0) {
            this.dispose();
        }
        if (this.clones.length === 0) {
            this.dispose();
        }
    }

    duplicate (blockIds: Record<string, string> = {}): Promise<Sprite> {
        const newSprite = new Sprite(null, this.runtime);
        const blocksContainer = this.blocks._blocks;
        const originalBlocks = Object.keys(blocksContainer).map(key => blocksContainer[key]);
        const copy: unknown = JSON.parse(JSON.stringify(originalBlocks));
        const copiedBlocks = copy as Sprite.Block[];
        Object.assign(blockIds, newBlockIds(copiedBlocks));
        copiedBlocks.forEach(block => {
            newSprite.blocks.createBlock(block);
        });


        const allNames = this.runtime.targets.map(t => t.sprite.name);
        newSprite.name = StringUtil.unusedName(this.name, allNames);

        const assetPromises: Promise<unknown>[] = [];

        newSprite.costumes = this.costumes_.map(costume => {
            const newCostume = Object.assign({}, costume);
            assetPromises.push(loadCostumeFromAsset(newCostume, this.runtime));
            return newCostume;
        });

        newSprite.sounds = this.sounds.map(sound => {
            const newSound = Object.assign({}, sound);
            const soundAsset = sound.asset;
            assetPromises.push(loadSoundFromAsset(newSound, soundAsset, this.runtime, newSprite.soundBank));
            return newSound;
        });

        return Promise.all(assetPromises).then(() => newSprite);
    }

    dispose () {
        this.idleCloneScripts.length = 0;
        this.cloneScriptsFor = null;
        if (this.runtime.renderer) {
            for (const costume of this.costumes_) {
                if (typeof costume.skinId === 'number') {
                    this.runtime.renderer.destroySkin(costume.skinId);
                }
            }
        }
        // toJSON() exposes these arrays by reference so it's better to make new ones than
        // to modify in place and probably break things.
        this.costumes_ = [];
        this.sounds = [];
        if (this.soundBank) {
            this.soundBank.dispose();
            this.soundBank = null;
        }
    }
}

export = Sprite;
