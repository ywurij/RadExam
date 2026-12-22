// RFC 1918 and RFC 6598. Do not accept public addresses or arbitrary hostnames.
function isLabAddress(address) {
    if (typeof address !== 'string') return false;
    const parts = address.split('.');
    if (parts.length !== 4 || !parts.every(part => /^(0|[1-9]\d{0,2})$/.test(part) && Number(part) <= 255)) return false;
    const [a, b] = parts.map(Number);
    return a === 10 || (a === 192 && b === 168) ||
        (a === 172 && b >= 16 && b <= 31) ||
        (a === 100 && b >= 64 && b <= 127);
}

if (typeof module !== 'undefined') module.exports = isLabAddress;
