import { goodCrew, threeKeys } from './helpers.ts';
import { hundred } from './hundred.ts';

hundred('worst case with Cloudflare', (c, n) => c.worker === 'critic' ? { problems: ['Still wrong.'] } : goodCrew(c, n), threeKeys);
