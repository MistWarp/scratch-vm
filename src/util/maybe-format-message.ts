interface Descriptor {
    id: string;
    default: string;
    description?: string;
}

declare function require (name: 'format-message'):
    (message: Descriptor, args?: Record<string, unknown>, locale?: string) => string;

const formatMessage = require('format-message');

/**
 * Check if `maybeMessage` looks like a message object, and if so pass it to `formatMessage`.
 * Otherwise, return `maybeMessage` as-is.
 * @param {*} maybeMessage - something that might be a message descriptor object.
 * @param {object} [args] - the arguments to pass to `formatMessage` if it gets called.
 * @param {string} [locale] - the locale to pass to `formatMessage` if it gets called.
 * @return {string|*} - the formatted message OR the original `maybeMessage` input.
 */
const maybeFormatMessage = function <T> (maybeMessage: T, args?: Record<string, unknown>, locale?: string): string | T {
    const descriptor = maybeMessage as Partial<Descriptor> | null;
    if (descriptor && descriptor.id && descriptor.default) {
        return formatMessage(descriptor as Descriptor, args, locale);
    }
    return maybeMessage;
};

export = maybeFormatMessage;
