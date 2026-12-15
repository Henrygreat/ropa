import { PrismaClient } from '@prisma/client';

const globalForPrisma = globalThis as unknown as { __rupaPrisma?: PrismaClient };

export const prisma =
  globalForPrisma.__rupaPrisma ??
  new PrismaClient({
    log: process.env.NODE_ENV === 'development' ? ['error', 'warn'] : ['error'],
  });

if (process.env.NODE_ENV !== 'production') {
  globalForPrisma.__rupaPrisma = prisma;
}
