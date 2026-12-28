type AssetType = {name?: string};
type Phase = 'download' | 'prepare';
interface Runtime {
    finishedAssetRequests: number;
    totalAssetRequests: number;
    emitAssetProgress (progress: {
        phase: Phase;
        completed: number;
        total: number;
        overallCompleted: number;
        overallTotal: number;
    }): void;
}
interface AssetKey {
    assetType: AssetType;
    assetId: string;
    dataFormat: string;
}
type Loader<T> = () => T | PromiseLike<T>;
type Cache<T> = Map<string, Promise<T>>;

/**
 * Project-scoped asset caches and progress accounting for SB3 loading.
 * Raw assets and decoded data may be shared. Costume and sound objects are not.
 */
class ProjectAssetLoad<Asset, SoundBuffer, Image> {
    runtime: Runtime;
    assetPromises: Cache<Asset>;
    soundBufferPromises: Cache<SoundBuffer>;
    imagePromises: Cache<Image>;
    downloadPromises: Promise<Asset>[];
    downloadCompleted: number;
    preparationTotal: number;
    preparationCompleted: number;
    started: boolean;
    preparationBarrier: Promise<void>;
    resolvePreparationBarrier!: () => void;


    constructor (runtime: Runtime) {
        this.runtime = runtime;
        this.assetPromises = new Map<string, Promise<Asset>>();
        this.soundBufferPromises = new Map<string, Promise<SoundBuffer>>();
        this.imagePromises = new Map<string, Promise<Image>>();
        this.downloadPromises = [];
        this.downloadCompleted = 0;
        this.preparationTotal = 0;
        this.preparationCompleted = 0;
        this.started = false;
        this.preparationBarrier = new Promise(resolve => {
            this.resolvePreparationBarrier = resolve;
        });
    }

    static key (assetType: AssetType | string, assetId: string, dataFormat: string) {
        const type = typeof assetType !== 'string' && assetType && assetType.name ? assetType.name : String(assetType);
        return `${type}\0${assetId || ''}\0${String(dataFormat || '').toLowerCase()}`;
    }

    loadAsset (assetType: AssetType | string, assetId: string, dataFormat: string, loader: Loader<Asset>) {
        const key = ProjectAssetLoad.key(assetType, assetId, dataFormat);
        let promise = this.assetPromises.get(key);
        if (!promise) {
            promise = Promise.resolve().then(loader);
            this.assetPromises.set(key, promise);
            this.downloadPromises.push(promise.then(
                result => {
                    this.downloadCompleted++;
                    this._emit('download');
                    return result;
                },
                (error: unknown) => {
                    this.downloadCompleted++;
                    this._emit('download');
                    if (this.assetPromises.get(key) === promise) this.assetPromises.delete(key);
                    throw error;
                }
            ));
        }
        return promise;
    }

    prepareReference<T, Result> (assetPromise: Promise<T>, prepare: (asset: Promise<T>) => Result | PromiseLike<Result>) {
        this.preparationTotal++;
        return this.preparationBarrier
            .then(() => prepare(assetPromise))
            .finally(() => {
                this.preparationCompleted++;
                this._emit('prepare');
            });
    }

    cacheSoundBuffer (assetType: AssetType, assetId: string, dataFormat: string, decode: Loader<SoundBuffer>) {
        return this._cachePromise(this.soundBufferPromises,
            ProjectAssetLoad.key(assetType, assetId, dataFormat), decode);
    }

    cacheImage (asset: AssetKey, decode: Loader<Image>) {
        const key = ProjectAssetLoad.key(asset.assetType, asset.assetId, asset.dataFormat);
        return this._cachePromise(this.imagePromises, key, decode);
    }

    _cachePromise<T> (cache: Cache<T>, key: string, create: Loader<T>) {
        let promise = cache.get(key);
        if (!promise) {
            promise = Promise.resolve().then(create);
            cache.set(key, promise);
            promise.catch(() => {
                if (cache.get(key) === promise) cache.delete(key);
            });
        }
        return promise;
    }

    finishDiscovery () {
        this.started = true;
        this._emit('download');
        Promise.all(this.downloadPromises.map(promise => promise.catch(() => null)))
            .then(() => {
                this._emit('prepare');
                this.resolvePreparationBarrier();
            });
    }

    _emit (phase: Phase) {
        if (!this.started) return;
        const downloadTotal = this.downloadPromises.length;
        const overallTotal = downloadTotal + this.preparationTotal;
        const overallCompleted = this.downloadCompleted + this.preparationCompleted;
        const completed = phase === 'download' ? this.downloadCompleted : this.preparationCompleted;
        const total = phase === 'download' ? downloadTotal : this.preparationTotal;
        this.runtime.finishedAssetRequests = overallCompleted;
        this.runtime.totalAssetRequests = overallTotal;
        this.runtime.emitAssetProgress({
            phase,
            completed,
            total,
            overallCompleted,
            overallTotal
        });
    }
}

export = ProjectAssetLoad;
