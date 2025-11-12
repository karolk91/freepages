// src/sw.ts
// Chrome MV3 service worker: runs a Smoldot light client and proxies JSON-RPC.

import { start } from 'polkadot-api/smoldot';

// One Smoldot instance for the whole extension.
const smoldot = start();

// chain name -> smoldot chain handle
type ChainHandle = Awaited<ReturnType<typeof smoldot.addChain>>;
const chains = new Map<string, ChainHandle>();

async function loadChainSpec(name: string) {
  const url = chrome.runtime.getURL(`chains/${name}.json`);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Missing chain spec: ${name}`);
  return res.json();
}

async function ensureChain(chainName: string): Promise<ChainHandle> {
  let handle = chains.get(chainName);
  if (!handle) {
    const chainSpec = await loadChainSpec(chainName);
    handle = await smoldot.addChain({ chainSpec });
    chains.set(chainName, handle);
  }
  return handle;
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  (async () => {
    try {
      if (msg?.type === 'rpc') {
        const chain = await ensureChain(msg.chain);

        // Build a JSON-RPC 2.0 request and pass it to smoldot.
        const request = {
          id: msg.id ?? 1,
          jsonrpc: '2.0',
          method: msg.method,
          params: msg.params ?? []
        };

        const raw = await chain.sendJsonRpc(JSON.stringify(request));
        const parsed = JSON.parse(raw);

        if (parsed.error) {
          sendResponse({ ok: false, error: parsed.error });
        } else {
          sendResponse({ ok: true, result: parsed.result });
        }
        return;
      }

      if (msg?.type === 'disconnect') {
        const chain = chains.get(msg.chain);
        if (chain) {
          try { await chain.remove(); } catch { /* ignore */ }
          chains.delete(msg.chain);
        }
        sendResponse({ ok: true });
        return;
      }

      sendResponse({ ok: false, error: 'unknown message' });
    } catch (e: any) {
      sendResponse({ ok: false, error: String(e?.message ?? e) });
    }
  })();

  return true; // keep the channel open for async response
});
