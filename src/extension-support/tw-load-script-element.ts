const urlForLogs = (url: string) => (url.startsWith('data:') ? 'Custom extension' : url);

const loadScriptElement = (url: string) => new Promise<void>((resolve, reject) => {
    const script = document.createElement('script');

    const handleWindowError = (event: ErrorEvent) => {
        if (document.currentScript !== script) return;
        const error: unknown = event.error;
        if (error instanceof Error) {
            reject(new Error(`${urlForLogs(url)} encountered runtime error: ${error}`, {
                cause: error
            }));
        } else {
            reject(new Error(`${urlForLogs(url)} encountered runtime error: ${event.message}`));
        }
    };

    const removeWindowErrorHandler = () => {
        window.removeEventListener('error', handleWindowError);
    };
    window.addEventListener('error', handleWindowError);

    script.onload = () => {
        removeWindowErrorHandler();
        resolve();
    };

    script.onerror = () => {
        removeWindowErrorHandler();
        reject(new Error(`${urlForLogs(url)} could not be loaded, usually due to a network error`));
    };

    script.src = url;
    document.body.appendChild(script);
});

export = loadScriptElement;
