// Generate an Ed25519 receipt key pair.
//
// Keep the seed as CRAWLCLICK_RECEIPT_KEY on your server only. Send CrawlClick the public key and
// the key id you choose (1–64 of A–Z a–z 0–9 . _ -). See https://docs.crawlclick.com/partners/receipts/.
import { generateReceiptKey } from '@crawlclick/sdk/partner';

const { seed, publicKey } = generateReceiptKey();
console.log(`public key (send to CrawlClick): ${publicKey}`);
console.error(`seed (CRAWLCLICK_RECEIPT_KEY, keep secret): ${seed}`);
