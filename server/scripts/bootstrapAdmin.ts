import 'dotenv/config';
import bcrypt from 'bcryptjs';
import { prisma } from '../prisma.js';

async function main() {
  const email = (process.env.BOOTSTRAP_ADMIN_EMAIL || process.argv[2] || '').trim().toLowerCase();
  const password = (process.env.BOOTSTRAP_ADMIN_PASSWORD || process.argv[3] || '').trim();
  const name = (process.env.BOOTSTRAP_ADMIN_NAME || process.argv[4] || 'ENCIF Admin').trim();

  if (!email || !password) {
    console.error(
      'Usage: BOOTSTRAP_ADMIN_EMAIL=... BOOTSTRAP_ADMIN_PASSWORD=... [BOOTSTRAP_ADMIN_NAME=...] npm run bootstrap:admin'
    );
    process.exit(1);
  }
  if (password.length < 10) {
    console.error('BOOTSTRAP_ADMIN_PASSWORD must be at least 10 characters.');
    process.exit(1);
  }

  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) {
    if (existing.systemRole !== 'ENCIF_ADMIN') {
      await prisma.user.update({
        where: { id: existing.id },
        data: { systemRole: 'ENCIF_ADMIN', isActive: true },
      });
      console.log(`Promoted existing user ${email} to ENCIF_ADMIN.`);
    } else {
      console.log(`ENCIF admin ${email} already exists (id=${existing.id}).`);
    }
    return;
  }

  const passwordHash = await bcrypt.hash(password, 12);
  const created = await prisma.user.create({
    data: {
      email,
      name,
      passwordHash,
      systemRole: 'ENCIF_ADMIN',
      isActive: true,
    },
  });

  console.log(`Bootstrapped ENCIF admin ${created.email} (id=${created.id}).`);
}

main()
  .catch((err) => {
    console.error('Bootstrap failed:', err);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
