#!/usr/bin/env node

// CLI tool to upload HTML pages to Polkadot/Kusama chains using system.remark extrinsic or preimage storage
import { createClient, Binary } from 'polkadot-api';
import { getWsProvider } from 'polkadot-api/ws-provider/node';
import { getPolkadotSigner } from '@polkadot-api/signer';
import { Keyring } from '@polkadot/keyring';
import { cryptoWaitReady, blake2AsHex } from '@polkadot/util-crypto';
import { readFileSync, writeFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { local_node } from '@polkadot-api/descriptors';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

// Parse command-line arguments
function parseArgs() {
  const args = process.argv.slice(2);
  const options = {
    command: args[0] === 'fetch-spec' ? 'fetch-spec' : 'upload',
    wsUrl: null,
    htmlFile: null,
    suri: null,
    chainName: null,
    usePreimage: false,
    help: false
  };

  const startIdx = options.command === 'fetch-spec' ? 1 : 0;

  for (let i = startIdx; i < args.length; i++) {
    const arg = args[i];
    if (arg === '-h' || arg === '--help') {
      options.help = true;
    } else if (arg === '-w' || arg === '--ws-url') {
      options.wsUrl = args[++i];
    } else if (arg === '-f' || arg === '--file') {
      options.htmlFile = args[++i];
    } else if (arg === '-s' || arg === '--suri') {
      options.suri = args[++i];
    } else if (arg === '-n' || arg === '--name') {
      options.chainName = args[++i];
    } else if (arg === '-p' || arg === '--preimage') {
      options.usePreimage = true;
    } else if (!options.htmlFile && options.command === 'upload') {
      options.htmlFile = arg;
    }
  }

  return options;
}

function printUsage() {
  console.log(`
freepages CLI - Upload HTML pages and manage chains

COMMANDS:
  upload                 Upload HTML to chain (default command)
  fetch-spec             Fetch chain spec from a node and save it

UPLOAD USAGE:
  node cli.mjs [OPTIONS] <html-file>

UPLOAD OPTIONS:
  -w, --ws-url <url>     WebSocket URL of the chain (required)
  -f, --file <path>      Path to HTML file to upload (required)
  -s, --suri <suri>      Account URI (seed phrase or private key)
                         Default: //Alice (for testing)
  -p, --preimage         Use preimage storage (persistent, requires deposit)
                         Default: use remark (temporary, in block only)
  -h, --help             Show this help message

UPLOAD EXAMPLES:
  # Upload using system.remark (temporary, accessible via block/extrinsic)
  node cli.mjs -w wss://paseo-rpc.dwellir.com -f index.html

  # Upload using preimage storage (persistent, accessible via hash)
  node cli.mjs -w wss://paseo-rpc.dwellir.com -f index.html --preimage

  # Upload to local node
  node cli.mjs -w ws://localhost:9944 -f index.html

FETCH-SPEC USAGE:
  node cli.mjs fetch-spec -w <ws-url> -n <chain-name>

FETCH-SPEC OPTIONS:
  -w, --ws-url <url>     WebSocket URL of the node (required)
  -n, --name <name>      Name for the chain (required, e.g., "local")
  -h, --help             Show this help message

FETCH-SPEC EXAMPLES:
  # Fetch chain spec from local node
  node cli.mjs fetch-spec -w ws://localhost:9944 -n local

  # This will save the chain spec to chains/local.json
  # Then you can use it in the extension: viewer.html#/local/123/0
`);
}

async function fetchChainSpec(options) {
  if (!options.wsUrl) {
    console.error('Error: WebSocket URL is required');
    console.error('Use -w or --ws-url to specify the node endpoint');
    printUsage();
    process.exit(1);
  }

  if (!options.chainName) {
    console.error('Error: Chain name is required');
    console.error('Use -n or --name to specify the chain name (e.g., "local")');
    printUsage();
    process.exit(1);
  }

  try {
    console.log(`Connecting to ${options.wsUrl}...`);

    // Import WebSocket for Node.js
    const { WebSocket } = await import('ws');
    const ws = new WebSocket(options.wsUrl);

    console.log('Fetching chain spec...');

    const chainSpec = await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        ws.close();
        reject(new Error('Timeout fetching chain spec'));
      }, 30000);

      ws.on('open', () => {
        // Try sync_state_genSyncSpec first (for Substrate nodes with this method)
        ws.send(JSON.stringify({
          id: 1,
          jsonrpc: '2.0',
          method: 'sync_state_genSyncSpec',
          params: [true]
        }));
      });

      let firstTry = true;

      ws.on('message', (data) => {
        try {
          const response = JSON.parse(data.toString());

          if (response.error && firstTry) {
            // If sync_state_genSyncSpec doesn't exist, try system_chain
            firstTry = false;
            console.log('sync_state_genSyncSpec not available, trying alternative methods...');

            // Request multiple RPC calls to build a basic chain spec
            ws.send(JSON.stringify({
              id: 2,
              jsonrpc: '2.0',
              method: 'system_chain',
              params: []
            }));
            return;
          }

          if (response.error) {
            clearTimeout(timeout);
            reject(new Error(`RPC error: ${response.error.message}`));
            ws.close();
            return;
          }

          clearTimeout(timeout);

          if (response.id === 1) {
            // Got sync_state_genSyncSpec result
            resolve(response.result);
            ws.close();
          } else if (response.id === 2) {
            // Got system_chain, now we need more info
            const chainName = response.result;
            console.log(`Chain name: ${chainName}`);
            reject(new Error('This node does not support sync_state_genSyncSpec. Please use a node that supports light client chain specs, or manually create a chain spec file.'));
            ws.close();
          }
        } catch (e) {
          clearTimeout(timeout);
          reject(e);
          ws.close();
        }
      });

      ws.on('error', (error) => {
        clearTimeout(timeout);
        reject(new Error(`WebSocket error: ${error.message}`));
      });
    });

    const outputPath = resolve(__dirname, 'chains', `${options.chainName}.json`);
    writeFileSync(outputPath, JSON.stringify(chainSpec, null, 2));

    console.log(`\n✓ Chain spec saved to: ${outputPath}`);
    console.log(`\nYou can now use this chain in the extension:`);
    console.log(`  viewer.html#/${options.chainName}/<block>/<extrinsic-index>`);

    process.exit(0);
  } catch (error) {
    console.error('\n✗ Error:', error.message);
    if (error.stack) {
      console.error('\nStack trace:', error.stack);
    }
    process.exit(1);
  }
}

