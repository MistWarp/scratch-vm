interface External {
    importModule (url: string): Promise<unknown>;
    fetch (url: string): Promise<Response>;
    dataURL (url: string): Promise<string>;
    blob (url: string): Promise<Blob>;
    evalAndReturn (url: string, returnExpression: string): Promise<unknown>;
}

/**
 * @param {string} url
 * @returns {void} if URL is supported
 * @throws if URL is unsupported
 */
const checkURL = (url: string) => {
    // URL might be a very long data: URL, so try to avoid fully parsing it if we can.
    // The notable requirement here is that the URL must be an absolute URL, not something
    // relative to where the extension is loaded from or where the extension is running.
    // This ensures that the same extension file will always load resources from the same
    // place, regardless of how it is running or packaged or whatever else.
    if (
        !url.startsWith('http:') &&
        !url.startsWith('https:') &&
        !url.startsWith('data:') &&
        !url.startsWith('blob:')
    ) {
        throw new Error(`Unsupported URL: ${url}`);
    }
};



/**
 * @param {string} url
 * @template T
 * @returns {Promise<T>}
 */
const importModule = (url: string): Promise<unknown> => {
    checkURL(url);
    // Need to specify webpackIgnore so that webpack compiles this directly to a call to import()
    // instead of trying making it try to use the webpack import system.
    const module: Promise<unknown> = import(/* webpackIgnore: true */ url);
    return module;
};

/**
 * @param {string} url
 * @returns {Promise<Response>}
 */
const fetchResource = async (url: string) => {
    checkURL(url);
    const res = await fetch(url);
    if (!res.ok) {
        throw new Error(`HTTP ${res.status} fetching ${url}`);
    }
    return res;
};

/**
 * @param {string} url
 * @returns {Promise<string>}
 */
const dataURL = async (url: string) => {
    const res = await external.fetch(url);
    const blob = await res.blob();
    return new Promise<string>((resolve, reject) => {
        const fr = new FileReader();
        fr.onload = () => {
            if (typeof fr.result === 'string') resolve(fr.result);
            else reject(new Error('Expected a data URL'));
        };
        fr.onerror = () => reject(fr.error);
        fr.readAsDataURL(blob);
    });
};

/**
 * @param {string} url
 * @returns {Promise<Blob>}
 */
const blob = async (url: string) => {
    const res = await external.fetch(url);
    return res.blob();
};

/**
 * @param {string} url
 * @param {string} returnExpression
 * @template T
 * @returns {Promise<T>}
 */
const evalAndReturn = async (url: string, returnExpression: string) => {
    const res = await external.fetch(url);
    const text = await res.text();
    const js = `${text}\nreturn ${returnExpression};`;
    const fn = new Function(js);
    const result: unknown = fn();
    return result;
};

const external: External = {importModule, fetch: fetchResource, dataURL, blob, evalAndReturn};
export = external;
