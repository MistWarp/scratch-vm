const generateExtensionId = scratchXName => {
    const sanitizedName = scratchXName.replace(/[^a-z0-9]/gi, '').toLowerCase();
    return `sbx${sanitizedName}`;
};
const argumentIndexToId = i => i.toString();
module.exports = {
    generateExtensionId,
    argumentIndexToId
};
