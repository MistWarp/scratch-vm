import type AssetManager = require('./mw-asset-manager');
type Asset = Parameters<AssetManager['addAsset']>[1];
type Load = typeof AssetUtil.getByMd5ext<Asset['assetType'], Asset>;
type Archive = Parameters<Load>[1];
type Storage = Parameters<Load>[0]['storage'] & {AssetType: {Font: Asset['assetType']}};
interface Runtime {
    renderer?: {setCustomFonts? (fonts: Record<string, string>): void | Promise<void>} | null;
    storage?: Storage | null;
    wrapAssetRequest (load: () => Promise<Asset>): Promise<Asset>;
}
const hasStorage = (runtime: Runtime): runtime is Runtime & {storage: Storage} => !!runtime.storage;
type Font = {family: string} & (
    {system: true; fallback?: string; asset?: never} |
    {system: false; fallback: string; asset: Asset}
);
interface SavedFont {
    system: boolean;
    family: string;
    fallback?: string;
    md5ext?: string;
}
const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object';
interface Changes {
    on (event: 'change', listener: () => void): this;
    once (event: 'change', listener: () => void): this;
    off (event: 'change', listener: () => void): this;
    removeListener (event: 'change', listener: () => void): this;
    emit (event: 'change'): boolean;
}
declare function require (name: 'events'): new () => Changes;
const isUnknownArray: (value: unknown) => value is unknown[] = Array.isArray;
const EventEmitter = require('events');
import AssetUtil = require('../util/tw-asset-util');
import StringUtil = require('../util/string-util');
import log = require('../util/log');

/*
 * In general in this file, note that font names in browsers are case-insensitive
 * but are whitespace-sensitive.
 */

/**
 * @typedef InternalFont
 * @property {boolean} system True if the font is built in to the system
 * @property {string} family The font's name
 * @property {string} fallback Fallback font family list
 * @property {Asset} [asset] scratch-storage asset if system: false
 */

/**
 * @param {string} font
 * @returns {string}
 */
const removeInvalidCharacters = (font: string) => font.replace(/[^-\w ]/g, '');

/**
 * @param {InternalFont[]} fonts Modified in-place
 * @param {InternalFont} newFont
 * @returns {InternalFont|null}
 */
const addOrUpdateFont = (fonts: Font[], newFont: Font) => {
    let oldFont: Font | undefined;
    const oldIndex = fonts.findIndex(i => i.family.toLowerCase() === newFont.family.toLowerCase());
    if (oldIndex !== -1) {
        oldFont = fonts[oldIndex];
        fonts.splice(oldIndex, 1);
    }
    fonts.push(newFont);
    return oldFont;
};

class FontManager extends EventEmitter {
    runtime: Runtime;
    fonts: Font[];
    restrictedFonts: Set<string>;

    /**
     * @param {Runtime} runtime
     */
    constructor (runtime: Runtime) {
        super();

        /** @type {Runtime} */
        this.runtime = runtime;

        /** @type {Array<InternalFont>} */
        this.fonts = [];

        /**
         * All entries should be lowercase.
         * @type {Set<string>}
         */
        this.restrictedFonts = new Set<string>();
    }

    /**
     * Prevents a family from being overridden by a custom font. The project may still use it as a system font.
     * @param {string} family
     */
    restrictFont (family: string) {
        if (!this.isValidSystemFont(family)) {
            throw new Error('Invalid font');
        }

        this.restrictedFonts.add(family.toLowerCase());

        const oldLength = this.fonts.length;
        this.fonts = this.fonts.filter(font => font.system || this.isValidCustomFont(font.family));
        if (this.fonts.length !== oldLength) {
            this.updateRenderer();
            this.changed();
        }
    }

    /**
     * @param {string} family Untrusted font name input
     * @returns {boolean} true if the family is valid for a system font
     */
    isValidSystemFont (family: string) {
        return /^[-\w ]+$/.test(family);
    }

    /**
     * @param {string} family Untrusted font name input
     * @returns {boolean} true if the family is valid for a custom font
     */
    isValidCustomFont (family: string) {
        return /^[-\w ]+$/.test(family) && !this.restrictedFonts.has(family.toLowerCase());
    }

    /**
     * @deprecated only exists for extension compatibility, use isValidSystemFont or isValidCustomFont instead
     */
    isValidFamily (family: string) {
        return this.isValidSystemFont(family) && this.isValidCustomFont(family);
    }
    
    /**
     * @param {string} family Untrusted font name input
     * @returns {string}
     */
    getUnusedSystemFont (family: string) {
        return StringUtil.caseInsensitiveUnusedName(
            removeInvalidCharacters(family),
            this.fonts.map(i => i.family)
        );
    }

    /**
     * @param {string} family Untrusted font name input
     * @returns {string}
     */
    getUnusedCustomFont (family: string) {
        return StringUtil.caseInsensitiveUnusedName(
            removeInvalidCharacters(family),
            [
                ...this.fonts.map(i => i.family),
                ...this.restrictedFonts
            ]
        );
    }

