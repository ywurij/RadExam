import isLabAddress from './address.cjs';
import { createServer } from 'node:http';
import { randomBytes, createDecipheriv, createCipheriv } from 'node:crypto';
import { networkInterfaces } from 'node:os';
import { once } from 'node:events';

export const addresses = () => Object.values(networkInterfaces()).flat()
    .map(n => n.address).filter(isLabAddress);

export async function signal(host, origin, ttl = 180000) {
    if (host !== '127.0.0.1' && !addresses().includes(host)) throw Error('Use an supported local IPv4 address');
    if (new URL(origin).origin !== origin || !origin.startsWith('https://')) throw Error('HTTPS origin required');
    const key = randomBytes(32);
    let offer, answer;
    const diagnostics = {tcp:0, http:0, tls:0, external:0, empty:0, partial:0, checks:0, replies:0, rejected:0};
    const server = createServer({requestTimeout:5000,headersTimeout:5000}, async (req, res) => {
        diagnostics.http++;
        parsed.add(req.socket);
        const send = (status, body = '') => {
            if (status >= 400) diagnostics.rejected++;
            res.writeHead(status);
            res.end(body);
        };
        res.setHeader('Cache-Control','no-store');
        if (req.headers.host !== address) return send(403);
        if (req.method === 'GET' && req.url === '/check') {
            diagnostics.checks++;
            res.setHeader('Content-Type','text/plain; charset=utf-8');
            return send(200,'RadExam OK — PCに接続できました。同期画面に戻ってください。');
        }
        const navigation = req.method === 'GET' && /^\/reply\/[\w-]+$/.test(req.url);
        if (!navigation && req.headers.origin !== origin) return send(403);
        res.setHeader('Access-Control-Allow-Origin',origin);
        if (req.method === 'OPTIONS') {
            res.setHeader('Access-Control-Allow-Methods','GET, POST');
            res.setHeader('Access-Control-Allow-Private-Network','true');
            return send(204);
        }
        if (answer || !offer) return send(409);
        if (req.method === 'GET' && req.url === '/offer') return send(200,offer);
        if (!navigation && (req.method !== 'POST' || req.url !== '/answer')) return send(404);
        diagnostics.replies++;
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
            res.setHeader('Content-Type','text/html; charset=utf-8');
            res.setHeader('Content-Security-Policy',"default-src 'none'; script-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'");
            res.setHeader('Referrer-Policy','no-referrer');
            if (navigation) send(200,'<!doctype html><meta name="viewport" content="width=device-width"><title>RadExam</title>接続情報を受信しました。自動で閉じない場合は、このタブを閉じて同期画面に戻ってください。<script>window.close()</script>');
            else send(204);
            server.close();
        } catch { send(400); }
    });
    // Keep counts only. Never record the reply URL, address of the peer or QR secret.
    const parsed = new WeakSet();
    server.on('connection', socket => {
        diagnostics.tcp++;
        if (socket.remoteAddress && socket.remoteAddress !== host) diagnostics.external++;
        socket.once('close', () => {
            if (socket.bytesRead === 0) diagnostics.empty++;
            else if (!parsed.has(socket)) diagnostics.partial++;
        });
        socket.once('data', data => {
            if (data[0] === 0x16 && data[1] === 0x03) diagnostics.tls++;
        });
    });
    server.listen(0,host);
    await once(server,'listening');
    const address = host + ':' + server.address().port;
    const close = () => { server.close(); server.closeAllConnections(); };
    const deadline = Date.now()+ttl;
    const timer = setTimeout(close,ttl);
    server.once('close',()=>clearTimeout(timer));
    return {
        qr: 'radexam-sync:1:' + address + ':' + key.toString('base64url'),
        get status() {
            return {...diagnostics, checkUrl:'http://'+address+'/check', remaining:Math.max(0,Math.ceil((deadline-Date.now())/1000)), listening:server.listening};
        },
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
