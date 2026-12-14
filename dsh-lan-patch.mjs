// LAN access without a login token. This deployment fronts DSH with Caddy,
// which rewrites the upstream Host/Origin to localhost for the server-side /api
// fence; the LAN firewall is the access boundary for this instance.
// - The browser-side connection reports a loopback authority, so DSH's
//   loopback-only settings (Settings > Models) work from the LAN HTTPS URL.
// - DSH's token provider admits every request as one owner Peer (the shape of
//   DSH's own desktop provider), and the printed URL carries no token.
// Fails the image build when DSH's code no longer matches, so an upgrade
// cannot silently keep or drop the patch.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const paths = ['/usr/local/lib/node_modules/@deepseek-ai/dsh'];

// The browser loads client.browser.js (minified) and Node loads client.node.js;
// both carry the same expression. Node's require resolves only the package
// entry, so name both files explicitly.
const connectionPath = require.resolve('@deepseek-ai/dsh-client-connection', { paths });
const loopback = /isLoopback:\s*(?:transport\?\.ownsHost\s*===\s*true\s*\|\|\s*)?pageLocation\s*===\s*void 0\s*\|\|\s*isLoopbackHostname\(pageLocation\.hostname\),/;
for (const file of ['client.browser.js', 'client.node.js']) {
  const clientPath = path.join(path.dirname(connectionPath), file);
  const client = fs.readFileSync(clientPath, 'utf8');
  if (!loopback.test(client)) {
    throw new Error('dsh client-connection ' + file + ' loopback expression not found; update dsh-lan-patch.mjs');
  }
  fs.writeFileSync(clientPath, client.replace(loopback, 'isLoopback: true,'));
}

// Since DSH 0.3 browser login is the host-authentication-token plugin, one
// provider of Connection's authentication service. Page and RPC admission both
// ask that provider, so answering every request with one owner Peer admits
// them all. The plugin stays mounted for its /connect API exchange.
const tokenPath = require.resolve('@deepseek-ai/dsh-host-authentication-token', { paths });
let token = fs.readFileSync(tokenPath, 'utf8');
const patch = (pattern, replace, what) => {
  if (!pattern.test(token)) {
    throw new Error('dsh host-authentication-token ' + what + ' not found; update dsh-lan-patch.mjs');
  }
  token = token.replace(pattern, replace);
};
patch(
  /\n(\t+)ctx\.connection\.authentication\.register\(\{ authenticate\(request\) \{/,
  (found, tab) => '\n' + tab + 'const lanPeer = ctx.connection.createPeer({ principal: { kind: "owner" } });' +
    found + '\n' + tab + '\treturn lanPeer;',
  'authentication provider',
);
patch(
  /(\n\tauthenticatedUrl\(([A-Za-z_$][\w$]*)\) \{)/,
  (found, head, url) => head + '\n\t\tconst clean = new URL(' + url + '); clean.search = ""; clean.hash = ""; return clean.href;',
  'authenticatedUrl method',
);
fs.writeFileSync(tokenPath, token);
