/**
 * Read the JSON responses a page loads instead of parsing its HTML (Maxun Cloud).
 */
import 'dotenv/config';
import { Maxun } from 'maxun-sdk';

const maxun = new Maxun(); // reads MAXUN_API_KEY

async function main() {
  const robot = await maxun.scrape('Quotes API', 'https://quotes.toscrape.com/scroll', {
    formats: ['network'],
    // pageOptions: { networkUrls: ['*/api/quotes*'] }, // only these; found automatically otherwise
  });
  const result = await robot.run();

  for (const { url, status, body } of result.network) {
    console.log(status, url);
    console.log(`${JSON.parse(body).quotes.length} quotes`);
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
