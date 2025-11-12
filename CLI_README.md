# FreePages CLI Tool

A simple command-line tool to upload static HTML pages to Polkadot/Kusama chains using the `system.remark_with_event` extrinsic.

## Installation

Make sure you have the dependencies installed:

```bash
npm install
```

## Usage

### Basic Syntax

```bash
node cli.mjs -w <websocket-url> -f <html-file> [-s <account-suri>]
```

Or using the npm script:

```bash
npm run upload -- -w <websocket-url> -f <html-file> [-s <account-suri>]
```

### Options

- `-w, --ws-url <url>` - **Required**. WebSocket URL of the chain endpoint
- `-f, --file <path>` - **Required**. Path to the HTML file to upload
- `-s, --suri <suri>` - Optional. Account URI (seed phrase or private key). Default: `//Alice` (for testing)
- `-h, --help` - Show help message

### Examples

#### 1. Upload using the default Alice test account

```bash
node cli.mjs -w wss://paseo.rpc.amforc.com -f example.html
```

#### 2. Upload using a different test account

```bash
node cli.mjs -w wss://paseo.rpc.amforc.com -f example.html -s //Bob
```

#### 3. Upload using a seed phrase

```bash
node cli.mjs -w wss://paseo.rpc.amforc.com -f example.html -s "your twelve word seed phrase here"
```

#### 4. Upload to a different chain

```bash
# Westend testnet
node cli.mjs -w wss://westend-rpc.polkadot.io -f example.html

# Kusama
node cli.mjs -w wss://kusama-rpc.polkadot.io -f example.html
```

## Supported Chains

The CLI tool works with any Substrate-based chain that supports the `system.remark_with_event` extrinsic. Common chains include:

- **Polkadot**: `wss://rpc.polkadot.io`
- **Kusama**: `wss://kusama-rpc.polkadot.io`
- **Westend** (testnet): `wss://westend-rpc.polkadot.io`
- **Paseo** (testnet): `wss://paseo.rpc.amforc.com`

## How It Works

1. **Reads** your HTML file from disk
2. **Encodes** the HTML content as bytes
3. **Connects** to the specified chain via WebSocket
4. **Creates** a `system.remark_with_event` extrinsic with the HTML bytes
5. **Signs** the extrinsic using your account
6. **Submits** the transaction to the chain
7. **Waits** for finalization and reports the block number and extrinsic index

## Output

After successful upload, you'll receive:

```
✓ Transaction finalized!
Block hash: 0x...
Block number: 12345
Extrinsic index: 2

Your HTML page has been uploaded!
View it at: #/<chain-name>/12345/2
  where <chain-name> is one of: polkadot, kusama, westend, paseo
```

You can then view your page using the browser extension with the format:

**For public chains:**
```
#/<chain-name>/<block-number>/<extrinsic-index>
```

**For local nodes:**
```
#/<ws-url>/<block-number>/<extrinsic-index>
```
Example: `#/ws://localhost:8000/123/2`

## Important Notes

### Account Security

- **NEVER** use real accounts with funds for testing
- The default `//Alice` and `//Bob` accounts are for development/testing only
- When using a seed phrase with the `-s` option, make sure you're on a test network
- Consider using a dedicated account for uploading pages

### Transaction Fees

- Each upload costs transaction fees (varies by chain and HTML size)
- Larger files will cost more to upload
- The CLI will warn you if your file is larger than 100KB

### File Size Limits

- Most chains have a maximum extrinsic size limit (usually a few MB)
- Keep your HTML reasonably sized (under 100KB recommended)
- Consider minifying your HTML, CSS, and JavaScript before uploading

### Permanence

- Once uploaded, your HTML is **permanently** stored on the blockchain
- It **cannot** be edited or deleted
- Make sure your content is final before uploading

## Troubleshooting

### "WebSocket connection failed"
- Check that the WebSocket URL is correct and accessible
- Try a different RPC endpoint for the same chain

### "Insufficient balance"
- Make sure your account has enough tokens to pay transaction fees
- On testnets, use a faucet to get free test tokens

### "Transaction failed"
- Check that the chain supports `system.remark_with_event`
- Verify your account has sufficient balance
- Try reducing the HTML file size

### "File not found"
- Check that the HTML file path is correct
- Use relative or absolute paths
- Make sure you have read permissions for the file

## Example HTML

An example HTML file (`example.html`) is included in the repository. Try uploading it:

```bash
node cli.mjs -w wss://paseo.rpc.amforc.com -f example.html
```

## License

MIT
