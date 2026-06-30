import { Prisma, PrismaClient, Products } from '@prisma/client';

function generateProducts(): Prisma.ProductsCreateInput[] {
  return [
    { name: 'Hambúrguer Clássico', price: 8.5 },
    { name: 'Cheeseburger', price: 9.5 },
    { name: 'Hambúrguer Vegetariano', price: 9.0 },
    { name: 'Batata Frita', price: 3.5 },
    { name: 'Batata Doce Frita', price: 4.0 },
    { name: 'Onion Rings', price: 4.5 },
    { name: 'Salada Caesar', price: 7.0 },
    { name: 'Coca-Cola', price: 2.5 },
    { name: 'Água 50cl', price: 1.5 },
    { name: 'Cerveja', price: 3.0 },
    { name: 'Brownie de Chocolate', price: 4.5 },
    { name: 'Cheesecake', price: 5.0 },
  ];
}

export default async (prisma: PrismaClient): Promise<Products[]> => {
  console.log('Products');

  const existing = await prisma.products.findMany();
  if (existing.length > 0) return existing;

  await prisma.products.createMany({ data: generateProducts() });

  return prisma.products.findMany();
};
