// Start the advertiser landing example.
//
//   CRAWLCLICK_CONVERSION_KEY   your cck_… key from the CrawlClick console. Server-side only.
//
// Without the key the page still runs and logs the conversions it would have reported.
import { ConversionsClient } from '@crawlclick/sdk/conversions';
import { createApp } from './app.mjs';

const conversions = process.env.CRAWLCLICK_CONVERSION_KEY ? ConversionsClient.fromEnv() : undefined;
const port = Number(process.env.PORT ?? 8788);
createApp({ conversions }).listen(port, () => {
  console.log(`advertiser landing on http://localhost:${port}/crm?cc_click=3f9a0c4e1b7d42a8966e05c3d1f8ab27`);
});
