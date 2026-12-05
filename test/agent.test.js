// Offline tests for the Nishi Payout Agent — no keys, no funds, no network.
// Run: npm test
// Live paths (Textile preview / firm quote / onchain payout) are NOT covered
// here: they need the Textile API + a funded wallet. They were verified
// manually on 21 Nov 2026 (preview USDT->cNGN $2 and USDT->wBRL $2 on Celo
// mainnet; BSC testnet cNGN->USDT $0.05) — see ../BUILD_LOG.md.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { recoverTypedDataAddress } from 'viem';
import { toDataSuffix, fromDataSuffix, codeFromRepo } from '@celo/attribution-tags';
import {
  ATTRIBUTION_CODE, REPO_SLUG, CHAINS, CELO_TOKENS, BSC_TESTNET_TOKENS,
} from '../src/config.js';
import { signTakerControl } from '../src/textile.js';

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const isAddress = (a) => /^0x[0-9a-fA-F]{40}$/.test(a);

test('config: chains have the right ids and reactor addresses', () => {
  assert.equal(CHAINS.celo.id, 42220);
  assert.equal(CHAINS.celoSepolia.id, 11142220);
  assert.equal(CHAINS.bscTestnet.id, 97);
  assert.ok(isAddress(CHAINS.celo.reactor));
  assert.ok(isAddress(CHAINS.celo.erc8004Identity));
  assert.ok(isAddress(CHAINS.celoSepolia.erc8004Identity));
});

test('config: every token address is a valid address with sane decimals', () => {
  for (const [symbol, t] of Object.entries({ ...CELO_TOKENS, ...BSC_TESTNET_TOKENS })) {
    assert.ok(isAddress(t.address), `${symbol} address ${t.address}`);
    assert.ok(Number.isInteger(t.decimals) && t.decimals >= 0 && t.decimals <= 18, symbol);
  }
  assert.equal(CELO_TOKENS.USDT.decimals, 6);
  assert.equal(CELO_TOKENS.wBRL.decimals, 18);
});

test('config: attribution code is the site-issued one from Loops registration', () => {
  // Site-issued 21 Nov 2026 — NOT the slug-derived guess celo_82005376ffb1.
  assert.equal(ATTRIBUTION_CODE, 'celo_1c8609d4e9a0');
  // codeFromRepo derives a *different* code for the same slug; that is why
  // the site-issued code is pinned here instead of derived at runtime.
  assert.match(codeFromRepo(REPO_SLUG), /^celo_/);
});

test('attribution: the payout tag round-trips through encode/decode', () => {
  const suffix = toDataSuffix(ATTRIBUTION_CODE);
  assert.match(suffix, /^0x[0-9a-f]+$/);
  const decoded = fromDataSuffix(suffix);
  assert.ok(decoded, 'suffix should decode');
  assert.ok(decoded.codes.includes(ATTRIBUTION_CODE), `decoded ${decoded.codes}`);
});

test('payment flow: TakerControl EIP-712 proof recovers to the taker wallet', async () => {
  const account = privateKeyToAccount(generatePrivateKey());
  const { nonce, issuedAt, signature } = await signTakerControl(account, 42220);
  const recovered = await recoverTypedDataAddress({
    domain: { name: 'Textile Taker Control', version: '1', chainId: 42220 },
    types: {
      TakerControl: [
        { name: 'taker', type: 'address' },
        { name: 'chainId', type: 'uint256' },
        { name: 'nonce', type: 'bytes32' },
        { name: 'issuedAt', type: 'uint256' },
      ],
    },
    primaryType: 'TakerControl',
    message: {
      taker: account.address,
      chainId: 42220n,
      nonce,
      issuedAt: BigInt(issuedAt),
    },
    signature,
  });
  assert.equal(recovered.toLowerCase(), account.address.toLowerCase());
});

function runCli(args, env = {}) {
  return spawnSync(process.execPath, [join(REPO_ROOT, 'src/cli.js'), ...args], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
    // A throwaway key on purpose: the CLI loads ../.env (the real agent key)
    // only when TAKER_PRIVATE_KEY is unset, so setting it here keeps the
    // real key out of these tests entirely.
    env: { ...process.env, TAKER_PRIVATE_KEY: generatePrivateKey(), ...env },
  });
}

test('agent flow (CLI): no command prints usage and exits 1', () => {
  const r = runCli([]);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /Usage:/);
});

test('agent flow (CLI): genkey prints a fresh wallet address', () => {
  const r = runCli(['genkey']);
  assert.equal(r.status, 0);
  assert.match(r.stdout, /Agent wallet address: 0x[0-9a-fA-F]{40}/);
});

test('agent flow (CLI): payout without --to fails before any network call', () => {
  const r = runCli(['payout', '--currency', 'wBRL', '--amount', '5']);
  assert.notEqual(r.status, 0);
  assert.match(r.stderr + r.stdout, /--to <freelancer wallet> is required/);
});
