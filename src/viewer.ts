// src/viewer.ts
import { createClient } from 'polkadot-api';
import { start } from 'polkadot-api/smoldot';
import { getSmProvider } from 'polkadot-api/sm-provider';

import { chainSpec as polkadot } from 'polkadot-api/chains/polkadot';
import { chainSpec as paseo }    from 'polkadot-api/chains/paseo';
import { chainSpec as westend2 } from 'polkadot-api/chains/westend2';
import { chainSpec as westend_asset_hub } from 'polkadot-api/chains/westend2_asset_hub';
import { chainSpec as paseo_asset_hub } from 'polkadot-api/chains/paseo_asset_hub';
import { xxhashAsHex } from '@polkadot/util-crypto';

// Custom WebSocket provider for browser that supports ws://
function getCustomWsProvider(wsUrl: string) {
  return (onMessage: (message: string) => void) => {
    console.log(`[WS] Creating WebSocket connection to: ${wsUrl}`);
    const ws = new WebSocket(wsUrl);
    const messageQueue: string[] = [];
    let isConnected = false;

    ws.onopen = () => {
      console.log(`[WS] Connected to ${wsUrl}`);
      isConnected = true;
      // Send queued messages
      while (messageQueue.length > 0) {
        const msg = messageQueue.shift();
        if (msg) {
          console.log(`[WS] Sending queued message:`, msg.substring(0, 100));
          ws.send(msg);
        }
      }
    };

    ws.onmessage = (event) => {
      console.log(`[WS] Received message:`, event.data.substring(0, 100));
      onMessage(event.data);
    };

    ws.onerror = (error) => {
      console.error(`[WS] Error on ${wsUrl}:`, error);
      console.error(`[WS] WebSocket readyState:`, ws.readyState);
    };

    ws.onclose = (event) => {
      console.log(`[WS] Closed. Code: ${event.code}, Reason: ${event.reason}, Clean: ${event.wasClean}`);
      isConnected = false;
    };

    // Return the interface polkadot-api expects: { send, disconnect }
    return {
      send(message: string) {
        if (isConnected && ws.readyState === WebSocket.OPEN) {
          console.log(`[WS] Sending message:`, message.substring(0, 100));
          ws.send(message);
        } else {
          console.log(`[WS] Queueing message (not connected yet):`, message.substring(0, 100));
          messageQueue.push(message);
        }
      },
      disconnect() {
        console.log(`[WS] Disconnecting from ${wsUrl}`);
        isConnected = false;
        ws.close();
      }
    };
  };
}

const status = document.getElementById('status')!;
const frame  = document.getElementById('frame') as HTMLIFrameElement;
const setStatus = (t: string) => (status.textContent = t);

