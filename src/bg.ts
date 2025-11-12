// src/bg.ts
// Firefox background script: runs a Smoldot light client
import { start } from 'polkadot-api/smoldot';
import { getSmProvider } from 'polkadot-api/sm-provider';
import browser from 'webextension-polyfill';

// One Smoldot instance for the whole extension.
const smoldot = start();

type ChainHandle = Awaited<ReturnType<typeof smoldot.addChain>>;
const chains = new Map<string, ChainHandle>();

async function loadChainSpec(name: string) {
  const url = browser.runtime.getURL(`chains/${name}.json`);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Missing chain spec: ${name}`);
  return res.text();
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

browser.runtime.onMessage.addListener((msg, _sender) => {
  return (async () => {
    try {
      if (msg?.type === 'rpc') {
        const chain = await ensureChain(msg.chain);
        const provider = getSmProvider(chain);

        // Build a JSON-RPC 2.0 request
        const request = {
          id: msg.id ?? 1,
          jsonrpc: '2.0',
          method: msg.method,
          params: msg.params ?? []
        };

        const raw = await provider(JSON.stringify(request));
        const parsed = JSON.parse(raw);

        if (parsed.error) {
          return { ok: false, error: parsed.error };
        } else {
          return { ok: true, result: parsed.result };
        }
      }

      if (msg?.type === 'disconnect') {
        const chain = chains.get(msg.chain);
        if (chain) {
          try { await chain.remove(); } catch { /* ignore */ }
          chains.delete(msg.chain);
        }
        return { ok: true };
      }

      return { ok: false, error: 'unknown message' };
    } catch (e: any) {
      return { ok: false, error: String(e?.message ?? e) };
    }
  })();
});
