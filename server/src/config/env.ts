import { z } from 'zod';

const schema = z.object({
  MONGO_URI: z.string().min(1),
  MONGO_DB: z.string().default('embers'),
  REDIS_URL: z.string().min(1),
  JWT_SECRET: z.string().min(16),
  INSTANCE_ID: z.string().default('game-1'),
  PORT: z.coerce.number().default(3000),
  ADMIN_PSEUDO: z.string().default('admin'),
  ADMIN_PASSWORD: z.string().optional(),
  LOG_LEVEL: z.string().default('info'),
});

export const env = schema.parse(process.env);