function parseRoute() {
  let hash = location.hash.replace(/^#\/?/, '');

  // Decode URL-encoded hash (from protocol handler)
  try {
    hash = decodeURIComponent(hash);
  } catch (e) {
    // If decoding fails, use as-is
  }

  // Remove web+polkadot:// prefix if present (from protocol handler)
  hash = hash.replace(/^web\+polkadot:\/\//, '');

  // Fix missing slash from protocol handler (ws//host -> ws://host or ws/host -> ws://host)
  hash = hash.replace(/^(wss?)\/+/, '$1://');

  console.log('Parsed hash:', hash);

  // Check for WebSocket URL format: #/ws://localhost:8000/block/index or ws://localhost:8000/block/index
  // or preimage format: #/ws://localhost:8000/preimage/hash
  const wsMatch = hash.match(/^(wss?:\/\/[^/]+(?::\d+)?)\/(.+)$/);
  console.log('WebSocket match:', wsMatch);

  if (wsMatch) {
    const [, wsUrl, rest] = wsMatch;
    const parts = rest.split('/');

    // Check if it's a preimage request
    if (parts[0] === 'preimage' && parts[1]) {
      return {
        wsUrl,
        preimageHash: parts[1],
        usePreimage: true,
        useWebSocket: true
      };
    }

    // Otherwise it's block/extrinsic format
    if (parts.length >= 2) {
      return {
        wsUrl,
        block: parts[0],
        extrinsicIndex: Number(parts[1]),
        useWebSocket: true
      };
    }
  }

  // Standard format: #/chain/block/index or #/chain/preimage/hash
  const parts = hash.split('/').filter(Boolean);
  if (parts.length < 2) {
    throw new Error(`Route must be #/<chain>/<block>/<index>, #/<chain>/preimage/<hash>, or #/<ws-url>/<block>/<index>. Got hash: "${hash}"`);
  }

  const [chain, secondPart, thirdPart] = parts;

  // Check if this is a preimage request
  if (secondPart === 'preimage' && thirdPart) {
    return {
      chain,
      preimageHash: thirdPart,
      usePreimage: true,
      useWebSocket: false
    };
  }

  // Standard block/extrinsic format
  if (parts.length < 3) {
    throw new Error(`Route must be #/<chain>/<block>/<index>, #/<chain>/preimage/<hash>, or #/<ws-url>/<block>/<index>. Got hash: "${hash}"`);
  }

  return {
    chain,
    block: secondPart,
    extrinsicIndex: Number(thirdPart),
    useWebSocket: false
  };
}

async function loadChainSpec(name: string): Promise<string> {
  const url = chrome.runtime.getURL(`chains/${name}.json`);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Missing chain spec: ${name}`);
  return res.text();
}

async function getChainSpec(name: string): Promise<string> {
  switch (name.toLowerCase()) {
    case 'polkadot': return polkadot;
    case 'paseo':    return paseo;
    case 'westend-asset-hub':
    case 'westend_asset_hub':
    case 'asset-hub-westend':
      return westend_asset_hub;
    case 'paseo-asset-hub':
    case 'paseo_asset_hub':
    case 'asset-hub-paseo':
      return paseo_asset_hub;
    default:
      // Try to load from chains/ directory
      try {
        return await loadChainSpec(name);
      } catch (e) {
        throw new Error(`Unknown chain "${name}". Use: polkadot | paseo | westend-asset-hub | paseo-asset-hub or add chain spec to chains/${name}.json`);
      }
  }
}

async function loadRemarkHtml() {
  const route = parseRoute();

  let client;
  let displayName: string;
  let html: string;

  if (route.useWebSocket) {
    // WebSocket connection to local node (e.g., Chopsticks)
    const { wsUrl } = route as { wsUrl: string };
    console.log(`[DEBUG] Parsed wsUrl from route:`, wsUrl);
    setStatus(`Connecting to ${wsUrl}…`);
    const provider = getCustomWsProvider(wsUrl);
    client = createClient(provider);
    displayName = wsUrl;

    console.log('Client created for WebSocket:', wsUrl);
    // No need to wait for finalized block - Chopsticks doesn't auto-produce blocks
    // We'll just use the client to fetch the specific block by number/hash
  } else {
    // Smoldot light client
    const { chain } = route as { chain: string };
    setStatus(`Starting Smoldot for ${chain}…`);
    const smoldot = start();
    const chainSpec = await getChainSpec(chain);

    // Check if this is a parachain that needs a relay chain
    const chainLower = chain.toLowerCase();
    let chainHdl;

    if (chainLower.includes('asset-hub') || chainLower.includes('asset_hub')) {
      // Determine which relay chain to use
      let relayChainSpec: string;
      if (chainLower.includes('westend')) {
        setStatus(`Starting Westend relay chain…`);
        relayChainSpec = westend2;
      } else if (chainLower.includes('paseo')) {
        setStatus(`Starting Paseo relay chain…`);
        relayChainSpec = paseo;
      } else {
        throw new Error(`Unknown relay chain for ${chain}`);
      }

      // First add the relay chain
      const relayChainHdl = await smoldot.addChain({ chainSpec: relayChainSpec });

      // Then add the parachain with the relay chain as potentialRelayChains
      setStatus(`Adding ${chain} parachain…`);
      chainHdl = await smoldot.addChain({
        chainSpec,
        potentialRelayChains: [relayChainHdl]
      });
    } else {
      // Regular chain (not a parachain)
      chainHdl = await smoldot.addChain({ chainSpec });
    }

    const provider = getSmProvider(chainHdl);
    client = createClient(provider);
    displayName = chain;
  }

  // Handle preimage requests
  if (route.usePreimage) {
    const { preimageHash } = route as { preimageHash: string };
    setStatus(`Fetching preimage ${preimageHash}...`);
    console.log(`Fetching preimage from storage: ${preimageHash}`);

    try {
      // Import Binary for handling binary data
      const { Binary } = await import('polkadot-api');

      // Get the typed API to access Preimage storage properly
      const { local_node } = await import('@polkadot-api/descriptors');
      const typedApi = client.getTypedApi(local_node);

      setStatus(`Querying preimage status...`);

      // Convert hex hash string to Binary<32>
      const hashHex = preimageHash.replace(/^0x/, '');
      const hashBytes = new Uint8Array(hashHex.match(/.{1,2}/g)!.map(b => parseInt(b, 16)));
      const hashBinary = Binary.fromBytes(hashBytes);

      console.log('Querying with hash:', preimageHash);
      console.log('Hash as Binary:', hashBinary);

      // Try RequestStatusFor first (newer version)
      let statusResult = await typedApi.query.Preimage.RequestStatusFor.getValue(hashBinary);
      console.log('RequestStatusFor result:', statusResult);

      // If not found, try StatusFor (older version)
      if (!statusResult) {
        console.log('Not in RequestStatusFor, trying StatusFor...');
        statusResult = await typedApi.query.Preimage.StatusFor.getValue(hashBinary);
        console.log('StatusFor result:', statusResult);
      }

      if (!statusResult) {
        throw new Error(`Preimage ${preimageHash} not found in storage`);
      }

      // The status should contain the length
      // StatusFor returns an Option<RequestStatus> or Option<PreimageStatus>
      console.log('Status result type:', typeof statusResult);
      console.log('Status result keys:', statusResult ? Object.keys(statusResult) : 'null');

      // Try to safely stringify, avoiding circular references
      try {
        console.log('Status result:', JSON.stringify(statusResult, null, 2));
      } catch (e) {
        console.log('Status result (could not stringify):', statusResult);
      }

      // Get the preimage data using PreimageFor
      // PreimageFor takes (hash, length) as parameters
      // We need to extract the length from the status
      let length: number;

      // Handle different status structures
      if (typeof statusResult === 'object' && statusResult !== null) {
        console.log('Checking status structure...');

        // The typed API returns objects with { type: "VariantName", value: ... }
        if ('type' in statusResult && 'value' in statusResult) {
          const status = statusResult as any;
          console.log('Found typed variant:', status.type);

          if (status.type === 'Unrequested' || status.type === 'Available') {
            const statusValue = status.value;
            console.log('Status value:', statusValue);

            if (typeof statusValue === 'object' && statusValue !== null && 'len' in statusValue) {
              length = statusValue.len as number;
              console.log('Extracted length from status.value.len:', length);
            } else {
              throw new Error(`${status.type} variant value does not have len field`);
            }
          } else {
            throw new Error('Unknown status type: ' + status.type);
          }
        } else if ('len' in statusResult) {
          console.log('Found len directly in statusResult');
          length = statusResult.len as number;
        } else if ('Unrequested' in statusResult) {
          console.log('Found Unrequested variant (old structure)');
          const unrequested = (statusResult as any).Unrequested;

          if (typeof unrequested === 'object' && unrequested !== null && 'len' in unrequested) {
            length = unrequested.len;
          } else {
            throw new Error('Unrequested variant does not have len field');
          }
        } else if ('Available' in statusResult) {
          console.log('Found Available variant (old structure)');
          const available = (statusResult as any).Available;

          if (typeof available === 'object' && available !== null && 'len' in available) {
            length = available.len;
          } else {
            throw new Error('Available variant does not have len field');
          }
        } else {
          console.error('Unknown status structure. Keys:', Object.keys(statusResult));
          throw new Error('Could not extract length from status. Keys: ' + Object.keys(statusResult).join(', '));
        }
      } else {
        throw new Error('Unexpected status format: ' + typeof statusResult);
      }

      console.log(`Decoded preimage length: ${length} bytes`);

      setStatus(`Fetching preimage data (${length} bytes)...`);

      // Query PreimageFor with (hash, length) as a tuple
      // PreimageFor storage takes a tuple (H256, u32) as the key
      console.log('Querying PreimageFor with hash:', hashBinary, 'and length:', length);

      const preimageData = await typedApi.query.Preimage.PreimageFor.getValue([hashBinary, length]);
      console.log('PreimageFor result type:', typeof preimageData);
      console.log('PreimageFor result:', preimageData);

      if (!preimageData) {
        throw new Error(`Preimage data not found for hash ${preimageHash} with length ${length}`);
      }

      // PreimageFor returns Option<BoundedVec<u8>> which is a Binary type
      // The Binary class has methods to convert to bytes
      let htmlBytes: Uint8Array;

      console.log('Preimage data type:', typeof preimageData);
      console.log('Preimage data constructor:', preimageData?.constructor?.name);
      console.log('Is Binary instance:', preimageData instanceof Binary);

      // Handle Binary type from polkadot-api
      if (preimageData instanceof Binary) {
        // Binary.fromBytes() creates a Binary, but we need the reverse
        // Try accessing internal buffer or converting to hex then to bytes
        const hexString = preimageData.asHex();
        console.log('Binary as hex (first 100 chars):', hexString.substring(0, 100));

        // Convert hex string to bytes
        const hex = hexString.replace(/^0x/, '');
        htmlBytes = new Uint8Array(hex.match(/.{1,2}/g)!.map(byte => parseInt(byte, 16)));
      } else if (preimageData instanceof Uint8Array) {
        htmlBytes = preimageData;
      } else if (Array.isArray(preimageData)) {
        htmlBytes = new Uint8Array(preimageData);
      } else if (typeof preimageData === 'object' && preimageData !== null) {
        // Try to iterate if it's iterable
        if (Symbol.iterator in preimageData) {
          htmlBytes = new Uint8Array([...preimageData as any]);
        } else {
          throw new Error('Unexpected preimage data format - not iterable or Binary');
        }
      } else {
        throw new Error('Unexpected preimage data format: ' + typeof preimageData);
      }

      html = new TextDecoder().decode(htmlBytes);
      console.log(`Preimage decoded successfully: ${htmlBytes.length} bytes`);

      // Render and we're done
      const doc = frame.contentDocument!;
      doc.open(); doc.write(html); doc.close();

      const app = document.getElementById('app')!;
      app.classList.add('fullscreen');

      setStatus(`Rendered ${displayName} preimage ${preimageHash}`);
      return;
    } catch (e: any) {
      console.error('Preimage fetch error:', e);
      throw new Error(`Failed to fetch preimage: ${e.message}`);
    }
  }

  // Standard block/extrinsic handling
  const { block, extrinsicIndex } = route as { block: string; extrinsicIndex: number };

  console.log('About to resolve block');

  // First, let's check the current finalized block to see where the chain is
  try {
    const finalizedHash = await client._request('chain_getFinalizedHead', []);
    const finalizedBlock = await client._request('chain_getHeader', [finalizedHash]);
    console.log(`Current finalized block: #${parseInt(finalizedBlock.number, 16)} (${finalizedHash})`);
  } catch (e) {
    console.log('Could not get finalized head:', e);
  }

  setStatus(`Connected to ${displayName}. Resolving block ${block}...`);

  // Get block hash from block number if needed
  let blockHash = block;
  if (!block.startsWith('0x') && /^\d+$/.test(block)) {
    // Retry logic for light clients that need time to sync
    const maxRetries = 60;
    const retryDelay = 3000; // 3 seconds (total: 3 minutes)
    let result = null;

    for (let attempt = 1; attempt <= maxRetries; attempt++) {
      try {
        result = await client._request('chain_getBlockHash', [parseInt(block)]);
        if (result && result !== null) {
          blockHash = result;
          console.log(`✓ Resolved block ${block} to hash ${blockHash} (attempt ${attempt})`);
          break;
        } else {
          console.log(`Attempt ${attempt}: chain_getBlockHash returned null for block ${block}`);
        }
      } catch (e: any) {
        console.log(`Attempt ${attempt}/${maxRetries} error:`, e.message);
      }

      if (attempt < maxRetries) {
        setStatus(`Syncing to block ${block}... (${attempt}/${maxRetries}, ${Math.round(attempt * retryDelay / 1000)}s elapsed)`);
        await new Promise(resolve => setTimeout(resolve, retryDelay));
      }
    }

    if (!result || result === null) {
      throw new Error(`Block ${block} not available after ${maxRetries} attempts (${maxRetries * retryDelay / 1000}s). The block may not exist on this chain, or the light client cannot access it.`);
    }
  }

  setStatus(`Fetching block ${blockHash}…`);

  // Get the raw block data with SCALE-encoded extrinsics
  const blockData = await client._request('chain_getBlock', [blockHash]);
  const extrinsicsHex = blockData.block.extrinsics;

  if (extrinsicIndex < 0 || extrinsicIndex >= extrinsicsHex.length) {
    throw new Error(`Extrinsic index out of range (0..${extrinsicsHex.length - 1})`);
  }

  console.log(`Fetching extrinsic ${extrinsicIndex} (hex):`, extrinsicsHex[extrinsicIndex].substring(0, 100));

  // The extrinsic is SCALE-encoded hex. For system.remark_with_event, we need to decode it.
  // Since we're just looking for the remark data, let's parse the hex directly
  const extrinsicHex = extrinsicsHex[extrinsicIndex];

  // SCALE decoding is complex, but for a simple remark, we can extract the data
  // The remark data is at the end of the extrinsic
  // Format: [version+signature info][pallet_index][call_index][remark_bytes]
  // For system.remark_with_event: pallet=0, call=varies (usually 7 or 8)

  // Convert hex to bytes
  const extrinsicBytes = new Uint8Array(extrinsicHex.match(/.{1,2}/g)!.map((byte: string) => parseInt(byte, 16)));

  // Find the remark payload - it's the last SCALE-encoded bytes array
  // SCALE compact encoding: if length < 64, it's length*4
  // We'll search for a reasonable-looking HTML payload
  let remarkBytes: Uint8Array | null = null;

  // Try to find HTML markers in the raw bytes
  const htmlStart = new TextDecoder().decode(extrinsicBytes);
  const htmlMatch = htmlStart.match(/<(!DOCTYPE|html|HTML)/);

  if (htmlMatch && htmlMatch.index !== undefined) {
    // Found HTML, extract from that point to the end
    remarkBytes = extrinsicBytes.slice(htmlMatch.index);
  } else {
    throw new Error('Could not find HTML content in extrinsic');
  }

  const bytes =
    remarkBytes instanceof Uint8Array ? remarkBytes :
    Array.isArray(remarkBytes)        ? new Uint8Array(remarkBytes) :
                                        new TextEncoder().encode(String(remarkBytes));

  html = new TextDecoder().decode(bytes);

  const doc = frame.contentDocument!;
  doc.open(); doc.write(html); doc.close();

  // Switch to fullscreen mode
  const app = document.getElementById('app')!;
  app.classList.add('fullscreen');

  setStatus(`Rendered ${displayName} @ ${blockHash} #${extrinsicIndex}`);
}

addEventListener('hashchange', () => {
  loadRemarkHtml().catch(e => setStatus(`Error: ${e?.message ?? e}`));
});
loadRemarkHtml().catch(e => setStatus(`Error: ${e?.message ?? e}`));
