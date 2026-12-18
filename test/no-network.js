import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import { syncBuiltinESMExports } from 'node:module';
process.env.NODE_ENV = 'test';
for (const name of Object.keys(process.env)) if (/^(ALPACA_|APCA_)/.test(name)) delete process.env[name];
const fetchOriginal = globalThis.fetch;
function local(host) { return ['localhost', '127.0.0.1', '::1', '[::1]'].includes(host); }
globalThis.fetch = (input, options) => {
  const url = new URL(typeof input === 'string' ? input : input.url ?? input);
  if (!local(url.hostname)) throw new Error('External network is disabled in automated tests');
  return fetchOriginal(input, { ...options, redirect: 'error' });
};
for (const module of [http, https]) {
  const request = module.request;
  module.request = function (input, ...args) {
    const host = typeof input === 'string' || input instanceof URL ? new URL(input).hostname : input.hostname ?? input.host ?? 'localhost';
    if (!local(host)) throw new Error('External HTTP is disabled in automated tests');
    return request.call(this, input, ...args);
  };
  module.get = function (...args) { const req = module.request(...args); req.end(); return req; };
}
const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
  const opts = Array.isArray(args[0]) ? args[0] : args;
  const first = opts[0];
  const host = typeof first === 'object' ? first.host : typeof opts[1] === 'string' ? opts[1] : 'localhost';
  if (host && !local(host)) throw new Error('External sockets are disabled in automated tests');
  return connect.apply(this, args);
};
syncBuiltinESMExports();
