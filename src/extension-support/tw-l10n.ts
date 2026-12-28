type Translations = Record<string, Record<string, string>>;
interface Message {
    default: string;
    id?: string;
    description?: string;
}
interface LocaleSource {
    getLocale (): string;
    on (event: 'LOCALE_CHANGED', handler: () => void): void;
}
declare function require (name: 'format-message'): {
    namespace (): {
        (message: Message, args?: Record<string, unknown>): string;
        setup (options: {
            locale: string;
            missingTranslation: 'ignore';
            generateId (message: string): string;
            translations: Translations;
        }): void;
    };
};

const formatMessage = require('format-message');

/**
 * @param {VM|null} vm
 * @returns {object}
 */
const createTranslate = (vm: LocaleSource | null) => {
    const namespace = formatMessage.namespace();

    const translate = (message: Message | string, args?: Record<string, unknown>) => {
        if (message && typeof message === 'object') {
            // already in the expected format
        } else if (typeof message === 'string') {
            message = {
                default: message
            };
        } else {
            throw new Error('unsupported data type in translate()');
        }
        return namespace(message, args);
    };

    const generateId = (defaultMessage: string) => `_${defaultMessage}`;

    const getLocale = () => {
        if (vm) return vm.getLocale();
        if (typeof navigator !== 'undefined') return navigator.language;
        return 'en';
    };

    let storedTranslations: Translations = {};
    translate.setup = (newTranslations: Translations | null) => {
        if (newTranslations) {
            storedTranslations = newTranslations;
        }
        namespace.setup({
            locale: getLocale(),
            missingTranslation: 'ignore',
            generateId,
            translations: storedTranslations
        });
    };

    Object.defineProperty(translate, 'language', {
        configurable: true,
        enumerable: true,
        get: () => getLocale()
    });

    translate.setup({});

    if (vm) {
        vm.on('LOCALE_CHANGED', () => {
            translate.setup(null);
        });
    }

    return translate as typeof translate & {readonly language: string};
};

export = createTranslate;
