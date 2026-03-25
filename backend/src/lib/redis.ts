import { Redis } from "ioredis";
import { env } from "../config/env";

const redisSingleton = new Redis(env.REDIS_URL, {
  maxRetriesPerRequest: null,
  enableReadyCheck: false,
});

export const redis = redisSingleton;
