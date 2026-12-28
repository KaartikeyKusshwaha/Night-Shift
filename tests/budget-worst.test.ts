import { goodCrew } from './helpers.ts';
import { hundred } from './hundred.ts';

hundred('worst case', (c, n) => c.worker === 'critic' ? { problems: ['Still wrong.'] } : goodCrew(c, n));