async function main() {
  const options = parseArgs();

  if (options.help) {
    printUsage();
    process.exit(0);
  }

  // Handle fetch-spec command
  if (options.command === 'fetch-spec') {
    return fetchChainSpec(options);
  }

  // Upload command (default)
  if (!options.wsUrl) {
    console.error('Error: WebSocket URL is required');
    console.error('Use -w or --ws-url to specify the chain endpoint');
    console.error('Example: -w wss://paseo.rpc.amforc.com');
    printUsage();
    process.exit(1);
  }

  if (!options.htmlFile) {
    console.error('Error: HTML file path is required');
    console.error('Use -f or --file to specify the file to upload');
    printUsage();
    process.exit(1);
  }

  // Default to Alice for testing
  const suri = options.suri || '//Alice';

  try {
    console.log('Reading HTML file...');
    const htmlPath = resolve(process.cwd(), options.htmlFile);
    const htmlContent = readFileSync(htmlPath, 'utf-8');
    const htmlBytes = new TextEncoder().encode(htmlContent);

    console.log(`File size: ${htmlBytes.length} bytes`);

    if (htmlBytes.length > 100_000) {
      console.warn('Warning: File size is large. This may result in high transaction fees.');
    }

    console.log(`Connecting to ${options.wsUrl}...`);
    const provider = getWsProvider(options.wsUrl);
    const client = createClient(provider);

    console.log('Initializing crypto...');
    await cryptoWaitReady();

    console.log('Loading account from SURI...');
    const keyring = new Keyring({ type: 'sr25519' });
    const account = keyring.addFromUri(suri);

    console.log(`Account address: ${account.address}`);

    // Create a PolkadotSigner from the keypair
    const signer = getPolkadotSigner(
      account.publicKey,
      'Sr25519',
      (input) => account.sign(input)
    );

    // Get the typed API with chain descriptors
    const api = client.getTypedApi(local_node);

    let tx;
    let contentHash;

    if (options.usePreimage) {
      console.log('Calculating content hash...');
      contentHash = blake2AsHex(htmlBytes, 256);
      console.log(`Content hash: ${contentHash}`);

      console.log('Creating Preimage.note_preimage extrinsic...');
      tx = api.tx.Preimage.note_preimage({
        bytes: Binary.fromBytes(htmlBytes)
      });
    } else {
      console.log('Creating system.remark_with_event extrinsic...');
      tx = api.tx.System.remark_with_event({
        remark: Binary.fromBytes(htmlBytes)
      });
    }

    console.log('Signing and submitting transaction...');
    console.log('(This may take a few moments...)');

    // Submit and watch the transaction
    let txHash;
    let blockHash;
    let blockNumber;
    let extrinsicIndex;
    let subscription;

    subscription = tx.signSubmitAndWatch(signer, {
      at: 'best'
    }).subscribe({
      next: (event) => {
        console.log(`Status: ${event.type}`);

        if (event.type === 'txBestBlocksState') {
          if (event.found && !txHash) {
            console.log('Transaction found in best block!');
          }
        } else if (event.type === 'finalized') {
          blockHash = event.block.hash;
          blockNumber = event.block.number;
          extrinsicIndex = event.block.index;

          console.log('\n✓ Transaction finalized!');
          console.log(`Block hash: ${blockHash}`);
          console.log(`Block number: ${blockNumber}`);
          console.log(`Extrinsic index: ${extrinsicIndex}`);

          if (options.usePreimage) {
            console.log('\n✓ Your HTML page has been uploaded to preimage storage!');
            console.log(`Content hash: ${contentHash}`);
            console.log(`\nView it at: #/<chain-name>/preimage/${contentHash}`);
            console.log(`  Example: viewer.html#/paseo-asset-hub/preimage/${contentHash}`);
            console.log(`\nNote: The HTML is now stored on-chain and accessible from any block.`);
            console.log(`You paid a deposit for this storage. You can reclaim it later with unnote_preimage.`);
          } else {
            console.log('\nYour HTML page has been uploaded!');
            console.log(`View it at: #/<chain-name>/${blockNumber}/${extrinsicIndex}`);
            console.log(`  where <chain-name> is one of: polkadot, kusama, westend, paseo, or local_node for local dev`);
            console.log(`\nNote: This uses system.remark and is only accessible via this specific block.`);
            console.log(`Consider using --preimage for persistent storage.`);
          }

          subscription.unsubscribe();
          client.destroy();
          process.exit(0);
        }
      },
      error: (err) => {
        console.error('\n✗ Transaction error:', err.message);
        if (subscription) subscription.unsubscribe();
        client.destroy();
        process.exit(1);
      }
    });

  } catch (error) {
    console.error('\n✗ Error:', error.message);
    if (error.stack) {
      console.error('\nStack trace:', error.stack);
    }
    process.exit(1);
  }
}

main();
