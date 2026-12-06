import type { BotModule } from '../core/types.js';
import { allgemeinModule } from './allgemein/index.js';
import { kernModule } from './kern/index.js';
import { loggingModule } from './logging/index.js';
import { moderationModule } from './moderation/index.js';
import { schutzModule } from './schutz/index.js';
import { tempvoiceModule } from './tempvoice/index.js';
import { ticketsModule } from './tickets/index.js';
import { teamModule } from './team/index.js';
import { alertsModule } from './alerts/index.js';
import { streamerModule } from './streamer/index.js';
import { levelModule } from './level/index.js';
import { communityModule } from './community/index.js';
import { juliaModule } from './julia/index.js';
import { statistikenModule } from './statistiken/index.js';
import { musikModule } from './musik/index.js';
import { ownerModule } from './owner/index.js';
import { willkommenModule } from './willkommen/index.js';

/** Alle Bot-Module. Neue Module hier eintragen (und im Katalog in @moin/shared). */
export const botModules: BotModule[] = [kernModule, allgemeinModule, loggingModule, moderationModule, schutzModule, willkommenModule, tempvoiceModule, ticketsModule, teamModule, alertsModule, streamerModule, levelModule, communityModule, juliaModule, statistikenModule, musikModule, ownerModule];
