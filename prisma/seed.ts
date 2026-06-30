import { PrismaClient } from '@prisma/client';

import Tables from './seeds/tables';
import Users from './seeds/users';
import Products from './seeds/products';
import Orders from './seeds/orders';

const prisma = new PrismaClient();

const executeSeeds = async () => {
  try {
    await Tables(prisma);

    const users = await Users(prisma);
    const products = await Products(prisma);
    const tables = await prisma.tables.findMany();

    await Orders(prisma, { users, tables, products });

    console.info('End seeding!!!');

    await prisma.$disconnect();
    process.exit(0);
  } catch (e: any) {
    console.error(e);
    await prisma.$disconnect();
    process.exit(1);
  }
};

executeSeeds();
