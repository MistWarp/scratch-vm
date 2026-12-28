import zipReader = require('../serialization/read-zip-entry');
const {readZipEntryOnce} = zipReader;
import StringUtil = require('./string-util');

type ZipEntry = Parameters<typeof zipReader.readZipEntryOnce>[0];

interface Archive {
    file (path: string): ZipEntry | null;
    file (pattern: RegExp): ZipEntry[];
}

interface AssetRuntime<Kind, Asset> {
    wrapAssetRequest (load: () => Promise<Asset>): Promise<Asset>;
    storage: {
        createAsset (type: Kind, ext: string, data: Uint8Array, id: null, generateId: true): Asset;
        load (type: Kind, id: string, ext: string): Promise<Asset>;
    };
}

class AssetUtil {
    /**
     * @param {Runtime} runtime runtime with storage attached
     * @param {JSZip} zip optional JSZip to search for asset in
     * @param {Storage.assetType} assetType scratch-storage asset type
     * @param {string} md5ext full md5 with file extension
     * @returns {Promise<Storage.Asset>} scratch-storage asset object
     */
    static getByMd5ext<Kind, Asset> (runtime: AssetRuntime<Kind, Asset>, zip: Archive | null,
        assetType: Kind, md5ext: string) {
        const idParts = StringUtil.splitFirst(md5ext, '.');
        const md5 = idParts[0];
        const ext = idParts[1]!.toLowerCase();

        if (zip) {
            // Search the root of the zip
            let file = zip.file(md5ext);

            // Search subfolders of the zip
            // This matches behavior of deserialize-assets.js
            if (!file) {
                const fileMatch = new RegExp(`^([^/]*/)?${md5ext}$`);
                file = zip.file(fileMatch)[0];
            }

            if (file) {
                return runtime.wrapAssetRequest(() => readZipEntryOnce(file).then(data => runtime.storage.createAsset(
                    assetType,
                    ext,
                    data,
                    null,
                    true
                )));
            }
        }

        return runtime.wrapAssetRequest(() => runtime.storage.load(assetType, md5, ext));
    }
}

export = AssetUtil;
