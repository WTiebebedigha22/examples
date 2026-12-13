// Start the partner-chat example from environment variables.
//
//   CRAWLCLICK_DECISION_URL     the decision service base URL CrawlClick issues with your key
//   CRAWLCLICK_PARTNER_KEY      your ccp_… key (scopes decide, receipts)
//   CRAWLCLICK_RECEIPT_KEY      your Ed25519 seed, 32 bytes, unpadded base64url (npm run keygen)
//   CRAWLCLICK_RECEIPT_KEY_ID   the key id you registered the public key under
//   CRAWLCLICK_CONVERSION_KEY   optional: your cck_… key, enables POST /crawlclick/conversion
//
// All of these are server secrets. None of them is ever sent to a browser or a mobile app.
import { PartnerClient, jsonlServeLog } from '@crawlclick/sdk/partner';
import { ConversionsClient } from '@crawlclick/sdk/conversions';
import { createApp } from './app.mjs';

const partner = PartnerClient.fromEnv({ onServeLog: jsonlServeLog('crawlclick-serves.jsonl') });
const conversions = process.env.CRAWLCLICK_CONVERSION_KEY ? ConversionsClient.fromEnv() : undefined;

const port = Number(process.env.PORT ?? 8787);
createApp({ partner, conversions }).listen(port, () => {
  console.log(`partner-chat on http://localhost:${port}/ (POST /answer, /crawlclick/*)`);
});
