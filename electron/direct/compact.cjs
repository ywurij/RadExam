// One data channel, one host candidate. Only send the per-session SDP fields.
function packOffer(sdp, ip) {
    const lines = sdp.split('\r\n');
    const field = prefix => lines.find(line => line.startsWith(prefix))?.slice(prefix.length);
    const ports = lines.filter(line => line.startsWith('a=candidate:')).map(line => line.split(' '))
        .filter(parts => parts[2].toLowerCase() === 'udp' && parts[4] === ip && parts[7] === 'host')
        .map(parts => parts[5]);
    const fingerprint = field('a=fingerprint:sha-256 ')?.replaceAll(':','');
    if (!ports.length || !/^[0-9a-f]{64}$/i.test(fingerprint || '') ||
        field('a=mid:') !== '0' || field('a=sctp-port:') !== '5000') return null;
    const fields = [ports[0],field('a=ice-ufrag:'),field('a=ice-pwd:'),Buffer.from(fingerprint,'hex').toString('base64url')];
    if (!fields[1] || !fields[2]) return null;
    return 'D3.' + fields.join('.');
}
module.exports = packOffer;