    /**
     * @param {string} family
     * @returns {boolean}
     */
    hasFont (family: string) {
        return !!this.fonts.find(i => i.family.toLowerCase() === family.toLowerCase());
    }

    changed () {
        this.emit('change');
    }

    /**
     * @param {string} family
     * @param {string} fallback
     */
    addSystemFont (family: string, fallback?: string) {
        if (!this.isValidSystemFont(family)) {
            throw new Error('Invalid system font family');
        }
        const oldFont = addOrUpdateFont(this.fonts, {
            system: true,
            family,
            fallback
        });
        if (oldFont && !oldFont.system) {
            this.updateRenderer();
        }
        this.changed();
    }

    /**
     * @param {string} family
     * @param {string} fallback
     * @param {Asset} asset scratch-storage asset
     */
    addCustomFont (family: string, fallback: string, asset: Asset) {
        if (!this.isValidCustomFont(family)) {
            throw new Error('Invalid custom font family');
        }
        if (!asset) {
            throw new Error('Custom font asset is missing');
        }
        addOrUpdateFont(this.fonts, {
            system: false,
            family,
            fallback,
            asset
        });
        const promise = this.updateRenderer();
        this.changed();
        return promise;
    }

    /**
     * @returns {Array<{system: boolean; name: string; family: string; data: Uint8Array | null; format: string | null}>}
     */
    getFonts () {
        return this.fonts.map(font => ({
            system: font.system,
            name: font.family,
            family: `"${font.family}", ${font.fallback}`,
            data: font.asset ? font.asset.data : null,
            format: font.asset ? font.asset.dataFormat : null
        }));
    }

    /**
     * @param {number} index Corresponds to index from getFonts()
     */
    deleteFont (index: number) {
        const [removed] = this.fonts.splice(index, 1);
        if (!removed.system) {
            this.updateRenderer();
        }
        this.changed();
    }

    clear () {
        const hadNonSystemFont = this.fonts.some(i => !i.system);
        this.fonts = [];
        if (hadNonSystemFont) {
            this.updateRenderer();
        }
        this.changed();
    }

    /**
     */
    updateRenderer () {
        if (!this.runtime.renderer || !this.runtime.renderer.setCustomFonts) {
            return Promise.resolve();
        }

        const fontfaces: Record<string, string> = {};
        for (const font of this.fonts) {
            if (!font.system) {
                const uri = font.asset.encodeDataURI();
                const fontface = `@font-face { font-family: "${font.family}"; src: url("${uri}"); }`;
                const family = `"${font.family}", ${font.fallback}`;
                fontfaces[family] = fontface;
            }
        }
        return this.runtime.renderer.setCustomFonts(fontfaces);
    }

    /**
     * Get data to save in project.json and sb3 files.
     */
    serializeJSON () {
        if (this.fonts.length === 0) {
            return null;
        }

        return this.fonts.map(font => {
            const serialized: SavedFont = {
                system: font.system,
                family: font.family,
                fallback: font.fallback
            };

            if (!font.system) {
                const asset = font.asset;
                serialized.md5ext = `${asset.assetId}.${asset.dataFormat}`;
            }

            return serialized;
        });
    }

    /**
     * @returns {Asset[]} list of scratch-storage assets
     */
    serializeAssets (): Asset[] {
        return this.fonts
            .filter(i => !i.system)
            .map(i => i.asset);
    }

    /**
     * @param {unknown} json
     * @param {JSZip} [zip]
     * @param {boolean} [keepExisting]
     * @returns {Promise<void>}
     */
    async deserialize (json: unknown, zip?: Archive, keepExisting?: boolean) {
        if (!keepExisting) {
            this.clear();
        }

        if (!isUnknownArray(json)) {
            return;
        }

        const fontPromises: (void | Promise<void>)[] = [];
        for (const font of json) {
            if (!isRecord(font)) {
                continue;
            }

            try {
                const system = font.system;
                const family = font.family;
                const fallback = font.fallback;
                if (
                    typeof system !== 'boolean' ||
                    typeof family !== 'string' ||
                    typeof fallback !== 'string' ||
                    this.hasFont(family)
                ) {
                    continue;
                }

                if (system) {
                    this.addSystemFont(family, fallback);
                } else {
                    const md5ext = font.md5ext;
                    if (typeof md5ext !== 'string') {
                        continue;
                    }

                    if (!hasStorage(this.runtime)) throw new TypeError('Cannot load a font without storage');
                    const asset = await AssetUtil.getByMd5ext(
                        this.runtime,
                        zip ?? null,
                        this.runtime.storage.AssetType.Font,
                        md5ext
                    );
                    if (!asset) {
                        log.warn(`could not load font asset: ${md5ext}`);
                        continue;
                    }
                    fontPromises.push(this.addCustomFont(family, fallback, asset));
                }
            } catch (e) {
                log.error('could not add font', e);
            }
        }

        await Promise.all(fontPromises);
    }
}

export = FontManager;
