import { createServer } from 'node:http';
import { randomBytes, createDecipheriv, createCipheriv } from 'node:crypto';
import { networkInterfaces } from 'node:os';
import { once } from 'node:events';

export const addresses = () => Object.values(networkInterfaces()).flat()
    .map(n => n.address).filter(a => /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(a));

export async function signal(host, origin, ttl = 180000) {
    if (host !== '127.0.0.1' && !addresses().includes(host)) throw Error('Use an assigned private IPv4 address');
    if (new URL(origin).origin !== origin || !origin.startsWith('https://')) throw Error('HTTPS origin required');
    const key = randomBytes(32);
    let offer, answer;
    const server = createServer({requestTimeout:5000,headersTimeout:5000}, async (req, res) => {
        const send = (status, body = '') => { res.writeHead(status); res.end(body); };
        res.setHeader('Cache-Control','no-store');
        const navigation = req.method === 'GET' && /^\/reply\/[\w-]+$/.test(req.url);
        if (req.headers.host !== address || (!navigation && req.headers.origin !== origin)) return send(403);
        res.setHeader('Access-Control-Allow-Origin',origin);
        if (req.method === 'OPTIONS') {
            res.setHeader('Access-Control-Allow-Methods','GET, POST');
            res.setHeader('Access-Control-Allow-Private-Network','true');
            return send(204);
        }
        if (answer || !offer) return send(409);
        if (req.method === 'GET' && req.url === '/offer') return send(200,offer);
        if (!navigation && (req.method !== 'POST' || req.url !== '/answer')) return send(404);
        try {
            const chunks = [];
            let size = 0;
            for await (const chunk of req) {
                if ((size += chunk.length) > 65536) return send(413);
                chunks.push(chunk);
            }
            const data = navigation ? Buffer.from(req.url.slice(7),'base64url') : Buffer.concat(chunks);
            const decipher = createDecipheriv('aes-256-gcm',key,data.subarray(0,12));
            decipher.setAAD(Buffer.from('answer'));
            decipher.setAuthTag(data.subarray(-16));
            const plain = Buffer.concat([decipher.update(data.subarray(12,-16)),decipher.final()]);
            const value = JSON.parse(plain);
            if (value.type !== 'answer' || typeof value.sdp !== 'string') return send(400);
            if (answer) return send(409);
            // Keep mDNS and add the observed peer address (IPv4 only).
            const ip = req.socket.remoteAddress;
            value.sdp = value.sdp.replace(/^a=candidate:.*? [\w-]+\.local \d+ typ host.*$/gm,
                line => line + '\r\n' + line.replace(/[\w-]+\.local/,ip));
            answer = value;
            res.setHeader('Content-Type','text/plain; charset=utf-8');
            res.setHeader('Referrer-Policy','no-referrer');
            send(navigation ? 200 : 204,'接続情報を受信しました。このタブを閉じ、検証画面に戻ってください。');
            server.close();
        } catch { send(400); }
    });
    server.listen(0,host);
    await once(server,'listening');
    const address = host + ':' + server.address().port;
    const close = () => { server.close(); server.closeAllConnections(); };
    const timer = setTimeout(close,ttl);
    server.once('close',()=>clearTimeout(timer));
    return {
        qr: 'radexam-lab:1:' + address + ':' + key.toString('base64url'),
        get answer() { return answer; },
        publish(value) {
            if (offer || value.type !== 'offer') throw Error('Invalid offer');
            const iv = randomBytes(12);
            const cipher = createCipheriv('aes-256-gcm',key,iv);
            cipher.setAAD(Buffer.from('offer'));
            offer = Buffer.concat([iv,cipher.update(JSON.stringify(value)),cipher.final(),cipher.getAuthTag()]);
        },
        close,
    };
}
