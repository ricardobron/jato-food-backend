import { Prisma, PrismaClient, User } from '@prisma/client';
import { hash } from 'bcryptjs';

async function generateUsers(): Promise<Prisma.UserCreateInput[]> {
  const hashedPassword = await hash('123456', 8);

  return [
    {
      email: 'admin@jato.com',
      phone_number: '+351910000001',
      password: hashedPassword,
      role: 'ADMIN',
    },
    {
      email: 'maria@jato.com',
      phone_number: '+351910000002',
      password: hashedPassword,
      role: 'USER',
    },
    {
      email: 'joao@jato.com',
      phone_number: '+351910000003',
      password: hashedPassword,
      role: 'USER',
    },
  ];
}

export default async (prisma: PrismaClient): Promise<User[]> => {
  console.log('Users');

  const existing = await prisma.user.findMany();
  if (existing.length > 0) return existing;

  const data = await generateUsers();
  await prisma.user.createMany({ data });

  return prisma.user.findMany();
};
