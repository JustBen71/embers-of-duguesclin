import pino from 'pino';
import { env } from './config/env';

export const log = pino({ level: env.LOG_LEVEL, base: { instance: env.INSTANCE_ID } });
